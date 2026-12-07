import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { audit } from "@/lib/audit";
import { falhaReuniao } from "@/lib/reunioes/http";
import { exigirModulo } from "@/lib/reunioes/service";
import { estadoStt, salvarStt, testarStt } from "@/lib/reunioes/transcricao/configuracao";
import { salvarSttSchema } from "@/lib/reunioes/transcricao/contratos";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const auth = await requireRole("admin", { requestId, resource: "reunioes" });
  if (!auth.ok) return auth.response;
  try {
    return ok(await estadoStt(auth.org.orgId), {
      requestId,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return falhaReuniao(e, requestId);
  }
}
export async function POST(req: Request) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const bloqueio = await requireSupportWrite();
  if (bloqueio) return bloqueio;
  try {
    const input = z
      .discriminatedUnion("acao", [
        salvarSttSchema.extend({ acao: z.literal("salvar") }).strict(),
        z.object({ acao: z.literal("testar") }).strict(),
      ])
      .parse(await req.json());
    const auth = await requireRole("admin", { requestId, resource: "reunioes" });
    if (!auth.ok) return auth.response;
    await exigirModulo(auth.org.orgId);
    if (
      await authRateLimited("reunioes-stt-config", auth.user.id, { ip: 12, id: 6, windowSec: 60 })
    )
      return fail("rate_limited", "Aguarde antes de tentar novamente.", 429, { requestId });
    if (input.acao === "salvar") {
      const { acao: _acao, ...dados } = input;
      return ok(await salvarStt(auth.org.orgId, auth.user.id, dados, requestId), { requestId });
    }
    const resultado = await testarStt(auth.org.orgId);
    void audit({
      action: "reunioes.stt_testado",
      organizationId: auth.org.orgId,
      actorUserId: auth.user.id,
      requestId,
    });
    return ok(resultado, { requestId });
  } catch (e) {
    return falhaReuniao(e, requestId);
  }
}
