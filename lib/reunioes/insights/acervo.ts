import "server-only";
import { query, queryOne } from "@/lib/db";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolverAcervoDoAgente } from "@/lib/ai/knowledge/busca";
import type { ConfiguracaoInsights } from "./contratos";
import type { PoolClient } from "pg";

export interface MaterialInsights {
  id: string;
  nome: string;
  estado: string;
  versao_id: string | null;
  atualizada_em: string;
}
export interface AcervoInsights {
  ids: string[];
  assinatura: string;
  materiais: MaterialInsights[];
  agente: { id: string; versao_id: string | null; atualizada_em: string } | null;
}

/** A mesma resolução de versão publicada do atendimento; nunca copia o acervo. */
export async function lerAcervoInsights(org: string, cfg: ConfiguracaoInsights): Promise<AcervoInsights> {
  let agente: AcervoInsights["agente"] = null;
  let herdadas: string[] = [];
  if (cfg.usar_acervo_agente && cfg.agente_id) {
    agente = await queryOne<NonNullable<AcervoInsights["agente"]>>(
      "select id,published_version_id as versao_id,updated_at::text as atualizada_em from public.ai_agents where organization_id=$1 and id=$2 and is_active and archived_at is null",
      [org, cfg.agente_id],
    );
    if (!agente) throw Object.assign(new Error("acervo_indisponivel"), { name: "acervo_indisponivel" });
    herdadas = await resolverAcervoDoAgente(createAdminClient(), org, cfg.agente_id);
  }
  const selecionadas = [...new Set([...cfg.fontes_ids, ...herdadas])].sort();
  if (selecionadas.length > 20)
    throw Object.assign(new Error("acervo_limite"), { name: "acervo_limite" });
  const materiais = selecionadas.length ? await query<MaterialInsights>(
    `select id,name as nome,status as estado,active_kb_version_id as versao_id,updated_at::text as atualizada_em
     from public.ai_knowledge_sources where organization_id=$1 and id=any($2::uuid[]) and is_active order by id`,
    [org, selecionadas],
  ) : [];
  return {
    ids: materiais.filter((f) => f.estado === "ready" && f.versao_id).map((f) => f.id),
    assinatura: JSON.stringify({ agente, selecionadas, materiais }),
    materiais,
    agente,
  };
}

/** Segura as linhas até a publicação; uma revogação concorrente vence antes ou depois do cartão. */
export async function travarAcervoInsights(
  db: PoolClient, org: string, cfg: ConfiguracaoInsights, antes: AcervoInsights,
) {
  if (antes.agente) {
    const { rows } = await db.query<NonNullable<AcervoInsights["agente"]>>(
      "select id,published_version_id as versao_id,updated_at::text as atualizada_em from public.ai_agents where organization_id=$1 and id=$2 and is_active and archived_at is null for share",
      [org, cfg.agente_id],
    );
    if (JSON.stringify(rows[0]) !== JSON.stringify(antes.agente)) return false;
  }
  const { rows } = await db.query<MaterialInsights>(
    `select id,name as nome,status as estado,active_kb_version_id as versao_id,updated_at::text as atualizada_em
     from public.ai_knowledge_sources where organization_id=$1 and id=any($2::uuid[]) and is_active order by id for share`,
    [org, antes.materiais.map((f) => f.id)],
  );
  return JSON.stringify(rows) === JSON.stringify(antes.materiais);
}
