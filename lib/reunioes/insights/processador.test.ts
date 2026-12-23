// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";
import type { RecorteInsights, carregarRecorteInsights } from "./recorte";
const m = vi.hoisted(() => ({
  query: vi.fn(),
  one: vi.fn(),
  tx: vi.fn(),
  llm: vi.fn(),
  config: vi.fn(),
  base: vi.fn(),
  embed: vi.fn(),
  audit: vi.fn(),
  log: vi.fn(),
  info: vi.fn(),
  search: vi.fn(),
  jev: vi.fn(),
  estadoJev: vi.fn(),
  acervo: vi.fn(),
  travar: vi.fn(),
  faqs: vi.fn(),
  faqsLiterais: vi.fn(),
  recorte: vi.fn(),
  tomar: vi.fn(),
  liberar: vi.fn(),
  semantica: vi.fn(),
  lerRefs: vi.fn(),
  referenciasDaFala: vi.fn(),
  guardarRefs: vi.fn(),
}));
vi.mock("./recorte", () => ({ carregarRecorteInsights: m.recorte }));
vi.mock("./concorrencia", () => ({
  tomarTrabalhoInsights: m.tomar,
  liberarConcessaoInsights: m.liberar,
}));
vi.mock("./correspondencia-semantica", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./correspondencia-semantica")>()),
  selecionarFaqSemantica: m.semantica,
}));
vi.mock("./cache-busca", () => ({
  chaveDaBusca: () => "teste",
  lerCacheBusca: () => null,
  guardarCacheBusca: vi.fn(),
}));
vi.mock("@/lib/ai/decisao/reunioes", () => ({
  registrarConcordanciaReuniao: vi.fn(),
  classificarReuniao: m.jev,
  estadoClassificacaoReuniao: m.estadoJev,
}));
vi.mock("./acervo", () => ({ lerAcervoInsights: m.acervo, travarAcervoInsights: m.travar }));
vi.mock("./respostas-prontas", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./respostas-prontas")>()),
  recuperarFaqs: m.faqs,
  recuperarFaqsParaCorrespondencia: m.faqsLiterais,
}));
vi.mock("./contexto-assunto", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./contexto-assunto")>()),
  lerReferenciasAssunto: m.lerRefs,
  referenciasDaFala: m.referenciasDaFala,
  guardarReferenciasAssunto: m.guardarRefs,
}));
vi.mock("@/lib/db", () => ({ query: m.query, queryOne: m.one }));
vi.mock("@/lib/logger", () => ({ logger: { warn: m.log, info: m.info } }));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ connect: async () => ({ query: m.tx, release: () => {} }) }),
}));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({
  runModelCall: m.llm,
  llmEdgeConfigFromEnv: () => ({}),
}));
vi.mock("@/lib/ai/knowledge/busca", () => ({ buscarConhecimento: m.base }));
vi.mock("@/lib/ai/embed", () => ({ embedText: m.embed }));
vi.mock("@/lib/ai/embeddings/chave", () => ({
  resolverChaveDeEmbedding: async () => ({ provedor: "openai" }),
  modeloDeEmbedding: () => "teste",
}));
vi.mock("../acesso-modulo", () => ({ exigirAtivo: async () => {} }));
vi.mock("./configuracao", () => ({ lerConfiguracao: m.config }));
vi.mock("./documentos", () => ({ indexarDocumento: vi.fn() }));
vi.mock("./pesquisa", () => ({ pesquisar: m.search }));
vi.mock("./contato", () => ({
  bloquearContatoReuniao: async () => {},
  transacaoContato: async (_org: string, _sala: string, fn: (db: unknown) => Promise<unknown>) =>
    fn({
      query: async (sql: string, params: unknown[]) => {
        const rows = (await m.query(sql, params)) ?? [];
        return { rows, rowCount: rows.length };
      },
    }),
}));
import { insightsReuniaoHandler } from "./processador";
import { CONFIGURACAO_INSIGHTS } from "./contratos";
import type { EventRow } from "@/lib/event-log/dispatcher";
const ids = {
  reuniao: "00000000-0000-4000-8000-000000000001",
  trabalho: "00000000-0000-4000-8000-000000000002",
};
const evento: EventRow = {
  id: "evento",
  organization_id: "org-a",
  entity_kind: "reunioes",
  entity_id: ids.reuniao,
  event_type: "reunioes.insight_solicitado",
  payload: { trabalho_id: ids.trabalho },
  metadata: {},
  attempts: 0,
  consumed_by: [],
};
const oportunidade = {
  tipo: "pergunta",
  pergunta: "Qual o prazo de entrega?",
  citacao: "Qual é o prazo de entrega?",
  pesquisar_web: false,
  consulta_web: "",
};
const sugestao = {
  resposta: "O prazo é de três dias.",
  fundamento: "Política de entrega",
  proxima_pergunta: "Atende à sua necessidade?",
  fontes_ids: ["fonte"],
  sustentada: true,
};
function resultadoUnificado(itens = [{ ...oportunidade, resposta: sugestao }]) {
  return {
    result: { text: JSON.stringify({ oportunidades: itens }) },
    callId: "chamada-unificada",
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  m.llm.mockReset();
  m.recorte.mockImplementation(
    async (
      _db: unknown,
      entrada: Parameters<typeof carregarRecorteInsights>[1],
    ): Promise<RecorteInsights> => ({
      fala: entrada.texto ?? oportunidade.citacao,
      contexto: [],
      cobertos: entrada.modo === "automatico" ? [entrada.trechoId] : [],
      ancora: {
        id: entrada.trechoId,
        inicio_em: "2026-12-23T17:00:00.000Z",
        fim_em: "2026-12-23T17:00:01.000Z",
      },
    }),
  );
  m.tomar.mockImplementation(
    async (
      _pedido: unknown,
      preparar: (
        db: Pick<pg.PoolClient, "query">,
        trabalho: Record<string, unknown>,
      ) => Promise<{ snapshot: RecorteInsights | null; independente: boolean }>,
    ) => {
      const fresh = await m.one("select * from public.reunioes_insights_trabalhos");
      const preparado = await preparar(
        { query: m.tx } as unknown as Pick<pg.PoolClient, "query">,
        fresh,
      );
      return {
        ...fresh,
        ...preparado,
        estado: "processando",
        concessao: "concessao",
        vaga_processamento: 0,
        fila_ms: 700,
      };
    },
  );
  m.liberar.mockResolvedValue(undefined);
  m.semantica.mockResolvedValue({ faq: null, motivo: "faq_sem_correspondencia" });
  m.lerRefs.mockResolvedValue([]);
  m.referenciasDaFala.mockReturnValue([]);
  m.guardarRefs.mockResolvedValue(undefined);
  m.estadoJev.mockResolvedValue("desligada");
  m.jev.mockResolvedValue({ decisao: null, motivo: "desligada" });
  m.acervo.mockResolvedValue({ ids: ["f"], materiais: [], assinatura: "v1", agente: null });
  m.travar.mockResolvedValue(true);
  m.faqs.mockResolvedValue([]);
  m.faqsLiterais.mockResolvedValue([]);
  m.config.mockResolvedValue({
    configuracao: { ...CONFIGURACAO_INSIGHTS, habilitado: true, fontes_ids: ["f"] },
    revisao: 1,
  });
  m.one.mockImplementation(async (sql: string) =>
    sql.startsWith("select *")
      ? {
          id: ids.trabalho,
          organization_id: "org-a",
          reuniao_id: ids.reuniao,
          usuario_id: "vendedor",
          participante_id: "lead",
          revisao: 1,
          modo: "manual",
          estado: "aguardando",
          texto: oportunidade.citacao,
          trecho_id: "1",
          criada_em: new Date(Date.now() - 5000).toISOString(),
          prazo_em: new Date(Date.now() + 60000).toISOString(),
        }
      : sql.includes("as ok")
        ? { ok: true }
        : sql.includes("as total")
          ? { total: "1" }
          : { existe: false },
  );
  m.tx.mockImplementation(async (sql: string) => ({
    rows: [],
    rowCount: sql.includes("set estado='processando'") ? 1 : 0,
  }));
  m.query.mockImplementation(async (sql: string) =>
    sql.includes("select id from public.ai_knowledge_sources")
      ? [{ id: "f" }]
      : sql.includes("select id from public.ai_faq_items")
        ? [{ id: "faq" }]
        : sql.includes("select id::text,texto from")
          ? [{ id: "1", texto: oportunidade.citacao }]
          : sql.includes("insert into public.reunioes_insights(")
            ? [{ id: "cartao" }]
            : [],
  );
  m.embed.mockResolvedValue({ embedding: [0.1], model: "teste", promptTokens: 1 });
  m.base.mockResolvedValue({
    trechos: [{ chunk_id: "fonte", source_name: "Política", content: "Entrega em três dias." }],
  });
  m.llm.mockImplementation(async (_pool, _llm, entrada) =>
    entrada.system.includes("Identifique e responda")
      ? resultadoUnificado()
      : entrada.purpose === "reunioes_detectar_oportunidade"
        ? { result: { text: JSON.stringify({ oportunidades: [oportunidade] }) }, callId: null }
        : { result: { text: JSON.stringify(sugestao) }, callId: null },
  );
});
describe("processamento durável de insights", () => {
  it("registra a versão da evidência também quando a IA elabora a resposta", async () => {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: true,
      },
      revisao: 1,
    });
    m.acervo.mockResolvedValue({
      ids: ["f"],
      assinatura: "v1",
      agente: null,
      materiais: [{ id: "f", nome: "Política", estado: "ready", versao_id: "indice-v1" }],
    });
    m.base.mockResolvedValue({
      trechos: [
        {
          chunk_id: "fonte",
          knowledge_source_id: "f",
          source_name: "Política",
          content: "Entrega em três dias.",
          similarity: 0.9,
        },
      ],
    });
    await insightsReuniaoHandler.handle(evento);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][10]).toBe("gerada");
    expect(JSON.parse(insert?.[1][8])[0]).toMatchObject({ fonte_id: "f", versao_id: "indice-v1" });
  });
  it("JEV confirma a FAQ vigente e publica sem nenhuma chamada à LLM", async () => {
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({
      motivo: "classificada",
      decisao: {
        utilizavel: true,
        tipo: "pergunta",
        confianca: 0.99,
        ambiguo: 0.01,
        multiplas: 0.01,
      },
    });
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: true,
      },
      revisao: 1,
    });
    const candidata = {
      chunk_id: "fonte",
      fonte_id: "f",
      versao_id: "v",
      faq_id: "faq",
      nome: "Entrega",
      pergunta: oportunidade.citacao,
      resposta: "De três a cinco dias úteis.",
      similaridade: 0.99,
    };
    m.faqs.mockResolvedValue([candidata]);
    m.semantica.mockResolvedValue({
      faq: candidata,
      tipo: "pergunta",
      motivo: "faq_semantica_confirmada",
      latenciaMs: 500,
    });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).not.toHaveBeenCalled();
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][10]).toBe("pronta");
    expect(JSON.parse(insert?.[1][7]).resposta).toBe("De três a cinco dias úteis.");
  });
  it("após a IA confirmar uma pergunta, a FAQ literal dispensa a geração mesmo com JEV incerto", async () => {
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({
      motivo: "incerta",
      decisao: {
        utilizavel: false,
        confianca: 0.99,
        ambiguo: 0.9,
        multiplas: 0.01,
        tipo: "pergunta",
      },
    });
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: true,
      },
      revisao: 1,
    });
    m.faqsLiterais.mockResolvedValue([
      {
        chunk_id: "fonte",
        fonte_id: "f",
        versao_id: "v",
        faq_id: "faq",
        nome: "Entrega",
        pergunta: oportunidade.citacao,
        resposta: "Resposta cadastrada",
        similaridade: 0.99,
      },
    ]);
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][10]).toBe("pronta");
    expect(insert?.[1][12]).toBe("incerta");
    expect(JSON.parse(insert?.[1][11]).geracao_ms).toBeUndefined();
    expect(m.embed).toHaveBeenCalledTimes(1);
  });
  it("FAQ adequada evita geração, preservando a fonte e os tempos da oportunidade", async () => {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: true,
      },
      revisao: 1,
    });
    m.faqs.mockResolvedValue([
      {
        chunk_id: "fonte",
        fonte_id: "f",
        versao_id: "v",
        faq_id: "faq",
        nome: "Entrega",
        pergunta: oportunidade.pergunta,
        resposta: "De três a cinco dias úteis.",
        similaridade: 0.98,
      },
    ]);
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][10]).toBe("pronta");
    expect(JSON.parse(insert?.[1][7]).resposta).toBe("De três a cinco dias úteis.");
    expect(JSON.parse(insert?.[1][11]).geracao_ms).toBeUndefined();
  });
  it("JEV abaixo do corte não impede FAQ lexical após a IA confirmar; reutiliza a busca gramaticalmente igual", async () => {
    const fala = "Como que funciona o suporte de vocês?";
    const anterior = m.one.getMockImplementation()!;
    m.one.mockImplementation(async (sql: string) => {
      const r = await anterior(sql);
      return sql.startsWith("select *") ? { ...r, texto: fala } : r;
    });
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: true,
      },
      revisao: 1,
    });
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({
      motivo: "baixa_confianca",
      decisao: {
        tipo: "pergunta",
        utilizavel: false,
        confianca: 0.92,
        ambiguo: 0.01,
        multiplas: 0.01,
      },
    });
    m.llm.mockReset().mockResolvedValue({
      result: {
        text: JSON.stringify({
          oportunidades: [
            {
              ...oportunidade,
              pergunta: "Como funciona o suporte?",
              citacao: fala,
              resposta: sugestao,
            },
          ],
        }),
      },
    });
    m.faqsLiterais.mockResolvedValue([
      {
        chunk_id: "fonte",
        fonte_id: "f",
        versao_id: "v",
        faq_id: "faq",
        nome: "Suporte",
        pergunta: "Como funciona o suporte?",
        resposta: "De segunda a sexta, das 8h às 18h.",
        similaridade: 0,
      },
    ]);
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.llm.mock.calls[0]?.[2].purpose).toBe("reunioes_sugerir_resposta");
    expect(m.embed).toHaveBeenCalledTimes(1);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][10]).toBe("pronta");
    expect(JSON.parse(insert?.[1][11]).geracao_ms).toBeUndefined();
    expect(JSON.parse(insert?.[1][7]).resposta).toBe("De segunda a sexta, das 8h às 18h.");
  });
  it("JEV resolve fala clara e a busca começa enquanto ele ainda classifica", async () => {
    m.estadoJev.mockResolvedValue("decidindo");
    let liberar!: (v: unknown) => void;
    m.jev.mockImplementation(
      () =>
        new Promise((resolve) => {
          liberar = resolve;
        }),
    );
    const andamento = insightsReuniaoHandler.handle(evento);
    await vi.waitFor(() => expect(m.embed).toHaveBeenCalled());
    expect(m.llm).not.toHaveBeenCalled();
    liberar({ motivo: "classificada", decisao: { utilizavel: true, tipo: "pergunta" } });
    m.llm.mockReset().mockResolvedValue({
      result: {
        text: JSON.stringify({
          resposta: "Em três dias.",
          fundamento: "Política",
          proxima_pergunta: "",
          fontes_ids: ["fonte"],
          sustentada: true,
        }),
      },
      callId: "chamada",
    });
    await andamento;
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.llm.mock.calls[0]?.[2].purpose).toBe("reunioes_sugerir_resposta");
    expect(m.embed).toHaveBeenCalledTimes(1);
  });
  it("JEV indisponível identifica e elabora em uma única chamada de reserva", async () => {
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({ decisao: null, motivo: "provedor_indisponivel" });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.llm.mock.calls[0]?.[2].purpose).toBe("reunioes_sugerir_resposta");
  });
  it("mudança do acervo durante a análise impede publicar o cartão", async () => {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: true,
      },
      revisao: 1,
    });
    m.travar.mockResolvedValue(false);
    await insightsReuniaoHandler.handle(evento);
    expect(
      m.query.mock.calls.some((c) => c[0].includes("insert into public.reunioes_insights(")),
    ).toBe(false);
    expect(m.query.mock.calls.some((c) => c[1]?.includes("acervo_alterado"))).toBe(true);
  });
  it("mostra a falta de credencial sem registrar a mensagem crua do erro", async () => {
    const erro = new Error("segredo-sintetico-que-nao-pode-ir-ao-log");
    erro.name = "llm_not_configured";
    m.llm.mockReset().mockRejectedValue(erro);
    await insightsReuniaoHandler.handle(evento);
    expect(m.query.mock.calls.some((c) => c[1]?.includes("ia_sem_credencial"))).toBe(true);
    expect(m.log).toHaveBeenCalledWith(
      "reunioes.insights_analise_falhou",
      expect.objectContaining({ codigo: "ia_sem_credencial", trabalho_id: ids.trabalho }),
    );
    expect(JSON.stringify(m.log.mock.calls)).not.toContain(erro.message);
  });

  it("detecta, busca evidência e grava um cartão por duas chamadas canônicas", async () => {
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(2);
    expect(m.llm.mock.calls.map((c) => c[2].purpose)).toEqual([
      "reunioes_detectar_oportunidade",
      "reunioes_sugerir_resposta",
    ]);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert).toBeTruthy();
    expect(JSON.parse(insert?.[1][7]).sustentada).toBe(true);
    expect(JSON.parse(insert?.[1][8])[0].nome).toBe("Política");
  });
  it("pausado cancela o trabalho antes de qualquer chamada cloud", async () => {
    m.config.mockResolvedValue({ configuracao: CONFIGURACAO_INSIGHTS, revisao: 1 });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).not.toHaveBeenCalled();
    expect(m.embed).not.toHaveBeenCalled();
    expect(m.query.mock.calls.some((c) => c[1]?.includes("cancelado"))).toBe(true);
  });
  it("perder acesso durante a classificação impede busca e publicação", async () => {
    const normal = m.one.getMockImplementation()!;
    let conferencias = 0;
    m.one.mockImplementation(async (sql: string) =>
      sql.includes("as ok") ? { ok: ++conferencias === 1 } : normal(sql),
    );
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.embed).not.toHaveBeenCalled();
    expect(
      m.query.mock.calls.some((c) => c[0].includes("insert into public.reunioes_insights(")),
    ).toBe(false);
    expect(m.query.mock.calls.some((c) => c[1]?.includes("cancelado"))).toBe(true);
  });
  it("uma fonte inventada não chega à tela", async () => {
    m.llm
      .mockReset()
      .mockResolvedValueOnce({
        result: { text: JSON.stringify({ oportunidades: [oportunidade] }) },
      })
      .mockResolvedValue({
        result: {
          text: JSON.stringify({
            resposta: "Prazo inventado",
            fundamento: "Fonte inventada",
            proxima_pergunta: "",
            fontes_ids: ["inventada"],
            sustentada: true,
          }),
        },
      });
    await insightsReuniaoHandler.handle(evento);
    expect(
      m.query.mock.calls.some((c) => c[0].includes("insert into public.reunioes_insights(")),
    ).toBe(false);
    expect(m.query.mock.calls.some((c) => c[1]?.includes("falhou"))).toBe(true);
  });
  it("sem oportunidade não pesquisa nem gera resposta", async () => {
    m.llm.mockReset().mockResolvedValue({ result: { text: '{"oportunidades":[]}' } });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.base).not.toHaveBeenCalled();
    expect(m.query.mock.calls.some((c) => c[1]?.includes("ignorado"))).toBe(true);
  });
  it("não aceita uma citação que o lead não falou", async () => {
    m.llm.mockReset().mockResolvedValue({
      result: {
        text: JSON.stringify({
          oportunidades: [{ ...oportunidade, citacao: "Algo que nunca foi falado" }],
        }),
      },
    });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.base).not.toHaveBeenCalled();
  });
  it("feedback incorreto permite corrigir a mesma pergunta e leva a resposta rejeitada ao modelo", async () => {
    m.query.mockImplementation(async (sql: string) =>
      sql.includes("select i.pergunta")
        ? [
            {
              pergunta: oportunidade.pergunta,
              incorreta: true,
              sugestao_anterior: "Prazo incorreto de dez dias",
            },
          ]
        : sql.includes("select id from public.ai_knowledge_sources")
          ? [{ id: "f" }]
          : sql.includes("select id::text,texto from")
            ? [{ id: "1", texto: oportunidade.citacao }]
            : sql.includes("insert into public.reunioes_insights(")
              ? [{ id: "cartao" }]
              : [],
    );
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(2);
    const entrada = JSON.parse(m.llm.mock.calls[1]![2].messages[0].content);
    expect(entrada.feedback[0].sugestao_anterior).toBe("Prazo incorreto de dez dias");
    expect(
      m.query.mock.calls.some((c) => c[0].includes("insert into public.reunioes_insights(")),
    ).toBe(true);
  });
});

