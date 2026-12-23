import { randomUUID } from "node:crypto";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { query } from "@/lib/db";
import type { PoolClient } from "pg";

export interface PedidoDeConcessaoInsights {
  organizationId: string;
  reuniaoId: string;
  trabalhoId: string;
  /** Confirmado pelo recorte, sem referência implícita ou continuação pendente. */
  independente: boolean;
  /** A prova de independência só vale para esta âncora. */
  trechoEsperado: string;
}

export interface ConcessaoInsights {
  id: string;
  organization_id: string;
  reuniao_id: string;
  trecho_id: string;
  concessao: string;
  prazo_em: string;
  independente: boolean;
  vaga_processamento: number;
  fila_ms: number;
}

/**
 * O trigger limita duas concessões em TODO o banco, inclusive para cron e
 * réplicas antigas. A trava da configuração congela a âncora contra o agrupador.
 * Nenhuma conexão fica reservada durante a chamada cloud.
 */
export async function tomarTrabalhoInsights<
  T extends { id: string; trecho_id: string },
  S = undefined,
>(
  pedido: PedidoDeConcessaoInsights,
  prepararSnapshot?: (
    db: Pick<PoolClient, "query">,
    trabalho: T,
  ) => Promise<{ snapshot: S; independente: boolean }>,
): Promise<(T & ConcessaoInsights & { snapshot: S | undefined }) | null> {
  const db = await getRequestPool().connect();
  try {
    await db.query("begin");
    await db.query("set local lock_timeout='2s'");
    await db.query(
      "select reuniao_id from public.reunioes_insights_config where organization_id=$1 and reuniao_id=$2 for update",
      [pedido.organizationId, pedido.reuniaoId],
    );
    let snapshot: S | undefined;
    let independente = pedido.independente;
    let trechoEsperado = pedido.trechoEsperado;
    if (prepararSnapshot) {
      const fresh = (
        await db.query<T>(
          `select * from public.reunioes_insights_trabalhos
         where organization_id=$1 and reuniao_id=$2 and id=$3
           and estado='aguardando' and prazo_em>clock_timestamp() for update`,
          [pedido.organizationId, pedido.reuniaoId, pedido.trabalhoId],
        )
      ).rows[0];
      if (!fresh) {
        await db.query("commit");
        return null;
      }
      const preparado = await prepararSnapshot(db, fresh);
      snapshot = preparado.snapshot;
      independente = preparado.independente;
      trechoEsperado = fresh.trecho_id;
    }
    const captura = await db.query<T & ConcessaoInsights>(
      `update public.reunioes_insights_trabalhos j
       set estado='processando',concessao=$4,iniciada_em=now(),etapa='identificando',
           independente=coalesce(($5::boolean and trecho_id=$6::bigint),false)
       where organization_id=$1 and reuniao_id=$2 and id=$3
         and estado='aguardando' and prazo_em>clock_timestamp()
       returning j.*,greatest(0,round(extract(epoch from (clock_timestamp()-criada_em))*1000))::float8 as fila_ms`,
      [
        pedido.organizationId,
        pedido.reuniaoId,
        pedido.trabalhoId,
        randomUUID(),
        independente,
        trechoEsperado,
      ],
    );
    await db.query("commit");
    const trabalho = captura.rows[0];
    return trabalho ? { ...trabalho, snapshot } : null;
  } catch (erro) {
    await db.query("rollback");
    // Concorrência e lock ocupado são adiamento, não falha da pergunta.
    if (erro && typeof erro === "object" && "code" in erro && erro.code === "55P03") return null;
    throw erro;
  } finally {
    db.release();
  }
}

/** Rede de segurança no finally: nunca altera o resultado de outra concessão. */
export async function liberarConcessaoInsights(
  trabalho: Pick<ConcessaoInsights, "organization_id" | "reuniao_id" | "id" | "concessao">,
) {
  await query(
    `update public.reunioes_insights_trabalhos
     set estado='cancelado',erro='analise_interrompida',concessao=null,etapa=null,finalizada_em=now()
     where organization_id=$1 and reuniao_id=$2 and id=$3
       and estado='processando' and concessao=$4`,
    [trabalho.organization_id, trabalho.reuniao_id, trabalho.id, trabalho.concessao],
  );
}
