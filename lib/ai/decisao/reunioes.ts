import type pg from "pg";
import { costCentsComDegrau } from "@/lib/agent-engine/edge/llm/pricing";
import { logger } from "@/lib/logger";
import { scrubMessage } from "@/lib/sentry/scrub";
import type { Pergunta, Resposta } from "./cliente";
import type { EstadoDaTarefa } from "./config";
import { estadoDaTarefaNoPool, registrarFalhaQuePedeAcao } from "./pool";
import { decidirNoPonto, type DependenciasDoPonto } from "./ponto";
import { podeTentar, registrarFalha, registrarSucesso } from "./disjuntor";
import { TAREFA_DOS_INSIGHTS } from "./tarefas";

export const PERGUNTAS_DOS_INSIGHTS: Record<string, Pergunta> = {
  tipo: {
    tipo: "choice",
    instrucao:
      "Classifique somente a fala atual do lead. O contexto da equipe explica referências, mas não cria uma oportunidade.",
    criterios: {
      nenhuma:
        "Cumprimento, confirmação, narração ou fala sem pergunta, dúvida ou objeção comercial.",
      pergunta: "O lead faz uma pergunta comercial explícita.",
      objecao: "O lead apresenta uma resistência comercial que precisa ser tratada.",
      duvida: "O lead demonstra uma dúvida comercial.",
    },
  },
  assunto: {
    tipo: "choice",
    instrucao: "Qual é o assunto principal da fala atual?",
    criterios: {
      preco: "Preço, custo, pagamento ou desconto.",
      plano: "Plano, produto ou itens incluídos.",
      prazo: "Prazo, entrega ou implantação.",
      funcionamento: "Como funciona ou como usar.",
      outro: "Outro assunto comercial.",
    },
  },
  ambiguo: {
    tipo: "noul",
    instrucao:
      "Há referência sem resolução, condição omitida, correção/negação de uma informação anterior, ou necessidade de combinar assuntos para entender a fala?",
  },
  multiplas: {
    tipo: "noul",
    instrucao:
      "A fala contém duas ou mais perguntas ou objeções independentes que devem ser tratadas separadamente?",
  },
};
export interface ClassificacaoReuniao {
  estado: EstadoDaTarefa;
  tipo: "nenhuma" | "pergunta" | "objecao" | "duvida";
  assunto: string;
  confianca: number;
  ambiguo: number;
  multiplas: number;
  utilizavel: boolean;
}
function probabilidade(r: Resposta | undefined): number | null {
  return r?.tipo === "noul" && Number.isFinite(r.noul) && r.noul >= 0 && r.noul <= 1
    ? r.noul
    : null;
}
export function estadoClassificacaoReuniao(pool: pg.Pool, organizationId: string) {
  return estadoDaTarefaNoPool(pool, organizationId, TAREFA_DOS_INSIGHTS);
}
/** Só devolve sinais. O módulo de reuniões decide e publica a sugestão privada. */
export async function classificarReuniao(
  pool: pg.Pool,
  entrada: {
    organizationId: string;
    fala: string;
    contexto: unknown;
    referencias: unknown;
    trabalhoId?: string;
  },
  deps: DependenciasDoPonto = {},
): Promise<{ decisao: ClassificacaoReuniao | null; motivo: string }> {
  const estado = await estadoDaTarefaNoPool(pool, entrada.organizationId, TAREFA_DOS_INSIGHTS);
  const alvo = { organizationId: entrada.organizationId, tarefa: TAREFA_DOS_INSIGHTS.id };
  if (estado === "desligada") return { decisao: null, motivo: "desligada" };
  if (!podeTentar(alvo)) return { decisao: null, motivo: "disjuntor_aberto" };
  const r = await decidirNoPonto(
    {
      organizationId: entrada.organizationId,
      ponto: "reunioes_detectar_oportunidade",
      estado: {
        fala: scrubMessage(entrada.fala),
        contexto: scrubMessage(JSON.stringify(entrada.contexto)),
        referencias: scrubMessage(JSON.stringify(entrada.referencias)),
      },
      perguntas: PERGUNTAS_DOS_INSIGHTS,
      tetoMs: 1500,
    },
    deps,
  );
  if (!r.ok) {
    registrarFalha(alvo, r.motivo, Date.now(), r.retryAfterMs);
    await registrarFalhaQuePedeAcao(
      pool,
      { organizationId: entrada.organizationId, purpose: "reunioes_detectar_oportunidade" },
      r,
    );
    return { decisao: null, motivo: r.motivo };
  }
  const tipo = r.respostas.tipo,
    assunto = r.respostas.assunto;
  const ambiguo = probabilidade(r.respostas.ambiguo),
    multiplas = probabilidade(r.respostas.multiplas);
  if (
    tipo?.tipo !== "choice" ||
    assunto?.tipo !== "choice" ||
    ambiguo === null ||
    multiplas === null ||
    !["nenhuma", "pergunta", "objecao", "duvida"].includes(tipo.escolha)
  ) {
    registrarFalha(alvo, "resposta_ilegivel");
    return { decisao: null, motivo: "resposta_ilegivel" };
  }
  const selecionada = tipo.probabilidades[tipo.escolha];
  if (
    typeof selecionada !== "number" ||
    !Number.isFinite(selecionada) ||
    selecionada < 0 ||
    selecionada > 1 ||
    !Number.isFinite(tipo.confianca) ||
    tipo.confianca < 0 ||
    tipo.confianca > 1
  ) {
    registrarFalha(alvo, "resposta_ilegivel");
    return { decisao: null, motivo: "resposta_ilegivel" };
  }
  registrarSucesso(alvo);
  const confianca = Math.min(tipo.confianca, selecionada);
  const decisao: ClassificacaoReuniao = {
    estado,
    tipo: tipo.escolha as ClassificacaoReuniao["tipo"],
    assunto: assunto.escolha,
    confianca,
    ambiguo,
    multiplas,
    utilizavel: estado === "decidindo" && confianca >= 0.95 && ambiguo <= 0.05 && multiplas <= 0.05,
  };
  try {
    await pool.query(
      `with observacao as (
      insert into public.jev_observacoes(organization_id,tarefa,estado,rotulo_jev,probabilidade_jev,modelo,latencia_ms,job_id)
      values($1,'reunioes_insights',$2,$3,$4,$5,$6,$11))
      insert into public.llm_calls(organization_id,purpose,provider,model,input_tokens,output_tokens,cost_cents,latency_ms,status,origem_da_escolha)
      values($1,'reunioes_detectar_oportunidade','typesafe',$5,$7,$8,$9,$6,'ok',$10)`,
      [
        entrada.organizationId,
        estado,
        decisao.tipo,
        confianca,
        r.modelo,
        r.latenciaMs,
        r.uso.tokensDeEntrada,
        r.uso.tokensDeSaida,
        costCentsComDegrau(r.modelo, {
          inputTokens: r.uso.tokensDeEntrada,
          outputTokens: r.uso.tokensDeSaida,
          cacheReadTokens: 0,
          cacheWriteTokens: 0,
        }),
        estado === "decidindo" ? "jev" : "jev_observacao",
        entrada.trabalhoId ?? null,
      ],
    );
  } catch {
    logger.warn("reunioes.insights_observacao_indisponivel", {
      organization_id: entrada.organizationId,
    });
  }
  return {
    decisao,
    motivo: decisao.utilizavel
      ? "classificada"
      : estado === "observando"
        ? "observando"
        : confianca < 0.95 ? "baixa_confianca" : ambiguo > 0.05 ? "referencia_ambigua" : "multiplas_oportunidades",
  };
}

/** Só há concordância quando a LLM realmente classificou a mesma fala. */
export async function registrarConcordanciaReuniao(
  pool: pg.Pool,
  org: string,
  trabalho: string,
  rotulo: string,
) {
  try {
    await pool.query(
      "update public.jev_observacoes set rotulo_atual=$3 where organization_id=$1 and tarefa='reunioes_insights' and job_id=$2 and rotulo_atual is null",
      [org, trabalho, rotulo],
    );
  } catch {
    logger.warn("reunioes.insights_concordancia_indisponivel", { organization_id: org });
  }
}