describe("conferência semântica antes da identificação de reserva", () => {
  const faq = {
    chunk_id: "fonte",
    fonte_id: "f",
    versao_id: "v",
    faq_id: "faq",
    nome: "Entrega",
    pergunta: oportunidade.pergunta,
    resposta: "De três a cinco dias úteis.",
    similaridade: 0.86,
  };
  function preparar() {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: true,
      },
      revisao: 1,
    });
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({
      motivo: "baixa_confianca",
      decisao: {
        tipo: "pergunta",
        utilizavel: false,
        confianca: 0.92,
        ambiguo: 0.01,
        multiplas: 0.01,
      },
    });
    m.faqs.mockResolvedValue([faq]);
    m.faqsLiterais.mockResolvedValue([faq]);
  }

  it("uma paráfrase confirmada publica a FAQ inteira sem identificar nem gerar pelo Luna", async () => {
    preparar();
    const fala = "Em quantos dias meu pedido chega?";
    m.recorte.mockResolvedValue({
      fala,
      contexto: [],
      cobertos: [],
      ancora: { id: "1", inicio_em: "2026-12-23T17:00:00Z", fim_em: "2026-12-23T17:00:01Z" },
    });
    m.semantica.mockResolvedValue({
      faq,
      tipo: "pergunta",
      motivo: "faq_semantica_confirmada",
      latenciaMs: 500,
    });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).not.toHaveBeenCalled();
    expect(m.semantica).toHaveBeenCalledExactlyOnceWith(
      expect.any(Object),
      expect.objectContaining({ fala, candidatas: [faq], trabalhoId: ids.trabalho }),
    );
    expect(m.embed).toHaveBeenCalledTimes(1);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][5]).toBe(faq.pergunta);
    expect(insert?.[1][6]).toBe(fala);
    expect(insert?.[1][10]).toBe("pronta");
    expect(insert?.[1][12]).toBe("faq_semantica_confirmada");
    expect(JSON.parse(insert?.[1][7]).resposta).toBe(faq.resposta);
    expect(JSON.parse(insert?.[1][11])).toMatchObject({ correspondencia_ms: expect.any(Number) });
    expect(JSON.parse(insert?.[1][11]).geracao_ms).toBeUndefined();
    expect(JSON.parse(insert?.[1][11]).deteccao_ms).toBeUndefined();
  });

  it("negação de outro assunto só libera a FAQ após a conferência do contexto", async () => {
    preparar();
    const contexto = [{ id: "0", nome: "Lead", texto: "Não preciso importar meus dados." }];
    m.recorte.mockResolvedValue({
      fala: oportunidade.citacao,
      contexto,
      cobertos: [],
      ancora: { id: "1", inicio_em: "2026-12-23T17:00:00Z", fim_em: "2026-12-23T17:00:01Z" },
    });
    m.semantica.mockResolvedValue({
      faq,
      tipo: "pergunta",
      motivo: "faq_semantica_confirmada",
      latenciaMs: 500,
    });
    await insightsReuniaoHandler.handle(evento);
    expect(m.semantica).toHaveBeenCalledWith(
      expect.any(Object),
      expect.objectContaining({ contexto }),
    );
    expect(m.llm).not.toHaveBeenCalled();
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][10]).toBe("pronta");
  });

  it("um veto semântico não pode ser sobrescrito pela FAQ literal depois da identificação", async () => {
    preparar();
    m.semantica.mockResolvedValue({ faq: null, motivo: "faq_condicao_incompativel" });
    await insightsReuniaoHandler.handle(evento);
    expect(m.semantica).toHaveBeenCalledTimes(1);
    expect(m.llm.mock.calls.map((c) => c[2].purpose)).toEqual(["reunioes_sugerir_resposta"]);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][10]).toBe("gerada");
    expect(insert?.[1][12]).toBe("faq_condicao_incompativel");
  });

  it("falha na conferência mantém o caminho de reserva completo", async () => {
    preparar();
    m.semantica.mockRejectedValue(new Error("Falha sintética de conferência"));
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][10]).toBe("gerada");
    expect(m.liberar).toHaveBeenCalledTimes(1);
  });

  it("observar mantém a identificação pelo Luna e não usa a conferência para decidir", async () => {
    preparar();
    m.estadoJev.mockResolvedValue("observando");
    await insightsReuniaoHandler.handle(evento);
    expect(m.semantica).not.toHaveBeenCalled();
    expect(m.llm.mock.calls[0]?.[2].purpose).toBe("reunioes_detectar_oportunidade");
  });

  it("a publicação atômica evita a mesma FAQ com a mesma pergunta já publicada por outra análise", async () => {
    preparar();
    m.semantica.mockResolvedValue({ faq, tipo: "pergunta", motivo: "faq_semantica_confirmada" });
    const normal = m.query.getMockImplementation()!;
    m.query.mockImplementation(async (sql: string, params: unknown[]) =>
      sql.includes("select i.pergunta,i.citacao,i.criada_em,")
        ? [
            {
              pergunta: faq.pergunta,
              citacao: oportunidade.citacao,
              faq_ids: [faq.faq_id],
              criada_em: new Date().toISOString(),
            },
          ]
        : normal(sql, params),
    );
    await insightsReuniaoHandler.handle(evento);
    expect(m.semantica).toHaveBeenCalledTimes(1);
    expect(m.llm).not.toHaveBeenCalled();
    expect(
      m.query.mock.calls.some((c) => c[0].includes("insert into public.reunioes_insights(")),
    ).toBe(false);
    expect(m.audit).not.toHaveBeenCalled();
  });
});

