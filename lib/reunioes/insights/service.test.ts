// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  query: vi.fn(),
  queryOne: vi.fn(),
  ativo: vi.fn(),
  obter: vi.fn(),
  audit: vi.fn(),
  tx: vi.fn(),
  release: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ query: m.query, queryOne: m.queryOne }));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ connect: async () => ({ query: m.tx, release: m.release }) }),
}));
vi.mock("../service", () => ({
  exigirAtivo: m.ativo,
  obter: m.obter,
  podeEncerrar: (r: { criador_id: string }, a: { usuarioId: string; administra: boolean }) =>
    a.administra || r.criador_id === a.usuarioId,
  ErroReuniao: class extends Error {
    constructor(
      public codigo: string,
      msg: string,
      public status: number,
    ) {
      super(msg);
    }
  },
}));
vi.mock("./contato", () => ({
  bloquearContatoReuniao: async () => {},
  transacaoContato: async (_org: string, _sala: string, fn: (db: unknown) => Promise<unknown>) =>
    fn({
      query: async (sql: string, params: unknown[]) => ({
        rows: (await m.query(sql, params)) ?? [],
      }),
    }),
}));
import { acessoInsights, configurarInsights, solicitarInsight } from "./service";
import { CONFIGURACAO_INSIGHTS } from "./contratos";
const acesso = {
  orgId: "org-a",
  reuniaoId: "sala-a",
  usuarioId: "vendedor",
  participanteId: null,
  administra: false,
};
beforeEach(() => {
  vi.clearAllMocks();
  m.ativo.mockResolvedValue(undefined);
  m.obter.mockResolvedValue({ criador_id: "vendedor", estado: "aberta" });
  m.queryOne.mockImplementation(async (sql: string) =>
    sql.includes("as autorizado") ? { autorizado: true } : null,
  );
  m.tx.mockImplementation(async (sql: string) => ({
    rows: sql.includes("select revisao") ? [{ revisao: 0 }] : [],
    rowCount: 0,
  }));
});
describe("acesso privado aos insights", () => {
  it("convidado não consulta o recurso mesmo conhecendo o ID", async () => {
    await expect(acessoInsights({ ...acesso, usuarioId: null })).rejects.toMatchObject({
      status: 403,
    });
    expect(m.queryOne).not.toHaveBeenCalled();
  });
  it("um membro da empresa sem participação não lê outra reunião", async () => {
    m.queryOne.mockResolvedValue({ autorizado: false });
    await expect(acessoInsights(acesso)).rejects.toMatchObject({ status: 403 });
    expect(m.queryOne.mock.calls[0]?.[1]).toContain("org-a");
  });
  it("participante não organizador não altera a configuração", async () => {
    m.obter.mockResolvedValue({ criador_id: "outra-pessoa", estado: "aberta" });
    await expect(configurarInsights(acesso, 0, CONFIGURACAO_INSIGHTS)).rejects.toMatchObject({
      status: 403,
    });
    expect(m.tx).not.toHaveBeenCalled();
  });
  it("não altera configuração a partir de uma aba desatualizada", async () => {
    await expect(configurarInsights(acesso, 2, CONFIGURACAO_INSIGHTS)).rejects.toMatchObject({
      status: 409,
    });
    expect(m.tx).toHaveBeenCalledWith("rollback");
    expect(m.audit).not.toHaveBeenCalled();
  });
  it("não enfileira antes de persistir a configuração inicial", async () => {
    await expect(solicitarInsight(acesso, "12", "chave")).rejects.toMatchObject({ status: 409 });
    expect(m.query).not.toHaveBeenCalled();
  });
  it("não analisa nem cobra por trecho enquanto os insights estão desligados", async () => {
    m.queryOne.mockImplementation(async (sql: string) =>
      sql.includes("as autorizado")
        ? { autorizado: true }
        : {
            configuracao: { habilitado: false, automatico: false },
            revisao: 1,
            usuario_id: "vendedor",
          },
    );
    await expect(solicitarInsight(acesso, "12", "chave")).rejects.toMatchObject({ status: 409 });
    expect(m.query).not.toHaveBeenCalled();
  });
  it("encerrou a reunião: novas análises são recusadas", async () => {
    m.obter.mockResolvedValue({ criador_id: "vendedor", estado: "encerrada" });
    await expect(solicitarInsight(acesso, "12", "chave")).rejects.toMatchObject({ status: 409 });
  });
});
