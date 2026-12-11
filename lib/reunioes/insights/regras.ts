import type { z } from "zod";
import type { FonteInsight } from "./contratos";
import type { respostaInsightSchema } from "./contratos";

export function lerJson<T>(texto: string, schema: z.ZodType<T>): T {
  const limpo = texto
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/, "");
  return schema.parse(JSON.parse(limpo));
}
export function falaUtil(texto: string): boolean {
  const t = texto
    .trim()
    .toLocaleLowerCase()
    .replace(/[.!?,]/g, "")
    .trim();
  return (
    t.length >= 4 &&
    !/^(sim|não|nao|ok|certo|entendi|obrigad[oa]|bom dia|boa tarde|boa noite|tudo bem|perfeito|aham|uhum)(\s+(sim|ok|certo|entendi|obrigad[oa]|perfeito))*$/.test(
      t,
    )
  );
}
export function perguntaRepetida(pergunta: string, anteriores: string[]): boolean {
  const palavras = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .match(/[a-z0-9]{3,}/g) ?? [],
    );
  const a = palavras(pergunta);
  return anteriores.some((p) => {
    const b = palavras(p),
      comuns = [...a].filter((x) => b.has(x)).length;
    return comuns / Math.max(a.size, b.size, 1) >= 0.8;
  });
}
export function conferirResposta(
  valor: z.infer<typeof respostaInsightSchema>,
  fontes: FonteInsight[],
) {
  const escolhidas = fontes.filter((f) => valor.fontes_ids.includes(f.id));
  if (valor.fontes_ids.some((id) => !fontes.some((f) => f.id === id)))
    throw new Error("fonte_inexistente");
  const sustentada = valor.sustentada && escolhidas.length > 0 && valor.resposta.length > 0;
  return {
    resposta: sustentada
      ? valor
      : {
          ...valor,
          sustentada: false,
          resposta: "",
          fundamento: "Não encontrei fundamento suficiente nos materiais consultados.",
          fontes_ids: [],
        },
    fontes: sustentada ? escolhidas : [],
  };
}
/** URLs de fontes são dados não confiáveis, inclusive quando devolvidas por um provedor. */
export function urlPublica(url: string): URL | null {
  try {
    const u = new URL(url);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      !u.hostname.includes(".") ||
      /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(u.hostname) ||
      u.hostname.includes(":") ||
      /^[0-9.]+$/.test(u.hostname) ||
      /\.(local|localhost|internal)$/.test(u.hostname)
    )
      return null;
    return u;
  } catch {
    return null;
  }
}
export function sitePermitido(url: string, sites: string[]): boolean {
  const u = urlPublica(url);
  return (
    !!u &&
    sites.some((s) => {
      const p = urlPublica(s);
      return (
        !!p &&
        u.hostname === p.hostname &&
        (p.pathname === "/" ||
          u.pathname === p.pathname ||
          u.pathname.startsWith(p.pathname.replace(/\/$/, "") + "/"))
      );
    })
  );
}
export function consultaSemDadosPessoais(consulta: string): string {
  return consulta
    .replace(/\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g, "")
    .replace(/\+?\d[\d\s().-]{6,}\d/g, "")
    .replace(/https?:\/\/\S+/g, "")
    .trim()
    .slice(0, 180);
}
