import { notFound } from "next/navigation";
import { conviteSchema } from "@/lib/reunioes/http";
import { SalaReuniao } from "@/components/reunioes/SalaReuniao";
export const dynamic = "force-dynamic";
export const metadata = {
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};
export default async function ConviteReuniaoPage({
  params,
}: {
  params: Promise<{ convite: string }>;
}) {
  const { convite } = await params;
  if (!conviteSchema.safeParse(convite).success) notFound();
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-screen-2xl flex-col bg-background p-3">
      <SalaReuniao convite={convite} />
    </main>
  );
}
