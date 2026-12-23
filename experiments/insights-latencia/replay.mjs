import assert from 'node:assert/strict';

export function resumo(numeros) {
  const v = numeros.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return { n: 0, media: null, mediana: null, maximo: null };
  const meio = Math.floor(v.length / 2);
  return {
    n: v.length,
    media: Math.round(v.reduce((s, n) => s + n, 0) / v.length),
    mediana: Math.round(v.length % 2 ? v[meio] : (v[meio - 1] + v[meio]) / 2),
    maximo: Math.round(v.at(-1)),
  };
}

/** Replay de eventos discretos. Não chama provedores nem representa um worker novo. */
export function simular(jobs, {
  capacidade = 1, fatorServico = 1, comprimirChegadas = 1,
  sobreporIdentificacao = false, dispensarUltimaGeracao = false, oportunidadesParalelas = false, tetoMs = Infinity,
} = {}) {
  assert(Number.isInteger(capacidade) && capacidade > 0 && capacidade <= 4);
  assert(fatorServico > 0 && comprimirChegadas >= 1);
  assert(!(capacidade > 1 && oportunidadesParalelas), 'Esta bancada não combina hipóteses que multiplicam chamadas além de duas.');
  const vagas = Array.from({ length: capacidade }, () => 0);
  const filas = [], latencias = [], detalhes = [];
  let anteriorObservado = 0, perdidos = 0, trabalhoMs = 0;
  const primeiro = jobs[0].arrival_ms;
  const ultimoComSaida = jobs.findLast((j) => j.outputs.length);
  for (const j of jobs) {
    const origemDuracao = j.end_ms - j.start_ms;
    assert(origemDuracao >= 0);
    // Preserva o atraso observado do despachante, além da janela de 650 ms.
    const despacho = Math.max(0, j.start_ms - Math.max(j.arrival_ms + 650, anteriorObservado));
    anteriorObservado = j.end_ms;
    const t = j.timing ?? {};
    const economiaSobreposicao = sobreporIdentificacao && j.jev_state === 'decidindo'
      ? Math.min(t.detection_ms ?? 0, Math.max(0, (t.prefetch_ms ?? 0) - (t.jev_ms ?? 0))) : 0;
    // Hipótese condicional apenas para o último card gerado: a FAQ precisa ser válida.
    const economiaGeracao = dispensarUltimaGeracao && j.n === ultimoComSaida.n
      && j.outputs.length === 1 && j.outputs[0].origin === 'gerada'
      ? (j.outputs[0].generation_ms ?? 0) : 0;
    let economiaOportunidades = 0;
    let offsets = j.outputs.map((o) => o.offset_ms);
    if (oportunidadesParalelas && j.outputs.length > 1) {
      assert(j.outputs.every((o) => Number.isFinite(o.opportunity_ms) && o.opportunity_ms > 0));
      const prefixo = Math.max(0, j.outputs[0].offset_ms - j.outputs[0].opportunity_ms);
      const duasVagas = [0, 0];
      const novos = j.outputs.map((o) => {
        const via = duasVagas.indexOf(Math.min(...duasVagas));
        duasVagas[via] += o.opportunity_ms;
        return prefixo + duasVagas[via];
      });
      economiaOportunidades = Math.max(0, Math.max(...offsets) - Math.max(...novos));
      offsets = novos;
    }
    const economia = economiaSobreposicao + economiaGeracao;
    const duracaoSemTeto = Math.max(0, origemDuracao - economia - economiaOportunidades) * fatorServico;
    const duracao = Math.min(duracaoSemTeto, tetoMs);
    const chegada = primeiro + (j.arrival_ms - primeiro) / comprimirChegadas;
    const slot = vagas.indexOf(Math.min(...vagas));
    const inicio = Math.max(chegada + 650, vagas[slot]) + despacho;
    vagas[slot] = inicio + duracao;
    const fila = inicio - chegada;
    filas.push(fila);
    trabalhoMs += duracao;
    const saidas = [];
    for (const [indice, o] of j.outputs.entries()) {
      const offset = Math.max(0, offsets[indice] - economia) * fatorServico;
      if (offset > duracao + 1) { perdidos++; continue; }
      const total = fila + offset;
      latencias.push(total);
      saidas.push({ origin: o.origin, total_ms: Math.round(total) });
    }
    detalhes.push({ n: j.n, inicio_ms: Math.round(inicio), fila_ms: Math.round(fila), saidas });
  }
  return { capacidade, fatorServico, comprimirChegadas, filas: resumo(filas), cards: resumo(latencias),
    cards_perdidos: perdidos, trabalho_ms: Math.round(trabalhoMs), detalhes };
}

export function conferirBaseline(jobs, simulado) {
  assert.equal(jobs.length, simulado.detalhes.length);
  let maiorErroMs = 0;
  for (const [n, j] of jobs.entries()) {
    const erro = Math.abs(simulado.detalhes[n].inicio_ms - j.start_ms);
    maiorErroMs = Math.max(maiorErroMs, erro);
    assert(erro <= 2, `Baseline não reproduz início do trabalho ${j.n}: ${erro} ms`);
  }
  return { trabalhos_conferidos: jobs.length, maior_erro_ms: maiorErroMs };
}
