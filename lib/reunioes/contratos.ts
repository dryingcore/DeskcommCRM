import { z } from "zod";

export const criarReuniaoSchema = z
  .object({
    titulo: z.string().trim().min(1).max(160),
    contato_id: z.uuid().optional(),
    agendada_em: z.iso.datetime({ offset: true }).optional(),
    chave: z.uuid(),
  })
  .strict();
export const mensagemSchema = z
  .object({ texto: z.string().trim().min(1).max(4000), chave: z.uuid() })
  .strict();
export const convidadoSchema = z.object({ nome: z.string().trim().min(1).max(80) }).strict();
export const configuracaoSchema = z
  .object({
    habilitado: z.boolean(),
    retencao_dias: z.number().int().min(1).max(3650),
    transcricao_habilitada: z.boolean().optional(),
  })
  .strict();
export const maoSchema = z.object({ levantada: z.boolean() }).strict();
export const REACOES = ["👍", "👏", "❤️", "😂", "🎉", "🤔"] as const;
export const reacaoSchema = z.object({ emoji: z.enum(REACOES) }).strict();

export interface Reuniao {
  id: string;
  organization_id: string;
  titulo: string;
  criador_id: string | null;
  contato_id: string | null;
  sala: string;
  estado: "planejada" | "aberta" | "encerrando" | "encerrada";
  agendada_em: string | null;
  criada_em: string;
  encerrada_em: string | null;
}
export interface Participante {
  id: string;
  nome: string;
  usuario_id: string | null;
  convidado?: boolean;
  mao_levantada: boolean;
  entrou_em: string;
  saiu_em: string | null;
}
export interface Mensagem {
  id: string;
  participante_id: string;
  nome: string;
  texto: string | null;
  criada_em: string;
  chave_cliente: string;
}
export interface Configuracao {
  habilitado: boolean;
  retencao_dias: number;
  servidor_pronto: boolean;
  transcricao_habilitada?: boolean;
}
export interface RetratoReuniao {
  reuniao: Reuniao;
  participantes: Participante[];
  mensagens: Mensagem[];
  participante_id: string | null;
  pode_encerrar: boolean;
  tem_anteriores: boolean;
}
export interface CredenciaisSala {
  token: string;
  url: string;
  participante_id: string;
}

/** Segmentos recebidos não escolhem autor nem relógio: ambos vêm do receptor/LiveKit. */
export function lerReacao(bytes: Uint8Array): (typeof REACOES)[number] | null {
  if (bytes.byteLength > 128) return null;
  try {
    const v = reacaoSchema.safeParse(JSON.parse(new TextDecoder().decode(bytes)));
    return v.success ? v.data.emoji : null;
  } catch {
    return null;
  }
}
export function juntarMensagens(atuais: Mensagem[], novas: Mensagem[]): Mensagem[] {
  const porId = new Map(atuais.map((m) => [m.id, m]));
  for (const m of novas) porId.set(m.id, m);
  return [...porId.values()].sort((a, b) =>
    BigInt(a.id) < BigInt(b.id) ? -1 : BigInt(a.id) > BigInt(b.id) ? 1 : 0,
  );
}
