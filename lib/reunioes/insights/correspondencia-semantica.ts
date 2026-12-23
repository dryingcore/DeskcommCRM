import type pg from "pg";
import { validarCorrespondenciaFaq } from "@/lib/ai/decisao/reunioes-faq";
import type { DependenciasDoPonto } from "@/lib/ai/decisao/ponto";
import { LIMITE_RESPOSTA_PRONTA } from "@/lib/ai/knowledge/faq-snapshot";
import {
  normalizarPergunta,
  ORCAMENTO_CONTEXTO_BYTES,
  type FalaContexto,
  type ReferenciaAssunto,
} from "./contexto";
import { referenciasDaFala, temMencaoDePlano } from "./contexto-assunto";
import { perguntasLexicalmenteIguais, type FaqRecuperada } from "./respostas-prontas";

export interface EntradaCorrespondenciaFaq {
  organizationId: string;
  fala: string;
  contexto: FalaContexto[];
  candidatas: FaqRecuperada[];
  referencias: ReferenciaAssunto[];
  bloqueadas: string[];
  referenciaInvalida?: boolean;
  trabalhoId?: string;
  signal?: AbortSignal;
}

export interface ResultadoCorrespondenciaFaq {
  faq: FaqRecuperada | null;
  tipo?: "pergunta" | "objecao" | "duvida";
  motivo: string;
  latenciaMs?: number;
}

/** Só escolhe uma via da fila; nunca autoriza FAQ nem elimina contexto. */
export function perguntaIndependenteParaFila(fala: string): boolean {
  if (!fala.trim() || fala.length > 500 || (fala.match(/\?/g) ?? []).length > 1) return false;
  const texto = normalizarPergunta(fala);
  if (
    !/^(como|qual|quais|quanto|quando|onde|por que|o que|existe|existem|ha|tem|posso|podemos|voces)\b/.test(
      texto,
    )
  )
    return false;
  if (
    /\b(esse|essa|isso|desse|dessa|dele|dela|nesse|nessa|deste|desta|este|esta|aquele|aquela|anterior|mesmo|outro|tambem|alem|nao|sem|exceto|mas|corrigindo|alias|ou)\b/.test(
      texto,
    )
  )
    return false;
  if (/\be\b/i.test(fala.normalize("NFC"))) return false;
  if (/\b(plano|preco|caro|custo|valor|mensal|mensalidade|desconto|pagar)\b/.test(texto))
    return temMencaoDePlano(fala);
  // Interrogações elípticas continuam em sequência mesmo sem pronome explícito.
  return /\b(suporte|atendimento|teste|testar|cancelamento|cancelar|implantacao|treinamento|entrega|internet|integracao|integracoes|dados|cartao)\b/.test(
    texto,
  );
}

/** Um bloqueio de referência não é uma negação independente do histórico. */
export function avaliarContextoDaFaq(
  fala: string,
  contexto: FalaContexto[],
  candidatas: FaqRecuperada[],
  referencias: ReferenciaAssunto[],
): { referenciaInvalida: boolean; contextoModificador: boolean } {
  const normalizada = normalizarPergunta(fala);
  const dependente =
    /\b(plano|preco|caro|custo|valor|mensal|desconto|pagar|esse|essa|isso|desse|dessa|dele|dela|nesse|nessa|este|esta|aquele|aquela|anterior|mesmo|outro)\b/.test(
      normalizada,
    );
  const mencao = [...contexto, { texto: fala, nome: "", id: "0" }]
    .reverse()
    .find((c) => temMencaoDePlano(c.texto));
  const explicitas = mencao ? referenciasDaFala(mencao.texto, candidatas, mencao.id ?? "0") : [];
  const pronome =
    /\b(esse|essa|isso|desse|dessa|dele|dela|nesse|nessa|aquele|aquela|anterior|mesmo|outro)\b/.test(
      normalizada,
    );
  return {
    referenciaInvalida:
      dependente &&
      ((!!mencao && !explicitas.length) || (pronome && !explicitas.length && !referencias.length)),
    // Este sinal sozinho não autoriza nem proíbe: o JEV precisa confirmar se a
    // condição pertence ao assunto atual, sem apagar a frase do seu estado.
    contextoModificador: contexto.some((c) =>
      /\b(nao|sem|exceto|mas|corrigindo|alias|outro|trocar|mudou)\b/.test(
        normalizarPergunta(c.texto),
      ),
    ),
  };
}

