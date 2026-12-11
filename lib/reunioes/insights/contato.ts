import type { PoolClient } from "pg";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { ErroReuniao } from "../acesso-modulo";

/** Somente dentro de uma transação curta, depois da chamada cloud.
 * Mutex canônico → contato → reunião → derivados, na ordem da redação LGPD.
 */
export async function bloquearContatoReuniao(
  db: Pick<PoolClient, "query">,
  org: string,
  sala: string,
) {
  await db.query("set local lock_timeout='5s'");
  const antes = (
    await db.query<{ contato_id: string | null }>(
      "select contato_id from public.reunioes where organization_id=$1 and id=$2",
      [org, sala],
    )
  ).rows[0];
  if (!antes) throw new ErroReuniao("not_found", "Reunião não encontrada.", 404);
  if (antes.contato_id) {
    await db.query("select public.fn_service_lock($1,$2)", [org, antes.contato_id]);
    const contato = (
      await db.query<{ is_anonymized: boolean }>(
        "select is_anonymized from public.contacts where organization_id=$1 and id=$2 for share",
        [org, antes.contato_id],
      )
    ).rows[0];
    if (!contato || contato.is_anonymized)
      throw new ErroReuniao("forbidden", "O contato desta reunião não está mais disponível.", 403);
  }
  const atual = (
    await db.query<{ contato_id: string | null }>(
      "select contato_id from public.reunioes where organization_id=$1 and id=$2 for update",
      [org, sala],
    )
  ).rows[0];
  if (!atual || atual.contato_id !== antes.contato_id)
    throw new ErroReuniao("conflict", "O contato da reunião mudou. Tente novamente.", 409);
}

export async function transacaoContato<T>(
  org: string,
  sala: string,
  escrever: (db: PoolClient) => Promise<T>,
): Promise<T> {
  const db = await getRequestPool().connect();
  try {
    await db.query("begin");
    await bloquearContatoReuniao(db, org, sala);
    const resultado = await escrever(db);
    await db.query("commit");
    return resultado;
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
}
