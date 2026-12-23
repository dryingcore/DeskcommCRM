// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ tx: vi.fn(), query: vi.fn(), release: vi.fn() }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ connect: async () => ({ query: m.tx, release: m.release }) }),
}));
vi.mock("@/lib/db", () => ({ query: m.query }));
import { liberarConcessaoInsights, tomarTrabalhoInsights } from "./concorrencia";

const pedido = {
  organizationId: "org",
  reuniaoId: "sala",
  trabalhoId: "trabalho",
  independente: true,
  trechoEsperado: "42",
};
beforeEach(() => {
  vi.clearAllMocks();
  m.tx.mockResolvedValue({ rows: [], rowCount: 0 });
});
describe("concessões distribuídas de insights", () => {
  it("devolve o snapshot do UPDATE, não o registro lido antes do claim", async () => {
    const atual = { id: "trabalho", trecho_id: "43", concessao: "nova", independente: false };
    m.tx.mockImplementation(async (sql: string) => ({
      rows: sql.includes("returning j.*") ? [atual] : [],
    }));
    expect(await tomarTrabalhoInsights(pedido)).toEqual(atual);
    const claim = m.tx.mock.calls.find(([sql]) => String(sql).includes("returning j.*"));
    expect(claim?.[0]).toContain(
      "independente=coalesce(($5::boolean and trecho_id=$6::bigint),false)",
    );
    expect(claim?.[1]).toEqual(["org", "sala", "trabalho", expect.any(String), true, "42"]);
    expect(m.release).toHaveBeenCalledOnce();
  });
  it("vaga ocupada não inicia processamento e encerra a transação", async () => {
    expect(await tomarTrabalhoInsights(pedido)).toBeNull();
    expect(m.tx).toHaveBeenLastCalledWith("commit");
    expect(m.release).toHaveBeenCalledOnce();
  });
  it("prepara recorte da âncora fresca ainda na transação e usa essa prova de independência", async () => {
    const fresh = { id: "trabalho", trecho_id: "43" };
    const snapshot = { fala: "Como funciona o suporte?" };
    m.tx.mockImplementation(async (sql: string) => ({
      rows: sql.startsWith("select *") || sql.includes("returning j.*") ? [fresh] : [],
    }));
    const preparar = vi.fn(async (_db: unknown, atual: typeof fresh) => {
      expect(atual.trecho_id).toBe("43");
      expect(m.tx.mock.calls.some(([sql]) => sql === "commit")).toBe(false);
      return { snapshot, independente: true };
    });
    const tomado = await tomarTrabalhoInsights(pedido, preparar);
    expect(tomado?.snapshot).toEqual(snapshot);
    expect(preparar).toHaveBeenCalledOnce();
    const claim = m.tx.mock.calls.find(([sql]) => String(sql).includes("returning j.*"));
    expect(claim?.[1]?.[5]).toBe("43");
    expect(m.release).toHaveBeenCalledOnce();
  });
  it("não prepara snapshot quando outro consumidor já concluiu o pedido", async () => {
    const preparar = vi.fn();
    expect(await tomarTrabalhoInsights(pedido, preparar)).toBeNull();
    expect(preparar).not.toHaveBeenCalled();
    expect(m.tx).toHaveBeenLastCalledWith("commit");
  });
  it("lock ocupado é adiamento e devolve conexão", async () => {
    m.tx.mockImplementation(async (sql: string) => {
      if (sql.includes("for update")) throw Object.assign(new Error("ocupado"), { code: "55P03" });
      return { rows: [] };
    });
    expect(await tomarTrabalhoInsights(pedido)).toBeNull();
    expect(m.tx).toHaveBeenLastCalledWith("rollback");
    expect(m.release).toHaveBeenCalledOnce();
  });
  it("erro inesperado é propagado depois do rollback e liberação", async () => {
    const erro = new Error("banco indisponível");
    m.tx.mockImplementation(async (sql: string) => {
      if (sql.includes("returning j.*")) throw erro;
      return { rows: [] };
    });
    await expect(tomarTrabalhoInsights(pedido)).rejects.toBe(erro);
    expect(m.tx).toHaveBeenLastCalledWith("rollback");
    expect(m.release).toHaveBeenCalledOnce();
  });
  it("finally só encerra a própria concessão ainda em processamento", async () => {
    await liberarConcessaoInsights({
      organization_id: "org",
      reuniao_id: "sala",
      id: "trabalho",
      concessao: "token",
    });
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("and estado='processando' and concessao=$4"),
      ["org", "sala", "trabalho", "token"],
    );
  });
});
