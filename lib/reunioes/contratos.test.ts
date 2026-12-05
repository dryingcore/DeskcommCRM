import { describe, expect, it } from "vitest";
import {
  criarReuniaoSchema,
  mensagemSchema,
  lerReacao,
  juntarMensagens,
  type Mensagem,
} from "./contratos";
const bytes = (d: unknown) => new TextEncoder().encode(JSON.stringify(d));
describe("contratos da reunião", () => {
  it("recusa autor e relógio forjados nas reações e limita tamanho", () => {
    expect(lerReacao(bytes({ emoji: "👍" }))).toBe("👍");
    for (const d of [
      { emoji: "🚫" },
      { emoji: "👍", nome: "Organizador" },
      { emoji: "👏", timestamp: Infinity },
      { emoji: "👏", ttl: 999999 },
    ])
      expect(lerReacao(bytes(d))).toBeNull();
    expect(lerReacao(new Uint8Array(129))).toBeNull();
    expect(lerReacao(new Uint8Array([255]))).toBeNull();
  });
  it("valida mensagens e recusa organização ou autor vindos do cliente", () => {
    const base = { texto: " Olá ", chave: "dc001122-0000-4000-8000-000000000001" };
    expect(mensagemSchema.parse(base).texto).toBe("Olá");
    for (const d of [
      { ...base, texto: " " },
      { ...base, texto: "a".repeat(4001) },
      { ...base, participante_id: base.chave },
      { ...base, organization_id: base.chave },
    ])
      expect(mensagemSchema.safeParse(d).success).toBe(false);
    expect(
      criarReuniaoSchema.safeParse({
        titulo: "Teste",
        chave: base.chave,
        organization_id: base.chave,
      }).success,
    ).toBe(false);
  });
  it("recupera mensagens sem duplicar e preserva a ordem de bigint acima de Number.MAX_SAFE_INTEGER", () => {
    const m = (id: string, texto = "Texto") =>
      ({
        id,
        texto,
        nome: "Pessoa",
        participante_id: "a",
        chave_cliente: "b",
        criada_em: "2026-12-05T12:00:00Z",
      }) satisfies Mensagem;
    expect(
      juntarMensagens(
        [m("9007199254740993"), m("9007199254740992")],
        [m("9007199254740993", "Atualizada"), m("9007199254740994")],
      ).map((x) => [x.id, x.texto]),
    ).toEqual([
      ["9007199254740992", "Texto"],
      ["9007199254740993", "Atualizada"],
      ["9007199254740994", "Texto"],
    ]);
  });
});
