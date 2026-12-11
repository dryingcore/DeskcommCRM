import { query, queryOne } from "@/lib/db";
import { audit } from "@/lib/audit";

/** Mesmo prazo do histórico: remove também os trechos vetoriais por FK. */
export async function manterInsights(requestId: string) {
  const existe = await queryOne<{ existe: boolean }>(
    "select to_regclass('public.reunioes_insights') is not null as existe",
  );
  if (!existe?.existe) return;
  await query(
    "update public.reunioes_insights_trabalhos set estado='falhou',erro='prazo_esgotado',concessao=null where id in (select id from public.reunioes_insights_trabalhos where estado in ('aguardando','processando') and prazo_em<now() order by prazo_em limit 1000)",
  );
  for (const tabela of [
    "reunioes_insights_documentos",
    "reunioes_insights_trabalhos",
    "reunioes_insights_config",
  ] as const) {
    const rows = await query<{ organization_id: string; total: string }>(`with removidos as (
      delete from public.${tabela} d using public.reunioes r
      where d.organization_id=r.organization_id and d.reuniao_id=r.id and (d.organization_id,d.reuniao_id) in (
        select r.organization_id,r.id from public.reunioes r left join public.reunioes_config c on c.organization_id=r.organization_id
        where r.estado='encerrada' and r.encerrada_em<now()-make_interval(days=>coalesce(c.retencao_dias,90))
        and exists(select 1 from public.${tabela} restante where restante.organization_id=r.organization_id and restante.reuniao_id=r.id)
        order by r.encerrada_em limit 20)
      returning d.organization_id) select organization_id,count(*)::text as total from removidos group by organization_id`);
    for (const r of rows)
      void audit({
        action: "retention.sweep_run",
        organizationId: r.organization_id,
        requestId,
        metadata: { tabela, total: Number(r.total) },
      });
  }
}