describe("latência sem perder autorização ou fundamento", () => {
  it("um cartão de suporte não regrava referências de plano herdadas com uma âncora nova", async () => {
    const fala = "Como funciona o suporte?";
    const referencia = { nome: "profissional", fonte_id: "f", versao_id: "v", trecho_id: "0" };
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: true,
      },
      revisao: 1,
    });
    m.lerRefs.mockResolvedValue([referencia]);
    m.referenciasDaFala.mockReturnValue([referencia]);
    m.recorte.mockResolvedValue({
      fala,
      contexto: [{ id: "0", nome: "Lead", texto: "Quero o Plano Profissional." }],
      cobertos: [],
      ancora: { id: "1", inicio_em: "2026-12-23T17:00:00Z", fim_em: "2026-12-23T17:00:01Z" },
    });
    m.llm
      .mockReset()
      .mockResolvedValueOnce({
        result: {
          text: JSON.stringify({
            oportunidades: [{ ...oportunidade, pergunta: fala, citacao: fala }],
          }),
        },
      })
      .mockResolvedValue({
        result: {
          text: JSON.stringify({
            resposta: "De segunda a sexta, das 8h às 18h.",
            fundamento: "Material de suporte",
            proxima_pergunta: "",
            fontes_ids: ["fonte"],
            sustentada: true,
          }),
        },
      });
    await insightsReuniaoHandler.handle(evento);
    expect(m.lerRefs).toHaveBeenCalledWith(
      expect.objectContaining({ ancora_id: "1" }),
      expect.any(Object),
    );
    expect(
      m.query.mock.calls.some((c) => c[0].includes("insert into public.reunioes_insights(")),
    ).toBe(true);
    expect(m.guardarRefs).not.toHaveBeenCalled();
  });

  it("o contador na publicação respeita o teto preenchido por outra análise durante a chamada cloud", async () => {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        limite_por_reuniao: 2,
      },
      revisao: 1,
    });
    const normal = m.query.getMockImplementation()!;
    m.query.mockImplementation(async (sql: string, params: unknown[]) =>
      sql.includes("select i.pergunta,i.citacao,i.criada_em,")
        ? [
            {
              pergunta: "Suporte?",
              citacao: "Suporte?",
              faq_ids: [],
              criada_em: new Date().toISOString(),
            },
            {
              pergunta: "Implantação?",
              citacao: "Implantação?",
              faq_ids: [],
              criada_em: new Date().toISOString(),
            },
          ]
        : normal(sql, params),
    );
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(2);
    const publicacao = m.query.mock.calls.find((c) =>
      c[0].includes("select i.pergunta,i.citacao,i.criada_em,"),
    );
    expect(publicacao?.[1]).toEqual(["org-a", ids.reuniao]);
    expect(
      m.query.mock.calls.some((c) => c[0].includes("insert into public.reunioes_insights(")),
    ).toBe(false);
    expect(m.audit).not.toHaveBeenCalled();
  });

  it("perguntas de preço sobre planos distintos não são colapsadas pela deduplicação final", async () => {
    const fala = "Quanto custa o Plano Profissional?";
    m.recorte.mockResolvedValue({
      fala,
      contexto: [],
      cobertos: [],
      ancora: { id: "1", inicio_em: "2026-12-23T17:00:00Z", fim_em: "2026-12-23T17:00:01Z" },
    });
    m.llm
      .mockReset()
      .mockResolvedValueOnce({
        result: {
          text: JSON.stringify({
            oportunidades: [{ ...oportunidade, pergunta: fala, citacao: fala }],
          }),
        },
      })
      .mockResolvedValue({
        result: {
          text: JSON.stringify({
            resposta: "O Plano Profissional custa R$ 299 por mês.",
            fundamento: "Tabela de planos",
            proxima_pergunta: "",
            fontes_ids: ["fonte"],
            sustentada: true,
          }),
        },
      });
    const normal = m.query.getMockImplementation()!;
    m.query.mockImplementation(async (sql: string, params: unknown[]) =>
      sql.includes("select i.pergunta,i.citacao,i.criada_em,")
        ? [
            {
              pergunta: "Quanto custa o Plano Empresa?",
              citacao: "Quanto custa o Plano Empresa?",
              faq_ids: [],
              criada_em: new Date().toISOString(),
            },
          ]
        : normal(sql, params),
    );
    await insightsReuniaoHandler.handle(evento);
    const insert = m.query.mock.calls.find((c) =>
      c[0].includes("insert into public.reunioes_insights("),
    );
    expect(insert?.[1][5]).toBe(fala);
    expect(insert?.[1][10]).toBe("gerada");
  });

  it("o snapshot é carregado no claim e a concessão sempre é liberada", async () => {
    await insightsReuniaoHandler.handle(evento);
    expect(m.tomar).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        organizationId: "org-a",
        reuniaoId: ids.reuniao,
        trabalhoId: ids.trabalho,
        trechoEsperado: "1",
        independente: false,
      }),
      expect.any(Function),
    );
    expect(m.recorte).toHaveBeenCalledExactlyOnceWith(
      expect.any(Object),
      expect.objectContaining({
        organizationId: "org-a",
        reuniaoId: ids.reuniao,
        participanteId: "lead",
        trechoId: "1",
      }),
    );
    expect(m.liberar).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: ids.trabalho, concessao: "concessao" }),
    );
  });

  it("claim ocupado adia sem chamar modelo nem liberar a concessão de outro trabalho", async () => {
    m.tomar.mockResolvedValue(null);
    const resultado = await insightsReuniaoHandler.handle(evento);
    expect(resultado.status).toBe("retry");
    expect(m.llm).not.toHaveBeenCalled();
    expect(m.embed).not.toHaveBeenCalled();
    expect(m.liberar).not.toHaveBeenCalled();
  });

  it("âncora removida ou redigida não gera resposta com o texto antigo", async () => {
    m.recorte.mockResolvedValue(null);
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).not.toHaveBeenCalled();
    expect(m.embed).not.toHaveBeenCalled();
    expect(m.query.mock.calls.some((c) => c[1]?.includes("ignorado"))).toBe(true);
    expect(m.liberar).toHaveBeenCalledTimes(1);
  });

  it("fila de sete segundos usa somente a pergunta ancorada, sem reler a janela móvel", async () => {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        automatico: true,
        fontes_ids: ["f"],
      },
      revisao: 1,
    });
    m.recorte.mockResolvedValue({
      fala: oportunidade.citacao,
      contexto: [{ id: "0", nome: "Lead", texto: "Quero conhecer o produto." }],
      cobertos: ["1"],
      ancora: {
        id: "1",
        inicio_em: "2026-12-23T17:00:00.000Z",
        fim_em: "2026-12-23T17:00:01.000Z",
      },
    });
    const normal = m.one.getMockImplementation()!;
    m.one.mockImplementation(async (sql: string) => {
      const row = await normal(sql);
      return sql.startsWith("select *")
        ? { ...row, modo: "automatico", criada_em: new Date(Date.now() - 7000).toISOString() }
        : row;
    });
    await insightsReuniaoHandler.handle(evento);
    const entrada = JSON.parse(m.llm.mock.calls[0]![2].messages[0].content);
    expect(entrada.fala).toBe(oportunidade.citacao);
    expect(entrada.contexto).toEqual([{ nome: "Lead", texto: "Quero conhecer o produto." }]);
    expect(
      m.query.mock.calls.some(
        (c) => c[0].includes("interval '15 seconds'") || c[0].includes("with ancora as"),
      ),
    ).toBe(false);
    const fim = m.query.mock.calls.find((c) => c[0].includes("with encerrado as"));
    expect(fim?.[1][9]).toEqual(["1"]);
  });

  it("a reserva unificada aguarda a evidência e usa apenas uma chamada de linguagem", async () => {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        respostas_prontas: false,
      },
      revisao: 1,
    });
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({ decisao: null, motivo: "baixa_confianca" });
    let liberar!: (valor: unknown) => void;
    m.embed.mockImplementation(
      () =>
        new Promise((resolve) => {
          liberar = resolve;
        }),
    );
    const andamento = insightsReuniaoHandler.handle(evento);
    try {
      await vi.waitFor(() => expect(m.embed).toHaveBeenCalledTimes(1));
      expect(m.llm).not.toHaveBeenCalled();
      expect(m.base).not.toHaveBeenCalled();
    } finally {
      liberar?.({ embedding: [0.1], model: "teste", promptTokens: 1 });
      await andamento;
    }
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.llm.mock.calls[0]?.[2].purpose).toBe("reunioes_sugerir_resposta");
  });

  it("análise manual recém-solicitada não paga agrupamento", async () => {
    const normal = m.one.getMockImplementation()!;
    m.one.mockImplementation(async (sql: string) => {
      const row = await normal(sql);
      return sql.startsWith("select *") ? { ...row, criada_em: new Date().toISOString() } : row;
    });
    expect((await insightsReuniaoHandler.handle(evento)).status).toBe("ok");
    expect(m.llm).toHaveBeenCalledTimes(2);
  });
  it("automática recém-criada disputa a vaga sem esperar agrupamento", async () => {
    const normal = m.one.getMockImplementation()!;
    const criada = Date.now() - 100;
    m.one.mockImplementation(async (sql: string) => {
      const row = await normal(sql);
      return sql.startsWith("select *")
        ? { ...row, modo: "automatico", criada_em: new Date(criada).toISOString() }
        : row;
    });
    m.tomar.mockResolvedValue(null);
    const r = await insightsReuniaoHandler.handle(evento);
    expect(r.status).toBe("retry");
    expect(m.tomar).toHaveBeenCalledOnce();
    expect(m.llm).not.toHaveBeenCalled();
  });
  it("depois de 700 ms já processa e une apenas os trechos realmente analisados", async () => {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        automatico: true,
        fontes_ids: ["f"],
      },
      revisao: 1,
    });
    const normal = m.one.getMockImplementation()!;
    m.one.mockImplementation(async (sql: string) => {
      const row = await normal(sql);
      return sql.startsWith("select *")
        ? { ...row, modo: "automatico", criada_em: new Date(Date.now() - 700).toISOString() }
        : row;
    });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(2);
    const fim = m.query.mock.calls.find((c) => c[0].includes("with encerrado as"));
    expect(fim?.[1][9]).toEqual(["1"]);
    expect(fim?.[0]).toContain("trecho_id=any($10::bigint[])");
    expect(fim?.[0]).toContain("$5 in ('concluido','ignorado')");
    expect(m.info).toHaveBeenCalledWith(
      "reunioes.insights_tempos",
      expect.objectContaining({
        estado: "concluido",
        fila_ms: expect.any(Number),
        deteccao_ms: expect.any(Number),
        geracao_ms: expect.any(Number),
      }),
    );
    expect(JSON.stringify(m.info.mock.calls)).not.toContain(oportunidade.citacao);
  });
  it("pesquisa autorizada começa mesmo enquanto o embedding ainda aguarda", async () => {
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        web: "aberta",
      },
      revisao: 1,
    });
    m.llm.mockReset().mockResolvedValue({
      result: {
        text: JSON.stringify({
          oportunidades: [
            { ...oportunidade, pesquisar_web: true, consulta_web: "prazo de entrega" },
          ],
        }),
      },
    });
    let liberar!: (r: unknown) => void;
    m.embed.mockImplementation(
      () =>
        new Promise((resolve) => {
          liberar = resolve;
        }),
    );
    m.search.mockResolvedValue([]);
    const trabalho = insightsReuniaoHandler.handle(evento);
    await vi.waitFor(() => expect(m.search).toHaveBeenCalledTimes(1));
    liberar({ embedding: [0.1], model: "teste", promptTokens: 1 });
    await trabalho;
  });
});

