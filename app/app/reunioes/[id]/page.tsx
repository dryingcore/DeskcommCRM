import { roleAtLeast } from "@/lib/auth/types";
import { notFound } from "next/navigation";
import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { idSchema } from "@/lib/reunioes/http";
import { obter } from "@/lib/reunioes/service";
import { SalaReuniao } from "@/components/reunioes/SalaReuniao";
export const dynamic = "force-dynamic";
export default async function ReuniaoPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!idSchema.safeParse(id).success) notFound();
  const user = await requireAuth();
  const org = await resolveActiveOrg(user);
  if (!org || !(await moduloLigado(createAdminClient(), "reunioes", org.orgId))) notFound();
  try {
    await obter({
      orgId: org.orgId,
      reuniaoId: id,
      usuarioId: user.id,
      participanteId: null,
      administra: false,
    });
  } catch {
    notFound();
  }
  return <SalaReuniao id={id} permitirInsights={roleAtLeast(org.role, "agent")} />;
}
