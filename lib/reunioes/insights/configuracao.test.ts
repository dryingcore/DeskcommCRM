// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ one: vi.fn() }));
vi.mock("@/lib/db", () => ({ queryOne: m.one }));
import { lerConfiguracao } from "./configuracao";
beforeEach(() => vi.clearAllMocks());
describe("padrão somente para reuniões sem configuração", () => {
  it("vem habilitado para convidados externos", async () => {
    m.one.mockResolvedValue(null);
    expect((await lerConfiguracao("org", "r")).configuracao).toMatchObject({
      habilitado: true,
      automatico: true,
      acompanhamento: "convidados",
      participantes_ids: [],
    });
    expect(m.one.mock.calls[0]![1]).toEqual(["org", "r"]);
  });
  it("preserva escolha anterior desativada e o modo legado de seleção", async () => {
    m.one.mockResolvedValue({
      configuracao: { habilitado: false, automatico: false },
      revisao: 4,
      usuario_id: "u",
    });
    expect(await lerConfiguracao("org", "r")).toMatchObject({
      configuracao: { habilitado: false, automatico: false, acompanhamento: "selecionados" },
      revisao: 4,
      usuario_id: "u",
    });
  });
});
