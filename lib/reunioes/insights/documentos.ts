import { query, queryOne } from "@/lib/db";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { chunkText } from "@/lib/ai/rag/chunker";
import { embedTexts } from "@/lib/ai/embed";

export async function indexarDocumento(org: string, reuniao: string, id: string) {
  const doc = await queryOne<{ conteudo: string; estado: string }>(
    "select conteudo,estado from public.reunioes_insights_documentos where organization_id=$1 and reuniao_id=$2 and id=$3 and conteudo is not null limit 1",
    [org, reuniao, id],
  );
  if (!doc || doc.estado !== "aguardando") return;
  try {
    const partes = chunkText(doc.conteudo);
    const { embeddings, model } = await embedTexts(partes, {
      organizationId: org,
      ponto: "embedding_indexar",
    });
    const db = await getRequestPool().connect();
    try {
      await db.query("begin");
      const atual = await db.query(
        "select id from public.reunioes_insights_documentos where organization_id=$1 and reuniao_id=$2 and id=$3 and conteudo=$4 for update",
        [org, reuniao, id, doc.conteudo],
      );
      if (!atual.rowCount) {
        await db.query("rollback");
        return;
      }
      await db.query(
        "delete from public.reunioes_insights_trechos where organization_id=$1 and reuniao_id=$2 and documento_id=$3",
        [org, reuniao, id],
      );
      for (let i = 0; i < partes.length; i++)
        await db.query(
          "insert into public.reunioes_insights_trechos(organization_id,reuniao_id,documento_id,conteudo,embedding,modelo,posicao) values($1,$2,$3,$4,$5::vector,$6,$7)",
          [org, reuniao, id, partes[i], JSON.stringify(embeddings[i]), model, i],
        );
      await db.query(
        "update public.reunioes_insights_documentos set estado='pronto',erro=null where organization_id=$1 and reuniao_id=$2 and id=$3",
        [org, reuniao, id],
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
      "update public.reunioes_insights_documentos set estado='falhou',erro='indexacao_indisponivel' where organization_id=$1 and reuniao_id=$2 and id=$3",
      [org, reuniao, id],
    );
  }
}
