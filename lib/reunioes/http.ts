import { ZodError, z } from "zod";
import { fail } from "@/lib/api/wrappers";
import { logger } from "@/lib/logger";
import { ErroReuniao } from "./service";
export const idSchema = z.uuid();
export const conviteSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export function paginaDaUrl(url: string) {
  const p = new URL(url).searchParams;
  return z
    .object({
      depois: z
        .string()
        .regex(/^\d{1,18}$/)
        .optional(),
      antes: z
        .string()
        .regex(/^\d{1,18}$/)
        .optional(),
    })
    .parse({ depois: p.get("depois") ?? undefined, antes: p.get("antes") ?? undefined });
}
export function falhaReuniao(error: unknown, requestId: string) {
  if (error instanceof ZodError || error instanceof SyntaxError)
    return fail("validation_error", "Confira os dados enviados.", 422, { requestId });
  if (error instanceof ErroReuniao)
    return fail(error.codigo, error.message, error.status, { requestId });
  logger.error("reuniões: operação não concluída", {
    requestId,
    tipo: error instanceof Error ? error.name : "desconhecido",
  });
  return fail(
    "upstream_unavailable",
    "Não foi possível concluir. Confira a conexão e tente novamente.",
    503,
    { requestId },
  );
}
