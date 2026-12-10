import { describe, expect, it } from "vitest";
import { indisponibilidadeDaTela, mensagemDeErroDaTela } from "./midia-browser";

describe("compartilhamento de tela no navegador", () => {
  it("permite captura quando a API existe em contexto seguro, sem distinguir user-agent", () => {
    expect(indisponibilidadeDaTela(true, true)).toBeNull();
  });
  it("explica HTTPS e ausência da API sem bloquear o recebimento de telas", () => {
    expect(indisponibilidadeDaTela(false, false)).toContain("HTTPS ou localhost");
    expect(indisponibilidadeDaTela(true, false)).toContain("assistir às telas");
  });
  it.each([
    ["NotAllowedError", "Escolha uma tela"],
    ["AbortError", "Escolha uma tela"],
    ["NotReadableError", "permissão de gravação"],
    ["InvalidStateError", "em foco"],
    ["TypeError", "permissões do navegador"],
  ])("orienta a recuperação de %s", (nome, orientacao) => {
    expect(mensagemDeErroDaTela(new DOMException("erro sensível", nome))).toContain(orientacao);
    expect(mensagemDeErroDaTela(new DOMException("erro sensível", nome))).not.toContain("sensível");
  });
});
