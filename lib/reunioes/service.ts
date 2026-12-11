import "server-only";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { query, queryOne } from "@/lib/db";
import { getRequestPool } from "@/lib/agent-engine/db/request-pool";
import { audit } from "@/lib/audit";
import { moduloLigado } from "@/lib/instalacao/modulos";
import { createAdminClient } from "@/lib/supabase/admin";
import { clienteLiveKit, servidorPronto, tokenDaSala, configuracaoLiveKit } from "./livekit";
import { criarCursor, lerCursor } from "./pagina";
import { resolveActiveLeadForContact, type LeadCandidate } from "@/lib/leads/active-lead";
import { ehOperante } from "@/lib/organizacao/operante";
import type {
  Configuracao,
  CredenciaisSala,
  Mensagem,
  Participante,
  Reuniao,
  RetratoReuniao,
} from "./contratos";

export class ErroReuniao extends Error {
  constructor(
    public codigo: string,
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export interface AtorReuniao {
  requestId?: string;
  orgId: string;
  usuarioId: string;
  nome: string;
  administra: boolean;
}
export interface AcessoReuniao {
  requestId?: string;
  orgId: string;
  reuniaoId: string;
  participanteId: string | null;
  usuarioId: string | null;
  administra: boolean;
}
export const hashSegredo = (s: string) => createHash("sha256").update(s).digest("hex");
const naoEncontrada = () =>
  new ErroReuniao("not_found", "Reunião não encontrada ou acesso indisponível.", 404);

export async function exigirModulo(orgId?: string): Promise<void> {
  if (!(await moduloLigado(createAdminClient(), "reunioes", orgId))) throw naoEncontrada();
}
export async function configuracao(orgId: string): Promise<Configuracao> {
  await exigirModulo(orgId);
  const cfg = await queryOne<{
    habilitado: boolean;
    retencao_dias: number;
    transcricao_habilitada: boolean;
  }>(
    "select habilitado,retencao_dias,transcricao_habilitada from public.reunioes_config where organization_id=$1 limit 1",
    [orgId],
  );
  return {
    habilitado: cfg?.habilitado ?? false,
    retencao_dias: cfg?.retencao_dias ?? 90,
    servidor_pronto: await servidorPronto(),
    transcricao_habilitada: cfg?.transcricao_habilitada ?? false,
  };
}
export async function exigirAtivo(orgId: string): Promise<void> {
  const org = await queryOne<{ status: string }>(
    "select status from public.organizations where id=$1 limit 1",
    [orgId],
  );
  if (!ehOperante(org?.status))
    throw new ErroReuniao("forbidden", "Esta empresa está indisponível.", 403);
  await exigirModulo(orgId);
  const cfg = await queryOne<{ habilitado: boolean }>(
    "select habilitado from public.reunioes_config where organization_id=$1 limit 1",
    [orgId],
  );
  if (!cfg?.habilitado)
    throw new ErroReuniao("reunioes_desligadas", "Reuniões estão desativadas nesta empresa.", 403);
}
export async function configurar(
  ator: AtorReuniao,
  cfg: { habilitado: boolean; retencao_dias: number; transcricao_habilitada?: boolean },
) {
  await exigirModulo(ator.orgId);
  await query(
    "insert into public.reunioes_config(organization_id,habilitado,retencao_dias,transcricao_habilitada) values($1,$2,$3,coalesce($4,false)) on conflict(organization_id) do update set habilitado=excluded.habilitado,retencao_dias=excluded.retencao_dias,transcricao_habilitada=coalesce($4,reunioes_config.transcricao_habilitada)",
    [ator.orgId, cfg.habilitado, cfg.retencao_dias, cfg.transcricao_habilitada ?? null],
  );
  await registrar(ator.orgId, ator.usuarioId, null, "reunioes.configuradas", ator.requestId);
  return configuracao(ator.orgId);
}
export async function listar(orgId: string, cursor?: string, contatoId?: string) {
  await exigirModulo(orgId);
  const antes = lerCursor(cursor);
  const linhas = await query<Reuniao & { cursor_data: string }>(
    `select *,to_char(criada_em at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as cursor_data from public.reunioes where organization_id=$1 and ($2::timestamptz is null or (criada_em,id)<($2,$3::uuid)) and ($4::uuid is null or contato_id=$4) order by criada_em desc,id desc limit 51`,
    [orgId, antes?.data ?? null, antes?.id ?? null, contatoId ?? null],
  );
  const reunioes = linhas.slice(0, 50);
  const ultima = reunioes.at(-1);
  return {
    reunioes,
    cursor: linhas.length > 50 && ultima ? criarCursor(ultima.cursor_data, ultima.id) : null,
  };
}
export async function criar(
  ator: AtorReuniao,
  entrada: { titulo: string; contato_id?: string; agendada_em?: string; chave: string },
) {
  await exigirAtivo(ator.orgId);
  if (
    entrada.contato_id &&
    !(await queryOne(
      "select id from public.contacts where organization_id=$1 and id=$2 and not is_anonymized limit 1",
      [ator.orgId, entrada.contato_id],
    ))
  )
    throw new ErroReuniao("validation_error", "O contato não está disponível nesta empresa.", 422);
  let leadId: string | null = null;
  if (entrada.contato_id) {
    const candidatos = await query<LeadCandidate>(
      "select id,organization_id,pipeline_id,status,last_activity_at,created_at from public.crm_leads where organization_id=$1 and contact_id=$2",
      [ator.orgId, entrada.contato_id],
    );
    const padrao = await queryOne<{ id: string }>(
      "select id from public.crm_pipelines where organization_id=$1 and is_default and not is_archived limit 1",
      [ator.orgId],
    );
    const rota = resolveActiveLeadForContact(candidatos, { defaultPipelineId: padrao?.id ?? null });
    if (rota.routed) leadId = rota.leadId;
  }
  const id = entrada.chave;
  const [reuniao] = await query<Reuniao>(
    `with nova as (insert into public.reunioes(id,organization_id,titulo,criador_id,contato_id,sala,agendada_em) values($1,$2,$3,$4,$5,$6,$7) on conflict(id) do nothing returning *), atividade as (insert into public.crm_lead_activities(organization_id,lead_id,contact_id,source_module,source_id,type,performed_by_user_id,actor_kind,reason,payload) select organization_id,$8::uuid,contato_id,'reunioes',id,'meeting_created',criador_id,'user','Reunião criada: '||titulo,jsonb_build_object('reuniao_id',id) from nova where contato_id is not null and $8::uuid is not null) select * from nova`,
    [
      id,
      ator.orgId,
      entrada.titulo,
      ator.usuarioId,
      entrada.contato_id ?? null,
      "reuniao-" + randomUUID(),
      entrada.agendada_em ?? null,
      leadId,
    ],
  );
  if (reuniao) {
    await registrar(ator.orgId, ator.usuarioId, id, "reunioes.criada", ator.requestId);
    return reuniao;
  }
  const anterior = await obter({
    orgId: ator.orgId,
    reuniaoId: id,
    usuarioId: ator.usuarioId,
    participanteId: null,
    administra: ator.administra,
  });
  if (
    anterior.criador_id !== ator.usuarioId ||
    anterior.titulo !== entrada.titulo ||
    anterior.contato_id !== (entrada.contato_id ?? null) ||
    new Date(anterior.agendada_em ?? 0).getTime() !== new Date(entrada.agendada_em ?? 0).getTime()
  )
    throw new ErroReuniao("conflict", "Esta solicitação já foi usada para outra reunião.", 409);
  return anterior;
}
export async function obter(acesso: AcessoReuniao): Promise<Reuniao> {
  await exigirModulo(acesso.orgId);
  const r = await queryOne<Reuniao>(
    "select * from public.reunioes where organization_id=$1 and id=$2 limit 1",
    [acesso.orgId, acesso.reuniaoId],
  );
  if (!r) throw naoEncontrada();
  return r;
}
async function contatoDisponivel(r: Reuniao): Promise<boolean> {
  if (!r.contato_id) return true;
  return !!(await queryOne(
    "select id from public.contacts where organization_id=$1 and id=$2 and not is_anonymized limit 1",
    [r.organization_id, r.contato_id],
  ));
}
async function exigirContatoDisponivel(r: Reuniao) {
  if (!(await contatoDisponivel(r)))
    throw new ErroReuniao("forbidden", "O contato desta reunião não está mais disponível.", 403);
}
export function podeEncerrar(r: Reuniao, a: AcessoReuniao) {
  return a.administra || (!!a.usuarioId && r.criador_id === a.usuarioId);
}
export async function retrato(
  a: AcessoReuniao,
  pagina: { depois?: string; antes?: string } = {},
): Promise<RetratoReuniao> {
  let reuniao = await obter(a);
  if (!(await contatoDisponivel(reuniao)))
    reuniao = { ...reuniao, estado: reuniao.estado === "encerrada" ? "encerrada" : "encerrando" };
  const participantes = await query<Participante>(
    "select id,nome,usuario_id,mao_levantada,entrou_em,saiu_em from public.reunioes_participantes where organization_id=$1 and reuniao_id=$2 order by entrou_em limit 100",
    [a.orgId, a.reuniaoId],
  );
  // Histórico só para a equipe ou convidado que já confirmou sua entrada.
  const mensagens = await query<Mensagem>(
    `select m.id::text,m.participante_id,p.nome,m.texto,m.criada_em,m.chave_cliente from public.reunioes_mensagens m join public.reunioes_participantes p on p.organization_id=m.organization_id and p.reuniao_id=m.reuniao_id and p.id=m.participante_id where m.organization_id=$1 and m.reuniao_id=$2 and ($3::bigint is null or m.id>$3) and ($4::bigint is null or m.id<$4) order by m.id ${pagina.depois ? "asc" : "desc"} limit 101`,
    [a.orgId, a.reuniaoId, pagina.depois ?? null, pagina.antes ?? null],
  );
  const tem_anteriores = mensagens.length > 100;
  const lote = mensagens.slice(0, 100);
  if (!pagina.depois) lote.reverse();
  return {
    reuniao: a.usuarioId
      ? reuniao
      : { ...reuniao, organization_id: "", criador_id: null, contato_id: null, sala: "" },
    participantes: participantes.map((p) => ({
      ...p,
      convidado: !p.usuario_id,
      usuario_id: a.usuarioId ? p.usuario_id : null,
    })),
    mensagens: lote,
    participante_id: a.participanteId,
    pode_encerrar: podeEncerrar(reuniao, a),
    tem_anteriores,
  };
}
export async function convidar(a: AcessoReuniao) {
  const r = await obter(a);
  await exigirContatoDisponivel(r);
  if (!podeEncerrar(r, a))
    throw new ErroReuniao("forbidden", "Só o organizador ou a gestão pode criar convites.", 403);
  if (r.estado === "encerrada" || r.estado === "encerrando")
    throw new ErroReuniao("conflict", "Esta reunião já foi encerrada.", 409);
  const segredo = randomBytes(32).toString("base64url");
  const expira = new Date(Date.now() + 7 * 86400000).toISOString();
  await query(
    "insert into public.reunioes_convites(organization_id,reuniao_id,segredo_hash,expira_em) values($1,$2,$3,$4)",
    [a.orgId, a.reuniaoId, hashSegredo(segredo), expira],
  );
  await registrar(a.orgId, a.usuarioId, r.id, "reunioes.convite_criado", a.requestId);
  return { convite: segredo, expira_em: expira };
}
export async function revogar(a: AcessoReuniao) {
  const r = await obter(a);
  if (!podeEncerrar(r, a))
    throw new ErroReuniao("forbidden", "Você não pode revogar estes convites.", 403);
  await query(
    "update public.reunioes_convites set revogado_em=now() where organization_id=$1 and reuniao_id=$2 and revogado_em is null",
    [a.orgId, a.reuniaoId],
  );
  await registrar(a.orgId, a.usuarioId, r.id, "reunioes.convites_revogados", a.requestId);
}
export async function acessoPorConvite(
  segredo: string,
): Promise<{ orgId: string; reuniaoId: string; titulo: string; estado: Reuniao["estado"] }> {
  // Não toca tabelas ausentes quando o módulo nunca foi instalado.
  await exigirModulo();
  const r = await queryOne<{
    orgId: string;
    reuniaoId: string;
    titulo: string;
    estado: Reuniao["estado"];
  }>(
    `select r.organization_id as "orgId",r.id as "reuniaoId",r.titulo,r.estado from public.reunioes_convites c join public.reunioes r on r.organization_id=c.organization_id and r.id=c.reuniao_id where c.segredo_hash=$1 and c.revogado_em is null and c.expira_em>now() and not exists(select 1 from public.contacts ct where ct.organization_id=r.organization_id and ct.id=r.contato_id and ct.is_anonymized) limit 1`,
    [hashSegredo(segredo)],
  );
  if (!r) throw naoEncontrada();
  await exigirAtivo(r.orgId);
  return r;
}
export async function acessoConvidado(segredo: string, sessao?: string): Promise<AcessoReuniao> {
  const r = await acessoPorConvite(segredo);
  if (!sessao) throw new ErroReuniao("unauthenticated", "Entre novamente pelo convite.", 401);
  const p = await queryOne<{ id: string }>(
    "select id from public.reunioes_participantes where organization_id=$1 and reuniao_id=$2 and sessao_hash=$3 and sessao_expira_em>now() limit 1",
    [r.orgId, r.reuniaoId, hashSegredo(sessao)],
  );
  if (!p)
    throw new ErroReuniao(
      "unauthenticated",
      "Sua entrada expirou. Entre novamente pelo convite.",
      401,
    );
  return { ...r, participanteId: p.id, usuarioId: null, administra: false };
}
export async function participanteInterno(a: AcessoReuniao): Promise<AcessoReuniao> {
  const p = await queryOne<{ id: string }>(
    "select id from public.reunioes_participantes where organization_id=$1 and reuniao_id=$2 and usuario_id=$3 limit 1",
    [a.orgId, a.reuniaoId, a.usuarioId],
  );
  return { ...a, participanteId: p?.id ?? null };
}
export async function entrar(
  a: AcessoReuniao,
  nome: string,
): Promise<CredenciaisSala & { sessao?: string }> {
  await exigirAtivo(a.orgId);
  if (!(await servidorPronto()))
    throw new ErroReuniao(
      "upstream_unavailable",
      "O servidor de reuniões ainda não foi configurado.",
      503,
    );
  const cfg = await configuracaoLiveKit();
  const client = await getRequestPool().connect();
  const sessao =
    a.usuarioId || a.participanteId ? undefined : randomBytes(32).toString("base64url");
  try {
    await client.query("begin");
    await client.query("set local lock_timeout='10s'");
    const r = (
      await client.query<Reuniao>(
        "select * from public.reunioes where organization_id=$1 and id=$2 for update",
        [a.orgId, a.reuniaoId],
      )
    ).rows[0];
    if (!r) throw naoEncontrada();
    await exigirContatoDisponivel(r);
    if (r.estado === "encerrada" || r.estado === "encerrando")
      throw new ErroReuniao("conflict", "Esta reunião foi encerrada.", 409);
    if (!a.usuarioId && r.estado !== "aberta")
      throw new ErroReuniao("reuniao_aguardando", "Aguarde o organizador abrir a reunião.", 409);
    if (r.estado === "planejada" && !podeEncerrar(r, a))
      throw new ErroReuniao("reuniao_aguardando", "Aguarde o organizador abrir a reunião.", 409);
    const count = (
      await client.query<{ total: string }>(
        "select count(*) as total from public.reunioes_participantes where organization_id=$1 and reuniao_id=$2",
        [a.orgId, a.reuniaoId],
      )
    ).rows[0];
    if (Number(count?.total) >= 100 && !a.participanteId)
      throw new ErroReuniao("conflict", "Esta reunião atingiu o limite de participantes.", 409);
    // Serializa criação e fechamento: encerrar nunca deixa uma criação tardia reabrir a sala.
    const sala = await (
      await clienteLiveKit(cfg)
    ).createRoom({
      name: r.sala,
      emptyTimeout: 300,
      departureTimeout: 60,
      maxParticipants: 100,
    });
    const participante = await garantirParticipante(client, a, nome, sessao);
    await client.query(
      "update public.reunioes set estado='aberta',sala_sid=$3,atividade_em=now() where organization_id=$1 and id=$2",
      [a.orgId, r.id, sala.sid],
    );
    const token = await tokenDaSala(r.sala, participante, nome, cfg);
    await client.query("commit");
    await registrar(a.orgId, a.usuarioId, r.id, "reunioes.entrada", a.requestId);
    return {
      token,
      url: cfg.url,
      participante_id: participante,
      ...(sessao ? { sessao } : {}),
    };
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
async function garantirParticipante(
  db: PoolClient,
  a: AcessoReuniao,
  nome: string,
  sessao?: string,
): Promise<string> {
  if (a.participanteId) {
    await db.query(
      "update public.reunioes_participantes set saiu_em=null,entrou_em=now(),evento_em=floor(extract(epoch from now()))::bigint,nome=$4 where organization_id=$1 and reuniao_id=$2 and id=$3",
      [a.orgId, a.reuniaoId, a.participanteId, nome],
    );
    return a.participanteId;
  }
  const p = (
    await db.query<{ id: string }>(
      "insert into public.reunioes_participantes(organization_id,reuniao_id,usuario_id,nome,sessao_hash,sessao_expira_em) values($1,$2,$3,$4,$5,now()+interval '12 hours') on conflict(reuniao_id,usuario_id) do update set nome=excluded.nome,saiu_em=null,entrou_em=now() returning id",
      [a.orgId, a.reuniaoId, a.usuarioId, nome, sessao ? hashSegredo(sessao) : null],
    )
  ).rows[0];
  if (!p) throw new Error("participante_ausente");
  return p.id;
}
export async function encerrar(a: AcessoReuniao) {
  const r = await obter(a);
  if (!podeEncerrar(r, a))
    throw new ErroReuniao(
      "forbidden",
      "Só o organizador ou a gestão pode encerrar a reunião.",
      403,
    );
  return fecharSala(r, a.usuarioId, a.requestId);
}
/** Uso interno: reconciliação também encerra salas de módulo desinstalado. */
export async function fecharSala(r: Reuniao, usuarioId: string | null = null, requestId?: string) {
  const a = { orgId: r.organization_id, usuarioId };
  if (r.estado === "encerrada") return;
  // A entrada pode ter aberto a sala desde a leitura inicial. O UPDATE aguarda
  // a mesma trava de linha e devolve o SID atual, antes de chamar a mídia.
  const [atual] = await query<{ sala_sid: string | null }>(
    "update public.reunioes set estado='encerrando' where organization_id=$1 and id=$2 and estado<>'encerrada' returning sala_sid",
    [a.orgId, r.id],
  );
  if (!atual) return;
  try {
    if (atual.sala_sid) await (await clienteLiveKit()).deleteRoom(r.sala);
  } catch (error) {
    if (!(error instanceof Error && /not.?found|does not exist/i.test(error.message)))
      throw new ErroReuniao(
        "upstream_unavailable",
        "O encerramento está pendente. Tente encerrar novamente para desconectar todos.",
        503,
      );
  }
  await query(
    "update public.reunioes set estado='encerrada',encerrada_em=coalesce(encerrada_em,now()) where organization_id=$1 and id=$2",
    [a.orgId, r.id],
  );
  await query(
    "update public.reunioes_participantes set mao_levantada=false,saiu_em=coalesce(saiu_em,now()) where organization_id=$1 and reuniao_id=$2",
    [a.orgId, r.id],
  );
  await registrar(a.orgId, a.usuarioId, r.id, "reunioes.encerrada", requestId);
}
export async function interagir(
  a: AcessoReuniao,
  acao: "mao" | "mensagem" | "sair",
  dados: { levantada?: boolean; texto?: string; chave?: string },
) {
  await exigirAtivo(a.orgId);
  if (!a.participanteId)
    throw new ErroReuniao("forbidden", "Entre na reunião para participar.", 403);
  const db = await getRequestPool().connect();
  try {
    await db.query("begin");
    const r = (
      await db.query<Reuniao>(
        "select * from public.reunioes where organization_id=$1 and id=$2 for update",
        [a.orgId, a.reuniaoId],
      )
    ).rows[0];
    if (!r) throw naoEncontrada();
    if (acao !== "sair") await exigirContatoDisponivel(r);
    if (acao !== "sair" && r.estado !== "aberta")
      throw new ErroReuniao("conflict", "Esta reunião não está aberta.", 409);
    const participante = (
      await db.query<{ saiu_em: Date | null }>(
        "select saiu_em from public.reunioes_participantes where organization_id=$1 and reuniao_id=$2 and id=$3",
        [a.orgId, a.reuniaoId, a.participanteId],
      )
    ).rows[0];
    if (!participante || (acao !== "sair" && participante.saiu_em))
      throw new ErroReuniao("forbidden", "Entre novamente na reunião para participar.", 403);
    let alterou = true;
    if (acao === "mensagem") {
      const insercao = await db.query(
        "insert into public.reunioes_mensagens(organization_id,reuniao_id,participante_id,chave_cliente,texto) values($1,$2,$3,$4,$5) on conflict(participante_id,chave_cliente) do nothing",
        [a.orgId, a.reuniaoId, a.participanteId, dados.chave, dados.texto],
      );
      alterou = !!insercao.rowCount;
      if (!alterou) {
        const existente = (
          await db.query<{ texto: string | null }>(
            "select texto from public.reunioes_mensagens where organization_id=$1 and reuniao_id=$2 and participante_id=$3 and chave_cliente=$4 limit 1",
            [a.orgId, a.reuniaoId, a.participanteId, dados.chave],
          )
        ).rows[0];
        if (existente?.texto !== dados.texto)
          throw new ErroReuniao(
            "conflict",
            "Esta solicitação já foi usada para outra mensagem.",
            409,
          );
      }
    } else
      await db.query(
        `update public.reunioes_participantes set mao_levantada=$4${acao === "sair" ? ",saiu_em=now()" : ""} where organization_id=$1 and reuniao_id=$2 and id=$3`,
        [a.orgId, a.reuniaoId, a.participanteId, acao === "mao" ? dados.levantada : false],
      );
    await db.query("commit");
    if (alterou)
      await registrar(
        a.orgId,
        a.usuarioId,
        r.id,
        acao === "mensagem"
          ? "reunioes.mensagem"
          : acao === "mao"
            ? "reunioes.mao_alterada"
            : "reunioes.saida",
        a.requestId,
      );
  } catch (e) {
    await db.query("rollback");
    throw e;
  } finally {
    db.release();
  }
}
async function registrar(
  orgId: string,
  usuarioId: string | null,
  id: string | null,
  acao:
    | "reunioes.configuradas"
    | "reunioes.criada"
    | "reunioes.convite_criado"
    | "reunioes.convites_revogados"
    | "reunioes.entrada"
    | "reunioes.encerrada"
    | "reunioes.mensagem"
    | "reunioes.mao_alterada"
    | "reunioes.saida",
  requestId?: string,
) {
  await audit({
    action: acao,
    organizationId: orgId,
    actorUserId: usuarioId,
    resourceType: "reunioes",
    resourceId: id,
    requestId,
  });
}
