import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { env } from "@/lib/env";
const schema = z.object({ data: z.iso.datetime({ offset: true }), id: z.uuid() }).strict();
const assinatura = (corpo: string) =>
  createHmac("sha256", env.SUPABASE_SERVICE_ROLE_KEY)
    .update("reunioes:" + corpo)
    .digest("base64url");
export function criarCursor(data: string, id: string) {
  const corpo = Buffer.from(JSON.stringify({ data, id })).toString("base64url");
  return corpo + "." + assinatura(corpo);
}
export function lerCursor(cursor?: string) {
  if (!cursor) return null;
  const [corpo = "", mac = ""] = z
    .string()
    .max(400)
    .regex(/^[\w-]+\.[\w-]+$/)
    .parse(cursor)
    .split(".");
  const esperado = assinatura(corpo);
  const valido =
    mac.length === esperado.length && timingSafeEqual(Buffer.from(mac), Buffer.from(esperado));
  if (!valido) return schema.parse(null);
  try {
    return schema.parse(JSON.parse(Buffer.from(corpo, "base64url").toString()));
  } catch {
    return schema.parse(null);
  }
}
