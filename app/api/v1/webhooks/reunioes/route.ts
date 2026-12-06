import { randomUUID } from "node:crypto";
import { ok, fail } from "@/lib/api/wrappers";
import { verificarEvento, receberEvento } from "@/lib/reunioes/eventos";
import { falhaReuniao } from "@/lib/reunioes/http";
export const dynamic = "force-dynamic";
export async function POST(req: Request) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  const authorization = req.headers.get("authorization");
  if (!authorization) return fail("unauthorized", "Assinatura necessária.", 401, { requestId });
  const corpo = await req.text();
  if (Buffer.byteLength(corpo) > 65536)
    return fail("validation_error", "Evento muito grande.", 413, { requestId });
  let evento;
  try {
    evento = await verificarEvento(corpo, authorization);
  } catch {
    return fail("unauthorized", "Assinatura ou evento inválido.", 401, { requestId });
  }
  try {
    await receberEvento(evento);
    return ok({ ok: true }, { requestId });
  } catch (e) {
    return falhaReuniao(e, requestId);
  }
}
