import { createHash } from "node:crypto";
import type { FonteInsight } from "./contratos";

type ReferenciaBusca = Pick<FonteInsight, "id" | "origem" | "similaridade">;
export const TTL_BUSCA_MS = 20000;
export const LIMITE_CACHE_BUSCA = 16;
const consultas = new Map<string, { expira: number; referencias: ReferenciaBusca[] }>();

/** Só IDs e similaridades; nenhum texto, resposta, vetor ou credencial permanece em memória. */
export function chaveDaBusca(escopo: unknown) {
  return createHash("sha256").update(JSON.stringify(escopo)).digest("hex");
}
export function lerCacheBusca(chave: string, agora = Date.now()) {
  for (const [id, item] of consultas) if (item.expira <= agora) consultas.delete(id);
  const item = consultas.get(chave);
  return item?.referencias.map((r) => ({ ...r })) ?? null;
}
export function guardarCacheBusca(chave: string, fontes: FonteInsight[], agora = Date.now()) {
  lerCacheBusca(chave, agora);
  consultas.delete(chave);
  while (consultas.size >= LIMITE_CACHE_BUSCA) consultas.delete(consultas.keys().next().value!);
  consultas.set(chave, {
    expira: agora + TTL_BUSCA_MS,
    referencias: fontes
      .filter((f) => f.origem !== "web")
      .slice(0, 10)
      .map(({ id, origem, similaridade }) => ({ id, origem, similaridade })),
  });
}
