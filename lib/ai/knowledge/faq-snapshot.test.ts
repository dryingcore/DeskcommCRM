import { describe, expect, it } from "vitest";
import { LIMITE_RESPOSTA_PRONTA, snapshotDaFaq } from "./faq-snapshot";

const item = {
  id: "faq-1",
  question: "Como funciona o suporte?",
  answer: "Pelo chat no horário comercial.",
  updated_at: "2026-12-23T10:00:00.000Z",
};
describe("snapshot de FAQ com memória limitada", () => {
  it("preserva resposta completa, identidade e revisão quando cabem no cartão", () => {
    expect(snapshotDaFaq(item)).toMatchObject({
      resposta: item.answer,
      faq_id: item.id,
      faq_atualizada_em: item.updated_at,
    });
  });
  it("não replica respostas enormes nos metadados de cada chunk", () => {
    const resposta = "Resposta longa. ".repeat(10000);
    const snapshot = snapshotDaFaq({ ...item, answer: resposta });
    expect(snapshot.resposta).toBeUndefined();
    expect(JSON.stringify(snapshot).length).toBeLessThan(1000);
  });
  it("não corta uma resposta e a apresenta como completa", () => {
    expect(
      snapshotDaFaq({ ...item, answer: "x".repeat(LIMITE_RESPOSTA_PRONTA) }).resposta,
    ).toHaveLength(LIMITE_RESPOSTA_PRONTA);
    expect(
      snapshotDaFaq({ ...item, answer: "x".repeat(LIMITE_RESPOSTA_PRONTA + 1) }).resposta,
    ).toBeUndefined();
  });
});
