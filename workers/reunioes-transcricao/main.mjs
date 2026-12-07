import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as esperar } from 'node:timers/promises';
import { Room, RoomEvent, AudioStream, TrackKind, TrackSource, dispose } from '@livekit/rtc-node';
import WebSocket from 'ws';
import { abrirStt } from './provedores.mjs';

const encerrar=new AbortController();
const segredo=process.env.INTERNAL_CRON_SECRET || process.env.INTERNAL_SECRET;
const habilitado=process.env.REUNIOES_TRANSCRICAO_ENABLED==='true';
const endpoint=new URL('/api/internal/reunioes-transcricao',process.env.REUNIOES_TRANSCRICAO_APP_URL || 'http://app:3000');
if(habilitado && (!segredo || !['http:','https:'].includes(endpoint.protocol) || endpoint.username || endpoint.password)) throw new Error('Configuração incompleta do serviço de transcrição.');
let ativa=null,saudavel=Date.now();
function log(codigo) {process.stdout.write(JSON.stringify({servico:'transcricao',codigo})+'\n');}
async function api(dados,signal=encerrar.signal) {
  const resposta=await fetch(endpoint,{method:'POST',redirect:'error',headers:{Authorization:`Bearer ${segredo}`,'Content-Type':'application/json'},body:JSON.stringify(dados),signal:AbortSignal.any([signal,AbortSignal.timeout(3500)])});
  if(!resposta.ok) {await resposta.body?.cancel();throw new Error('persistencia_indisponivel');}
  const body=await resposta.json();saudavel=Date.now();return body.data;
}

