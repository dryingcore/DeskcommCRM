import type pg from "pg";

export interface RecorteInsights {
  fala: string;
  contexto: Array<{ id: string; nome: string; texto: string }>;
  cobertos: string[];
  ancora: { id: string; inicio_em: string; fim_em: string };
}

interface EntradaRecorte {
  organizationId: string;
  reuniaoId: string;
  participanteId: string;
  trechoId: string;
  modo: string;
  texto: string | null;
}

interface LinhaRecorte {
  id: string;
  inicio_em: string;
  fim_em: string;
  texto: string | null;
  contexto: RecorteInsights["contexto"];
}

// O fluxo do STT identifica a conexão de áudio. Sem identidade de enunciado,
// proximidade temporal não prova que dois trechos sejam a mesma pergunta.
// Cada âncora conserva seu pedido; fragmentos anteriores ajudam como contexto.
export const CONSULTA_RECORTE_INSIGHTS = `with ancora as (
  select t.id,t.inicio_em,t.fim_em,t.texto
  from public.reunioes_transcricao_trechos t
  where t.organization_id=$1 and t.reuniao_id=$2
    and t.participante_id=$3 and t.id=$4::bigint
  limit 1
), anteriores as (
  select t.id,p.nome,t.texto,t.fim_em
  from public.reunioes_transcricao_trechos t
  join public.reunioes_participantes p
    on p.organization_id=t.organization_id and p.reuniao_id=t.reuniao_id and p.id=t.participante_id
  cross join ancora a
  where t.organization_id=$1 and t.reuniao_id=$2 and t.texto is not null
    and t.id<a.id and t.fim_em>=a.fim_em-interval '45 seconds'
    and t.fim_em<=a.fim_em and t.inicio_em<=a.inicio_em
  order by t.fim_em desc,t.id desc
  limit 16
)
select a.id::text,a.inicio_em::text,a.fim_em::text,a.texto,
  coalesce((select jsonb_agg(jsonb_build_object('id',c.id::text,'nome',c.nome,'texto',c.texto)
    order by c.fim_em desc,c.id desc) from anteriores c),'[]'::jsonb) as contexto
from ancora a`;

/** Chamar dentro do claim e passar este snapshot ao processamento após o commit. */
export async function carregarRecorteInsights(
  db: Pick<pg.PoolClient, "query">,
  entrada: EntradaRecorte,
): Promise<RecorteInsights | null> {
  const resultado = await db.query<LinhaRecorte>(CONSULTA_RECORTE_INSIGHTS, [
    entrada.organizationId,
    entrada.reuniaoId,
    entrada.participanteId,
    entrada.trechoId,
  ]);
  const linha = resultado.rows[0];
  // Uma redação por LGPD não pode ressuscitar o texto copiado pelo pedido manual.
  if (!linha || linha.texto === null) return null;
  return {
    fala: entrada.modo === "manual" ? (entrada.texto ?? linha.texto) : linha.texto,
    contexto: linha.contexto,
    cobertos: entrada.modo === "automatico" ? [linha.id] : [],
    ancora: {
      id: linha.id,
      inicio_em: new Date(linha.inicio_em).toISOString(),
      fim_em: new Date(linha.fim_em).toISOString(),
    },
  };
}
