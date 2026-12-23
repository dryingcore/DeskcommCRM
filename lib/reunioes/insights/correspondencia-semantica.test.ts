// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest";
import type pg from "pg";
const m = vi.hoisted(() => ({ conferir: vi.fn() }));
vi.mock("@/lib/ai/decisao/reunioes-faq", () => ({ validarCorrespondenciaFaq: m.conferir }));
vi.mock("@/lib/db", () => ({ query: vi.fn(), queryOne: vi.fn() }));
import {
  avaliarContextoDaFaq,
  perguntaIndependenteParaFila,
  selecionarFaqSemantica,
  type EntradaCorrespondenciaFaq,
} from "./correspondencia-semantica";
import type { FaqRecuperada } from "./respostas-prontas";
import { ORCAMENTO_CONTEXTO_BYTES } from "./contexto";
const pool = {} as pg.Pool;
const faq: FaqRecuperada = {
  faq_id: "suporte",
  chunk_id: "c",
  fonte_id: "f",
  versao_id: "v",
  nome: "Suporte",
  pergunta: "Como funciona o suporte?",
  resposta: "O atendimento humano funciona das 8h às 18h, de segunda a sexta.",
  similaridade: 0.2,
};
const entrada: EntradaCorrespondenciaFaq = {
  organizationId: "org",
  fala: "Como consigo falar com o atendimento?",
  contexto: [],
  referencias: [],
  candidatas: [faq],
  bloqueadas: [],
};
beforeEach(() => {
  vi.clearAllMocks();
  m.conferir.mockResolvedValue({
    indice: 0,
    tipo: "pergunta",
    motivo: "faq_semantica_confirmada",
    latenciaMs: 440,
  });
});
describe("independência conservadora da fila", () => {
  it.each([
    "Como funciona o suporte?",
    "Qual o preço do Plano Profissional?",
    "Existe teste gratuito?",
    "Como funciona o cancelamento?",
  ])("pode analisar em paralelo: %s", (fala) => {
    expect(perguntaIndependenteParaFila(fala)).toBe(true);
    expect(m.conferir).not.toHaveBeenCalled();
  });
  it.each([
    "Quanto custa o plano?",
    "E nesse?",
    "Qual o preço?",
    "Como funciona?",
    "Como funciona o suporte desse plano?",
    "Quanto custa o Plano Profissional e a implantação?",
    "Como funciona o suporte? Existe teste?",
    "Corrigindo, o Plano Empresa.",
    "Como funciona o suporte sem telefone?",
  ])("conserva sequência: %s", (fala) => {
    expect(perguntaIndependenteParaFila(fala)).toBe(false);
    expect(m.conferir).not.toHaveBeenCalled();
  });
});
describe("correspondência semântica não depende de palavras iguais", () => {
  it.each([
    "Como consigo falar com o atendimento?",
    "Qual é o horário em que a equipe atende?",
    "Em quais dias posso pedir ajuda?",
  ])("paráfrase só copia após confirmação: %s", async (fala) => {
    const r = await selecionarFaqSemantica(pool, { ...entrada, fala });
    expect(r.faq?.resposta).toBe(faq.resposta);
    expect(r.tipo).toBe("pergunta");
    expect(m.conferir).toHaveBeenCalledTimes(1);
    expect(m.conferir.mock.calls[0]?.[1].candidatas[0]).not.toHaveProperty("similaridade");
  });
  it("score .999 sem confirmação continua com Luna", async () => {
    m.conferir.mockResolvedValue({ indice: null, motivo: "faq_semantica_incerta" });
    expect(
      (
        await selecionarFaqSemantica(pool, {
          ...entrada,
          candidatas: [{ ...faq, similaridade: 0.999 }],
        })
      ).faq,
    ).toBeNull();
  });
  it("A: plano desconhecido não pode aproveitar FAQ de preço genérica", async () => {
    const preco = {
      ...faq,
      pergunta: "Quanto custa o plano?",
      resposta: "O Profissional custa R$ 299.",
    };
    const contexto = [
      { id: "1", nome: "Lead", texto: "Não quero o Plano Profissional; quero o Plano Diamante." },
    ];
    const r = await selecionarFaqSemantica(pool, {
      ...entrada,
      fala: preco.pergunta,
      contexto,
      candidatas: [preco],
    });
    expect(r).toEqual({ faq: null, motivo: "referencia_ambigua" });
    expect(m.conferir).not.toHaveBeenCalled();
  });
  it("B: correção do mesmo assunto permanece visível ao decisor e impede cópia quando incompatível", async () => {
    const contexto = [
      {
        nome: "Lead",
        texto: "Não pergunto do atendimento humano; quero saber do suporte automático.",
      },
    ];
    m.conferir.mockResolvedValue({ indice: null, motivo: "faq_semantica_incerta" });
    expect(
      (await selecionarFaqSemantica(pool, { ...entrada, fala: faq.pergunta, contexto })).faq,
    ).toBeNull();
    expect(m.conferir.mock.calls[0]?.[1].contexto).toEqual(contexto);
    expect(avaliarContextoDaFaq(faq.pergunta, contexto, [faq], [])).toEqual({
      referenciaInvalida: false,
      contextoModificador: true,
    });
  });
  it("C: negação de outro assunto não veta sozinha uma FAQ independente", async () => {
    const contexto = [{ nome: "Lead", texto: "Não preciso importar os dados." }];
    expect(
      (await selecionarFaqSemantica(pool, { ...entrada, fala: faq.pergunta, contexto })).faq,
    ).toEqual(faq);
    expect(m.conferir.mock.calls[0]?.[1].contexto).toEqual(contexto);
  });
  it.each(["Como funciona o suporte desse plano?", "Quanto custa esse?", "E o outro?"])(
    "referência sem resolução não sai para o provedor: %s",
    async (fala) => {
      expect((await selecionarFaqSemantica(pool, { ...entrada, fala })).motivo).toBe(
        "referencia_ambigua",
      );
      expect(m.conferir).not.toHaveBeenCalled();
    },
  );
  it("plano explicitamente conhecido conserva a entidade para conferência", async () => {
    const plano = {
      ...faq,
      pergunta: "Quanto custa o Plano Profissional?",
      resposta: "R$ 299 por mês.",
    };
    const r = await selecionarFaqSemantica(pool, {
      ...entrada,
      fala: "Qual é a mensalidade do Plano Profissional?",
      candidatas: [plano],
    });
    expect(r.faq).toEqual(plano);
    expect(m.conferir).toHaveBeenCalledTimes(1);
  });
  it.each([
    ["Custa € 299?", "O preço é R$ 299."],
    ["Consigo 50% de desconto?", "O desconto anual é 10%."],
    ["O desconto é 10%?", "O desconto é R$ 10."],
    ["O prazo é < 10 dias?", "O prazo é > 10 dias."],
    ["Atendem 24 horas?", "Das 8h às 18h."],
  ])(
    "proteção mecânica conserva os valores de %s mesmo se o decisor errar",
    async (fala, resposta) => {
      const r = await selecionarFaqSemantica(pool, {
        ...entrada,
        fala,
        candidatas: [{ ...faq, resposta }],
      });
      expect(r.faq).toBeNull();
      expect(r.motivo).toBe("faq_condicao_incompativel");
    },
  );
  it.each([
    "O suporte é VIP?",
    "Quero falar apenas por e-mail.",
    "Preciso do suporte sem telefone.",
  ])("qualificador incompatível volta ao Luna: %s", async (fala) => {
    m.conferir.mockResolvedValue({ indice: null, motivo: "faq_semantica_incerta" });
    expect((await selecionarFaqSemantica(pool, { ...entrada, fala })).faq).toBeNull();
    expect(m.conferir.mock.calls[0]?.[1].fala).toBe(fala);
  });
  it("FAQs lexicalmente conflitantes não viram um empate resolvido por vetor", async () => {
    const r = await selecionarFaqSemantica(pool, {
      ...entrada,
      candidatas: [
        faq,
        {
          ...faq,
          faq_id: "outra",
          pergunta: "Como que funciona o suporte de vocês?",
          resposta: "Atendemos 24 horas.",
        },
      ],
    });
    expect(r.motivo).toBe("faq_conflitante");
    expect(m.conferir).not.toHaveBeenCalled();
  });
  it("candidatas semanticamente concorrentes exigem escolha inequívoca pelo JEV", async () => {
    m.conferir.mockResolvedValue({ indice: null, motivo: "faq_semantica_incerta" });
    const candidatas = [
      faq,
      {
        ...faq,
        faq_id: "automatico",
        pergunta: "Como funciona a ajuda automática?",
        resposta: "A central automática atende todos os dias.",
      },
    ];
    expect((await selecionarFaqSemantica(pool, { ...entrada, candidatas })).faq).toBeNull();
    expect(m.conferir.mock.calls[0]?.[1].candidatas).toHaveLength(2);
  });
  it("feedback incorreto não permite copiar ou escolher uma segunda resposta", async () => {
    expect(
      (await selecionarFaqSemantica(pool, { ...entrada, bloqueadas: [faq.faq_id] })).motivo,
    ).toBe("faq_marcada_incorreta");
    expect(m.conferir).toHaveBeenCalledTimes(1);
  });
  it("não trunca histórico para apagar condições nem copia FAQ incompleta", async () => {
    expect(
      (
        await selecionarFaqSemantica(pool, {
          ...entrada,
          contexto: [{ nome: "Lead", texto: "condição ".repeat(300) }],
        })
      ).motivo,
    ).toBe("contexto_excedido");
    expect(
      (
        await selecionarFaqSemantica(pool, {
          ...entrada,
          candidatas: [{ ...faq, resposta: "x".repeat(1801) }],
        })
      ).motivo,
    ).toBe("faq_incompleta");
    expect(m.conferir).not.toHaveBeenCalled();
  });
  it.each([9, 10, 11, 12, 13, 14, 15, 16])(
    "%s fragmentos curtos conservam todo o contexto dentro do orçamento",
    async (quantidade) => {
      const contexto = Array.from({ length: quantidade }, (_, n) => ({
        id: String(n), nome: "Lead", texto: n === 0 ? "Não preciso importar dados." : "Sim.",
      }));
      expect((await selecionarFaqSemantica(pool, { ...entrada, contexto })).faq).toEqual(faq);
      expect(m.conferir.mock.calls[0]?.[1].contexto).toEqual(contexto);
    },
  );
  it("17 fragmentos não são truncados para fazer caber uma candidata", async () => {
    const contexto = Array.from({ length: 17 }, () => ({ nome: "L", texto: "Sim." }));
    expect((await selecionarFaqSemantica(pool, { ...entrada, contexto })).motivo).toBe("contexto_excedido");
    expect(m.conferir).not.toHaveBeenCalled();
  });
  it("mede bytes UTF-8, não a quantidade de caracteres", async () => {
    const contexto = [{ nome: "Lead", texto: "á".repeat(800) }];
    expect(JSON.stringify({ fala: entrada.fala, contexto, referencias: [] }).length).toBeLessThan(ORCAMENTO_CONTEXTO_BYTES);
    expect((await selecionarFaqSemantica(pool, { ...entrada, contexto })).motivo).toBe("contexto_excedido");
    expect(m.conferir).not.toHaveBeenCalled();
  });
  it("aceita o orçamento exato e rejeita um byte adicional sem remover a condição", async () => {
    const contexto = [{ nome: "Lead", texto: "" }];
    const custoInicial = new TextEncoder().encode(JSON.stringify({ fala: entrada.fala, contexto, referencias: [] })).length;
    contexto[0]!.texto = "x".repeat(ORCAMENTO_CONTEXTO_BYTES - custoInicial);
    expect((await selecionarFaqSemantica(pool, { ...entrada, contexto })).faq).toEqual(faq);
    m.conferir.mockClear();
    contexto[0]!.texto += "x";
    expect((await selecionarFaqSemantica(pool, { ...entrada, contexto })).motivo).toBe("contexto_excedido");
    expect(m.conferir).not.toHaveBeenCalled();
  });
  it("mais de cinco referências exigem reserva sem truncar a lista", async () => {
    const referencias = Array.from({ length: 6 }, () => ({ nome: "p", fonte_id: "f", versao_id: "v", trecho_id: "1" }));
    expect((await selecionarFaqSemantica(pool, { ...entrada, referencias })).motivo).toBe("contexto_excedido");
    expect(m.conferir).not.toHaveBeenCalled();
  });
  it("cancelamento durante a conferência descarta a resposta", async () => {
    const abort = new AbortController();
    m.conferir.mockImplementation(async () => {
      abort.abort();
      return { indice: 0, tipo: "pergunta", motivo: "faq_semantica_confirmada" };
    });
    expect((await selecionarFaqSemantica(pool, { ...entrada, signal: abort.signal })).motivo).toBe(
      "cancelado",
    );
  });
});
