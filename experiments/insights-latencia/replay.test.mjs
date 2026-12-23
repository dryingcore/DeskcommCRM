import { test } from 'node:test';
import assert from 'node:assert/strict';
import { simular, conferirBaseline, resumo } from './replay.mjs';

const jobs = [
  { n: 1, arrival_ms: 0, start_ms: 700, end_ms: 4700, timing: {}, outputs: [{ offset_ms: 3900, origin: 'gerada', generation_ms: 2000 }] },
  { n: 2, arrival_ms: 1000, start_ms: 4800, end_ms: 6800, timing: {}, outputs: [{ offset_ms: 1900, origin: 'pronta' }] },
  { n: 3, arrival_ms: 7000, start_ms: 7700, end_ms: 11700, timing: {}, outputs: [{ offset_ms: 3900, origin: 'gerada', generation_ms: 2000 }] },
];
test('baseline reproduz o início de todos os trabalhos, incluindo despacho', () => {
  assert.equal(conferirBaseline(jobs, simular(jobs)).maior_erro_ms, 0);
});
test('duas vagas reduzem a espera de um trabalho independente sem remover cards', () => {
  const s = simular(jobs, { capacidade: 2 });
  assert(s.detalhes[1].fila_ms < simular(jobs).detalhes[1].fila_ms);
  assert.equal(s.cards.n, 3);
  assert.equal(s.cards_perdidos, 0);
});
test('a latência do provedor pode consumir o ganho da concorrência', () => {
  assert(simular(jobs, { capacidade: 2, fatorServico: 2 }).cards.media > simular(jobs).cards.media);
});
test('um timeout que parece rápido deve contabilizar cards perdidos', () => {
  const s = simular(jobs, { tetoMs: 2500 });
  assert.equal(s.cards_perdidos, 2);
  assert.equal(s.cards.n, 1);
});
test('o teto de sobreposição preserva o caminho crítico', () => {
  const j = { ...jobs[0], jev_state: 'decidindo', timing: { jev_ms: 500, prefetch_ms: 800, detection_ms: 100 } };
  assert.equal(simular([j]).detalhes[0].saidas[0].total_ms - simular([j], { sobreporIdentificacao: true }).detalhes[0].saidas[0].total_ms, 100);
});
test('amostra vazia é ausência de dado, não zero', () => {
  assert.equal(resumo([]).media, null);
});
test('duas oportunidades independentes compartilham o prefixo, preservando ambos os cards', () => {
  const job = { n: 1, arrival_ms: 0, start_ms: 700, end_ms: 6800, timing: {}, outputs: [
    { offset_ms: 3000, opportunity_ms: 2000, origin: 'gerada' },
    { offset_ms: 6000, opportunity_ms: 3000, origin: 'gerada' },
  ] };
  const s = simular([job], { oportunidadesParalelas: true });
  assert.equal(s.cards.n, 2);
  assert.equal(s.detalhes[0].saidas[0].total_ms, 3700);
  assert.equal(s.detalhes[0].saidas[1].total_ms, 4700);
});
test('combinar duas análises com duas oportunidades exige outro controle de concorrência', () => {
  assert.throws(() => simular(jobs, { capacidade: 2, oportunidadesParalelas: true }));
});
