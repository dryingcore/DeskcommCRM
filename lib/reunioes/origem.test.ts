import { describe, expect, it } from "vitest";
import { origemDaReuniaoPermitida } from "./origem";

describe("origem das ações dos convidados", () => {
  const publica = "https://crm.exemplo.com";
  function aceita(origin: string, host = "localhost:3000", extras = {}) {
    return origemDaReuniaoPermitida(
      new Request("http://0.0.0.0:3000/api/public/reunioes/x", {
        headers: { origin, host, ...extras },
      }),
      publica,
    );
  }
  it("aceita o Host real no app em Docker e o endereço público atrás do proxy", () => {
    expect(aceita("http://localhost:3000")).toBe(true);
    expect(aceita(publica, "app:3000")).toBe(true);
  });
  it("recusa outro site, outra porta e origens opacas", () => {
    for (const origin of ["https://invasor.com", "http://localhost:4000", "null", ""])
      expect(aceita(origin)).toBe(false);
  });
  it("não confia em forwarded-host nem aceita credenciais no Host", () => {
    expect(aceita("https://invasor.com", "app:3000", { "x-forwarded-host": "invasor.com" })).toBe(
      false,
    );
    expect(aceita("http://invasor.com", "app@invasor.com")).toBe(false);
  });
});
