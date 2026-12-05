// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  tx: vi.fn(),
  release: vi.fn(),
  createRoom: vi.fn(),
  deleteRoom: vi.fn(),
  audit: vi.fn(),
  ligado: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ query: mocks.query, queryOne: mocks.queryOne }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ connect: async () => ({ query: mocks.tx, release: mocks.release }) }),
}));
vi.mock("@/lib/audit", () => ({ audit: mocks.audit }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: mocks.ligado }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("./livekit", () => ({
  configuracaoLiveKit: async () => ({ url: "ws://localhost:7880" }),
  servidorPronto: () => true,
  clienteLiveKit: () => ({ createRoom: mocks.createRoom, deleteRoom: mocks.deleteRoom }),
  tokenDaSala: async () => "token",
}));
import { entrar, encerrar, interagir, acessoPorConvite } from "./service";
const acesso = {
  orgId: "org-a",
  reuniaoId: "r-a",
  usuarioId: "user-a",
  participanteId: "p-a",
  administra: false,
};
const r = {
  id: "r-a",
  organization_id: "org-a",
  criador_id: "user-a",
  sala: "sala-a",
  estado: "aberta",
};
beforeEach(() => {
  vi.clearAllMocks();
  mocks.ligado.mockResolvedValue(true);
  mocks.query.mockImplementation(async (sql: string) =>
    sql.includes("returning sala_sid") ? [{ sala_sid: "RM_a" }] : [],
  );
  mocks.queryOne.mockImplementation(async (sql: string) =>
    sql.includes("organizations")
      ? { status: "active" }
      : sql.includes("config")
        ? { habilitado: true }
        : r,
  );
  mocks.tx.mockImplementation(async (sql: string) => ({
    rows: sql.includes("for update")
      ? [r]
      : sql.includes("count(*)")
        ? [{ total: "1" }]
        : sql.startsWith("select saiu_em")
          ? [{ saiu_em: null }]
          : [],
    rowCount: 1,
  }));
  mocks.createRoom.mockResolvedValue({ sid: "RM_a" });
  mocks.deleteRoom.mockResolvedValue(undefined);
});
describe("autorização e transação da reunião", () => {
  it("convidado aguarda o organizador antes de pedir mídia", async () => {
    mocks.tx.mockImplementation(async (sql: string) => ({
      rows: sql.includes("for update") ? [{ ...r, estado: "planejada" }] : [],
    }));
    await expect(
      entrar({ ...acesso, usuarioId: null, participanteId: null }, "Convidado"),
    ).rejects.toMatchObject({ status: 409 });
    expect(mocks.createRoom).not.toHaveBeenCalled();
    expect(mocks.tx).toHaveBeenCalledWith("rollback");
    expect(mocks.release).toHaveBeenCalled();
  });
  it("sala encerrada não é reaberta e nunca emite credencial", async () => {
    mocks.tx.mockImplementation(async (sql: string) => ({
      rows: sql.includes("for update") ? [{ ...r, estado: "encerrando" }] : [],
    }));
    await expect(entrar(acesso, "Pessoa")).rejects.toMatchObject({ status: 409 });
    expect(mocks.createRoom).not.toHaveBeenCalled();
  });
  it("mantém o lock até a criação e o token; erro no servidor não confirma a entrada", async () => {
    mocks.createRoom.mockRejectedValue(new Error("offline"));
    await expect(entrar(acesso, "Pessoa")).rejects.toThrow("offline");
    expect(mocks.tx).toHaveBeenCalledWith(expect.stringContaining("for update"), ["org-a", "r-a"]);
    expect(mocks.tx).toHaveBeenLastCalledWith("rollback");
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("participante comum não encerra a reunião de outra pessoa", async () => {
    await expect(encerrar({ ...acesso, usuarioId: "outro" })).rejects.toMatchObject({
      status: 403,
    });
    expect(mocks.deleteRoom).not.toHaveBeenCalled();
  });
  it("falha de encerramento deixa estado durável para a próxima tentativa", async () => {
    mocks.deleteRoom.mockRejectedValue(new Error("offline"));
    await expect(encerrar(acesso)).rejects.toMatchObject({ status: 503 });
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("estado='encerrando'"), [
      "org-a",
      "r-a",
    ]);
    expect(mocks.query).not.toHaveBeenCalledWith(
      expect.stringContaining("set estado='encerrada'"),
      expect.anything(),
    );
  });
  it("encerra a mídia aberta por uma entrada concorrente à leitura de reunião planejada", async () => {
    mocks.queryOne.mockResolvedValue({ ...r, estado: "planejada", sala_sid: null });
    await encerrar(acesso);
    expect(mocks.deleteRoom).toHaveBeenCalledWith("sala-a");
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set estado='encerrada'"), [
      "org-a",
      "r-a",
    ]);
  });
  it("encerra uma reunião que nunca teve sala sem depender do servidor de mídia", async () => {
    mocks.query.mockImplementation(async (sql: string) =>
      sql.includes("returning sala_sid") ? [{ sala_sid: null }] : [],
    );
    await encerrar(acesso);
    expect(mocks.deleteRoom).not.toHaveBeenCalled();
    expect(mocks.query).toHaveBeenCalledWith(expect.stringContaining("set estado='encerrada'"), [
      "org-a",
      "r-a",
    ]);
  });
  it("não repete a operação remota quando outra solicitação já concluiu o encerramento", async () => {
    mocks.query.mockResolvedValue([]);
    await encerrar(acesso);
    expect(mocks.deleteRoom).not.toHaveBeenCalled();
    expect(mocks.audit).not.toHaveBeenCalled();
  });
  it("quem saiu não envia chat nem levanta a mão", async () => {
    mocks.tx.mockImplementation(async (sql: string) => ({
      rows: sql.includes("for update")
        ? [r]
        : sql.startsWith("select saiu_em")
          ? [{ saiu_em: new Date() }]
          : [],
    }));
    await expect(interagir(acesso, "mensagem", { texto: "Olá", chave: "x" })).rejects.toMatchObject(
      { status: 403 },
    );
    expect(mocks.tx).not.toHaveBeenCalledWith(
      expect.stringContaining("insert into public.reunioes_mensagens"),
      expect.anything(),
    );
  });
  it("convite resolve organização pelo hash e nega empresa suspensa", async () => {
    mocks.queryOne.mockImplementation(async (sql: string) =>
      sql.includes("organizations")
        ? { status: "suspended" }
        : sql.includes("convites")
          ? { orgId: "org-a", reuniaoId: "r-a" }
          : { habilitado: true },
    );
    await expect(acessoPorConvite("segredo")).rejects.toMatchObject({ status: 403 });
    expect(mocks.queryOne).toHaveBeenCalledWith(expect.stringContaining("c.segredo_hash=$1"), [
      expect.not.stringContaining("segredo"),
    ]);
  });
});
