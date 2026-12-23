import { query } from "@/lib/db";
import { LIMITE_RESPOSTA_PRONTA } from "@/lib/ai/knowledge/faq-snapshot";
import type { FonteInsight } from "./contratos";
import { normalizarPergunta } from "./contexto";

export interface FaqRecuperada {
  chunk_id: string;
  fonte_id: string;
  versao_id: string;
  faq_id: string;
  nome: string;
  pergunta: string;
  resposta: string;
  similaridade: number;
}

/** O snapshot indexado deve continuar igual ao cadastro antes do uso direto. */
export async function recuperarFaqs(
  org: string,
  candidatos: Array<{ id: string; similaridade: number }>,
  fontes: string[],
): Promise<FaqRecuperada[]> {
  if (!candidatos.length || !fontes.length) return [];
  const linhas = await query<Omit<FaqRecuperada, "similaridade">>(
    `select c.id as chunk_id,s.id as fonte_id,c.kb_version_id as versao_id,f.id as faq_id,s.name as nome,
      c.metadata->>'pergunta' as pergunta,c.metadata->>'resposta' as resposta
     from public.ai_chunks c
     join public.ai_knowledge_sources s on s.organization_id=c.organization_id and s.id=c.knowledge_source_id
     join public.ai_knowledge_versions v on v.organization_id=c.organization_id and v.id=c.kb_version_id
     join public.ai_faq_items f on f.organization_id=c.organization_id and f.knowledge_source_id=s.id and f.id::text=c.metadata->>'faq_id'
     where c.organization_id=$1 and c.id=any($2::uuid[]) and s.id=any($3::uuid[])
       and s.is_active and s.status='ready' and s.active_kb_version_id=c.kb_version_id and v.is_active and v.status='ready'
       and c.metadata->>'source_type'='faq' and f.question=c.metadata->>'pergunta' and f.answer=c.metadata->>'resposta'
       and f.updated_at=(c.metadata->>'faq_atualizada_em')::timestamptz
       and not exists(select 1 from public.ai_faq_items outra
         join public.ai_knowledge_sources origem on origem.organization_id=outra.organization_id and origem.id=outra.knowledge_source_id
         where outra.organization_id=$1 and origem.id=any($3::uuid[]) and origem.is_active and origem.status='ready'
           and outra.question=f.question and outra.answer<>f.answer)`,
    [org, candidatos.map((c) => c.id), fontes],
  );
  const unicas = new Map<string, FaqRecuperada>();
  for (const f of linhas) {
    const similaridade = candidatos.find((c) => c.id === f.chunk_id)?.similaridade ?? 0;
    const anterior = unicas.get(f.faq_id);
    if (!anterior || similaridade > anterior.similaridade)
      unicas.set(f.faq_id, { ...f, similaridade });
  }
  return [...unicas.values()].sort((a, b) => b.similaridade - a.similaridade);
}

/** Critério conservador e versionado; similaridade de busca não é confiança. */
export function escolherRespostaPronta(
  fala: string,
  candidatas: FaqRecuperada[],
  incorretas: string[],
  referencias: string[] = [],
): FaqRecuperada | null {
  const [melhor, segunda] = candidatas;
  if (
    !melhor ||
    !melhor.resposta?.trim() ||
    melhor.resposta.length > LIMITE_RESPOSTA_PRONTA ||
    incorretas.includes(melhor.faq_id)
  )
    return null;
  // A normalização lexical remove símbolos que mudam preços e condições.
  // Uma correspondência de palavras nunca autoriza trocar moeda ou percentual.
  const simbolos = (texto: string) => (texto.match(/\p{Sc}|[%+<>=−×÷-]/gu) ?? []).join(" ");
  if (simbolos(fala) !== simbolos(melhor.pergunta)) return null;
  const exata = normalizarPergunta(fala) === normalizarPergunta(melhor.pergunta);
  if (
    exata &&
    candidatas.some(
      (f) =>
        normalizarPergunta(f.pergunta) === normalizarPergunta(melhor.pergunta) &&
        f.resposta !== melhor.resposta,
    )
  )
    return null;
  if (
    !exata &&
    (melhor.similaridade < 0.92 || (segunda && melhor.similaridade - segunda.similaridade < 0.08))
  )
    return null;
  // Sem reescrita automática de dinheiro, prazo, condição, negação ou contexto.
  if (!exata) {
    const pergunta = normalizarPergunta(melhor.pergunta);
    const entrada = normalizarPergunta(fala);
    if (/\b(nao|sem|exceto|mas|corrigindo|alias|ou)\b/.test(entrada)) return null;
    const numeros = entrada.match(/\b\d+\b/g) ?? [];
    if (numeros.some((n) => !pergunta.split(" ").includes(n))) return null;
    if (/\b(preco|caro|custo|valor|plano|mensal|desconto|pagar)\b/.test(entrada)) {
      const nomes = referencias.map(normalizarPergunta).filter(Boolean);
      if (!nomes.some((n) => pergunta.includes(n))) return null;
    }
    // O vetor recupera candidatos; qualificadores novos não podem ser ignorados.
    // Preferimos perder uma paráfrase a responder sobre outro produto/condição.
    const auxiliares = new Set(
      "a o as os um uma de da do das dos em no na nos nas para por com e eh e esta estao ser qual quais quanto como que voces voce seu sua seus suas meu minha meus minhas nosso nossa nossos nossas posso pode podem quero gostaria saber informar me diga dao achei acho acredito".split(
        " ",
      ),
    );
    const conhecidos = new Set(referencias.flatMap((r) => normalizarPergunta(r).split(" ")));
    if (conhecidos.size) conhecidos.add("plano");
    const termos = (frase: string) =>
      [...new Set(frase.split(" ").filter((p) => !auxiliares.has(p) && !conhecidos.has(p)))].sort();
    const entradaTermos = termos(entrada),
      perguntaTermos = termos(pergunta);
    if (!entradaTermos.length || JSON.stringify(entradaTermos) !== JSON.stringify(perguntaTermos))
      return null;
  }
  return melhor;
}

export function fonteDaFaq(faq: FaqRecuperada): FonteInsight {
  return {
    id: faq.chunk_id,
    nome: faq.nome,
    texto: `Pergunta: ${faq.pergunta}\nResposta: ${faq.resposta}`,
    origem: "acervo",
    fonte_id: faq.fonte_id,
    versao_id: faq.versao_id,
    faq_id: faq.faq_id,
  };
}
