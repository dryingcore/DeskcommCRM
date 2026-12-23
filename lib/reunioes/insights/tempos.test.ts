import { describe, expect, it } from "vitest";
import { estimarTempoTranscricao } from "./tempos";

describe("tempo estimado da transcrição", () => {
  it("preserva milissegundos nos objetos Date retornados pelo Postgres", () => {
    expect(
      estimarTempoTranscricao(
        new Date("2026-12-23T12:00:00.123Z"),
        new Date("2026-12-23T12:00:00.713Z"),
      ),
    ).toBe(590);
  });
  it("conta do fim do áudio até o recebimento, incluindo a virada de dia", () => {
    expect(estimarTempoTranscricao("2026-12-23T23:59:59.800Z", "2026-12-24T00:00:00.390Z")).toBe(
      590,
    );
  });
  it("preserva zero quando as duas marcas existem e coincidem", () => {
    expect(estimarTempoTranscricao("2026-12-23T12:00:00Z", "2026-12-23T12:00:00Z")).toBe(0);
  });
  it.each([
    [undefined, "2026-12-23T12:00:00Z"],
    ["2026-12-23T12:00:00Z", null],
    ["inválido", "2026-12-23T12:00:00Z"],
    ["2026-12-23T12:00:01Z", "2026-12-23T12:00:00Z"],
  ])("não transforma marca ausente ou relógio inconsistente em zero", (fim, recebido) => {
    expect(estimarTempoTranscricao(fim, recebido)).toBeNull();
  });
});
