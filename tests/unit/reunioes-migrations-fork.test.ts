import { readFileSync, readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("atualização das migrations privadas de reuniões", () => {
  const baseline = readFileSync("supabase/baseline.sql", "utf8");

  it.each([
    "20261206215022_9667_reunioes_modulo_opcional.sql",
    "20261206234535_9668_reunioes_transcricao_cloud.sql",
    "20261211145310_9682_reunioes_insights_cloud.sql",
    "20261214154000_9683_reunioes_apoio_automatico.sql",
    "20261223143000_9685_reunioes_insights_respostas_prontas.sql",
    "20261223180401_9686_reunioes_insights_recorte_ancorado.sql",
    "20261223180000_9687_reunioes_insights_concorrencia.sql",
  ])("mantém %s integral no baseline usado pelo instalador", (nome) => {
    const historico = readFileSync(`supabase/legacy-fork/${nome}`, "utf8").trim();
    expect(baseline.includes(historico)).toBe(true);
  });

  it("reserva a sequência oficial ao upstream, sem disputar números com reuniões", () => {
    expect(
      readdirSync("supabase/migrations").filter((nome) => nome.includes("_reunioes_")),
    ).toEqual([]);
  });
});