async function executar(job) {
  const room=new Room(), faixas=new Map();
  let permitidos=new Set(job.participantes), parado=false,erro,pendentes=Promise.resolve(),tamanho=0;
  let liberar;const terminou=new Promise(resolve=>{liberar=resolve;});
  const falhar=codigo=>{if(!parado) {erro=codigo;parado=true;liberar();}};
  const comando=acao=>({acao,sessao_id:job.sessao_id,concessao:job.concessao});
  function enviar(participante,fluxo,r) {
    if(!permitidos.has(participante)) return;
    if(tamanho>=64) {falhar('persistencia_indisponivel');return;}
    tamanho++;
    pendentes=pendentes.then(async()=>{
      if(!permitidos.has(participante)) return;
      // Finais são idempotentes: uma repetição não duplica a fala.
      for(let tentativa=0;tentativa<2;tentativa++) {
        try {await api({...comando('trecho'),fluxo_id:fluxo,participante_id:participante,...r});return;}
        catch {if(!r.final || tentativa===1) {falhar('persistencia_indisponivel');return;}}
      }
    }).finally(()=>{tamanho--;});
  }
  async function remover(sid,flush=false) {
    const f=faixas.get(sid);if(!f) return;
    faixas.delete(sid);f.cancelado=true;
    f.publicacao.setSubscribed(false);
    if(f.reader) await f.reader.cancel().catch(()=>{});
    await f.adapter?.fechar(flush);
  }
  async function ouvir(track,pub,p) {
    if(parado || !permitidos.has(p.identity) || pub.source!==TrackSource.SOURCE_MICROPHONE || track.kind!==TrackKind.KIND_AUDIO || faixas.has(pub.sid)) return;
    if(faixas.size>=16) {falhar('limite_participantes');return;}
    const f={cancelado:false,publicacao:pub,participante:p.identity,adapter:null,reader:null};faixas.set(pub.sid,f);
    const fluxo=randomUUID();let parcialEm=0;
    try {
      const adapter=await abrirStt(job.stt,{WebSocket,falhar,trecho:r=>{
        if(!permitidos.has(p.identity)) return;
        if(!r.final && (parado || Date.now()-parcialEm<750 || tamanho>0)) return;
        if(!r.final) parcialEm=Date.now();
        enviar(p.identity,fluxo,r);
      }});
      f.adapter=adapter;
      if(parado||f.cancelado) {await adapter.fechar(false);return;}
      const stream=new AudioStream(track,{sampleRate:16000,numChannels:1,frameSizeMs:20});
      f.reader=stream.getReader();
      while(!parado&&!f.cancelado&&permitidos.has(p.identity)) {
        const {done,value}=await f.reader.read();if(done) break;
        if(!parado&&!f.cancelado&&permitidos.has(p.identity)) adapter.audio(value);
      }
    } catch {if(!parado&&!f.cancelado) falhar('provedor_indisponivel');}
    finally {await remover(pub.sid,!erro);}
  }
  function assinar(pub,p) {
    if(!parado && permitidos.has(p.identity) && pub.source===TrackSource.SOURCE_MICROPHONE && pub.kind===TrackKind.KIND_AUDIO && !pub.muted) pub.setSubscribed(true);
  }
  room.on(RoomEvent.TrackPublished,assinar);
  room.on(RoomEvent.TrackMuted,(pub)=>{void remover(pub.sid,true);});
  room.on(RoomEvent.TrackUnmuted,assinar);
  room.on(RoomEvent.TrackSubscribed,(track,pub,p)=>{void ouvir(track,pub,p);});
  room.on(RoomEvent.TrackUnsubscribed,(_track,pub)=>{void remover(pub.sid);});
  room.on(RoomEvent.Disconnected,()=>falhar('conexao_perdida'));
  const abortar=()=>{parado=true;liberar();};
  encerrar.signal.addEventListener('abort',abortar,{once:true});
  ativa={parar:abortar};
  let pulso;
  try {
    const primeiro=await api(comando('pulso'));
    if(!primeiro.continuar) return;
    permitidos=new Set(primeiro.participantes);
    await room.connect(job.url,job.token,{autoSubscribe:false,dynacast:true});
    for(const p of room.remoteParticipants.values()) for(const pub of p.trackPublications.values()) assinar(pub,p);
    let pulsando=false;
    pulso=setInterval(async()=>{
      if(pulsando||parado) return;pulsando=true;
      try {
        const d=await api(comando('pulso'));
        if(!d.continuar) {abortar();return;}
        permitidos=new Set(d.participantes);
        for(const [sid,f] of faixas) if(!permitidos.has(f.participante)) void remover(sid);
        for(const p of room.remoteParticipants.values()) for(const pub of p.trackPublications.values()) assinar(pub,p);
      } catch {falhar('persistencia_indisponivel');} finally {pulsando=false;}
    },2000);
    await terminou;
  } catch {erro??='conexao_perdida';}
  finally {
    parado=true;clearInterval(pulso);
    // Interrompe áudio antes de aguardar o último resultado ou a persistência.
    await Promise.allSettled([...faixas.keys()].map(sid=>remover(sid,!erro&&!encerrar.signal.aborted)));
    await Promise.race([pendentes,esperar(4000)]);
    await room.disconnect().catch(()=>{});
    encerrar.signal.removeEventListener('abort',abortar);
    await api({...comando('finalizar'),...(erro?{erro}:{})},AbortSignal.timeout(3500)).catch(()=>log('finalizacao_pendente'));
    ativa=null;
    log(erro||'sessao_encerrada');
  }
}
const health=createServer((_req,res)=>{const ok=!habilitado||Date.now()-saudavel<60000;res.writeHead(ok?200:503,{'Content-Type':'application/json'});res.end(JSON.stringify({ok}));});
health.listen(8788,'127.0.0.1');
for(const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{encerrar.abort();ativa?.parar();});
try {
  while(!encerrar.signal.aborted) {
    if(habilitado) {
      try {const {trabalho}=await api({acao:'buscar'});if(trabalho) await executar(trabalho);}
      catch {if(!encerrar.signal.aborted) log('conexao_crm_indisponivel');}
    }
    await esperar(2000,undefined,{signal:encerrar.signal}).catch(()=>{});
  }
} finally {health.close();await dispose();}
