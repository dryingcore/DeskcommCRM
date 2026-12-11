import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { ok, fail } from "@/lib/api/wrappers";
import { falhaReuniao } from "@/lib/reunioes/http";
import { eventoWorkerSchema } from "@/lib/reunioes/transcricao/contratos";
import { atenderWorker } from "@/lib/reunioes/transcricao/worker";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Acesso não autorizado.", 401, { requestId });
  if (Number(req.headers.get("content-length") ?? 0) > 32768)
    return fail("validation_error", "Pedido muito grande.", 413, { requestId });
  try {
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 32768)
      return fail("validation_error", "Pedido muito grande.", 413, { requestId });
    return ok(await atenderWorker(eventoWorkerSchema.parse(JSON.parse(raw))), {
      requestId,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    return falhaReuniao(e, requestId);
  }
}
