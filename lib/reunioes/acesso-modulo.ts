import { queryOne } from "@/lib/db";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { ehOperante } from "@/lib/organizacao/operante";
export class ErroReuniao extends Error {
  constructor(
    public codigo: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export async function exigirModulo(orgId?: string): Promise<void> {
  if (!(await moduloLigado(createAdminClient(), "reunioes", orgId)))
    throw new ErroReuniao("not_found", "Reunião não encontrada ou acesso indisponível.", 404);
}
export async function exigirAtivo(orgId: string): Promise<void> {
  const org = await queryOne<{ status: string }>(
    "select status from public.organizations where id=$1 limit 1",
    [orgId],
  );
  if (!ehOperante(org?.status))
    throw new ErroReuniao("forbidden", "Esta empresa está indisponível.", 403);
  await exigirModulo(orgId);
  const cfg = await queryOne<{ habilitado: boolean }>(
    "select habilitado from public.reunioes_config where organization_id=$1 limit 1",
    [orgId],
  );
  if (!cfg?.habilitado)
    throw new ErroReuniao("reunioes_desligadas", "Reuniões estão desativadas nesta empresa.", 403);
}
