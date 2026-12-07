// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ one: vi.fn(), query: vi.fn(), decrypt: vi.fn(), valor: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ queryOne: m.one, query: m.query }));
vi.mock("@/lib/crypto/aes_gcm", () => ({ decryptKey: m.decrypt, encryptKey: vi.fn() }));
vi.mock("@/lib/instalacao/config", () => ({ valorDaInstalacao: m.valor }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("../service", () => ({ exigirModulo: vi.fn(), ErroReuniao: class extends Error {} }));
import { resolverStt, estadoStt, testarStt } from "./configuracao";
beforeEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  m.one.mockResolvedValue(null);
  m.valor.mockImplementation(async (n: string) => ({
    valor: n.endsWith("API_KEY") ? "chave-instalacao-1234" : null,
  }));
});
describe("Credenciais STT: segue o padrão por empresa e instalação", () => {
  it("sem chave da empresa usa a instalação", async () => {
    expect((await resolverStt("org-a"))?.chave).toBe("chave-instalacao-1234");
    expect(m.one).toHaveBeenCalledWith(expect.any(String), ["org-a"]);
  });
  it("chave própria tem prioridade sem consultar a chave da instalação", async () => {
    m.one.mockResolvedValue({
      provedor: "deepgram",
      modelo: "nova-3",
      idioma: "pt-BR",
      regiao: "eu",
      last4: "5678",
    });
    m.decrypt.mockReturnValue("chave-empresa-5678");
    expect((await resolverStt("org-a"))?.chave).toBe("chave-empresa-5678");
    expect(m.valor).not.toHaveBeenCalled();
    const estado = await estadoStt("org-a");
    expect(estado.origem).toBe("empresa");
    expect(JSON.stringify(estado)).not.toContain("chave-empresa-5678");
  });
  it("chave própria ilegível não muda a conta que paga", async () => {
    m.one.mockResolvedValue({
      provedor: "deepgram",
      modelo: "nova-3",
      idioma: "pt-BR",
      regiao: "global",
    });
    m.decrypt.mockImplementation(() => {
      throw new Error("cofre");
    });
    expect(await resolverStt("org-a")).toBeNull();
    expect(m.valor).not.toHaveBeenCalled();
  });
  it("teste manda segredo no header, cancela corpo e não expõe a resposta do provedor", async () => {
    const cancel = vi.fn();
    const fetch = vi.fn().mockResolvedValue({ ok: true, body: { cancel } });
    vi.stubGlobal("fetch", fetch);
    const resultado = await testarStt("org-a");
    expect(fetch).toHaveBeenCalledWith(
      "https://api.deepgram.com/v1/auth/token",
      expect.objectContaining({
        headers: { Authorization: "Token chave-instalacao-1234" },
        redirect: "error",
      }),
    );
    expect(cancel).toHaveBeenCalledOnce();
    expect(JSON.stringify(resultado)).not.toContain("chave-instalacao");
  });
});
