import "server-only";
import { queryOne } from "@/lib/db";
import { audit } from "@/lib/audit";
import { transacaoContato } from "./insights/contato";
import { acessoInsights } from "./insights/service";
import { CONFIGURACAO_INSIGHTS_NOVA } from "./insights/contratos";
import { controlarTranscricao } from "./transcricao/service";
import { ErroReuniao, type AcessoReuniao } from "./service";

/** Chamado somente depois da conexão do organizador. Remontar a tela não reativa pausas. */
export async function iniciarApoio(a: AcessoReuniao) {
  await acessoInsights(a, true, true);
  const linhas = await transacaoContato(
    a.orgId,
    a.reuniaoId,
    async (db) =>
      (
        await db.query<{ reuniao_id: string }>(
          `insert into public.reunioes_insights_config(organization_id,reuniao_id,configuracao,usuario_id,revisao)
    select r.organization_id,r.id,$3,$4,1 from public.reunioes r
    where r.organization_id=$1 and r.id=$2 and r.estado='aberta'
    and not exists(select 1 from public.contacts c where c.organization_id=r.organization_id and c.id=r.contato_id and c.is_anonymized)
    on conflict(organization_id,reuniao_id) do nothing returning reuniao_id`,
          [a.orgId, a.reuniaoId, JSON.stringify(CONFIGURACAO_INSIGHTS_NOVA), a.usuarioId],
        )
      ).rows,
  );
  if (linhas.length)
    void audit({
      action: "reunioes.insights_configurados",
      organizationId: a.orgId,
      actorUserId: a.usuarioId!,
      resourceType: "reunioes",
      resourceId: a.reuniaoId,
      requestId: a.requestId,
      metadata: { automatico: true },
    });
  const permitida = await queryOne<{ transcricao_habilitada: boolean }>(
    "select transcricao_habilitada from public.reunioes_config where organization_id=$1",
    [a.orgId],
  );
  if (!permitida?.transcricao_habilitada) return { transcricao: "desativada" as const };
  try {
    await controlarTranscricao(a, "iniciar", { somentePrimeiraVez: true });
    return { transcricao: "preparada" as const };
  } catch (e) {
    // Falta de configuração é uma saída visível; falha operacional continua sendo erro.
    if (e instanceof ErroReuniao && e.codigo === "validation_error")
      return { transcricao: "sem_provedor" as const };
    throw e;
  }
}
