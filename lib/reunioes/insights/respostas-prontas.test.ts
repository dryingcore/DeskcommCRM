// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ query: vi.fn() }));
import { escolherRespostaPronta, escolherRespostaLiteral, perguntasLexicalmenteIguais, recuperarFaqsParaCorrespondencia, type FaqRecuperada } from "./respostas-prontas";
import { query } from "@/lib/db";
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
  it("remove somente palavras de apoio sem depender do score vetorial", () => {
    const suporte = { ...faq, pergunta: "Como funciona o suporte?", similaridade: 0.42 };
    expect(escolherRespostaLiteral("Como que funciona o suporte de vocês?", [suporte], [])).toBe(suporte);
    expect(perguntasLexicalmenteIguais("Como que funciona o suporte de vocês?", suporte.pergunta)).toBe(true);
  });
  it.each(["Como funciona o suporte VIP?", "Como funciona o suporte 24 horas?", "Não quero suporte", "Como funciona o suporte sem telefone?"])("qualificador continua exigindo elaboração: %s", (fala) => {
    expect(escolherRespostaLiteral(fala, [{ ...faq, pergunta: "Como funciona o suporte?" }], [])).toBeNull();
  });
  it("objeção sem nome só corresponde quando há referência conhecida ao plano da FAQ", () => {
    const plano = { ...faq, pergunta: "Achei o Plano Profissional caro." };
    expect(escolherRespostaLiteral("Achei o plano caro", [plano], [])).toBeNull();
    expect(escolherRespostaLiteral("Achei o plano caro", [plano], [], ["profissional"])).toBe(plano);
    expect(escolherRespostaLiteral("Achei o plano caro", [plano], [], ["empresa"])).toBeNull();
  });
  it("colisões lexicais, feedback incorreto e mudança de moeda bloqueiam a cópia", () => {
    const suporte = { ...faq, pergunta: "Como funciona o suporte?" };
    expect(escolherRespostaLiteral(suporte.pergunta, [suporte, { ...suporte, faq_id: "outro", pergunta: "Como que funciona o suporte de vocês?", resposta: "Outra condição" }], [])).toBeNull();
    expect(escolherRespostaLiteral(suporte.pergunta, [suporte], [suporte.faq_id])).toBeNull();
    expect(escolherRespostaLiteral("O preço é € 10?", [{ ...faq, pergunta: "O preço é $ 10?" }], [])).toBeNull();
    expect(perguntasLexicalmenteIguais("Trocar do plano Pro para Básico", "Trocar do plano Básico para Pro")).toBe(false);
  });
  it("mais de 500 trechos não vira uma amostra declarada como conjunto completo", async () => {
    vi.mocked(query).mockResolvedValueOnce(Array.from({ length: 501 }, (_, n) => ({ id: String(n) })));
    expect(await recuperarFaqsParaCorrespondencia("org", ["fonte"])).toEqual([]);
  });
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
