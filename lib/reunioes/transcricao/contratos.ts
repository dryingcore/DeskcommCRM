import { z } from "zod";
import catalogo from "./provedores.json";

export const PROVEDORES_STT = catalogo;
export const opcoesSttSchema = z
  .object({
    provedor: z.enum(["deepgram"]),
    modelo: z.enum(["nova-3", "nova-2"]).default("nova-3"),
    idioma: z.enum(["pt-BR", "pt-PT", "en", "es", "multi"]).default("pt-BR"),
    regiao: z.enum(["global", "eu"]).default("global"),
  })
  .strict();
export const salvarSttSchema = opcoesSttSchema
  .extend({
    chave: z.string().trim().min(20).max(1024).optional(),
    usar_padrao: z.boolean().optional(),
  })
  .strict();
export type OpcoesStt = z.infer<typeof opcoesSttSchema>;
export interface CredencialStt extends OpcoesStt {
  chave: string;
}
export interface EstadoStt {
  configurado: boolean;
  origem: "empresa" | "instalacao" | "ausente";
  last4: string | null;
  opcoes: OpcoesStt;
  provedores: Array<{ id: string; nome: string }>;
}
export interface SessaoTranscricao {
  id: string;
  estado: "aguardando" | "ativa" | "parando" | "pausada" | "concluida" | "falhou";
  provedor: string;
  modelo: string;
  idioma: string;
  criada_em: string;
  encerrada_em: string | null;
  erro_codigo: string | null;
}
export interface TrechoTranscricao {
  id: string;
  sessao_id: string;
  participante_id: string;
  nome: string;
  texto: string | null;
  inicio_em: string;
  fim_em: string;
}
export interface RetratoTranscricao {
  habilitada: boolean;
  configurado: boolean;
  pode_controlar: boolean;
  sessoes: SessaoTranscricao[];
  trechos: TrechoTranscricao[];
  tem_anteriores: boolean;
  parciais: Array<{ participante_id: string; nome: string; texto: string }>;
}
export const erroTranscricaoSchema = z.enum([
  "provedor_indisponivel",
  "credencial_recusada",
  "limite_provedor",
  "servico_ausente",
  "conexao_perdida",
  "persistencia_indisponivel",
  "limite_duracao",
  "limite_participantes",
]);
export const eventoWorkerSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("buscar") }).strict(),
  z.object({ acao: z.literal("pulso"), sessao_id: z.uuid(), concessao: z.uuid() }).strict(),
  z
    .object({
      acao: z.literal("trecho"),
      sessao_id: z.uuid(),
      concessao: z.uuid(),
      fluxo_id: z.uuid(),
      participante_id: z.uuid(),
      inicio_em: z.iso.datetime(),
      fim_em: z.iso.datetime(),
      texto: z.string().trim().min(1).max(8000),
      final: z.boolean(),
    })
    .strict(),
  z
    .object({
      acao: z.literal("finalizar"),
      sessao_id: z.uuid(),
      concessao: z.uuid(),
      erro: erroTranscricaoSchema.optional(),
    })
    .strict(),
]);
export function juntarTrechos(atuais: TrechoTranscricao[], novos: TrechoTranscricao[]) {
  const porId = new Map(atuais.map((t) => [t.id, t]));
  for (const trecho of novos) porId.set(trecho.id, trecho);
  return [...porId.values()].sort(
    (a, b) =>
      a.inicio_em.localeCompare(b.inicio_em) ||
      (BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0),
  );
}
