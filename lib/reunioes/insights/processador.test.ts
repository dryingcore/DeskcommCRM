// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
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
  lerReferenciasAssunto: async () => [],
  referenciasDaFala: () => [],
  guardarReferenciasAssunto: async () => {},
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
beforeEach(() => {
  vi.clearAllMocks();
  m.llm.mockReset();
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
  m.llm
    .mockResolvedValueOnce({
      result: { text: JSON.stringify({ oportunidades: [oportunidade] }) },
      callId: null,
    })
    .mockResolvedValue({
      result: {
        text: JSON.stringify({
          resposta: "O prazo é de três dias.",
          fundamento: "Política de entrega",
          proxima_pergunta: "Atende à sua necessidade?",
          fontes_ids: ["fonte"],
          sustentada: true,
        }),
      },
      callId: null,
    });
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
  it("JEV claro e FAQ vigente publicam sem nenhuma chamada à LLM", async () => {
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
    m.faqs.mockResolvedValue([
      {
        chunk_id: "fonte",
        fonte_id: "f",
        versao_id: "v",
        faq_id: "faq",
        nome: "Entrega",
        pergunta: oportunidade.citacao,
        resposta: "De três a cinco dias úteis.",
        similaridade: 0.99,
      },
    ]);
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
    m.config.mockResolvedValue({ configuracao: { ...CONFIGURACAO_INSIGHTS, habilitado: true, fontes_ids: ["f"], respostas_prontas: true }, revisao: 1 });
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({ motivo: "baixa_confianca", decisao: { tipo: "pergunta", utilizavel: false, confianca: 0.92, ambiguo: 0.01, multiplas: 0.01 } });
    m.llm.mockReset().mockResolvedValue({ result: { text: JSON.stringify({ oportunidades: [{ ...oportunidade, pergunta: "Como funciona o suporte?", citacao: fala }] }) } });
    m.faqsLiterais.mockResolvedValue([{ chunk_id: "fonte", fonte_id: "f", versao_id: "v", faq_id: "faq", nome: "Suporte", pergunta: "Como funciona o suporte?", resposta: "De segunda a sexta, das 8h às 18h.", similaridade: 0 }]);
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(1);
    expect(m.llm.mock.calls[0]?.[2].purpose).toBe("reunioes_detectar_oportunidade");
    expect(m.embed).toHaveBeenCalledTimes(1);
    const insert = m.query.mock.calls.find((c) => c[0].includes("insert into public.reunioes_insights("));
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
  it("JEV indisponível mantém o classificador e a geração de reserva", async () => {
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({ decisao: null, motivo: "provedor_indisponivel" });
    await insightsReuniaoHandler.handle(evento);
    expect(m.llm).toHaveBeenCalledTimes(2);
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

describe("latência sem perder autorização ou fundamento", () => {
  it("análise manual recém-solicitada não paga agrupamento", async () => {
    const normal = m.one.getMockImplementation()!;
    m.one.mockImplementation(async (sql: string) => {
      const row = await normal(sql);
      return sql.startsWith("select *") ? { ...row, criada_em: new Date().toISOString() } : row;
    });
    expect((await insightsReuniaoHandler.handle(evento)).status).toBe("ok");
    expect(m.llm).toHaveBeenCalledTimes(2);
  });
  it("automática aguarda só a janela de 650 ms", async () => {
    const normal = m.one.getMockImplementation()!;
    const criada = Date.now() - 100;
    m.one.mockImplementation(async (sql: string) => {
      const row = await normal(sql);
      return sql.startsWith("select *")
        ? { ...row, modo: "automatico", criada_em: new Date(criada).toISOString() }
        : row;
    });
    const r = await insightsReuniaoHandler.handle(evento);
    expect(r.status).toBe("retry");
    expect(new Date(r.retry_at!).getTime()).toBe(criada + 650);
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


// Bancada isolada: expectativa do código atual e de uma hipótese aplicada só no CI.
// Não mede provedor, segmentação real nem latência; usa o handler real com dependências simuladas.
describe("estudo: contexto e recorte da fala", () => {
  const prototipo = process.env.ESTUDO_CONTEXTO === "prototipo";
  const cenarios = [
    { nome: "FAQ completa, histórico sem negação", fala: "Como funciona o suporte?", contexto: "Quero conhecer a empresa.", prontaAtual: true, prontaPrototipo: true },
    { nome: "FAQ completa, negação de outro assunto", fala: "Como funciona o suporte?", contexto: "O sistema funciona sem internet?", prontaAtual: false, prontaPrototipo: true },
    { nome: "FAQ completa, correção de outro assunto", fala: "Como funciona o suporte?", contexto: "Corrigindo, são cinco usuários.", prontaAtual: false, prontaPrototipo: true },
    { nome: "FAQ com pergunta gramaticalmente equivalente", fala: "Como que funciona o suporte de vocês?", contexto: "Não preciso importar os dados.", prontaAtual: false, prontaPrototipo: true },
    { nome: "Qualificador 24 horas deve continuar gerando", fala: "Como funciona o suporte 24 horas?", contexto: "O sistema funciona sem internet?", prontaAtual: false, prontaPrototipo: false },
    { nome: "Negação atual deve continuar protegida", fala: "Não quero suporte por telefone.", contexto: "Quero conhecer a empresa.", prontaAtual: false, prontaPrototipo: false },
    { nome: "Três perguntas agrupadas continuam sem cópia literal", fala: "Quanto custa o plano? Como funciona o suporte? E a implantação?", contexto: "Não preciso importar os dados.", prontaAtual: false, prontaPrototipo: false },
    { nome: "Referência dependente não é pergunta autônoma", fala: "Como funciona o suporte desse plano?", contexto: "Não quero o plano anterior.", prontaAtual: false, prontaPrototipo: false },
    { nome: "FAQ com feedback incorreto continua bloqueada", fala: "Como funciona o suporte?", contexto: "Não preciso importar os dados.", bloqueada: true, prontaAtual: false, prontaPrototipo: false },
    { nome: "FAQ conflitante continua bloqueada", fala: "Como funciona o suporte?", contexto: "Não preciso importar os dados.", conflito: true, prontaAtual: false, prontaPrototipo: false },
  ];
  it.each(cenarios)("$nome", async (c) => {
    const one = m.one.getMockImplementation()!;
    m.one.mockImplementation(async (sql: string) => {
      const r=await one(sql);
      return sql.startsWith("select *") ? { ...r, texto: c.fala } : r;
    });
    const query = m.query.getMockImplementation()!;
    m.query.mockImplementation(async (sql: string, params: unknown[]) => {
      if(sql.includes("with ancora as")) return [{ id: "0", nome: "Lead fictício", texto: c.contexto }];
      if(c.bloqueada && sql.includes("select distinct fonte")) return [{ faq_id: "faq" }];
      return query(sql,params);
    });
    m.config.mockResolvedValue({ configuracao: { ...CONFIGURACAO_INSIGHTS, habilitado: true, fontes_ids: ["f"], respostas_prontas: true }, revisao: 1 });
    m.estadoJev.mockResolvedValue("decidindo");
    m.jev.mockResolvedValue({ motivo: "baixa_confianca", decisao: { tipo: "pergunta", utilizavel: false, confianca: 0.92, ambiguo: 0.01, multiplas: 0.01 } });
    const faq={ chunk_id: "fonte", fonte_id: "f", versao_id: "v", faq_id: "faq", nome: "Suporte", pergunta: "Como funciona o suporte?", resposta: "De segunda a sexta, das 8h às 18h.", similaridade: 0 };
    m.faqsLiterais.mockResolvedValue(c.conflito ? [faq,{...faq,faq_id:"outra",resposta:"Uma condição diferente"}] : [faq]);
    m.llm.mockReset().mockResolvedValueOnce({ result: { text: JSON.stringify({ oportunidades: [{ ...oportunidade, pergunta: "Como funciona o suporte?", citacao: c.fala }] }) } }).mockResolvedValue({ result: { text: JSON.stringify({ resposta:"Resposta elaborada para a pergunta específica.",fundamento:"Material",proxima_pergunta:"",fontes_ids:["fonte"],sustentada:true }) } });
    await insightsReuniaoHandler.handle(evento);
    const insert=m.query.mock.calls.find((chamada)=>chamada[0].includes("insert into public.reunioes_insights("));
    const pronta=prototipo ? c.prontaPrototipo : c.prontaAtual;
    expect(insert?.[1][10]).toBe(pronta ? "pronta" : "gerada");
    expect(m.llm).toHaveBeenCalledTimes(pronta ? 1 : 2);
  });
});
