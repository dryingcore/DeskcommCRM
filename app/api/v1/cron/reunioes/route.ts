import { randomUUID } from "node:crypto";
import type { NextRequest } from "next/server";
import { autorizaCron } from "@/lib/auth/cron-auth";
import { ok, fail } from "@/lib/api/wrappers";
import { manterReunioes } from "@/lib/reunioes/eventos";
import { falhaReuniao } from "@/lib/reunioes/http";
export const dynamic = "force-dynamic";
export async function POST(req: NextRequest) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  if (!autorizaCron(req)) return fail("unauthorized", "Acesso não autorizado.", 401, { requestId });
  try {
    return ok(await manterReunioes(requestId), { requestId });
  } catch (e) {
    return falhaReuniao(e, requestId);
  }
}
export const GET = POST;
