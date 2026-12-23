// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/db", () => ({ queryOne: vi.fn() }));
import { referenciasDaFala } from "./contexto-assunto";
import type { FaqRecuperada } from "./respostas-prontas";
const faq: FaqRecuperada = {
  chunk_id: "c",
  fonte_id: "f",
  versao_id: "v",
  faq_id: "faq",
  nome: "FAQ",
  pergunta: "O que inclui o plano Pro?",
  resposta: "Suporte.",
  similaridade: 0.99,
};
describe("referências verificáveis de plano", () => {
  it("vincula uma menção literal à fonte, versão e trecho correspondente", () => {
    expect(referenciasDaFala("Vamos avaliar o plano Pro.", [faq], "42")).toEqual([
      { nome: "pro", fonte_id: "f", versao_id: "v", trecho_id: "42" },
    ]);
  });
  it.each([
    "Não quero o plano Pro",
    "Plano Pro ou plano Básico?",
    "Corrigindo, plano Pro",
    "Quero outro plano",
    "Vamos usar o plano Básico.",
  ])("não transforma contexto incerto em fato: %s", (fala) => {
    expect(referenciasDaFala(fala, [faq], "42")).toEqual([]);
  });
  it("não volta ao plano anterior quando a última menção não tem fonte compatível", () => {
    expect(
      referenciasDaFala("Conheci o plano Pro. Quero avaliar o plano Básico.", [faq], "42"),
    ).toEqual([]);
  });
});
