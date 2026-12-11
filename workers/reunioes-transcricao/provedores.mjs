import { readFileSync } from 'node:fs';

// Mesma fonte de verdade do formulário e da validação no servidor.
const catalogo = JSON.parse(readFileSync(new URL('../../lib/reunioes/transcricao/provedores.json', import.meta.url), 'utf8'));

export function opcoesDeepgram(cfg) {
  const p = catalogo.deepgram;
  if (cfg.provedor !== 'deepgram' || !p.modelos.includes(cfg.modelo) || !p.idiomas.includes(cfg.idioma) || !Object.hasOwn(p.regioes, cfg.regiao)) throw new Error('credencial_recusada');
  const url = new URL(`wss://${p.regioes[cfg.regiao]}/v1/listen`);
  for (const [k,v] of Object.entries({ model: cfg.modelo, language: cfg.idioma, encoding: 'linear16', sample_rate: '16000', channels: '1', interim_results: 'true', smart_format: 'true', endpointing: '300' })) url.searchParams.set(k,v);
  return { url, headers: { Authorization: `Token ${cfg.chave}` } };
}

export function lerResultadoDeepgram(raw, origem) {
  if (raw.length > 65536) throw new Error('provedor_indisponivel');
  const d = JSON.parse(raw);
  if (d.type === 'Error') throw new Error('provedor_indisponivel');
  if (d.type !== 'Results') return null;
  const texto = d.channel?.alternatives?.[0]?.transcript;
  if (typeof texto !== 'string' || !texto.trim()) return null;
  if (texto.length > 8000 || typeof d.is_final !== 'boolean' || !Number.isFinite(d.start) || !Number.isFinite(d.duration) || d.start < 0 || d.duration < 0 || d.duration > 600) throw new Error('provedor_indisponivel');
  return { texto: texto.trim(), final: d.is_final, inicio_em: new Date(origem + d.start*1000).toISOString(), fim_em: new Date(origem + (d.start+d.duration)*1000).toISOString() };
}

/** Adapter: PCM mono 16 kHz -> eventos normalizados. Sem dependência de UI ou banco. */
export async function abrirStt(cfg, { WebSocket, trecho, falhar }) {
  const {url,headers}=opcoesDeepgram(cfg);
  const ws=new WebSocket(url,{headers,handshakeTimeout:8000,maxPayload:65536,followRedirects:false});
  let fechado=false, origem=null, ultimoAudio=0, timer;
  const fail=(codigo) => { if(!fechado) falhar(codigo); };
  ws.on('error',()=>fail('provedor_indisponivel'));
  ws.on('unexpected-response',(_req,res)=>{res.resume(); fail(res.statusCode===401||res.statusCode===403?'credencial_recusada':res.statusCode===429?'limite_provedor':'provedor_indisponivel'); ws.terminate();});
  ws.on('close',()=>{clearInterval(timer);fail('conexao_perdida');});
  ws.on('message',(raw)=>{try {if(origem===null) return;const r=lerResultadoDeepgram(raw.toString(),origem);if(r) trecho(r);} catch {fail('provedor_indisponivel');}});
  await new Promise((resolve,reject)=>{
    const timeout=setTimeout(()=>{ws.terminate();reject(new Error('provedor_indisponivel'));},9000);
    ws.once('open',()=>{clearTimeout(timeout);resolve();});
    ws.once('error',()=>{clearTimeout(timeout);reject(new Error('provedor_indisponivel'));});
    ws.once('close',()=>{clearTimeout(timeout);reject(new Error('conexao_perdida'));});
  });
  timer=setInterval(()=>{if(ws.readyState===WebSocket.OPEN && Date.now()-ultimoAudio>3000) ws.send(JSON.stringify({type:'KeepAlive'}));},4000);
  return {
    audio(frame) {
      if(fechado) return;
      if(ws.readyState!==WebSocket.OPEN || ws.bufferedAmount>262144) {fail('conexao_perdida');return;}
      if(origem===null) origem=Date.now();
      ultimoAudio=Date.now();
      ws.send(Buffer.from(frame.data.buffer,frame.data.byteOffset,frame.data.byteLength));
    },
    async fechar(flush=true) {
      if(fechado) return;
      fechado=true;clearInterval(timer);
      if(!flush || ws.readyState!==WebSocket.OPEN) {ws.terminate();return;}
      await new Promise(resolve=>{const timeout=setTimeout(()=>{ws.terminate();resolve();},1800);ws.once('close',()=>{clearTimeout(timeout);resolve();});ws.send(JSON.stringify({type:'CloseStream'}));});
    },
  };
}
