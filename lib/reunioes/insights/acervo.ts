import "server-only";
import { query, queryOne } from "@/lib/db";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolverAcervoDoAgente } from "@/lib/ai/knowledge/busca";
import type { ConfiguracaoInsights } from "./contratos";
import type { PoolClient } from "pg";
const SELECIONAR_AGENTE = `select a.id,a.published_version_id as versao_id,a.active_kb_version_id as legado_id,a.updated_at::text as atualizada_em,
  (select v.knowledge_source_ids from public.ai_agent_versions v where v.organization_id=a.organization_id and v.id=a.published_version_id) as fontes_ids
  from public.ai_agents a where a.organization_id=$1 and a.id=$2 and a.is_active and a.archived_at is null`;

export interface MaterialInsights {
  id: string;
  nome: string;
  estado: string;
  versao_id: string | null;
  atualizada_em: string;
  versao_estado?: string | null;
  versao_ativa?: boolean | null;
  modelo?: string | null;
}
export interface AcervoInsights {
  ids: string[];
  assinatura: string;
  materiais: MaterialInsights[];
  agente: {
    id: string;
    versao_id: string | null;
    atualizada_em: string;
    legado_id?: string | null;
    fontes_ids?: string[] | null;
  } | null;
  documentos?: Array<{ id: string; estado: string; atualizada_em: string }>;
  reuniao_id?: string;
}

/** A mesma resolução de versão publicada do atendimento; nunca copia o acervo. */
export async function lerAcervoInsights(
  org: string,
  cfg: ConfiguracaoInsights,
  reuniao?: string,
): Promise<AcervoInsights> {
  let agente: AcervoInsights["agente"] = null;
  let herdadas: string[] = [];
  if (cfg.usar_acervo_agente && cfg.agente_id) {
    agente = await queryOne<NonNullable<AcervoInsights["agente"]>>(SELECIONAR_AGENTE, [
      org,
      cfg.agente_id,
    ]);
    if (!agente)
      throw Object.assign(new Error("acervo_indisponivel"), { name: "acervo_indisponivel" });
    herdadas = await resolverAcervoDoAgente(createAdminClient(), org, cfg.agente_id);
  }
  const selecionadas = [...new Set([...cfg.fontes_ids, ...herdadas])].sort();
  if (selecionadas.length > 20)
    throw Object.assign(new Error("acervo_limite"), { name: "acervo_limite" });
  const materiais = selecionadas.length
    ? await query<MaterialInsights>(
        `select s.id,s.name as nome,s.status as estado,s.active_kb_version_id as versao_id,s.updated_at::text as atualizada_em,v.status as versao_estado,v.is_active as versao_ativa,v.embedding_model as modelo
     from public.ai_knowledge_sources s left join public.ai_knowledge_versions v on v.organization_id=s.organization_id and v.id=s.active_kb_version_id
     where s.organization_id=$1 and s.id=any($2::uuid[]) and s.is_active order by s.id`,
        [org, selecionadas],
      )
    : [];
  const documentos = reuniao
    ? await query<{ id: string; estado: string; atualizada_em: string }>(
        "select id,estado,atualizada_em::text as atualizada_em from public.reunioes_insights_documentos where organization_id=$1 and reuniao_id=$2 and conteudo is not null order by id",
        [org, reuniao],
      )
    : [];
  return {
    ids: materiais
      .filter(
        (f) =>
          f.estado === "ready" &&
          f.versao_id &&
          f.versao_ativa !== false &&
          (!f.versao_estado || f.versao_estado === "ready"),
      )
      .map((f) => f.id),
    assinatura: JSON.stringify({ agente, selecionadas, materiais, documentos }),
    materiais,
    agente,
    documentos,
    reuniao_id: reuniao,
  };
}

/** Segura as linhas até a publicação; uma revogação concorrente vence antes ou depois do cartão. */
export async function travarAcervoInsights(
  db: PoolClient,
  org: string,
  cfg: ConfiguracaoInsights,
  antes: AcervoInsights,
) {
  if (antes.agente) {
    const { rows } = await db.query<NonNullable<AcervoInsights["agente"]>>(
      `${SELECIONAR_AGENTE} for share of a`,
      [org, cfg.agente_id],
    );
    if (JSON.stringify(rows[0]) !== JSON.stringify(antes.agente)) return false;
    if (antes.agente.versao_id && antes.agente.fontes_ids !== undefined) {
      const versao = await db.query<{ knowledge_source_ids: string[] | null }>(
        "select knowledge_source_ids from public.ai_agent_versions where organization_id=$1 and id=$2 for share",
        [org, antes.agente.versao_id],
      );
      if (
        JSON.stringify(versao.rows[0]?.knowledge_source_ids) !==
        JSON.stringify(antes.agente.fontes_ids)
      )
        return false;
    }
  }
  const { rows } = await db.query<MaterialInsights>(
    `select s.id,s.name as nome,s.status as estado,s.active_kb_version_id as versao_id,s.updated_at::text as atualizada_em,v.status as versao_estado,v.is_active as versao_ativa,v.embedding_model as modelo
     from public.ai_knowledge_sources s left join public.ai_knowledge_versions v on v.organization_id=s.organization_id and v.id=s.active_kb_version_id
     where s.organization_id=$1 and s.id=any($2::uuid[]) and s.is_active order by s.id for share of s`,
    [org, antes.materiais.map((f) => f.id)],
  );
  if (JSON.stringify(rows) !== JSON.stringify(antes.materiais)) return false;
  const versoesIds = [
    ...new Set(antes.materiais.map((m) => m.versao_id).filter((v): v is string => !!v)),
  ];
  if (versoesIds.length) {
    const { rows: versoes } = await db.query<{
      id: string;
      status: string;
      is_active: boolean;
      embedding_model: string | null;
    }>(
      "select id,status,is_active,embedding_model from public.ai_knowledge_versions where organization_id=$1 and id=any($2::uuid[]) for share",
      [org, versoesIds],
    );
    if (
      versoes.length !== versoesIds.length ||
      antes.materiais.some((m) => {
        if (!m.versao_id) return false;
        const v = versoes.find((v) => v.id === m.versao_id);
        return (
          !v ||
          v.status !== m.versao_estado ||
          v.is_active !== m.versao_ativa ||
          v.embedding_model !== m.modelo
        );
      })
    )
      return false;
  }
  if (antes.reuniao_id) {
    const { rows: documentos } = await db.query(
      "select id,estado,atualizada_em::text as atualizada_em from public.reunioes_insights_documentos where organization_id=$1 and reuniao_id=$2 and conteudo is not null order by id for share",
      [org, antes.reuniao_id],
    );
    if (JSON.stringify(documentos) !== JSON.stringify(antes.documentos)) return false;
  }
  return true;
}