it("atingir três oportunidades não consome os pedidos seguintes da fala", async () => {
  m.config.mockResolvedValue({
    configuracao: {
      ...CONFIGURACAO_INSIGHTS,
      habilitado: true,
      automatico: true,
      fontes_ids: ["f"],
    },
    revisao: 1,
  });
  const normal = m.one.getMockImplementation()!;
  m.one.mockImplementation(async (sql: string) => {
    const row = await normal(sql);
    return sql.startsWith("select *") ? { ...row, modo: "automatico" } : row;
  });
  m.llm
    .mockReset()
    .mockResolvedValueOnce({
      result: {
        text: JSON.stringify({ oportunidades: [oportunidade, oportunidade, oportunidade] }),
      },
    })
    .mockResolvedValue({
      result: {
        text: JSON.stringify({
          resposta: "Três dias.",
          fundamento: "Política",
          proxima_pergunta: "Atende?",
          fontes_ids: ["fonte"],
          sustentada: true,
        }),
      },
    });
  await insightsReuniaoHandler.handle(evento);
  const fim = m.query.mock.calls.find((c) => c[0].includes("with encerrado as"));
  expect(fim?.[1][9]).toEqual([]);
});

describe("reserva unificada sem duplicar chamadas cloud", () => {
  function ativar(
    fala = oportunidade.citacao,
    contexto: Array<{ id: string; nome: string; texto: string }> = [],
  ) {
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({ decisao: null, motivo: "baixa_confianca" });
    m.recorte.mockResolvedValue({
      fala,
      contexto,
      cobertos: [],
      ancora: {
        id: "1",
        inicio_em: "2026-12-23T17:00:00Z",
        fim_em: "2026-12-23T17:00:01Z",
      },
    });
  }
  function insercoes() {
    return m.query.mock.calls.filter((c) => c[0].includes("insert into public.reunioes_insights("));
  }
  it("uma pergunta reescrita reaproveita a busca e uma única chamada para identificar e responder", async () => {
    const fala = "Em quanto tempo recebo o pedido?";
    ativar(fala);
    m.llm
      .mockReset()
      .mockResolvedValue(
        resultadoUnificado([{ ...oportunidade, citacao: fala, resposta: sugestao }]),
      );
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.embed).toHaveBeenCalledTimes(1);
    expect(m.base).toHaveBeenCalledTimes(1);
    expect(insercoes()).toHaveLength(1);
    expect(insercoes()[0]?.[1][9]).toBe("chamada-unificada");
    expect(JSON.parse(insercoes()[0]?.[1][11])).toMatchObject({
      analise_resposta_ms: expect.any(Number),
    });
    expect(JSON.parse(insercoes()[0]?.[1][11]).deteccao_ms).toBeUndefined();
    expect(JSON.parse(insercoes()[0]?.[1][11]).geracao_ms).toBeUndefined();
  });
  it("narração sem oportunidade não produz cartão nem segunda chamada", async () => {
    ativar("Estou abrindo a tela da conta agora.");
    m.llm.mockReset().mockResolvedValue(resultadoUnificado([]));
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(insercoes()).toHaveLength(0);
    expect(m.query.mock.calls.some((c) => c[1]?.includes("ignorado"))).toBe(true);
  });
  it("citação inventada no segundo item não cancela o primeiro cartão válido", async () => {
    ativar();
    m.llm.mockReset().mockResolvedValue(
      resultadoUnificado([
        { ...oportunidade, resposta: sugestao },
        {
          ...oportunidade,
          pergunta: "Como funciona o suporte?",
          citacao: "Uma fala que nunca ocorreu",
          resposta: { ...sugestao, fontes_ids: ["fonte-inventada"] },
        },
      ]),
    );
    await insightsReuniaoHandler.handle(evento);
    expect(insercoes()).toHaveLength(1);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.log).not.toHaveBeenCalledWith("reunioes.insights_analise_falhou", expect.anything());
  });
  it("fonte inventada numa citação válida continua vetada", async () => {
    ativar();
    m.llm
      .mockReset()
      .mockResolvedValue(
        resultadoUnificado([
          { ...oportunidade, resposta: { ...sugestao, fontes_ids: ["fonte-inventada"] } },
        ]),
      );
    await insightsReuniaoHandler.handle(evento);
    expect(insercoes()).toHaveLength(0);
    expect(m.liberar).toHaveBeenCalledTimes(1);
  });
  it("perder acesso durante a chamada unificada impede a publicação", async () => {
    ativar();
    const normal = m.one.getMockImplementation()!;
    m.llm.mockReset().mockImplementation(async () => {
      m.one.mockImplementation((sql: string) =>
        sql.includes("as ok") ? { ok: false } : normal(sql),
      );
      return resultadoUnificado();
    });
    await insightsReuniaoHandler.handle(evento);
    expect(insercoes()).toHaveLength(0);
    expect(m.query.mock.calls.some((c) => c[1]?.includes("cancelado"))).toBe(true);
  });
  it("alterar o acervo durante a elaboração continua impedindo publicação", async () => {
    ativar();
    m.travar.mockResolvedValue(false);
    await insightsReuniaoHandler.handle(evento);
    expect(insercoes()).toHaveLength(0);
    expect(m.query.mock.calls.some((c) => c[1]?.includes("acervo_alterado"))).toBe(true);
  });
  it("contexto completo longo conserva o fluxo separado sem truncar para habilitar a unificada", async () => {
    ativar(
      oportunidade.citacao,
      Array.from({ length: 16 }, (_, n) => ({
        id: String(n),
        nome: "Lead",
        texto: "Condições anteriores relevantes. ".repeat(100),
      })),
    );
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm.mock.calls.map((c) => c[2].purpose)).toEqual([
      "reunioes_detectar_oportunidade",
      "reunioes_sugerir_resposta",
    ]);
    expect(JSON.parse(insercoes()[0]?.[1][11]).analise_resposta_ms).toBeUndefined();
  });
  it("pesquisa web continua usando o fluxo que classifica antes de pesquisar", async () => {
    ativar();
    m.config.mockResolvedValue({
      configuracao: {
        ...CONFIGURACAO_INSIGHTS,
        habilitado: true,
        fontes_ids: ["f"],
        web: "aberta",
      },
      revisao: 1,
    });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm.mock.calls.map((c) => c[2].purpose)).toEqual([
      "reunioes_detectar_oportunidade",
      "reunioes_sugerir_resposta",
    ]);
  });
  it("múltiplas intenções indicadas pelo JEV conservam a publicação por oportunidade", async () => {
    ativar();
    m.jev.mockResolvedValue({
      motivo: "multiplas_oportunidades",
      decisao: { utilizavel: false, multiplas: 0.99 },
    });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm.mock.calls[0]?.[2].purpose).toBe("reunioes_detectar_oportunidade");
    expect(m.llm).toHaveBeenCalledTimes(2);
  });
  it("uma troca de plano corrige a referência antes do embedding e da elaboração", async () => {
    const fala = "Quanto custa o Plano Profissional?";
    ativar(fala, [{ id: "0", nome: "Lead", texto: "Quero o Plano Essencial." }]);
    const nova = { nome: "profissional", fonte_id: "f", versao_id: "v", trecho_id: "1" };
    m.lerRefs.mockResolvedValue([{ ...nova, nome: "essencial", trecho_id: "0" }]);
    m.referenciasDaFala.mockReturnValue([nova]);
    m.llm
      .mockReset()
      .mockResolvedValue(
        resultadoUnificado([
          { ...oportunidade, pergunta: fala, citacao: fala, resposta: sugestao },
        ]),
      );
    await insightsReuniaoHandler.handle(evento);
    const consulta = m.embed.mock.calls[0]?.[0];
    expect(consulta).toContain("profissional");
    expect(consulta).not.toContain("essencial");
    const entrada = JSON.parse(m.llm.mock.calls[0]?.[2].messages[0].content);
    expect(entrada.referencias).toEqual([nova]);
    expect(m.llm).toHaveBeenCalledTimes(1);
  });
  it("busca específica recupera um segundo assunto sem evidência no lote inicial", async () => {
    const segunda = {
      ...oportunidade,
      pergunta: "Como funciona a implantação?",
      citacao: "Como funciona a implantação?",
    };
    ativar(`${oportunidade.citacao} ${segunda.citacao}`);
    m.base
      .mockResolvedValueOnce({
        trechos: [{ chunk_id: "fonte", source_name: "Entrega", content: "Três dias." }],
      })
      .mockResolvedValue({
        trechos: [
          {
            chunk_id: "implantacao",
            source_name: "Implantação",
            content: "Implantação em um dia.",
          },
        ],
      });
    m.llm
      .mockReset()
      .mockResolvedValueOnce(
        resultadoUnificado([
          { ...oportunidade, resposta: sugestao },
          {
            ...segunda,
            resposta: { ...sugestao, resposta: "", fontes_ids: [], sustentada: false },
          },
        ]),
      )
      .mockResolvedValue({
        result: {
          text: JSON.stringify({
            ...sugestao,
            resposta: "A implantação leva um dia.",
            fontes_ids: ["implantacao"],
          }),
        },
        callId: "chamada-especifica",
      });
    await insightsReuniaoHandler.handle(evento);
    expect(insercoes()).toHaveLength(2);
    expect(m.llm).toHaveBeenCalledTimes(2);
    expect(m.embed).toHaveBeenCalledTimes(2);
    expect(insercoes()[1]?.[1][9]).toBe("chamada-especifica");
    expect(JSON.parse(insercoes()[1]?.[1][7]).fontes_ids).toEqual(["implantacao"]);
    const temposPrimeiro = JSON.parse(insercoes()[0]?.[1][11]);
    const temposSegundo = JSON.parse(insercoes()[1]?.[1][11]);
    expect(temposPrimeiro.analise_resposta_ms).toEqual(expect.any(Number));
    expect(temposSegundo.analise_resposta_ms).toEqual(expect.any(Number));
    expect(temposPrimeiro.geracao_ms).toBeUndefined();
    expect(temposSegundo.geracao_ms).toEqual(expect.any(Number));
  });
});
