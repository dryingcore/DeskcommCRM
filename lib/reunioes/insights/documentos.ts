import { randomUUID } from "node:crypto";
import { query, queryOne } from "@/lib/db";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { chunkText } from "@/lib/ai/rag/chunker";
import { embedTexts } from "@/lib/ai/embed";
import { bloquearContatoReuniao } from "./contato";

export async function indexarDocumento(org: string, reuniao: string, id: string) {
  const concessao = randomUUID();
  const doc = await queryOne<{ conteudo: string }>(
    `update public.reunioes_insights_documentos set concessao=$4 where organization_id=$1 and reuniao_id=$2 and id=$3 and conteudo is not null and estado='aguardando' and concessao is null and atualizada_em>now()-interval '3 minutes' returning conteudo`,
    [org, reuniao, id, concessao],
  );
  if (!doc) return;
  try {
    const partes = chunkText(doc.conteudo);
    const { embeddings, model } = await embedTexts(partes, {
      organizationId: org,
      ponto: "embedding_indexar",
      abortSignal: AbortSignal.timeout(60000),
    });
    const db = await getRequestPool().connect();
    try {
      await db.query("begin");
      await bloquearContatoReuniao(db, org, reuniao);
      const atual = await db.query(
        "select id from public.reunioes_insights_documentos where organization_id=$1 and reuniao_id=$2 and id=$3 and conteudo=$4 and concessao=$5 and estado='aguardando' for update",
        [org, reuniao, id, doc.conteudo, concessao],
      );
      if (!atual.rowCount) {
        await db.query("rollback");
        return;
      }
      await db.query(
        "delete from public.reunioes_insights_trechos where organization_id=$1 and reuniao_id=$2 and documento_id=$3",
        [org, reuniao, id],
      );
      // Um lote evita manter o mutex de LGPD durante uma ida ao banco por trecho.
      await db.query(
        `insert into public.reunioes_insights_trechos(organization_id,reuniao_id,documento_id,conteudo,embedding,modelo,posicao)
         select $1,$2,$3,p.conteudo,p.embedding::vector,$4,p.posicao
         from jsonb_to_recordset($5::jsonb) as p(conteudo text,embedding text,posicao integer)`,
        [
          org,
          reuniao,
          id,
          model,
          JSON.stringify(
            partes.map((conteudo, posicao) => ({
              conteudo,
              posicao,
              embedding: JSON.stringify(embeddings[posicao]),
            })),
          ),
        ],
      );
      await db.query(
        "update public.reunioes_insights_documentos set estado='pronto',erro=null,concessao=null where organization_id=$1 and reuniao_id=$2 and id=$3 and concessao=$4",
        [org, reuniao, id, concessao],
      );
      await db.query("commit");
    } catch (e) {
      await db.query("rollback");
      throw e;
    } finally {
      db.release();
    }
  } catch {
    await query(
      "update public.reunioes_insights_documentos set estado='falhou',erro='indexacao_indisponivel',concessao=null where organization_id=$1 and reuniao_id=$2 and id=$3 and concessao=$4",
      [org, reuniao, id, concessao],
    );
  }
}
