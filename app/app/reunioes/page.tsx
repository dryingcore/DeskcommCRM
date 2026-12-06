import { z } from "zod";
import { notFound } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { ROLE_RANK } from "@/lib/auth/types";
import { ListaReunioes } from "@/components/reunioes/ListaReunioes";
export const dynamic = "force-dynamic";
export default async function ReunioesPage({
  searchParams,
}: {
  searchParams: Promise<{ contato_id?: string }>;
}) {
  const params = await searchParams;
  const contatoId = z.uuid().optional().safeParse(params.contato_id);
  if (!contatoId.success) notFound();
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org || !(await moduloLigado(createAdminClient(), "reunioes", org.orgId))) notFound();
  return (
    <ListaReunioes
      contatoId={contatoId.data}
      usuarioId={user.id}
      administra={ROLE_RANK[org.role] >= ROLE_RANK.manager}
      podeCriar={ROLE_RANK[org.role] >= ROLE_RANK.agent}
      podeConfigurar={org.role === "admin"}
    />
  );
}
