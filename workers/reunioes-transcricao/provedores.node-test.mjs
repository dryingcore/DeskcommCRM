import {test} from 'node:test';
import assert from 'node:assert/strict';
import {lerResultadoDeepgram,opcoesDeepgram,abrirStt} from './provedores.mjs';
import {EventEmitter} from 'node:events';
const cfg={provedor:'deepgram',modelo:'nova-3',idioma:'pt-BR',regiao:'eu',chave:'segredo-de-teste'};
test('endereço é fixo e chave vai apenas no header',()=>{const {url,headers}=opcoesDeepgram(cfg);assert.equal(url.host,'api.eu.deepgram.com');assert.equal(url.protocol,'wss:');assert.equal(url.searchParams.get('sample_rate'),'16000');assert(!url.href.includes(cfg.chave));assert.equal(headers.Authorization,'Token '+cfg.chave);assert.throws(()=>opcoesDeepgram({...cfg,regiao:'localhost'}));assert.throws(()=>opcoesDeepgram({...cfg,provedor:'local'}));});
test('persiste is_final sem esperar speech_final; parcial permanece provisória',()=>{
  const resultado={type:'Results',is_final:true,speech_final:false,start:1,duration:2,channel:{alternatives:[{transcript:'Uma fala.'}]}};
  const final=lerResultadoDeepgram(JSON.stringify(resultado),0);assert.equal(final.final,true);assert.equal(final.inicio_em,'1970-01-01T00:00:01.000Z');assert.equal(final.fim_em,'1970-01-01T00:00:03.000Z');
  assert.equal(lerResultadoDeepgram(JSON.stringify({...resultado,is_final:false}),0).final,false);
  assert.equal(lerResultadoDeepgram('{"type":"Metadata"}',0),null);
  assert.throws(()=>lerResultadoDeepgram(JSON.stringify({...resultado,duration:-1}),0));
});
class Socket extends EventEmitter {
  static OPEN=1;static atual;
  readyState=1;bufferedAmount=0;enviados=[];
  constructor(){super();Socket.atual=this;queueMicrotask(()=>this.emit('open'));}
  send(data){this.enviados.push(data);if(typeof data==='string'&&JSON.parse(data).type==='CloseStream')this.emit('close');}
  terminate(){this.readyState=3;this.emit('close');}
}
test('fecha socket e para áudio quando buffer cloud cresce',async()=>{
  const erros=[];const stt=await abrirStt(cfg,{WebSocket:Socket,trecho:()=>{},falhar:e=>erros.push(e)});
  const frame={data:new Int16Array([1,2])};stt.audio(frame);assert(Buffer.isBuffer(Socket.atual.enviados[0]));
  Socket.atual.bufferedAmount=262145;stt.audio(frame);assert.deepEqual(erros,['conexao_perdida']);assert.equal(Socket.atual.enviados.length,1);
  await stt.fechar(false);stt.audio(frame);assert.equal(Socket.atual.enviados.length,1);
});
