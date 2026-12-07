import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { roleAtLeast } from "@/lib/auth/types";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { participanteInterno } from "@/lib/reunioes/service";
import { idSchema, paginaDaUrl, falhaReuniao } from "@/lib/reunioes/http";
import { lerTranscricao, controlarTranscricao } from "@/lib/reunioes/transcricao/service";
type Contexto = { params: Promise<{ id: string }> };
export const dynamic = "force-dynamic";
async function atender(req: Request, ctx: Contexto, escrita: boolean) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  try {
    const id = idSchema.parse((await ctx.params).id);
    const dados = escrita
      ? z
          .object({ acao: z.enum(["iniciar", "pausar"]) })
          .strict()
          .parse(await req.json())
      : null;
    const pagina = paginaDaUrl(req.url);
    const auth = await requireRole("viewer", { requestId, resource: "reunioes" });
    if (!auth.ok) return auth.response;
    if (
      escrita &&
      (await authRateLimited("reunioes-transcricao", auth.user.id, {
        ip: 30,
        id: 20,
        windowSec: 60,
      }))
    )
      return fail("rate_limited", "Aguarde antes de tentar novamente.", 429, { requestId });
    const acesso = await participanteInterno({
      requestId,
      orgId: auth.org.orgId,
      reuniaoId: id,
      usuarioId: auth.user.id,
      participanteId: null,
      administra: roleAtLeast(auth.org.role, "manager"),
    });
    return ok(
      dados ? await controlarTranscricao(acesso, dados.acao) : await lerTranscricao(acesso, pagina),
      { requestId, headers: { "Cache-Control": "no-store" } },
    );
  } catch (e) {
    return falhaReuniao(e, requestId);
  }
}
export async function GET(req: Request, ctx: Contexto) {
  return atender(req, ctx, false);
}
export async function POST(req: Request, ctx: Contexto) {
  const bloqueio = await requireSupportWrite();
  if (bloqueio) return bloqueio;
  return atender(req, ctx, true);
}
