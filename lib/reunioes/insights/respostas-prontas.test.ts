// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn() }));
import { escolherRespostaPronta, type FaqRecuperada } from "./respostas-prontas";
import { CENARIOS_INSIGHTS } from "@/tests/fixtures/reunioes-insights-cenarios";

const faq: FaqRecuperada = {
  chunk_id: "c",
  fonte_id: "f",
  versao_id: "v",
  faq_id: "i",
  nome: "Entrega",
  pergunta: "Qual o prazo de entrega?",
  resposta: "De três a cinco dias úteis.",
  similaridade: 0.96,
};
describe("FAQ elegível para resposta direta", () => {
  it.each(CENARIOS_INSIGHTS)("cenário $id: $fala", (c) => {
    expect(
      Boolean(
        escolherRespostaPronta(
          c.fala,
          [{ ...faq, pergunta: c.pergunta, resposta: c.resposta }],
          [],
        ),
      ),
    ).toBe(c.pronta);
  });
  it("qualificador e FAQ conflitante exigem elaboração mesmo com vetor quase idêntico", () => {
    expect(
      escolherRespostaPronta(
        "Qual o prazo de entrega internacional?",
        [{ ...faq, similaridade: 0.999 }],
        [],
      ),
    ).toBeNull();
    expect(
      escolherRespostaPronta(
        faq.pergunta,
        [faq, { ...faq, faq_id: "outro", resposta: "Em duas semanas." }],
        [],
      ),
    ).toBeNull();
  });
  it("preserva a resposta completa para uma pergunta cadastrada", () => {
    expect(escolherRespostaPronta("Qual o prazo de entrega?", [faq], [])?.resposta).toBe(
      faq.resposta,
    );
  });
  it.each([0.4, 0.72, 0.91])(
    "não usa o limiar de recuperação %s como autorização",
    (similaridade) => {
      expect(
        escolherRespostaPronta(
          "Qual prazo vocês dão para entrega?",
          [{ ...faq, similaridade }],
          [],
        ),
      ).toBeNull();
    },
  );
  it("duas candidatas próximas exigem elaboração", () => {
    expect(
      escolherRespostaPronta(
        "Qual prazo vocês dão para entrega?",
        [faq, { ...faq, faq_id: "outra", similaridade: 0.95 }],
        [],
      ),
    ).toBeNull();
  });
  it("feedback incorreto impede repetir a mesma FAQ", () => {
    expect(escolherRespostaPronta(faq.pergunta, [faq], [faq.faq_id])).toBeNull();
  });
  it("preço exige referência compatível mesmo com similaridade alta", () => {
    const preco = { ...faq, pergunta: "O plano Pro está caro?" };
    expect(escolherRespostaPronta("Achei caro", [preco], [], [])).toBeNull();
    expect(escolherRespostaPronta("Achei caro", [preco], [], ["Pro"])?.faq_id).toBe(faq.faq_id);
    expect(escolherRespostaPronta("Achei caro", [preco], [], ["Básico"])).toBeNull();
  });
  it("não adapta condições, números ou negações", () => {
    expect(escolherRespostaPronta("Entrega em 2 dias", [faq], [])).toBeNull();
    expect(escolherRespostaPronta("Mas não quero entrega", [faq], [])).toBeNull();
  });
  it.each([
    ["O preço é $ 10?", "O preço é € 10?"],
    ["O desconto é 10%?", "O desconto é 10?"],
    ["O saldo é -10?", "O saldo é 10?"],
    ["O prazo é > 10 dias?", "O prazo é < 10 dias?"],
  ])("preserva os símbolos de %s ao comparar com %s", (pergunta, fala) => {
    const candidata = { ...faq, pergunta, similaridade: 0.999 };
    expect(escolherRespostaPronta(fala, [candidata], [])).toBeNull();
    expect(escolherRespostaPronta(pergunta, [candidata], [])?.faq_id).toBe(faq.faq_id);
  });
});
