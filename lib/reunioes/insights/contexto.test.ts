import { describe, expect, it } from "vitest";
import { prepararContexto } from "./contexto";

describe("contexto curto sem perda silenciosa", () => {
  it("mantém interlocutor e ordem temporal, priorizando as últimas trocas", () => {
    const contexto = Array.from({ length: 12 }, (_, i) => ({
      nome: `Pessoa ${i}`,
      texto: `Fala ${i}`,
    }));
    const r = prepararContexto("Achei caro", contexto);
    expect(r.contexto).toEqual(contexto.slice(-8));
    expect(r.cabe).toBe(true);
  });
  it("fala grande ou em unicode não é truncada nem declarada totalmente coberta", () => {
    const fala = "não ".repeat(600);
    const r = prepararContexto(fala, []);
    expect(r.cabe).toBe(false);
    expect(r.fala).toBe(fala);
  });
  it("limita referências de assunto e não corta turnos pela metade", () => {
    const r = prepararContexto("Qual é o prazo?", [{ nome: "Equipe", texto: "x".repeat(2000) }]);
    expect(r.contexto).toEqual([]);
    expect(r.cabe).toBe(true);
  });
});
