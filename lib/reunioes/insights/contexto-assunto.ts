import { queryOne } from "@/lib/db";
import { z } from "zod";
import type { PoolClient } from "pg";
import type { ReferenciaAssunto } from "./contexto";
import { normalizarPergunta } from "./contexto";
import type { AcervoInsights } from "./acervo";
import type { FaqRecuperada } from "./respostas-prontas";

const referenciasSchema = z
  .array(
    z.object({
      nome: z.string().min(1).max(80),
      fonte_id: z.uuid(),
      versao_id: z.uuid(),
      trecho_id: z.string().regex(/^\d{1,18}$/),
    }),
  )
  .max(5);
interface Escopo {
  org: string;
  reuniao: string;
  participante: string;
  revisao: number;
}
export async function lerReferenciasAssunto(
  e: Escopo,
  acervo: AcervoInsights,
): Promise<ReferenciaAssunto[]> {
  const row = await queryOne<{ referencias: unknown }>(
    `select referencias from public.reunioes_insights_contextos where organization_id=$1 and reuniao_id=$2 and participante_id=$3 and revisao=$4`,
    [e.org, e.reuniao, e.participante, e.revisao],
  );
  const r = referenciasSchema.safeParse(row?.referencias);
  return r.success
    ? r.data.filter((f) =>
        acervo.materiais.some(
          (m) => m.id === f.fonte_id && m.versao_id === f.versao_id && m.estado === "ready",
        ),
      )
    : [];
}

const DESCRICOES_DE_PLANO = new Set("que esta esse essa isso mais outro mensal anual para caro barato atual mesmo anterior melhor pior ideal".split(" "));
export function temMencaoDePlano(texto: string): boolean {
  const nome = [...normalizarPergunta(texto).matchAll(/\bplano\s+([a-z0-9_-]{2,40})\b/g)].at(-1)?.[1];
  return !!nome && !DESCRICOES_DE_PLANO.has(nome);
}

/** Guarda apenas nomes de plano que aparecem literalmente na fala e na FAQ. */
export function referenciasDaFala(
  texto: string,
  faqs: FaqRecuperada[],
  trecho: string,
): ReferenciaAssunto[] {
  const fala = normalizarPergunta(texto);
  if (/\b(nao|sem|exceto|mas|corrigindo|alias|outro|ou)\b/.test(fala)) return [];
  const nomes = [...fala.matchAll(/\bplano\s+([a-z0-9_-]{2,40})\b/g)].map((m) => m[1]!);
  const ultima = nomes.at(-1);
  if (!ultima || DESCRICOES_DE_PLANO.has(ultima)) return [];
  const fonte = faqs.find((f) => normalizarPergunta(f.pergunta).includes(`plano ${ultima}`));
  return fonte
    ? [{ nome: ultima, fonte_id: fonte.fonte_id, versao_id: fonte.versao_id, trecho_id: trecho }]
    : [];
}

/** Dentro da publicação protegida pelo mutex do contato e pela revisão da reunião. */
export async function guardarReferenciasAssunto(
  db: PoolClient,
  e: Escopo,
  referencias: ReferenciaAssunto[],
) {
  await db.query(
    `insert into public.reunioes_insights_contextos(organization_id,reuniao_id,participante_id,revisao,referencias)
    values($1,$2,$3,$4,$5::jsonb) on conflict(organization_id,reuniao_id,participante_id)
    do update set revisao=excluded.revisao,referencias=excluded.referencias,atualizada_em=now()`,
    [e.org, e.reuniao, e.participante, e.revisao, JSON.stringify(referencias.slice(-5))],
  );
}
