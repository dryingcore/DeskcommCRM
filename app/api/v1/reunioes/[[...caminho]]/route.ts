import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ok, fail } from "@/lib/api/wrappers";
import { requireRole } from "@/lib/auth/require-role";
import { requireSupportWrite } from "@/lib/impersonate/support";
import { roleAtLeast } from "@/lib/auth/types";
import { authRateLimited } from "@/lib/auth/rate-limit";
import {
  criarReuniaoSchema,
  configuracaoSchema,
  mensagemSchema,
  maoSchema,
} from "@/lib/reunioes/contratos";
import { falhaReuniao, idSchema, paginaDaUrl } from "@/lib/reunioes/http";
import * as reunioes from "@/lib/reunioes/service";
export const dynamic = "force-dynamic";
type Contexto = { params: Promise<{ caminho?: string[] }> };
async function atender(req: Request, ctx: Contexto, metodo: "GET" | "POST" | "PATCH") {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  try {
    const { caminho = [] } = await ctx.params;
    z.array(z.string().max(80)).max(2).parse(caminho);
    const configurando = caminho[0] === "configuracao";
    const valido = configurando
      ? caminho.length === 1 && metodo !== "POST"
      : caminho.length === 0
        ? metodo !== "PATCH"
        : caminho.length === 1
          ? metodo === "GET"
          : metodo === "POST" &&
            ["entrar", "convites", "revogar", "encerrar", "mensagens", "mao", "sair"].includes(
              caminho[1] ?? "",
            );
    if (!valido) return fail("not_found", "Ação não encontrada.", 404, { requestId });
    const id = !configurando && caminho[0] ? idSchema.parse(caminho[0]) : null;
    const acao = caminho[1] ?? "";
    const input = metodo === "GET" ? null : await req.json();
    const dados =
      metodo === "GET"
        ? null
        : configurando
          ? configuracaoSchema.parse(input)
          : !id
            ? criarReuniaoSchema.parse(input)
            : acao === "mensagens"
              ? mensagemSchema.parse(input)
              : acao === "mao"
                ? maoSchema.parse(input)
                : z.object({}).strict().parse(input);
    const auth = await requireRole(
      metodo !== "GET" && configurando ? "admin" : metodo === "POST" && !id ? "agent" : "viewer",
      { requestId, resource: "reunioes" },
    );
    if (!auth.ok) return auth.response;
    const ator: reunioes.AtorReuniao = {
      requestId,
      orgId: auth.org.orgId,
      usuarioId: auth.user.id,
      nome: auth.user.full_name?.trim().slice(0, 80) || "Participante",
      administra: roleAtLeast(auth.org.role, "manager"),
    };
    await reunioes.exigirModulo(ator.orgId);
    if (
      metodo !== "GET" &&
      (await authRateLimited("reunioes", auth.user.id, { ip: 300, id: 120, windowSec: 60 }))
    )
      return fail("rate_limited", "Aguarde um instante antes de tentar novamente.", 429, {
        requestId,
      });
    if (configurando)
      return ok(
        metodo === "GET"
          ? await reunioes.configuracao(ator.orgId)
          : await reunioes.configurar(ator, configuracaoSchema.parse(dados)),
        { requestId },
      );
    if (!id)
      return ok(
        metodo === "GET"
          ? {
              ...(await reunioes.listar(
                ator.orgId,
                new URL(req.url).searchParams.get("cursor") ?? undefined,
                new URL(req.url).searchParams.has("contato_id")
                  ? idSchema.parse(new URL(req.url).searchParams.get("contato_id"))
                  : undefined,
              )),
              configuracao: await reunioes.configuracao(ator.orgId),
            }
          : await reunioes.criar(ator, criarReuniaoSchema.parse(dados)),
        { requestId },
      );
    const acesso = await reunioes.participanteInterno({
      requestId,
      orgId: ator.orgId,
      reuniaoId: id,
      usuarioId: ator.usuarioId,
      participanteId: null,
      administra: ator.administra,
    });
    if (metodo === "GET" && !acao)
      return ok(await reunioes.retrato(acesso, paginaDaUrl(req.url)), { requestId });
    if (metodo === "POST" && acao === "entrar")
      return ok(await reunioes.entrar(acesso, ator.nome), { requestId });
    if (metodo === "POST" && acao === "convites")
      return ok(await reunioes.convidar(acesso), { requestId });
    if (metodo === "POST" && acao === "revogar") await reunioes.revogar(acesso);
    else if (metodo === "POST" && acao === "encerrar") await reunioes.encerrar(acesso);
    else if (metodo === "POST" && acao === "mensagens")
      await reunioes.interagir(acesso, "mensagem", mensagemSchema.parse(dados));
    else if (metodo === "POST" && acao === "mao")
      await reunioes.interagir(acesso, "mao", maoSchema.parse(dados));
    else if (metodo === "POST" && acao === "sair") await reunioes.interagir(acesso, "sair", {});
    else return fail("not_found", "Ação não encontrada.", 404, { requestId });
    return ok({ ok: true }, { requestId });
  } catch (error) {
    return falhaReuniao(error, requestId);
  }
}
export async function GET(req: Request, ctx: Contexto) {
  return atender(req, ctx, "GET");
}
export async function POST(req: Request, ctx: Contexto) {
  const bloqueio = await requireSupportWrite();
  if (bloqueio) return bloqueio;
  return atender(req, ctx, "POST");
}
export async function PATCH(req: Request, ctx: Contexto) {
  const bloqueio = await requireSupportWrite();
  if (bloqueio) return bloqueio;
  return atender(req, ctx, "PATCH");
}
