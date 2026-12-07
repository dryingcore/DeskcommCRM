// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ one: vi.fn(), query: vi.fn(), ativo: vi.fn(), audit: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ queryOne: m.one, query: m.query }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
vi.mock("../livekit", () => ({ configuracaoLiveKit: vi.fn() }));
vi.mock("../service", () => ({
  exigirAtivo: m.ativo,
  ErroReuniao: class extends Error {
    constructor(_codigo: string, mensagem: string) {
      super(mensagem);
    }
  },
}));
vi.mock("./configuracao", () => ({ resolverStt: vi.fn() }));
vi.mock("./service", () => ({ manterTranscricoes: vi.fn() }));
import { atenderWorker } from "./worker";
const sessao = "dc966800-0000-4000-8000-000000000001",
  concessao = "dc966800-0000-4000-8000-000000000002";
const trabalho = {
  id: sessao,
  concessao,
  organization_id: "org-a",
  reuniao_id: "r-a",
  solicitante_id: "u-a",
  estado: "ativa",
  criada_em: new Date(Date.now() - 10000).toISOString(),
  parada_em: null,
};
beforeEach(() => {
  vi.resetAllMocks();
  m.query.mockResolvedValue([]);
});
describe("Canal de controle da transcrição", () => {
  it("concessão ausente ou vencida recusa resultado e pulso", async () => {
    m.one.mockResolvedValue(null);
    await expect(atenderWorker({ acao: "pulso", sessao_id: sessao, concessao })).rejects.toThrow(
      "A concessão desta transcrição terminou.",
    );
    expect(m.query).not.toHaveBeenCalled();
  });
  it("participante revogado não grava fala", async () => {
    m.one.mockResolvedValue(trabalho);
    m.query.mockResolvedValue([]);
    await atenderWorker({
      acao: "trecho",
      sessao_id: sessao,
      concessao,
      fluxo_id: sessao,
      participante_id: sessao,
      texto: "não pode voltar",
      inicio_em: new Date(Date.now() - 2000).toISOString(),
      fim_em: new Date().toISOString(),
      final: true,
    });
    expect(m.query.mock.calls.some(([sql]) => String(sql).includes("insert into"))).toBe(false);
  });
  it("empresa desativada encerra autorização antes de renovar concessão", async () => {
    m.one.mockResolvedValue(trabalho);
    m.ativo.mockRejectedValue(new Error("desativada"));
    m.query.mockResolvedValue([{ id: sessao }]);
    expect(await atenderWorker({ acao: "pulso", sessao_id: sessao, concessao })).toEqual({
      continuar: false,
      participantes: [],
    });
    expect(m.query.mock.calls.some(([sql]) => String(sql).includes("set estado='ativa'"))).toBe(
      false,
    );
    expect(m.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-a",
        action: "reunioes.transcricao_finalizada",
      }),
    );
  });
});
