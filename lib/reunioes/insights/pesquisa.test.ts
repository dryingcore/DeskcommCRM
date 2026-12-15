// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn(), queryOne: vi.fn() }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/crypto/aes_gcm", () => ({ encryptKey: vi.fn(), decryptKey: vi.fn() }));
import { pesquisarComChave } from "./pesquisa";
describe("adapter de pesquisa cloud independente do modelo", () => {
  it("desligado não sai para a rede", async () => {
    const f = vi.fn();
    expect(
      await pesquisarComChave(
        "segredo",
        "pergunta",
        { web: "desligada", sites: [] },
        new AbortController().signal,
        f,
      ),
    ).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });
  it("restringe a busca e confere novamente todos os resultados", async () => {
    const f = vi.fn<typeof fetch>(async () =>
      Response.json({
        results: [
          {
            title: "Permitido",
            url: "https://empresa.test/ajuda/preco",
            content: "Preço publicado",
          },
          { title: "Fora", url: "https://outro.test/ajuda", content: "Outro" },
        ],
      }),
    );
    const r = await pesquisarComChave(
      "segredo",
      "preço",
      { web: "sites", sites: ["https://empresa.test/ajuda"] },
      new AbortController().signal,
      f,
    );
    expect(r).toHaveLength(1);
    expect(r[0]?.nome).toBe("Permitido");
    const init = f.mock.calls[0]?.[1] as RequestInit | undefined;
    expect(init?.headers).toMatchObject({ Authorization: "Bearer segredo" });
    expect(JSON.parse(String(init?.body)).include_domains).toEqual(["empresa.test"]);
  });
  it("resposta de autenticação inválida não é tratada como pesquisa vazia", async () => {
    await expect(
      pesquisarComChave(
        "errada",
        "pergunta",
        { web: "aberta", sites: [] },
        new AbortController().signal,
        vi.fn(async () => new Response(null, { status: 401 })),
      ),
    ).rejects.toThrow("pesquisa_indisponivel");
  });
});
