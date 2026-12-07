import { randomUUID } from "node:crypto";
import { z } from "zod";
import {
  requirePlatformAdminEscrita,
  falhaDaEscritaDePlatformAdmin,
} from "@/lib/auth/requirePlatformAdmin";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { testarStt } from "@/lib/reunioes/transcricao/configuracao";
import { falhaReuniao } from "@/lib/reunioes/http";
export async function POST(req: Request) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const bloqueio = await requireSupportWrite();
  if (bloqueio) return bloqueio;
  let auth;
  try {
    auth = await requirePlatformAdminEscrita();
  } catch (e) {
    return falhaDaEscritaDePlatformAdmin(e, requestId);
  }
  try {
    z.object({})
      .strict()
      .parse(await req.json());
    if (
      await authRateLimited("reunioes-stt-plataforma", auth.user.id, {
        ip: 10,
        id: 5,
        windowSec: 60,
      })
    )
      return fail("rate_limited", "Aguarde antes de tentar novamente.", 429, { requestId });
    const resultado = await testarStt();
    void audit({
      action: "reunioes.stt_testado",
      actorUserId: auth.user.id,
      actingAsPlatformAdmin: true,
      requestId,
    });
    return ok(resultado, { requestId });
  } catch (e) {
    return falhaReuniao(e, requestId);
  }
}
