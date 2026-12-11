import "server-only";
import { z } from "zod";
import { WebhookReceiver } from "livekit-server-sdk";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { query } from "@/lib/db";
import { audit } from "@/lib/audit";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { clienteLiveKit, servidorPronto, configuracaoLiveKit } from "./livekit";
import type { Reuniao } from "./contratos";
import { manterTranscricoes } from "./transcricao/service";
import { manterInsights } from "./insights/retencao";
import { fecharSala } from "./service";

const eventoSchema = z.object({
  id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  event: z.string().max(80),
  createdAt: z.coerce.number().int().positive(),
  room: z.object({ name: z.string().max(200), sid: z.string().max(200) }),
  participant: z
    .object({
      identity: z.union([
        z.uuid(),
        z.string().regex(/^stt-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i),
      ]),
    })
    .optional(),
});
/** O SDK verifica assinatura e SHA-256 do corpo original, antes de qualquer escrita. */
export async function verificarEvento(corpo: string, authorization: string) {
  const cfg = await configuracaoLiveKit();
  return eventoSchema.parse(
    await new WebhookReceiver(cfg.chave, cfg.segredo).receive(corpo, authorization),
  );
}
export async function receberEvento(evento: z.infer<typeof eventoSchema>) {
  if (evento.participant?.identity.startsWith("stt-")) return;
  if (!(await moduloLigado(createAdminClient(), "reunioes"))) return;
  const db = await getRequestPool().connect();
  try {
    await db.query("begin");
    const r = (
      await db.query<{ id: string; organization_id: string }>(
        "select id,organization_id from public.reunioes where sala=$1 and sala_sid=$2 for update",
        [evento.room.name, evento.room.sid],
      )
    ).rows[0];
    if (!r) {
      await db.query("rollback");
      return;
    }
    const recibo = await db.query(
      "insert into public.reunioes_eventos(id,organization_id,reuniao_id) values($1,$2,$3) on conflict do nothing",
      [evento.id, r.organization_id, r.id],
    );
    if (!recibo.rowCount) {
      await db.query("rollback");
      return;
    }
    if (evento.event === "room_finished") {
      await db.query(
        "update public.reunioes set estado='encerrada',encerrada_em=coalesce(encerrada_em,now()) where organization_id=$1 and id=$2",
        [r.organization_id, r.id],
      );
      await db.query(
        "update public.reunioes_participantes set saiu_em=coalesce(saiu_em,now()),mao_levantada=false where organization_id=$1 and reuniao_id=$2",
        [r.organization_id, r.id],
      );
    } else if (
      evento.participant &&
      ["participant_joined", "participant_left"].includes(evento.event)
    ) {
      await db.query(
        "update public.reunioes_participantes set evento_em=$4,saiu_em=case when $5 then null else now() end,mao_levantada=case when $5 then mao_levantada else false end where organization_id=$1 and reuniao_id=$2 and id=$3 and evento_em<=$4",
        [
          r.organization_id,
          r.id,
          evento.participant.identity,
          evento.createdAt,
          evento.event === "participant_joined",
        ],
      );
    }
    await db.query("commit");
    if (evento.event === "room_finished")
      void audit({
        action: "reunioes.encerrada",
        organizationId: r.organization_id,
        resourceType: "reunioes",
        resourceId: r.id,
        metadata: { origem: "webhook" },
      });
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
}
/** Relógio existente do self-host: repara encerramentos e expurga em lotes. */
export async function manterReunioes(requestId: string) {
  const existe = await query<{ existe: boolean }>(
    "select to_regclass('public.reunioes') is not null as existe",
  );
  if (!existe[0]?.existe) return { apagadas: 0, encerradas: 0 };
  await manterInsights(requestId);
  await manterTranscricoes();
  const ligado = await moduloLigado(createAdminClient(), "reunioes");
  const apagadas = await query<{ organization_id: string; total: string }>(
    `with podadas as (delete from public.reunioes_mensagens where id in (select m.id from public.reunioes_mensagens m join public.reunioes r on r.organization_id=m.organization_id and r.id=m.reuniao_id left join public.reunioes_config c on c.organization_id=r.organization_id where r.estado='encerrada' and r.encerrada_em<now()-make_interval(days=>coalesce(c.retencao_dias,90)) order by m.id limit 1000) returning organization_id) select organization_id,count(*)::text as total from podadas group by organization_id`,
  );
  for (const r of apagadas)
    void audit({
      action: "retention.sweep_run",
      organizationId: r.organization_id,
      requestId,
      metadata: { reunioes_mensagens: Number(r.total) },
    });
  await query(
    "delete from public.reunioes_eventos where id in (select id from public.reunioes_eventos where criada_em<now()-interval '7 days' limit 1000)",
  );
  let encerradas = 0;
  const abertas = await query<{ existe: boolean }>(
    "select exists(select 1 from public.reunioes where estado in ('aberta','encerrando')) as existe",
  );
  if (abertas[0]?.existe && (await servidorPronto())) {
    const pendentes = await query<Reuniao>(
      "select r.* from public.reunioes r left join public.reunioes_config c on c.organization_id=r.organization_id join public.organizations o on o.id=r.organization_id left join public.contacts ct on ct.organization_id=r.organization_id and ct.id=r.contato_id where r.estado='encerrando' or (r.estado='aberta' and (not $1 or not coalesce(c.habilitado,false) or not public.fn_org_operante(o.id) or coalesce(ct.is_anonymized,false))) order by r.atividade_em limit 10",
      [ligado],
    );
    for (const r of pendentes) {
      await fecharSala(r);
      encerradas++;
    }
    const revogados = await query<{ id: string; organization_id: string; sala: string }>(
      `select p.id,p.organization_id,r.sala from public.reunioes_participantes p join public.reunioes r on r.organization_id=p.organization_id and r.id=p.reuniao_id where r.estado='aberta' and p.saiu_em is null and ((p.usuario_id is not null and not exists(select 1 from public.user_organizations u where u.organization_id=p.organization_id and u.user_id=p.usuario_id and u.revoked_at is null and u.accepted_at is not null)) or (p.usuario_id is null and (p.sessao_hash is null or p.sessao_expira_em<now() or not exists(select 1 from public.reunioes_convites c where c.organization_id=p.organization_id and c.reuniao_id=p.reuniao_id and c.revogado_em is null and c.expira_em>now())))) limit 100`,
    );
    for (const p of revogados) {
      try {
        await (await clienteLiveKit()).removeParticipant(p.sala, p.id);
      } catch (e) {
        if (!(e instanceof Error && /not.?found|does not exist/i.test(e.message))) throw e;
      }
      await query(
        "update public.reunioes_participantes set saiu_em=now(),mao_levantada=false where organization_id=$1 and id=$2",
        [p.organization_id, p.id],
      );
    }
    // Só reconcilia salas antigas: evita disputar a entrada em andamento. O SID
    // impede um aviso atrasado de fechar outra encarnação da mesma sala.
    const ativas = await (await clienteLiveKit()).listRooms();
    const sids = ativas.map((s) => s.sid);
    const ausentes = await query<{ id: string; organization_id: string }>(
      "update public.reunioes set estado='encerrada',encerrada_em=now() where id in (select id from public.reunioes where estado='aberta' and atividade_em<now()-interval '10 minutes' and not(sala_sid=any($1::text[])) order by atividade_em limit 100) returning id,organization_id",
      [sids],
    );
    for (const r of ausentes) {
      await query(
        "update public.reunioes_participantes set saiu_em=coalesce(saiu_em,now()),mao_levantada=false where organization_id=$1 and reuniao_id=$2",
        [r.organization_id, r.id],
      );
      void audit({
        action: "reunioes.encerrada",
        organizationId: r.organization_id,
        resourceType: "reunioes",
        resourceId: r.id,
        requestId,
        metadata: { origem: "reconciliacao" },
      });
    }
    encerradas += ausentes.length;
  }
  return { apagadas: apagadas.reduce((n, r) => n + Number(r.total), 0), encerradas };
}
