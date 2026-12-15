import "server-only";
import { randomUUID } from "node:crypto";
import { audit } from "@/lib/audit";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import {
  ErroDeExtracao,
  extrairTextoDoBuffer,
  resolverExtensao,
} from "@/lib/ai/rag/ingest/documento";
import { acessoInsights } from "./service";
import { ErroReuniao, type AcessoReuniao } from "../service";
import { bloquearContatoReuniao } from "./contato";
export async function adicionarDocumento(a: AcessoReuniao, arquivo: File) {
  await acessoInsights(a, true, true);
  const extensao = resolverExtensao(arquivo.name, arquivo.type);
  if (!extensao || arquivo.size > 5 * 1024 * 1024 || !arquivo.size)
    throw new ErroReuniao("validation_error", "Envie PDF, TXT, Markdown ou CSV com até 5 MB.", 422);
  let texto: string;
  try {
    ({ texto } = await extrairTextoDoBuffer(Buffer.from(await arquivo.arrayBuffer()), extensao));
  } catch (e) {
    if (e instanceof ErroDeExtracao) throw new ErroReuniao("validation_error", e.message, 422);
    throw e;
  }
  if (texto.length > 120000)
    throw new ErroReuniao(
      "validation_error",
      "O documento tem texto demais. Divida em arquivos menores.",
      422,
    );
  const id = randomUUID(),
    db = await getRequestPool().connect();
  try {
    await db.query("begin");
    await bloquearContatoReuniao(db, a.orgId, a.reuniaoId);
    await db.query("select id from public.reunioes where organization_id=$1 and id=$2 for update", [
      a.orgId,
      a.reuniaoId,
    ]);
    const n = (
      await db.query<{ total: string }>(
        "select count(*)::text as total from public.reunioes_insights_documentos where organization_id=$1 and reuniao_id=$2",
        [a.orgId, a.reuniaoId],
      )
    ).rows[0];
    if (Number(n?.total) >= 10)
      throw new ErroReuniao("validation_error", "Use até dez documentos por reunião.", 422);
    await db.query(
      "insert into public.reunioes_insights_documentos(id,organization_id,reuniao_id,nome,conteudo) values($1,$2,$3,$4,$5)",
      [id, a.orgId, a.reuniaoId, arquivo.name.slice(0, 120), texto],
    );
    await db.query(
      "insert into public.event_log(organization_id,event_type,entity_kind,entity_id,payload) values($1,'reunioes.documento_enviado','reunioes',$2,$3)",
      [a.orgId, a.reuniaoId, JSON.stringify({ documento_id: id })],
    );
    await db.query("commit");
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
  void audit({
    action: "reunioes.documento_adicionado",
    organizationId: a.orgId,
    actorUserId: a.usuarioId,
    resourceType: "reunioes",
    resourceId: a.reuniaoId,
    requestId: a.requestId,
  });
  return { id };
}