function preservaValores(fala: string, faq: FaqRecuperada): boolean {
  const material = `${faq.pergunta}\n${faq.resposta}`;
  const numeros = (texto: string): string[] => texto.match(/\d+(?:[.,]\d+)*/g) ?? [];
  if (numeros(fala).some((n) => !numeros(material).includes(n))) return false;
  const moedas = (texto: string): string[] =>
    texto.match(/(?:US\$|R\$|€|£|¥|\$|\b(?:BRL|USD|EUR|GBP)\b)/giu)?.map((m) => m.toUpperCase()) ??
    [];
  if (moedas(fala).some((m) => !moedas(material).includes(m))) return false;
  if (fala.includes("%") && !material.includes("%")) return false;
  // Símbolos de comparação e sinal não podem desaparecer numa paráfrase.
  const operadores = (texto: string): string[] => texto.match(/[<>≤≥−]|(?<!\p{L})-\s*\d/gu) ?? [];
  return operadores(fala).every((s) => operadores(material).includes(s));
}

/** Recebe candidatos vetoriais já reidratados. Score nunca autoriza uma cópia. */
export async function selecionarFaqSemantica(
  pool: pg.Pool,
  entrada: EntradaCorrespondenciaFaq,
  deps: DependenciasDoPonto = {},
): Promise<ResultadoCorrespondenciaFaq> {
  const reserva = (motivo: string): ResultadoCorrespondenciaFaq => ({ faq: null, motivo });
  if (entrada.signal?.aborted) return reserva("cancelado");
  const custo = new TextEncoder().encode(JSON.stringify({
    fala: entrada.fala,
    contexto: entrada.contexto,
    referencias: entrada.referencias,
  })).length;
  // Não truncar uma condição só para caber no transporte semântico.
  if (
    custo > ORCAMENTO_CONTEXTO_BYTES ||
    entrada.contexto.length > 16 ||
    entrada.referencias.length > 5
  )
    return reserva("contexto_excedido");
  if (
    entrada.candidatas.some((a, n) =>
      entrada.candidatas
        .slice(n + 1)
        .some(
          (b) =>
            a.faq_id === b.faq_id &&
            (a.pergunta !== b.pergunta || a.resposta !== b.resposta || a.versao_id !== b.versao_id),
        ),
    )
  )
    return reserva("faq_conflitante");
  const candidatas = [...new Map(entrada.candidatas.map((c) => [c.faq_id, c])).values()];
  if (!candidatas.length || candidatas.length > 5) return reserva("faq_sem_correspondencia");
  if (
    candidatas.some(
      (c) =>
        !c.pergunta.trim() ||
        c.pergunta.length > 600 ||
        !c.resposta.trim() ||
        c.resposta.length > LIMITE_RESPOSTA_PRONTA,
    )
  )
    return reserva("faq_incompleta");
  if (
    entrada.referenciaInvalida ||
    avaliarContextoDaFaq(entrada.fala, entrada.contexto, candidatas, entrada.referencias)
      .referenciaInvalida
  )
    return reserva("referencia_ambigua");
  if (
    candidatas.some((a, n) =>
      candidatas
        .slice(n + 1)
        .some(
          (b) => perguntasLexicalmenteIguais(a.pergunta, b.pergunta) && a.resposta !== b.resposta,
        ),
    )
  )
    return reserva("faq_conflitante");
  const conferida = await validarCorrespondenciaFaq(
    pool,
    {
      organizationId: entrada.organizationId,
      fala: entrada.fala,
      contexto: entrada.contexto,
      referencias: entrada.referencias,
      candidatas: candidatas.map((c) => ({ pergunta: c.pergunta, resposta: c.resposta })),
      trabalhoId: entrada.trabalhoId,
    },
    deps,
  );
  if (entrada.signal?.aborted) return reserva("cancelado");
  const faq = conferida.indice === null ? undefined : candidatas[conferida.indice];
  if (!faq || !conferida.tipo)
    return { ...reserva(conferida.motivo), latenciaMs: conferida.latenciaMs };
  if (entrada.bloqueadas.includes(faq.faq_id))
    return { ...reserva("faq_marcada_incorreta"), latenciaMs: conferida.latenciaMs };
  if (!preservaValores(entrada.fala, faq))
    return { ...reserva("faq_condicao_incompativel"), latenciaMs: conferida.latenciaMs };
  return { faq, tipo: conferida.tipo, motivo: conferida.motivo, latenciaMs: conferida.latenciaMs };
}
