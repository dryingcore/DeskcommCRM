vi.mock("./insights/retencao", () => ({ manterInsights: vi.fn() }));
// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({
  query: vi.fn(),
  audit: vi.fn(),
  listRooms: vi.fn(),
  servidorPronto: vi.fn(),
}));
vi.mock("./transcricao/service", () => ({ manterTranscricoes: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: m.query }));
vi.mock("@/lib/audit", () => ({ audit: m.audit }));
vi.mock("@/lib/instalacao/modulos", () => ({ moduloLigado: async () => true }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("./service", () => ({ fecharSala: vi.fn() }));
vi.mock("./livekit", () => ({
  servidorPronto: m.servidorPronto,
  clienteLiveKit: async () => ({ listRooms: m.listRooms }),
}));
import { manterReunioes } from "./eventos";
beforeEach(() => {
  vi.clearAllMocks();
  m.servidorPronto.mockResolvedValue(true);
  m.listRooms.mockRejectedValue(new Error("Mídia indisponível"));
});
describe("manutenção de reuniões", () => {
  it("expurga e audita antes da reconciliação, inclusive com LiveKit fora do ar", async () => {
    m.query.mockImplementation(async (sql: string) =>
      sql.includes("to_regclass") || sql.includes("select exists")
        ? [{ existe: true }]
        : sql.startsWith("with podadas")
          ? [{ organization_id: "org-a", total: "3" }]
          : [],
    );
    await expect(manterReunioes("req-a")).rejects.toThrow("Mídia indisponível");
    expect(m.audit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "retention.sweep_run",
        organizationId: "org-a",
        requestId: "req-a",
        metadata: { reunioes_mensagens: 3 },
      }),
    );
    expect(m.query).toHaveBeenCalledWith(
      expect.stringContaining("delete from public.reunioes_mensagens"),
    );
  });
  it("não chama a mídia se nenhuma reunião está aberta", async () => {
    m.query.mockImplementation(async (sql: string) =>
      sql.includes("to_regclass")
        ? [{ existe: true }]
        : sql.includes("select exists")
          ? [{ existe: false }]
          : [],
    );
    expect(await manterReunioes("req-a")).toEqual({ apagadas: 0, encerradas: 0 });
    expect(m.servidorPronto).not.toHaveBeenCalled();
    expect(m.listRooms).not.toHaveBeenCalled();
  });
  it("sem tabelas provisionadas sai sem efeito e sem chamar o servidor", async () => {
    m.query.mockResolvedValue([{ existe: false }]);
    expect(await manterReunioes("req-a")).toEqual({ apagadas: 0, encerradas: 0 });
    expect(m.query).toHaveBeenCalledOnce();
    expect(m.servidorPronto).not.toHaveBeenCalled();
  });
});
