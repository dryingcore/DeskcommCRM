// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  acesso: vi.fn(),
  query: vi.fn(),
  one: vi.fn(),
  transcricao: vi.fn(),
  audit: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ queryOne: m.one }));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
vi.mock("./insights/service", () => ({ acessoInsights: m.acesso }));
vi.mock("./insights/contato", () => ({
  transacaoContato: async (_org: string, _sala: string, fn: (db: unknown) => unknown) =>
    fn({ query: m.query }),
}));
vi.mock("./transcricao/service", () => ({ controlarTranscricao: m.transcricao }));
vi.mock("./service", async () => ({ ...(await import("./acesso-modulo")) }));
import { iniciarApoio } from "./apoio";
const acesso = {
  orgId: "org",
  reuniaoId: "r",
  usuarioId: "u",
  participanteId: null,
  administra: true,
};
beforeEach(() => {
  vi.clearAllMocks();
  m.acesso.mockResolvedValue({});
  m.query.mockResolvedValue({ rows: [{ reuniao_id: "r" }] });
  m.one.mockResolvedValue({ transcricao_habilitada: true });
  m.transcricao.mockResolvedValue({});
});
describe("apoio automático na entrada", () => {
  it("prepara os convidados e solicita a primeira transcrição sem depender de abrir painéis", async () => {
    await iniciarApoio(acesso);
    expect(m.acesso).toHaveBeenCalledWith(acesso, true, true);
    expect(JSON.parse(m.query.mock.calls[0]![1][2])).toMatchObject({
      habilitado: true,
      automatico: true,
      acompanhamento: "convidados",
      participantes_ids: [],
    });
    expect(m.query.mock.calls[0]![0]).toContain(
      "on conflict(organization_id,reuniao_id) do nothing",
    );
    expect(m.query.mock.calls[0]![1].slice(0, 2)).toEqual(["org", "r"]);
    expect(m.transcricao).toHaveBeenCalledWith(acesso, "iniciar", { somentePrimeiraVez: true });
    expect(m.audit).toHaveBeenCalledOnce();
  });
  it("não reescreve configurações existentes nem registra uma ativação inexistente", async () => {
    m.query.mockResolvedValue({ rows: [] });
    await iniciarApoio(acesso);
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("preserva a desativação da empresa", async () => {
    m.one.mockResolvedValue({ transcricao_habilitada: false });
    await expect(iniciarApoio(acesso)).resolves.toEqual({ transcricao: "desativada" });
    expect(m.transcricao).not.toHaveBeenCalled();
  });
  it("não permite que convidado ou membro sem gestão inicie o apoio", async () => {
    m.acesso.mockRejectedValue(new Error("forbidden"));
    await expect(iniciarApoio({ ...acesso, usuarioId: null })).rejects.toThrow("forbidden");
    expect(m.query).not.toHaveBeenCalled();
    expect(m.transcricao).not.toHaveBeenCalled();
  });
});
