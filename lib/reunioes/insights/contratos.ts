import { z } from "zod";
import { LIMITE_RESPOSTA_PRONTA } from "@/lib/ai/knowledge/faq-snapshot";

export const configuracaoInsightsSchema = z
  .object({
    habilitado: z.boolean().default(false),
    automatico: z.boolean().default(false),
    acompanhamento: z.enum(["convidados", "selecionados"]).default("selecionados"),
    objetivo: z.string().trim().max(2000).default(""),
    participantes_ids: z.array(z.uuid()).max(16).default([]),
    fontes_ids: z.array(z.uuid()).max(20).default([]),
    usar_acervo_agente: z.boolean().default(false),
    agente_id: z.uuid().nullable().default(null),
    respostas_prontas: z.boolean().default(false),
    web: z.enum(["desligada", "sites", "aberta"]).default("desligada"),
    sites: z.array(z.url().max(500)).max(10).default([]),
    limite_por_reuniao: z.number().int().min(1).max(100).default(30),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (d.usar_acervo_agente && !d.agente_id)
      ctx.addIssue({
        code: "custom",
        message: "Escolha o agente cujo conhecimento será utilizado.",
        path: ["agente_id"],
      });
    if (d.automatico && d.acompanhamento === "selecionados" && !d.participantes_ids.length)
      ctx.addIssue({
        code: "custom",
        message: "Escolha quem deve ser acompanhado.",
        path: ["participantes_ids"],
      });
    if (d.web === "sites" && !d.sites.length)
      ctx.addIssue({ code: "custom", message: "Informe os sites permitidos.", path: ["sites"] });
    if (
      new Set(d.participantes_ids).size !== d.participantes_ids.length ||
      new Set(d.fontes_ids).size !== d.fontes_ids.length
    )
      ctx.addIssue({ code: "custom", message: "Remova as escolhas repetidas." });
  });
export type ConfiguracaoInsights = z.infer<typeof configuracaoInsightsSchema>;
export const CONFIGURACAO_INSIGHTS = configuracaoInsightsSchema.parse({});
export const CONFIGURACAO_INSIGHTS_NOVA = configuracaoInsightsSchema.parse({
  habilitado: true,
  automatico: true,
  acompanhamento: "convidados",
});
export const acaoInsightsSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("iniciar_apoio") }).strict(),
  z.object({ acao: z.literal("reprocessar_documento"), documento_id: z.uuid() }).strict(),
  z
    .object({
      acao: z.literal("configurar"),
      revisao: z.number().int().nonnegative(),
      configuracao: configuracaoInsightsSchema,
    })
    .strict(),
  z
    .object({
      acao: z.literal("analisar"),
      trecho_id: z.string().regex(/^\d{1,18}$/),
      chave: z.uuid(),
    })
    .strict(),
  z
    .object({
      acao: z.literal("feedback"),
      insight_id: z.uuid(),
      valor: z.enum(["util", "incorreto", "descartado"]),
    })
    .strict(),
  z.object({ acao: z.literal("remover_documento"), documento_id: z.uuid() }).strict(),
  z
    .object({
      acao: z.literal("medir_exibicoes"),
      medicoes: z
        .array(
          z
            .object({
              insight_id: z.uuid(),
              recebimento_ate_tela_ms: z.number().int().min(0).max(86400000),
              incerteza_ms: z.number().int().min(0).max(60000),
            })
            .strict(),
        )
        .min(1)
        .max(50),
    })
    .strict(),
]);
export const deteccaoSchema = z
  .object({
    oportunidades: z
      .array(
        z
          .object({
            tipo: z.enum(["pergunta", "objecao", "duvida"]),
            pergunta: z.string().trim().min(5).max(500),
            citacao: z.string().trim().min(3).max(1000),
            pesquisar_web: z.boolean(),
            consulta_web: z.string().trim().max(180),
          })
          .strict(),
      )
      .max(3),
  })
  .strict();
export const respostaInsightSchema = z
  .object({
    resposta: z.string().trim().max(LIMITE_RESPOSTA_PRONTA),
    fundamento: z.string().trim().max(1500),
    proxima_pergunta: z.string().trim().max(500),
    fontes_ids: z.array(z.string().max(100)).max(8),
    sustentada: z.boolean(),
  })
  .strict();
/** Reserva sem pesquisa web: identifica e responde usando a mesma evidência. */
export const reservaUnificadaSchema = z
  .object({
    oportunidades: z
      .array(
        deteccaoSchema.shape.oportunidades.element
          .extend({
            resposta: respostaInsightSchema,
          })
          .strict(),
      )
      .max(3),
  })
  .strict();
export interface FonteInsight {
  id: string;
  nome: string;
  texto: string;
  origem: "acervo" | "documento" | "web";
  url?: string;
  consultada_em?: string;
  fonte_id?: string;
  versao_id?: string;
  faq_id?: string;
  similaridade?: number;
}
export interface Insight {
  id: string;
  tipo: "pergunta" | "objecao" | "duvida";
  pergunta: string | null;
  citacao: string | null;
  resposta: z.infer<typeof respostaInsightSchema> | null;
  fontes: FonteInsight[] | null;
  criada_em: string;
  participante_nome: string | null;
  feedback: string | null;
  /** Durações da análise que gerou o cartão, em milissegundos. */
  tempos?: Record<string, number> | null;
  origem?: "pronta" | "gerada" | null;
  tempos_oportunidade?: Record<string, number> | null;
  motivo_reserva?: string | null;
  texto_recebido_em?: string | null;
  /** Estimativa do fim do áudio até o texto final persistido; null não significa zero. */
  transcricao_ms?: number | null;
  publicada_em?: string | null;
  /** Mantém a régua histórica: recebimento do texto até a tela, sem transcrição. */
  recebimento_ate_tela_ms?: number | null;
  incerteza_ms?: number | null;
}
export interface DocumentoInsights {
  id: string;
  nome: string;
  estado: "aguardando" | "pronto" | "falhou";
  erro: string | null;
}
export interface RetratoInsights {
  configuracao: ConfiguracaoInsights;
  revisao: number;
  pode_configurar: boolean;
  pode_conectar_pesquisa: boolean;
  insights: Insight[];
  trabalhos: Array<{
    id: string;
    estado: string;
    erro: string | null;
    etapa?: "identificando" | "consultando" | "respondendo" | "validando" | null;
    iniciada_em?: string | null;
    finalizada_em?: string | null;
    tempos?: Record<string, number> | null;
  }>;
  documentos: DocumentoInsights[];
  participantes: Array<{ id: string; nome: string; convidado?: boolean }>;
  fontes: Array<{ id: string; nome: string }>;
  agentes?: Array<{ id: string; nome: string }>;
  acervo_agente?: Array<{ id: string; nome: string; estado: string }>;
  servidor_em?: string;
  pesquisa_configurada: boolean;
  limite_atingido: boolean;
}

/** Projeção de tela; a autorização de processamento usa fn_reunioes_participante_alvo no banco. */
export function participanteAcompanhado(
  cfg: ConfiguracaoInsights,
  p: { id: string; convidado?: boolean },
) {
  return cfg.acompanhamento === "convidados" ? !!p.convidado : cfg.participantes_ids.includes(p.id);
}
