import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { acessoConvidado, acessoPorConvite } from "@/lib/reunioes/service";
import { conviteSchema, paginaDaUrl, falhaReuniao } from "@/lib/reunioes/http";
import { lerTranscricao } from "@/lib/reunioes/transcricao/service";
export const dynamic = "force-dynamic";
export async function GET(req: Request, ctx: { params: Promise<{ convite: string }> }) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  try {
    const convite = conviteSchema.parse((await ctx.params).convite);
    const pagina = paginaDaUrl(req.url);
    if (
      await authRateLimited("reunioes-transcricao-convite", convite, {
        ip: 1800,
        id: 900,
        windowSec: 60,
      })
    )
      return fail("rate_limited", "Aguarde antes de tentar novamente.", 429, { requestId });
    const sala = await acessoPorConvite(convite);
    const sessao = (await cookies()).get("reuniao_" + sala.reuniaoId)?.value;
    const acesso = await acessoConvidado(convite, sessao);
    return ok(await lerTranscricao({ ...acesso, requestId }, pagina), {
      requestId,
      headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  } catch (e) {
    return falhaReuniao(e, requestId);
  }
}
