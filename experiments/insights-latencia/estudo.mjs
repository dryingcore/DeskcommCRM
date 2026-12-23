import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { simular, conferirBaseline, resumo } from './replay.mjs';

assert.equal(process.env.CI, 'true', 'Este estudo só executa no CI.');
const d = JSON.parse(process.env.METRICAS_JSON ?? '{}');
assert.equal(d.schema, 1);
assert(Array.isArray(d.jobs) && d.jobs.length > 0 && d.jobs.length <= 100);
for (const j of d.jobs) {
  for (const k of ['n', 'arrival_ms', 'start_ms', 'end_ms']) assert(Number.isFinite(j[k]) && j[k] >= 0);
  assert(j.start_ms >= j.arrival_ms && j.end_ms >= j.start_ms);
  assert(['concluido', 'ignorado', 'falhou'].includes(j.state));
  assert(Array.isArray(j.outputs) && j.outputs.length <= 3);
  for (const o of j.outputs) assert(Number.isFinite(o.offset_ms) && o.offset_ms >= 0);
}
const jobs = d.jobs;
const baseline = simular(jobs);
const verificacao = conferirBaseline(jobs, baseline);
const opcoes = [
  ['serial_observado', {}],
  ['duas_vagas_otimista', { capacidade: 2 }],
  ['quatro_vagas_teorico', { capacidade: 4 }],
  ['duas_vagas_provedor_25pct_mais_lento', { capacidade: 2, fatorServico: 1.25 }],
  ['duas_vagas_provedor_50pct_mais_lento', { capacidade: 2, fatorServico: 1.5 }],
  ['sobrepor_identificacao_busca', { sobreporIdentificacao: true }],
  ['duas_oportunidades_no_mesmo_trabalho', { oportunidadesParalelas: true }],
  ['ultima_FAQ_sem_geracao_condicional', { dispensarUltimaGeracao: true }],
  ['duas_vagas_e_ultima_FAQ_condicional', { capacidade: 2, dispensarUltimaGeracao: true }],
  ['teto_4s_com_perdas', { tetoMs: 4000 }],
  ['rajada_2x_serial', { comprimirChegadas: 2 }],
  ['rajada_2x_duas_vagas', { capacidade: 2, comprimirChegadas: 2 }],
];
const observados = {
  trabalhos: jobs.length,
  estados: Object.fromEntries(['concluido','ignorado','falhou'].map((e) => [e,jobs.filter((j) => j.state === e).length])),
  cards: jobs.reduce((s,j) => s+j.outputs.length,0),
  por_origem: Object.fromEntries(['pronta','gerada'].map((origem) => [origem, resumo(jobs.flatMap((j) => j.outputs.filter((o) => o.origin===origem).map((o) => o.queue_ms+o.processing_ms)))])),
  chamadas: d.calls,
};
const resultados = Object.fromEntries(opcoes.map(([nome,op]) => [nome,simular(jobs,op)]));
const relatorio = {
  janela: d.window, observados, verificacao_baseline: verificacao, simulacoes: resultados,
  limites: [
    'Uma reunião, cinco minutos, 22 trabalhos e 7 cards: amostra exploratória, sem inferência de tendência.',
    'A lista de trabalhos, a ordem observada, o atraso de despacho e as durações são mantidos no replay.',
    'Duas e quatro vagas pressupõem independência: são cenários otimistas, não prova de segurança para referências.',
    'O replay não executa workers/SQL/HTTP em paralelo e não mede RAM de produção, rate limit nem latência cloud sob carga.',
    'As variantes com lentidão do provedor são análises de sensibilidade, não medições do provedor.',
    'A variante de oportunidades paralelas mantém uma análise por reunião e usa duas vagas internas; pressupõe perguntas independentes e não é combinada com duas análises simultâneas.',
    'A variante FAQ altera somente a geração do último card, condicionada a correspondência e contexto válidos.',
    'Nenhuma mudança no produto, configuração local ou chamada paga a provedor foi feita por este estudo.',
  ],
};
mkdirSync('/tmp/estudo-insights', { recursive: true });
writeFileSync('/tmp/estudo-insights/relatorio.json', JSON.stringify(relatorio,null,2));
const linhas = [
  '## Estudo de latência dos insights',
  'Janela: 23/12/2026, 14:23–14:28, America/Sao_Paulo. Os números abaixo são replay, não benchmark cloud.',
  `Baseline: ${verificacao.trabalhos_conferidos} inícios reproduzidos, maior erro ${verificacao.maior_erro_ms} ms.`,
  '', '| Cenário | Fila média ms | Cards | Total médio ms | Total máximo ms | Cards perdidos |',
  '|---|---:|---:|---:|---:|---:|',
  ...Object.entries(resultados).map(([n,r])=>`| ${n} | ${r.filas.media} | ${r.cards.n} | ${r.cards.media} | ${r.cards.maximo} | ${r.cards_perdidos} |`),
  '', ...relatorio.limites.map((s)=>`- ${s}`),
];
const markdown=linhas.join('\n');
writeFileSync('/tmp/estudo-insights/relatorio.md',markdown+'\n');
if(process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY,markdown+'\n');
process.stdout.write(JSON.stringify({ observados, verificacao_baseline: verificacao,
  simulacoes: Object.fromEntries(Object.entries(resultados).map(([n,{detalhes,...r}])=>[n,r])) },null,2)+'\n');
