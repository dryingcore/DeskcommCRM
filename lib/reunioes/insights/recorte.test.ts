// @vitest-environment node
import type pg from "pg";
import { describe, expect, it, vi } from "vitest";
import { carregarRecorteInsights, CONSULTA_RECORTE_INSIGHTS } from "./recorte";

const entrada = {
  organizationId: "org",
  reuniaoId: "reuniao",
  participanteId: "participante",
  trechoId: "20",
  modo: "automatico",
  texto: null,
};
const linha = {
  id: "20",
  inicio_em: "2026-12-23 17:00:01+00",
  fim_em: "2026-12-23 17:00:02+00",
  texto: "O Plano Profissional?",
  contexto: [{ id: "19", nome: "Lead", texto: "Quanto custa" }],
};
function banco(rows: unknown[]) {
  const query = vi.fn().mockResolvedValue({ rows });
  return { query, db: { query } as unknown as Pick<pg.PoolClient, "query"> };
}

describe("snapshot de fala ancorado no trecho", () => {
  it("mantém o fragmento anterior como contexto sem consumir seu pedido", async () => {
    const { db, query } = banco([linha]);
    const recorte = await carregarRecorteInsights(db, entrada);
    expect(recorte).toEqual({
      fala: "O Plano Profissional?",
      contexto: linha.contexto,
      cobertos: ["20"],
      ancora: {
        id: "20",
        inicio_em: "2026-12-23T17:00:01.000Z",
        fim_em: "2026-12-23T17:00:02.000Z",
      },
    });
    expect(query).toHaveBeenCalledExactlyOnceWith(CONSULTA_RECORTE_INSIGHTS, [
      "org",
      "reuniao",
      "participante",
      "20",
    ]);
  });

  it("sete segundos de fila não mudam a fala nem o contexto", async () => {
    const { db } = banco([linha]);
    const relogio = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-23T17:00:02Z"));
    try {
      const imediato = await carregarRecorteInsights(db, entrada);
      relogio.mockReturnValue(Date.parse("2026-12-23T17:00:09Z"));
      expect(await carregarRecorteInsights(db, entrada)).toEqual(imediato);
    } finally {
      relogio.mockRestore();
    }
  });

  it("um pedido manual não consome outros trechos automáticos", async () => {
    const { db } = banco([linha]);
    const recorte = await carregarRecorteInsights(db, {
      ...entrada,
      modo: "manual",
      texto: "Pergunta selecionada",
    });
    expect(recorte?.fala).toBe("Pergunta selecionada");
    expect(recorte?.cobertos).toEqual([]);
  });

  it.each([{ rows: [] }, { rows: [{ ...linha, texto: null }] }])(
    "uma âncora ausente ou redigida não ressuscita texto manual",
    async ({ rows }) => {
      const { db } = banco(rows);
      expect(
        await carregarRecorteInsights(db, { ...entrada, modo: "manual", texto: "Texto anterior" }),
      ).toBeNull();
    },
  );
});
