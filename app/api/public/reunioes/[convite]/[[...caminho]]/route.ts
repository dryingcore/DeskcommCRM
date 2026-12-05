import { randomUUID } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";
import { ok, fail } from "@/lib/api/wrappers";
import { authRateLimited } from "@/lib/auth/rate-limit";
import { cookieSecure } from "@/lib/supabase/cookie-secure";
import { env } from "@/lib/env";
import { convidadoSchema, mensagemSchema, maoSchema } from "@/lib/reunioes/contratos";
import { conviteSchema, falhaReuniao, paginaDaUrl } from "@/lib/reunioes/http";
import * as reunioes from "@/lib/reunioes/service";
export const dynamic = "force-dynamic";
type Contexto = { params: Promise<{ convite: string; caminho?: string[] }> };
async function atender(req: Request, ctx: Contexto, escrita: boolean) {
  const requestId = req.headers.get("x-request-id") ?? randomUUID();
  try {
    const params = await ctx.params;
    const convite = conviteSchema.parse(params.convite);
    const caminho = z
      .array(z.enum(["entrar", "estado", "mensagens", "mao", "sair"]))
      .max(1)
      .parse(params.caminho ?? []);
    const acao = caminho[0] ?? "";
    if (escrita) {
      const origem = req.headers.get("origin");
      if (
        !origem ||
        ![new URL(req.url).origin, new URL(env.NEXT_PUBLIC_APP_URL).origin].includes(origem)
      )
        return fail("forbidden", "Origem não autorizada.", 403, { requestId });
    }
    if (await authRateLimited("reunioes-convite", convite, { ip: 3000, id: 1800, windowSec: 60 }))
      return fail("rate_limited", "Aguarde um instante antes de tentar novamente.", 429, {
        requestId,
      });
    const sala = await reunioes.acessoPorConvite(convite);
    const cookieNome = "reuniao_" + sala.reuniaoId;
    const jar = await cookies();
    const sessao = jar.get(cookieNome)?.value;
    if (!escrita && !acao)
      return ok(
        { titulo: sala.titulo, estado: sala.estado },
        { requestId, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } },
      );
    if (escrita && acao === "entrar") {
      const dados = convidadoSchema.parse(await req.json());
      if (await authRateLimited("reunioes-entrada", convite, { ip: 30, windowSec: 60 }))
        return fail("rate_limited", "Aguarde antes de entrar novamente.", 429, { requestId });
      let acesso: reunioes.AcessoReuniao = {
        requestId,
        ...sala,
        participanteId: null,
        usuarioId: null,
        administra: false,
      };
      if (sessao) {
        try {
          acesso = { ...(await reunioes.acessoConvidado(convite, sessao)), requestId };
        } catch (e) {
          if (!(e instanceof reunioes.ErroReuniao && e.status === 401)) throw e;
        }
      }
      const credenciais = await reunioes.entrar(acesso, dados.nome);
      if (credenciais.sessao)
        jar.set(cookieNome, credenciais.sessao, {
          httpOnly: true,
          sameSite: "strict",
          secure: cookieSecure(),
          maxAge: 43200,
          path: "/api/public/reunioes/" + convite,
        });
      const { sessao: _segredo, ...resposta } = credenciais;
      return ok(resposta, { requestId, headers: { "Cache-Control": "no-store" } });
    }
    const acesso = { ...(await reunioes.acessoConvidado(convite, sessao)), requestId };
    if (!escrita && acao === "estado")
      return ok(await reunioes.retrato(acesso, paginaDaUrl(req.url)), {
        requestId,
        headers: { "Cache-Control": "no-store" },
      });
    if (escrita && acao === "mensagens")
      await reunioes.interagir(acesso, "mensagem", mensagemSchema.parse(await req.json()));
    else if (escrita && acao === "mao")
      await reunioes.interagir(acesso, "mao", maoSchema.parse(await req.json()));
    else if (escrita && acao === "sair")
      await reunioes.interagir(
        acesso,
        "sair",
        z
          .object({})
          .strict()
          .parse(await req.json()),
      );
    else return fail("not_found", "Ação não encontrada.", 404, { requestId });
    return ok({ ok: true }, { requestId });
  } catch (error) {
    return falhaReuniao(error, requestId);
  }
}
export async function GET(req: Request, ctx: Contexto) {
  return atender(req, ctx, false);
}
export async function POST(req: Request, ctx: Contexto) {
  return atender(req, ctx, true);
}
