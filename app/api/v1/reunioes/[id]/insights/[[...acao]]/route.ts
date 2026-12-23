import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireRole } from "@/lib/auth/require-role";
import { roleAtLeast } from "@/lib/auth/types";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { ok, fail } from "@/lib/api/wrappers";
import { lerCorpoComTeto } from "@/lib/api/corpo-com-teto";
import { falhaReuniao, idSchema } from "@/lib/reunioes/http";
import { acaoInsightsSchema } from "@/lib/reunioes/insights/contratos";
import {
  acessoInsights,
  lerInsights,
  configurarInsights,
  solicitarInsight,
  registrarFeedback,
  removerDocumento,
  reprocessarDocumento,
  medirExibicoes,
} from "@/lib/reunioes/insights/service";
import { adicionarDocumento } from "@/lib/reunioes/insights/upload";
import { iniciarApoio } from "@/lib/reunioes/apoio";
import { configurarPesquisa, testarPesquisa } from "@/lib/reunioes/insights/pesquisa";

export const dynamic = "force-dynamic";
type Contexto = { params: Promise<{ id: string; acao?: string[] }> };
async function atender(req: Request, ctx: Contexto, escrita: boolean) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  try {
    const params = await ctx.params,
      id = idSchema.parse(params.id);
    const caminho = z
      .array(z.enum(["documentos", "pesquisa"]))
      .max(1)
      .parse(params.acao ?? []);
    const acao = caminho[0];
    if (!escrita && acao) return fail("not_found", "Ação não encontrada.", 404, { requestId });
    const auth = await requireRole(acao === "pesquisa" ? "manager" : "agent", {
      requestId,
      resource: "reunioes",
    });
    if (!auth.ok) return auth.response;
    const a = {
      requestId,
      orgId: auth.org.orgId,
      reuniaoId: id,
      usuarioId: auth.user.id,
      participanteId: null,
      administra: roleAtLeast(auth.org.role, "manager"),
    };
    if (!escrita)
      return ok(await lerInsights(a), {
        requestId,
        headers: { "Cache-Control": "private, no-store" },
      });
    if (await authRateLimited("reunioes-insights", auth.user.id, { ip: 30, id: 20, windowSec: 60 }))
      return fail("rate_limited", "Aguarde antes de tentar novamente.", 429, { requestId });
    if (acao) await acessoInsights(a, true, true);
    const corpo = await lerCorpoComTeto(req, acao === "documentos" ? 6 * 1024 * 1024 : 24000, {
      requestId,
    });
    if (!corpo.ok) return corpo.response;
    let resultado: unknown;
    if (acao === "documentos") {
      const dados = await corpo.corpo.formData();
      const arquivo = dados.get("arquivo");
      if (!(arquivo instanceof File))
        return fail("validation_error", "Escolha um arquivo.", 422, { requestId });
      resultado = await adicionarDocumento(a, arquivo);
    } else if (acao === "pesquisa") {
      const dados = z
        .discriminatedUnion("acao", [
          z
            .object({ acao: z.literal("salvar"), chave: z.string().trim().min(20).max(1024) })
            .strict(),
          z.object({ acao: z.literal("remover") }).strict(),
          z.object({ acao: z.literal("testar") }).strict(),
        ])
        .parse(await corpo.corpo.json());
      resultado =
        dados.acao === "testar"
          ? await testarPesquisa(a.orgId)
          : await configurarPesquisa(
              a.orgId,
              a.usuarioId,
              dados.acao === "salvar" ? dados.chave : null,
              requestId,
            );
    } else {
      const dados = acaoInsightsSchema.parse(await corpo.corpo.json());
      if (dados.acao === "iniciar_apoio") resultado = await iniciarApoio(a);
      else if (dados.acao === "configurar")
        resultado = await configurarInsights(a, dados.revisao, dados.configuracao);
      else if (dados.acao === "analisar")
        resultado = await solicitarInsight(a, dados.trecho_id, dados.chave);
      else if (dados.acao === "feedback")
        resultado = await registrarFeedback(a, dados.insight_id, dados.valor);
      else if (dados.acao === "medir_exibicoes")
        resultado = await medirExibicoes(a, dados.medicoes);
      else if (dados.acao === "reprocessar_documento")
        resultado = await reprocessarDocumento(a, dados.documento_id);
      else resultado = await removerDocumento(a, dados.documento_id);
    }
    return ok(resultado, { requestId, headers: { "Cache-Control": "private, no-store" } });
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
