import "server-only";
import { lerConfiguracao } from "./configuracao";
import { lerAcervoInsights } from "./acervo";
import { query, queryOne } from "@/lib/db";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { audit } from "@/lib/audit";
import { ErroReuniao, exigirAtivo, obter, podeEncerrar, type AcessoReuniao } from "../service";
import {
  type ConfiguracaoInsights,
  type RetratoInsights,
  type Insight,
  type DocumentoInsights,
} from "./contratos";
import { urlPublica } from "./regras";
import { bloquearContatoReuniao, transacaoContato } from "./contato";
import { estimarTempoTranscricao } from "./tempos";

export async function acessoInsights(a: AcessoReuniao, configurar = false, escrever = false) {
  if (!a.usuarioId) throw new ErroReuniao("forbidden", "Insights são privados da equipe.", 403);
  await exigirAtivo(a.orgId);
  const r = await obter(a);
  const membro = await queryOne<{ autorizado: boolean }>(
    `select exists(select 1 from public.user_organizations u where u.organization_id=$1 and u.user_id=$3 and u.revoked_at is null and u.accepted_at is not null and u.role in ('agent','manager','admin'))
     and ($4::boolean or exists(select 1 from public.reunioes_participantes p where p.organization_id=$1 and p.reuniao_id=$2 and p.usuario_id=$3))
     and not exists(select 1 from public.contacts c where c.organization_id=$1 and c.id=$5 and c.is_anonymized)
     and not ($6::text='encerrada' and $7::timestamptz<now()-make_interval(days=>coalesce((select retencao_dias from public.reunioes_config where organization_id=$1),90))) as autorizado`,
    [a.orgId, a.reuniaoId, a.usuarioId, podeEncerrar(r, a), r.contato_id, r.estado, r.encerrada_em],
  );
  if (!membro?.autorizado || (configurar && !podeEncerrar(r, a)))
    throw new ErroReuniao("forbidden", "Você não tem acesso aos insights desta reunião.", 403);
  if (escrever && r.estado !== "aberta" && !(configurar && r.estado === "planejada"))
    throw new ErroReuniao("conflict", "Esta reunião não está aberta.", 409);
  return r;
}
export async function lerInsights(a: AcessoReuniao): Promise<RetratoInsights> {
  const r = await acessoInsights(a);
  const c = await lerConfiguracao(a.orgId, a.reuniaoId);
  const [insights, trabalhos, documentos, participantes, fontes, pesquisa, limite, agentes] =
    await Promise.all([
      query<Insight & { fala_finalizada_em: string | Date | null }>(
        `select i.id,i.tipo,i.pergunta,i.citacao,i.resposta,i.fontes,i.criada_em,i.origem,i.tempos_oportunidade,i.motivo_reserva,
        t.recebido_em as texto_recebido_em,t.fim_em as fala_finalizada_em,i.criada_em as publicada_em,e.recebimento_ate_tela_ms,e.incerteza_ms,p.nome as participante_nome,f.valor as feedback,j.tempos from public.reunioes_insights i
      join public.reunioes_insights_trabalhos j on j.organization_id=i.organization_id and j.reuniao_id=i.reuniao_id and j.id=i.trabalho_id
      join public.reunioes_participantes p on p.organization_id=j.organization_id and p.reuniao_id=j.reuniao_id and p.id=j.participante_id
      left join public.reunioes_transcricao_trechos t on t.organization_id=j.organization_id and t.reuniao_id=j.reuniao_id and t.id=j.trecho_id
      left join public.reunioes_insights_feedback f on f.organization_id=i.organization_id and f.reuniao_id=i.reuniao_id and f.insight_id=i.id and f.usuario_id=$3
      left join public.reunioes_insights_exibicoes e on e.organization_id=i.organization_id and e.reuniao_id=i.reuniao_id and e.insight_id=i.id and e.usuario_id=$3
      where i.organization_id=$1 and i.reuniao_id=$2 and i.pergunta is not null order by i.criada_em desc limit 50`,
        [a.orgId, a.reuniaoId, a.usuarioId],
      ),
      query<{ id: string; estado: string; erro: string | null }>(
        "select id,etapa,iniciada_em,finalizada_em,tempos,case when estado in ('aguardando','processando') and prazo_em<now() then 'falhou' else estado end as estado,case when estado in ('aguardando','processando') and prazo_em<now() then 'prazo_esgotado' else erro end as erro from public.reunioes_insights_trabalhos where organization_id=$1 and reuniao_id=$2 order by criada_em desc limit 10",
        [a.orgId, a.reuniaoId],
      ),
      query<DocumentoInsights>(
        "select id,nome,case when estado='aguardando' and atualizada_em<now()-interval '3 minutes' then 'falhou' else estado end as estado,erro from public.reunioes_insights_documentos where organization_id=$1 and reuniao_id=$2 and conteudo is not null order by criada_em desc limit 20",
        [a.orgId, a.reuniaoId],
      ),
      query<{ id: string; nome: string }>(
        "select id,nome,usuario_id is null as convidado from public.reunioes_participantes where organization_id=$1 and reuniao_id=$2 order by entrou_em limit 100",
        [a.orgId, a.reuniaoId],
      ),
      podeEncerrar(r, a)
        ? query<{ id: string; nome: string }>(
            "select id,name as nome from public.ai_knowledge_sources where organization_id=$1 and is_active order by name limit 200",
            [a.orgId],
          )
        : Promise.resolve([]),
      queryOne(
        "select organization_id from public.reunioes_insights_pesquisa where organization_id=$1 limit 1",
        [a.orgId],
      ),
      queryOne<{ atingido: boolean }>(
        `select (select count(*) from public.reunioes_insights_trabalhos where organization_id=$1 and reuniao_id=$2)>=300 or (select count(*) from public.reunioes_insights where organization_id=$1 and reuniao_id=$2 and pergunta is not null)>=$3 as atingido`,
        [a.orgId, a.reuniaoId, c.configuracao.limite_por_reuniao],
      ),
      podeEncerrar(r, a)
        ? query<{ id: string; nome: string }>(
            "select id,name as nome from public.ai_agents where organization_id=$1 and is_active and archived_at is null order by name limit 200",
            [a.orgId],
          )
        : Promise.resolve([]),
    ]);
  const acervo =
    c.configuracao.usar_acervo_agente && podeEncerrar(r, a)
      ? await lerAcervoInsights(a.orgId, c.configuracao).catch(() => null)
      : null;
  const relogio = await queryOne<{ agora: Date }>("select clock_timestamp() as agora");
  return {
    ...c,
    pode_configurar: podeEncerrar(r, a),
    pode_conectar_pesquisa: a.administra,
    insights: insights.map(({ fala_finalizada_em, ...insight }) => ({
      ...insight,
      transcricao_ms: estimarTempoTranscricao(fala_finalizada_em, insight.texto_recebido_em),
    })),
    trabalhos,
    documentos,
    participantes,
    fontes,
    agentes,
    acervo_agente: acervo?.materiais ?? [],
    servidor_em: relogio?.agora ? new Date(relogio.agora).toISOString() : undefined,
    pesquisa_configurada: !!pesquisa,
    limite_atingido: !!limite?.atingido,
  };
}
export async function configurarInsights(
  a: AcessoReuniao,
  revisao: number,
  configuracao: ConfiguracaoInsights,
) {
  await acessoInsights(a, true, true);
  if (configuracao.sites.some((s) => !urlPublica(s)))
    throw new ErroReuniao("validation_error", "Use endereços HTTPS públicos sem credenciais.", 422);
  if (configuracao.usar_acervo_agente) {
    try {
      await lerAcervoInsights(a.orgId, configuracao);
    } catch {
      throw new ErroReuniao(
        "validation_error",
        "Confira o agente e selecione até vinte materiais no total.",
        422,
      );
    }
  }
  const db = await getRequestPool().connect();
  try {
    await db.query("begin");
    await bloquearContatoReuniao(db, a.orgId, a.reuniaoId);
    await db.query(
      "insert into public.reunioes_insights_config(organization_id,reuniao_id) values($1,$2) on conflict do nothing",
      [a.orgId, a.reuniaoId],
    );
    const row = (
      await db.query<{ revisao: number }>(
        "select revisao from public.reunioes_insights_config where organization_id=$1 and reuniao_id=$2 for update",
        [a.orgId, a.reuniaoId],
      )
    ).rows[0];
    if (row?.revisao !== revisao)
      throw new ErroReuniao("conflict", "A configuração mudou. Atualize antes de salvar.", 409);
    const pessoas = await db.query(
      "select id from public.reunioes_participantes where organization_id=$1 and reuniao_id=$2 and id=any($3::uuid[])",
      [a.orgId, a.reuniaoId, configuracao.participantes_ids],
    );
    const fontes = await db.query(
      "select id from public.ai_knowledge_sources where organization_id=$1 and is_active and id=any($2::uuid[])",
      [a.orgId, configuracao.fontes_ids],
    );
    if (
      pessoas.rowCount !== configuracao.participantes_ids.length ||
      fontes.rowCount !== configuracao.fontes_ids.length
    )
      throw new ErroReuniao(
        "validation_error",
        "Confira os participantes e materiais selecionados.",
        422,
      );
    await db.query(
      "update public.reunioes_insights_config set configuracao=$3,revisao=revisao+1,usuario_id=$4,atualizada_em=now() where organization_id=$1 and reuniao_id=$2",
      [a.orgId, a.reuniaoId, JSON.stringify(configuracao), a.usuarioId],
    );
    await db.query(
      "update public.reunioes_insights_trabalhos set estado='cancelado',concessao=null where organization_id=$1 and reuniao_id=$2 and estado in ('aguardando','processando')",
      [a.orgId, a.reuniaoId],
    );
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
  void audit({
    action: "reunioes.insights_configurados",
    organizationId: a.orgId,
    actorUserId: a.usuarioId!,
    resourceType: "reunioes",
    resourceId: a.reuniaoId,
    requestId: a.requestId,
  });
  return { ok: true };
}
/** Telemetria informada pelo browser, nunca usada para autorização, orçamento ou cobrança. */
export async function medirExibicoes(
  a: AcessoReuniao,
  medicoes: Array<{
    insight_id: string;
    recebimento_ate_tela_ms: number;
    incerteza_ms: number;
  }>,
) {
  await acessoInsights(a);
  await query(
    `insert into public.reunioes_insights_exibicoes(organization_id,reuniao_id,insight_id,usuario_id,recebimento_ate_tela_ms,incerteza_ms)
    select $1,$2,i.id,$3,m.recebimento_ate_tela_ms,m.incerteza_ms
    from jsonb_to_recordset($4::jsonb) m(insight_id uuid,recebimento_ate_tela_ms integer,incerteza_ms integer)
    join public.reunioes_insights i on i.organization_id=$1 and i.reuniao_id=$2 and i.id=m.insight_id and i.pergunta is not null
    on conflict(insight_id,usuario_id) do nothing`,
    [a.orgId, a.reuniaoId, a.usuarioId, JSON.stringify(medicoes)],
  );
  void audit({
    action: "reunioes.insights_exibidos",
    organizationId: a.orgId,
    actorUserId: a.usuarioId,
    resourceType: "reunioes",
    resourceId: a.reuniaoId,
    requestId: a.requestId,
    metadata: { total: medicoes.length },
  });
  return { ok: true };
}
export async function solicitarInsight(a: AcessoReuniao, trecho: string, chave: string) {
  await acessoInsights(a, false, true);
  const c = await lerConfiguracao(a.orgId, a.reuniaoId);
  if (c.revisao === 0)
    throw new ErroReuniao(
      "conflict",
      "Aguarde o organizador preparar os insights desta reunião.",
      409,
    );
  if (!c.configuracao.habilitado)
    throw new ErroReuniao("conflict", "Ative os insights antes de analisar.", 409);
  const j = await transacaoContato(
    a.orgId,
    a.reuniaoId,
    async (db) =>
      (
        await db.query<{ id: string }>(
          `with novo as (
    insert into public.reunioes_insights_trabalhos(organization_id,reuniao_id,usuario_id,participante_id,trecho_id,revisao,chave,modo,texto)
    select $1,$2,$3,t.participante_id,t.id,$4,$5,'manual',t.texto from public.reunioes_transcricao_trechos t
    where t.organization_id=$1 and t.reuniao_id=$2 and t.id=$6::bigint and t.texto is not null
    and (select count(*) from public.reunioes_insights_trabalhos where organization_id=$1 and reuniao_id=$2)<300
    on conflict(organization_id,reuniao_id,chave) do nothing returning id
  ), evento as (insert into public.event_log(organization_id,event_type,entity_kind,entity_id,payload)
    select $1,'reunioes.insight_solicitado','reunioes',$2,jsonb_build_object('trabalho_id',id) from novo)
  select id from novo union all select id from public.reunioes_insights_trabalhos where organization_id=$1 and reuniao_id=$2 and chave=$5 limit 1`,
          [a.orgId, a.reuniaoId, a.usuarioId, c.revisao, chave, trecho],
        )
      ).rows[0],
  );
  if (!j)
    throw new ErroReuniao(
      "validation_error",
      "O trecho não está disponível ou o limite foi atingido.",
      422,
    );
  void audit({
    action: "reunioes.insight_solicitado",
    organizationId: a.orgId,
    actorUserId: a.usuarioId!,
    resourceType: "reunioes",
    resourceId: a.reuniaoId,
    requestId: a.requestId,
  });
  return j;
}
export async function registrarFeedback(a: AcessoReuniao, id: string, valor: string) {
  await acessoInsights(a);
  const rows = await query(
    `insert into public.reunioes_insights_feedback(organization_id,reuniao_id,insight_id,usuario_id,valor)
    select $1,$2,id,$3,$4 from public.reunioes_insights where organization_id=$1 and reuniao_id=$2 and id=$5
    on conflict(insight_id,usuario_id) do update set valor=excluded.valor returning insight_id`,
    [a.orgId, a.reuniaoId, a.usuarioId, valor, id],
  );
  if (!rows.length) throw new ErroReuniao("not_found", "Insight não encontrado.", 404);
  void audit({
    action: "reunioes.insight_avaliado",
    organizationId: a.orgId,
    actorUserId: a.usuarioId!,
    resourceType: "reunioes",
    resourceId: a.reuniaoId,
    metadata: { insight_id: id, valor },
    requestId: a.requestId,
  });
  return { ok: true };
}
export async function removerDocumento(a: AcessoReuniao, id: string) {
  await acessoInsights(a, true, true);
  await query(
    `with removido as (delete from public.reunioes_insights_documentos where organization_id=$1 and reuniao_id=$2 and id=$3 returning id)
    update public.reunioes_insights_config set revisao=revisao+1 where organization_id=$1 and reuniao_id=$2 and exists(select 1 from removido)`,
    [a.orgId, a.reuniaoId, id],
  );
  void audit({
    action: "reunioes.documento_removido",
    organizationId: a.orgId,
    actorUserId: a.usuarioId!,
    resourceType: "reunioes",
    resourceId: a.reuniaoId,
    requestId: a.requestId,
  });
  return { ok: true };
}

export async function reprocessarDocumento(a: AcessoReuniao, id: string) {
  await acessoInsights(a, true, true);
  const rows = await query(
    `with atual as (update public.reunioes_insights_documentos set estado='aguardando',erro=null,concessao=null,atualizada_em=now()
    where organization_id=$1 and reuniao_id=$2 and id=$3 and conteudo is not null
    and (estado='falhou' or (estado='aguardando' and atualizada_em<now()-interval '3 minutes')) returning id),
    invalida as (update public.reunioes_insights_config set revisao=revisao+1 where organization_id=$1 and reuniao_id=$2 and exists(select 1 from atual)),
    evento as (insert into public.event_log(organization_id,event_type,entity_kind,entity_id,payload)
      select $1,'reunioes.documento_enviado','reunioes',$2,jsonb_build_object('documento_id',id) from atual)
    select id from atual`,
    [a.orgId, a.reuniaoId, id],
  );
  if (!rows.length)
    throw new ErroReuniao(
      "conflict",
      "O documento já está sendo preparado ou não está disponível.",
      409,
    );
  void audit({
    action: "reunioes.documento_reprocessado",
    organizationId: a.orgId,
    actorUserId: a.usuarioId,
    resourceType: "reunioes",
    resourceId: a.reuniaoId,
    requestId: a.requestId,
  });
  return { ok: true };
}
