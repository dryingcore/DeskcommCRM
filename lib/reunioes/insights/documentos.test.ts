// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ one: vi.fn(), query: vi.fn(), tx: vi.fn(), embed: vi.fn() }));
vi.mock("@/lib/db", () => ({ queryOne: m.one, query: m.query }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({
  getRequestPool: () => ({ connect: async () => ({ query: m.tx, release: () => {} }) }),
}));
vi.mock("@/lib/ai/embed", () => ({ embedTexts: m.embed }));
vi.mock("./contato", () => ({
  bloquearContatoReuniao: async () => {},
  transacaoContato: async (_org: string, _sala: string, fn: (db: unknown) => Promise<unknown>) =>
    fn({
      query: async (sql: string, params: unknown[]) => ({
        rows: (await m.query(sql, params)) ?? [],
      }),
    }),
}));
import { indexarDocumento } from "./documentos";
beforeEach(() => {
  vi.resetAllMocks();
  m.one.mockResolvedValue({ conteudo: "Suporte no horário comercial." });
  m.embed.mockResolvedValue({ embeddings: [[0.1]], model: "modelo-teste" });
  m.tx.mockResolvedValue({ rows: [], rowCount: 1 });
});
describe("documentos privados com concessão", () => {
  it("pedido sem concessão não chama o provedor nem duplica indexação", async () => {
    m.one.mockResolvedValue(null);
    await indexarDocumento("org", "sala", "doc");
    expect(m.embed).not.toHaveBeenCalled();
  });
  it("concessão antiga não publica trechos depois de remover ou reprocessar o anexo", async () => {
    m.tx.mockImplementation(async (sql: string) => ({
      rows: [],
      rowCount: sql.includes("for update") ? 0 : 1,
    }));
    await indexarDocumento("org", "sala", "doc");
    expect(m.embed).toHaveBeenCalledOnce();
    expect(m.tx).toHaveBeenCalledWith("rollback");
    expect(m.tx.mock.calls.some((c) => c[0].includes("insert into"))).toBe(false);
  });
  it("falha de embedding marca o anexo sem expor o erro ou o conteúdo", async () => {
    m.embed.mockRejectedValue(new Error("mensagem do fornecedor com dado privado"));
    await indexarDocumento("org", "sala", "doc");
    expect(m.query.mock.calls[0]?.[0]).toContain("concessao=$4");
    expect(JSON.stringify(m.query.mock.calls)).not.toContain("dado privado");
    expect(m.query.mock.calls[0]?.[0]).toContain("indexacao_indisponivel");
  });
});
