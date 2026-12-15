import "server-only";
import { query, queryOne } from "@/lib/db";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { audit } from "@/lib/audit";
import { ErroReuniao, obter, podeEncerrar, exigirAtivo, type AcessoReuniao } from "../service";
import { resolverStt } from "./configuracao";
import type { RetratoTranscricao, SessaoTranscricao, TrechoTranscricao } from "./contratos";

export async function lerTranscricao(
  a: AcessoReuniao,
  pagina: { antes?: string; depois?: string } = {},
): Promise<RetratoTranscricao> {
  const r = await obter(a);
  await encerrarVencidas(a.orgId, a.reuniaoId);
  const cfg = await queryOne<{ transcricao_habilitada: boolean }>(
    "select transcricao_habilitada from public.reunioes_config where organization_id=$1",
    [a.orgId],
  );
  const sessoes = await query<SessaoTranscricao>(
    `select id,estado,provedor,modelo,idioma,criada_em,encerrada_em,erro_codigo from public.reunioes_transcricoes where organization_id=$1 and reuniao_id=$2 order by criada_em desc limit 100`,
    [a.orgId, a.reuniaoId],
  );
  const trechos = await query<TrechoTranscricao>(
    `select t.id::text,t.sessao_id,t.participante_id,p.nome,t.texto,t.inicio_em,t.fim_em
    from public.reunioes_transcricao_trechos t join public.reunioes_participantes p on p.organization_id=t.organization_id and p.reuniao_id=t.reuniao_id and p.id=t.participante_id
    where t.organization_id=$1 and t.reuniao_id=$2 and ($3::bigint is null or t.id<$3) and ($4::bigint is null or t.id>$4)
    order by t.id ${pagina.depois ? "asc" : "desc"} limit 101`,
    [a.orgId, a.reuniaoId, pagina.antes ?? null, pagina.depois ?? null],
  );
  const parciais = await query<{ participante_id: string; nome: string; texto: string }>(
    `select p.id as participante_id,p.nome,x.value->>'texto' as texto
    from public.reunioes_transcricoes s cross join lateral jsonb_each(s.parciais) x
    join public.reunioes_participantes p on p.organization_id=s.organization_id and p.reuniao_id=s.reuniao_id and p.id::text=x.key
    where s.organization_id=$1 and s.reuniao_id=$2 and s.estado='ativa' and s.concessao_ate>now()
    and (x.value->>'expira_em')::timestamptz>now() and p.saiu_em is null limit 100`,
    [a.orgId, a.reuniaoId],
  );
  const lote = trechos.slice(0, 100);
  if (!pagina.depois) lote.reverse();
  // Depois do prazo não devolve texto antigo, mesmo se o cron estiver atrasado.
  const retido = await queryOne<{ vencido: boolean }>(
    `select r.estado='encerrada' and r.encerrada_em<now()-make_interval(days=>coalesce(c.retencao_dias,90)) as vencido from public.reunioes r left join public.reunioes_config c on c.organization_id=r.organization_id where r.organization_id=$1 and r.id=$2`,
    [a.orgId, a.reuniaoId],
  );
  return {
    habilitada: !!cfg?.transcricao_habilitada,
    configurado: !!(await resolverStt(a.orgId)),
    pode_controlar: !!a.usuarioId && podeEncerrar(r, a) && r.estado === "aberta",
    sessoes,
    trechos: retido?.vencido ? [] : lote,
    tem_anteriores: !retido?.vencido && trechos.length > 100,
    parciais,
  };
}

