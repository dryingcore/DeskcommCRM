// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EventRow } from "@/lib/event-log/dispatcher";

const m = vi.hoisted(() => ({
  one: vi.fn(),
  query: vi.fn(),
  tomar: vi.fn(),
  liberar: vi.fn(),
  llm: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ queryOne: m.one, query: m.query }));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn() } }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));
vi.mock("@/lib/agent-engine/edge/llm/run-model-call", () => ({
  runModelCall: m.llm,
  llmEdgeConfigFromEnv: vi.fn(),
}));
vi.mock("@/lib/ai/knowledge/busca", () => ({ buscarConhecimento: vi.fn() }));
vi.mock("@/lib/ai/embed", () => ({ embedText: vi.fn() }));
vi.mock("@/lib/ai/embeddings/chave", () => ({
  resolverChaveDeEmbedding: vi.fn(),
  modeloDeEmbedding: vi.fn(),
}));
vi.mock("@/lib/ai/decisao/reunioes", () => ({
  classificarReuniao: vi.fn(),
  estadoClassificacaoReuniao: vi.fn(),
  registrarConcordanciaReuniao: vi.fn(),
}));
vi.mock("./configuracao", () => ({ lerConfiguracao: vi.fn() }));
vi.mock("../acesso-modulo", () => ({ exigirAtivo: vi.fn() }));
vi.mock("./pesquisa", () => ({ pesquisar: vi.fn() }));
vi.mock("./documentos", () => ({ indexarDocumento: vi.fn() }));
vi.mock("./acervo", () => ({ lerAcervoInsights: vi.fn(), travarAcervoInsights: vi.fn() }));
vi.mock("./concorrencia", () => ({
  tomarTrabalhoInsights: m.tomar,
  liberarConcessaoInsights: m.liberar,
}));
vi.mock("./correspondencia-semantica", () => ({
  selecionarFaqSemantica: vi.fn(),
  avaliarContextoDaFaq: vi.fn(),
  perguntaIndependenteParaFila: vi.fn(),
}));
vi.mock("./contato", () => ({ transacaoContato: vi.fn() }));
import { insightsReuniaoHandler } from "./processador";

const agora = Date.parse("2026-12-23T18:00:00Z");
const sala = "00000000-0000-4000-8000-000000000001";
const trabalho = "00000000-0000-4000-8000-000000000002";
const evento: EventRow = {
  id: "evento",
  organization_id: "org",
  entity_kind: "reunioes",
  entity_id: sala,
  event_type: "reunioes.insight_solicitado",
  payload: { trabalho_id: trabalho },
  metadata: {},
  attempts: 0,
  consumed_by: [],
};
const registro = () => ({
  id: trabalho,
  organization_id: "org",
  reuniao_id: sala,
  participante_id: "lead",
  usuario_id: "vendedor",
  revisao: 1,
  modo: "automatico",
  estado: "aguardando",
  trecho_id: "42",
  texto: null,
  criada_em: new Date(agora).toISOString(),
  prazo_em: new Date(agora + 90000).toISOString(),
});
beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(agora);
  m.one.mockImplementation(async () => registro());
  m.tomar.mockResolvedValue(null);
});
afterEach(() => vi.restoreAllMocks());

describe("entrada imediata de âncoras finais na fila de insights", () => {
  it.each([0, 100, 649, 650])(
    "tenta claim com %i ms de idade; só a quota ocupada determina retry",
    async (idade) => {
      m.one.mockResolvedValue({ ...registro(), criada_em: new Date(agora - idade).toISOString() });
      const resultado = await insightsReuniaoHandler.handle(evento);
      expect(m.tomar).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          organizationId: "org",
          reuniaoId: sala,
          trabalhoId: trabalho,
          independente: false,
          trechoEsperado: "42",
        }),
        expect.any(Function),
      );
      expect(resultado).toMatchObject({
        status: "retry",
        retry_at: new Date(agora + 500).toISOString(),
      });
      expect(m.llm).not.toHaveBeenCalled();
      expect(m.query).not.toHaveBeenCalled();
    },
  );

  it("mantém o mesmo tratamento imediato para pedido manual", async () => {
    m.one.mockResolvedValue({ ...registro(), modo: "manual" });
    expect((await insightsReuniaoHandler.handle(evento)).status).toBe("retry");
    expect(m.tomar).toHaveBeenCalledOnce();
  });

  it("trabalho cancelado não disputa vaga nem chama modelo", async () => {
    m.one.mockResolvedValue({ ...registro(), estado: "cancelado" });
    expect((await insightsReuniaoHandler.handle(evento)).status).toBe("skipped");
    expect(m.tomar).not.toHaveBeenCalled();
    expect(m.llm).not.toHaveBeenCalled();
  });

  it("trabalho vencido mantém fencing e não disputa vaga", async () => {
    m.one.mockResolvedValue({ ...registro(), prazo_em: new Date(agora - 1).toISOString() });
    expect((await insightsReuniaoHandler.handle(evento)).status).toBe("ok");
    expect(m.tomar).not.toHaveBeenCalled();
    expect(m.query).toHaveBeenCalledWith(expect.stringContaining("prazo_esgotado"), [
      "org",
      sala,
      trabalho,
    ]);
  });

  it("espera excessiva continua visível como falha, sem gastar uma chamada cloud", async () => {
    m.one.mockResolvedValue({ ...registro(), criada_em: new Date(agora - 20001).toISOString() });
    expect((await insightsReuniaoHandler.handle(evento)).status).toBe("ok");
    expect(m.tomar).not.toHaveBeenCalled();
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("estado='falhou',erro='prazo_esgotado'"),
      ["org", sala, trabalho],
    );
  });
});
