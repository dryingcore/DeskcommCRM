import "server-only";
import { randomUUID } from "node:crypto";
import { AccessToken } from "livekit-server-sdk";
import type { z } from "zod";
import { query, queryOne } from "@/lib/db";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { audit } from "@/lib/audit";
import { configuracaoLiveKit } from "../livekit";
import { exigirAtivo, ErroReuniao } from "../service";
import { resolverStt } from "./configuracao";
import { manterTranscricoes } from "./service";
import type { eventoWorkerSchema } from "./contratos";

interface Trabalho {
  id: string;
  organization_id: string;
  reuniao_id: string;
  solicitante_id: string | null;
  estado: string;
  concessao: string;
  criada_em: string;
  parada_em: string | null;
  provedor: string;
  modelo: string;
  idioma: string;
  regiao: string;
}
type Evento = z.infer<typeof eventoWorkerSchema>;
async function participantes(t: Trabalho) {
  return query<{ id: string }>(
    `select p.id from public.reunioes_participantes p where p.organization_id=$1 and p.reuniao_id=$2 and p.saiu_em is null
    and (p.usuario_id is not null and exists(select 1 from public.user_organizations u where u.organization_id=p.organization_id and u.user_id=p.usuario_id and u.revoked_at is null and u.accepted_at is not null)
      or p.usuario_id is null and p.sessao_hash is not null and p.sessao_expira_em>now() and exists(select 1 from public.reunioes_convites c where c.organization_id=p.organization_id and c.reuniao_id=p.reuniao_id and c.revogado_em is null and c.expira_em>now())) limit 100`,
    [t.organization_id, t.reuniao_id],
  );
}
async function vigente(t: Trabalho) {
  await exigirAtivo(t.organization_id);
  return !!(await queryOne(
    `select r.id from public.reunioes r join public.reunioes_config c on c.organization_id=r.organization_id
    where r.organization_id=$1 and r.id=$2 and r.estado='aberta' and c.transcricao_habilitada
    and not exists(select 1 from public.contacts ct where ct.organization_id=r.organization_id and ct.id=r.contato_id and ct.is_anonymized)
    and exists(select 1 from public.user_organizations u where u.organization_id=r.organization_id and u.user_id=$3 and u.accepted_at is not null and u.revoked_at is null)`,
    [t.organization_id, t.reuniao_id, t.solicitante_id],
  ));
}
async function finalizar(t: Trabalho, erro?: string) {
  const rows = await query(
    `update public.reunioes_transcricoes set estado=case when $4::text is not null then 'falhou' when estado='parando' then 'pausada' else 'concluida' end,
    encerrada_em=now(),erro_codigo=$4,parciais='{}',concessao=null,concessao_ate=null
    where organization_id=$1 and id=$2 and concessao=$3 returning id`,
    [t.organization_id, t.id, t.concessao, erro ?? null],
  );
  if (rows.length)
    void audit({
      action: "reunioes.transcricao_finalizada",
      organizationId: t.organization_id,
      resourceType: "reunioes",
      resourceId: t.reuniao_id,
      metadata: { sessao_id: t.id, erro: erro ?? null },
    });
}
export async function atenderWorker(evento: Evento) {
  if (evento.acao === "buscar") {
    await manterTranscricoes();
    if (
      !(
        await queryOne<{ existe: boolean }>(
          "select to_regclass('public.reunioes_transcricoes') is not null as existe",
        )
      )?.existe
    )
      return { trabalho: null };
    const db = await getRequestPool().connect();
    let t: Trabalho | undefined;
    try {
      await db.query("begin");
      t = (
        await db.query<Trabalho>(
          `with candidata as (select id from public.reunioes_transcricoes where estado='aguardando' and concessao is null order by criada_em for update skip locked limit 1)
        update public.reunioes_transcricoes s set concessao=$1,concessao_ate=now()+interval '12 seconds',pulso_em=now() from candidata c where s.id=c.id returning s.*`,
          [randomUUID()],
        )
      ).rows[0];
      await db.query("commit");
    } catch (e) {
      await db.query("rollback");
      throw e;
    } finally {
      db.release();
    }
    if (!t) return { trabalho: null };
    try {
      if (!(await vigente(t))) {
        await finalizar(t);
        return { trabalho: null };
      }
      const stt = await resolverStt(t.organization_id);
      if (!stt || stt.provedor !== t.provedor) throw new Error("credencial_indisponivel");
      const cfg = await configuracaoLiveKit();
      const r = await queryOne<{ sala: string }>(
        "select sala from public.reunioes where organization_id=$1 and id=$2 and estado='aberta'",
        [t.organization_id, t.reuniao_id],
      );
      if (!r) {
        await finalizar(t);
        return { trabalho: null };
      }
      const token = new AccessToken(cfg.chave, cfg.segredo, {
        identity: "stt-" + t.id,
        name: "Transcrição",
        ttl: "30s",
      });
      token.addGrant({
        room: r.sala,
        roomJoin: true,
        roomCreate: false,
        canPublish: false,
        canSubscribe: true,
        canPublishData: false,
        canUpdateOwnMetadata: false,
        hidden: true,
      });
      return {
        trabalho: {
          sessao_id: t.id,
          concessao: t.concessao,
          url: (cfg.servidor || cfg.url).replace(/^http/, "ws"),
          token: await token.toJwt(),
          participantes: (await participantes(t)).map((p) => p.id),
          stt: { ...stt, modelo: t.modelo, idioma: t.idioma, regiao: t.regiao },
        },
      };
    } catch {
      await finalizar(t, "credencial_recusada");
      return { trabalho: null };
    }
  }
  const t = await queryOne<Trabalho>(
    "select * from public.reunioes_transcricoes where id=$1 and concessao=$2 and concessao_ate>now() and estado in ('aguardando','ativa','parando')",
    [evento.sessao_id, evento.concessao],
  );
  if (!t) throw new ErroReuniao("conflict", "A concessão desta transcrição terminou.", 409);
  if (evento.acao === "finalizar") {
    await finalizar(t, evento.erro);
    return { ok: true };
  }
  if (evento.acao === "pulso") {
    let permitido = false;
    try {
      permitido = await vigente(t);
    } catch {
      /* falha fechada */
    }
    if (!permitido || Date.now() - new Date(t.criada_em).getTime() > 6 * 60 * 60 * 1000) {
      await finalizar(t, permitido ? "limite_duracao" : undefined);
      return { continuar: false, participantes: [] };
    }
    if (t.estado === "parando") return { continuar: false, participantes: [] };
    const rows = await query(
      `update public.reunioes_transcricoes set estado='ativa',pulso_em=now(),concessao_ate=now()+interval '12 seconds'
      where organization_id=$1 and id=$2 and concessao=$3 and estado in ('aguardando','ativa') returning id`,
      [t.organization_id, t.id, t.concessao],
    );
    return { continuar: !!rows.length, participantes: (await participantes(t)).map((p) => p.id) };
  }
  const inicio = new Date(evento.inicio_em).getTime(),
    fim = new Date(evento.fim_em).getTime();
  if (
    fim < inicio ||
    fim - inicio > 600000 ||
    inicio < new Date(t.criada_em).getTime() - 1000 ||
    fim > Date.now() + 5000 ||
    (t.parada_em && fim > new Date(t.parada_em).getTime() + 1000)
  )
    throw new ErroReuniao("validation_error", "Intervalo de fala inválido.", 422);
  // A identidade vem da faixa assinada do LiveKit. A FK e o filtro amarram empresa e reunião.
  if (!(await participantes(t)).some((p) => p.id === evento.participante_id)) return { ok: true };
  if (!(await vigente(t))) {
    await finalizar(t);
    return { ok: true };
  }
  if (evento.final) {
    await query(
      `insert into public.reunioes_transcricao_trechos(organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto)
      select $1,$2,$3,$4,$5,$6,$7,$8 from public.reunioes_transcricoes s where s.organization_id=$1 and s.id=$3 and s.concessao=$9 and s.concessao_ate>now() and s.estado in ('ativa','parando')
      on conflict(sessao_id,fluxo_id,inicio_em,fim_em) do nothing`,
      [
        t.organization_id,
        t.reuniao_id,
        t.id,
        evento.participante_id,
        evento.fluxo_id,
        evento.inicio_em,
        evento.fim_em,
        evento.texto,
        t.concessao,
      ],
    );
    await query(
      "update public.reunioes_transcricoes set parciais=coalesce(parciais,'{}')-$4 where organization_id=$1 and id=$2 and concessao=$3",
      [t.organization_id, t.id, t.concessao, evento.participante_id],
    );
  } else if (t.estado === "ativa")
    await query(
      `update public.reunioes_transcricoes set parciais=jsonb_set(coalesce(parciais,'{}'),array[$4],jsonb_build_object('texto',$5::text,'expira_em',now()+interval '5 seconds'),true)
    where organization_id=$1 and id=$2 and concessao=$3 and concessao_ate>now() and estado='ativa'`,
      [t.organization_id, t.id, t.concessao, evento.participante_id, evento.texto.slice(0, 2000)],
    );
  return { ok: true };
}
