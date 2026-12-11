import { z } from "zod";
import { query, queryOne } from "@/lib/db";
import { encryptKey, decryptKey } from "@/lib/crypto/aes_gcm";
import { audit } from "@/lib/audit";
import { allowlistedFetch, buildAllowlist } from "@/lib/agent-engine/edge/egress";
import { consultaSemDadosPessoais, sitePermitido, urlPublica } from "./regras";
import type { ConfiguracaoInsights, FonteInsight } from "./contratos";
import { ErroReuniao } from "../acesso-modulo";

// Primeiro adapter cloud. O contrato de resultado independe do LLM que escreve.
const ENDPOINT_PESQUISA = "https://api.tavily.com/search";
const resultadoSchema = z.object({
  results: z.array(z.object({ title: z.string(), url: z.url(), content: z.string() })).max(10),
});
export async function pesquisarComChave(
  chave: string,
  pergunta: string,
  cfg: Pick<ConfiguracaoInsights, "web" | "sites">,
  signal: AbortSignal,
  fetchImpl?: typeof fetch,
): Promise<FonteInsight[]> {
  if (cfg.web === "desligada") return [];
  const consulta = consultaSemDadosPessoais(pergunta);
  if (!consulta) return [];
  const response = await allowlistedFetch(
    ENDPOINT_PESQUISA,
    {
      method: "POST",
      redirect: "error",
      signal,
      headers: { Authorization: `Bearer ${chave}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        query: consulta,
        max_results: 3,
        search_depth: "basic",
        include_answer: false,
        include_raw_content: false,
        ...(cfg.web === "sites"
          ? {
              include_domains: [...new Set(cfg.sites.map((s) => new URL(s).hostname))],
              include_domains_mode: "restrict",
            }
          : {}),
      }),
    },
    { allowlist: buildAllowlist([ENDPOINT_PESQUISA]), fetchImpl },
  );
  if (!response.ok) throw new Error("pesquisa_indisponivel");
  // O adapter não aceita uma resposta sem limite, mesmo de um serviço conhecido.
  const reader = response.body?.getReader();
  if (!reader) throw new Error("pesquisa_vazia");
  let total = 0;
  const partes: Uint8Array[] = [];
  try {
    for (;;) {
      const r = await reader.read();
      if (r.done) break;
      total += r.value.byteLength;
      if (total > 100000) throw new Error("pesquisa_grande");
      partes.push(r.value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const result = resultadoSchema.parse(JSON.parse(Buffer.concat(partes).toString("utf8")));
  return result.results
    .filter((r) => urlPublica(r.url) && (cfg.web === "aberta" || sitePermitido(r.url, cfg.sites)))
    .map((r, i) => ({
      id: `web-${i}`,
      nome: r.title.slice(0, 200),
      texto: r.content.slice(0, 3000),
      origem: "web",
      url: r.url,
      consultada_em: new Date().toISOString(),
    }));
}
export async function pesquisar(
  org: string,
  pergunta: string,
  cfg: ConfiguracaoInsights,
  signal: AbortSignal,
) {
  const linha = await queryOne<{ ciphertext: Buffer; iv: Buffer; tag: Buffer }>(
    "select ciphertext,iv,tag from public.reunioes_insights_pesquisa where organization_id=$1 limit 1",
    [org],
  );
  if (!linha) throw new Error("pesquisa_sem_credencial");
  return pesquisarComChave(decryptKey(linha), pergunta, cfg, signal);
}
export async function configurarPesquisa(
  org: string,
  usuario: string,
  chave: string | null,
  requestId: string,
) {
  if (chave === null)
    await query("delete from public.reunioes_insights_pesquisa where organization_id=$1", [org]);
  else {
    const segredo = encryptKey(chave);
    await query(
      `insert into public.reunioes_insights_pesquisa(organization_id,ciphertext,iv,tag,last4) values($1,$2,$3,$4,$5)
      on conflict(organization_id) do update set ciphertext=excluded.ciphertext,iv=excluded.iv,tag=excluded.tag,last4=excluded.last4`,
      [org, segredo.ciphertext, segredo.iv, segredo.tag, segredo.last4],
    );
  }
  void audit({
    action: "reunioes.insights_pesquisa_configurada",
    organizationId: org,
    actorUserId: usuario,
    requestId,
  });
  return { conectada: chave !== null };
}
export async function testarPesquisa(org: string) {
  const linha = await queryOne<{ ciphertext: Buffer; iv: Buffer; tag: Buffer }>(
    "select ciphertext,iv,tag from public.reunioes_insights_pesquisa where organization_id=$1 limit 1",
    [org],
  );
  if (!linha)
    throw new ErroReuniao("validation_error", "Salve uma chave de pesquisa antes de testar.", 422);
  try {
    await pesquisarComChave(
      decryptKey(linha),
      "documentação comercial",
      { web: "aberta", sites: [] },
      AbortSignal.timeout(10000),
    );
  } catch {
    throw new ErroReuniao(
      "validation_error",
      "Não foi possível testar a pesquisa. Confira a chave, o saldo e a disponibilidade do provedor.",
      422,
    );
  }
  return { ok: true };
}