export async function controlarTranscricao(
  a: AcessoReuniao,
  acao: "iniciar" | "pausar",
  opcoes: { somentePrimeiraVez?: boolean } = {},
) {
  await exigirAtivo(a.orgId);
  const cfg = await resolverStt(a.orgId);
  if (acao === "iniciar" && !cfg)
    throw new ErroReuniao(
      "validation_error",
      "Conecte um serviço de transcrição em Configurar antes de iniciar.",
      422,
    );
  await encerrarVencidas(a.orgId, a.reuniaoId);
  const db = await getRequestPool().connect();
  try {
    await db.query("begin");
    const r = (
      await db.query<{ estado: string; criador_id: string | null }>(
        "select estado,criador_id from public.reunioes where organization_id=$1 and id=$2 for update",
        [a.orgId, a.reuniaoId],
      )
    ).rows[0];
    if (!r) throw new ErroReuniao("not_found", "Reunião não encontrada.", 404);
    if (!a.usuarioId || (!a.administra && r.criador_id !== a.usuarioId))
      throw new ErroReuniao(
        "forbidden",
        "Só o organizador ou a gestão pode controlar a transcrição.",
        403,
      );
    if (r.estado !== "aberta")
      throw new ErroReuniao(
        "conflict",
        "A transcrição só pode ser iniciada durante a reunião.",
        409,
      );
    if (opcoes.somentePrimeiraVez && acao === "iniciar") {
      const anterior = await db.query(
        "select id from public.reunioes_transcricoes where organization_id=$1 and reuniao_id=$2 limit 1",
        [a.orgId, a.reuniaoId],
      );
      if (anterior.rows.length) {
        await db.query("commit");
        return lerTranscricao(a);
      }
    }
    const ativa = (
      await db.query<{ id: string; estado: string }>(
        "select id,estado from public.reunioes_transcricoes where organization_id=$1 and reuniao_id=$2 and estado in ('aguardando','ativa','parando') for update",
        [a.orgId, a.reuniaoId],
      )
    ).rows[0];
    if (acao === "iniciar") {
      const org = (
        await db.query<{ transcricao_habilitada: boolean }>(
          "select transcricao_habilitada from public.reunioes_config where organization_id=$1",
          [a.orgId],
        )
      ).rows[0];
      if (!org?.transcricao_habilitada)
        throw new ErroReuniao(
          "forbidden",
          "Ative a transcrição nas configurações desta empresa.",
          403,
        );
      if (ativa?.estado === "parando")
        throw new ErroReuniao(
          "conflict",
          "Aguarde a pausa da transcrição antes de iniciar novamente.",
          409,
        );
      if (!ativa && cfg)
        await db.query(
          `insert into public.reunioes_transcricoes(organization_id,reuniao_id,solicitante_id,provedor,modelo,idioma,regiao) values($1,$2,$3,$4,$5,$6,$7)`,
          [a.orgId, a.reuniaoId, a.usuarioId, cfg.provedor, cfg.modelo, cfg.idioma, cfg.regiao],
        );
    } else if (ativa)
      await db.query(
        `update public.reunioes_transcricoes set estado=case when estado='aguardando' and concessao is null then 'pausada' else 'parando' end,parada_em=coalesce(parada_em,now()),parciais='{}' where organization_id=$1 and id=$2`,
        [a.orgId, ativa.id],
      );
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
  void audit({
    action: acao === "iniciar" ? "reunioes.transcricao_iniciada" : "reunioes.transcricao_pausada",
    organizationId: a.orgId,
    actorUserId: a.usuarioId,
    resourceType: "reunioes",
    resourceId: a.reuniaoId,
    requestId: a.requestId,
  });
  return lerTranscricao(a);
}

/** Também roda sem o serviço de mídia: dado vencido não depende do fornecedor. */
export async function manterTranscricoes() {
  if (
    !(
      await queryOne<{ existe: boolean }>(
        "select to_regclass('public.reunioes_transcricoes') is not null as existe",
      )
    )?.existe
  )
    return;
  await query(`update public.reunioes_transcricoes s set estado=case when r.estado in ('encerrando','encerrada') then 'concluida' when s.estado='parando' then 'pausada' else 'falhou' end,
    encerrada_em=now(),erro_codigo=case when s.estado in ('aguardando','ativa') and r.estado='aberta' then 'servico_ausente' else null end,parciais='{}',concessao=null,concessao_ate=null
    from public.reunioes r where r.organization_id=s.organization_id and r.id=s.reuniao_id and s.estado in ('aguardando','ativa','parando')
    and (r.estado in ('encerrando','encerrada') or (s.concessao is not null and s.concessao_ate<now()) or (s.concessao is null and s.criada_em<now()-interval '30 seconds'))`);
  await query(
    `update public.reunioes_transcricoes s set parciais='{}' where parciais<>'{}' and (s.estado<>'ativa' or not exists(select 1 from public.reunioes r join public.contacts c on c.organization_id=r.organization_id and c.id=r.contato_id where r.organization_id=s.organization_id and r.id=s.reuniao_id and not c.is_anonymized) and exists(select 1 from public.reunioes r where r.organization_id=s.organization_id and r.id=s.reuniao_id and r.contato_id is not null))`,
  );
  const podadas = await query<{
    organization_id: string;
    total: string;
  }>(`with apagadas as (delete from public.reunioes_transcricao_trechos where id in
    (select t.id from public.reunioes_transcricao_trechos t join public.reunioes r on r.organization_id=t.organization_id and r.id=t.reuniao_id left join public.reunioes_config c on c.organization_id=r.organization_id
    where r.estado='encerrada' and r.encerrada_em<now()-make_interval(days=>coalesce(c.retencao_dias,90)) order by t.id limit 1000) returning organization_id)
    select organization_id,count(*)::text as total from apagadas group by organization_id`);
  for (const p of podadas)
    void audit({
      action: "retention.sweep_run",
      organizationId: p.organization_id,
      metadata: { reunioes_transcricao_trechos: Number(p.total) },
    });
}

async function encerrarVencidas(orgId: string, reuniaoId: string) {
  await query(
    `update public.reunioes_transcricoes set estado=case when estado='parando' then 'pausada' else 'falhou' end,erro_codigo=case when estado='parando' then null else 'servico_ausente' end,encerrada_em=now(),parciais='{}',concessao=null,concessao_ate=null where organization_id=$1 and reuniao_id=$2 and estado in ('aguardando','ativa','parando') and (concessao_ate<now() or concessao is null and criada_em<now()-interval '30 seconds')`,
    [orgId, reuniaoId],
  );
}
