import { queryOne } from "@/lib/db";
import { configuracaoInsightsSchema } from "./contratos";
export async function lerConfiguracao(org: string, reuniao: string) {
  const row = await queryOne<{ configuracao: unknown; revisao: number; usuario_id: string | null }>(
    "select configuracao,revisao,usuario_id from public.reunioes_insights_config where organization_id=$1 and reuniao_id=$2 limit 1",
    [org, reuniao],
  );
  return {
    configuracao: configuracaoInsightsSchema.parse(row?.configuracao ?? {}),
    revisao: row?.revisao ?? 0,
    usuario_id: row?.usuario_id ?? null,
  };
}
