import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("Rode pnpm test:db");
const migration = readFileSync(
  "supabase/legacy-fork/20261206215022_9667_reunioes_modulo_opcional.sql",
  "utf8",
);
const a = "dc001122-0000-4000-8000-000000000001",
  b = "dc001122-0000-4000-8000-000000000002",
  u = "dc001122-0000-4000-8000-000000000003",
  ca = "dc001122-0000-4000-8000-000000000004",
  cb = "dc001122-0000-4000-8000-000000000005",
  ra = "dc001122-0000-4000-8000-000000000006",
  rb = "dc001122-0000-4000-8000-000000000007",
  pa = "dc001122-0000-4000-8000-000000000008",
  pb = "dc001122-0000-4000-8000-000000000009";
function sql(body: string, seed = true) {
  return execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container!,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-qtA",
      "-v",
      "ON_ERROR_STOP=1",
      "-f",
      "-",
    ],
    {
      encoding: "utf8",
      input: `begin;\n${migration}\n${seed ? fixtures : ""}\n${body}\nrollback;`,
      stdio: ["pipe", "pipe", "pipe"],
    },
  )
    .trim()
    .split("\n")
    .at(-1);
}
function denied(statement: string, code = "42501") {
  return `do $probe$ begin begin ${statement}; exception when sqlstate '${code}' then return; end; raise exception 'Expected ${code}'; end $probe$; select 'ok';`;
}
const fixtures = `
select public.fn_reunioes_provisionar();
insert into public.modulos_instalados(modulo,estado) values('reunioes','ativo') on conflict(modulo) do update set estado='ativo';
insert into public.organizations(id,slug,legal_name,display_name) values('${a}','reunioes-test-a','A','A'),('${b}','reunioes-test-b','B','B');
insert into public.reunioes_config(organization_id) values('${a}'),('${b}');
insert into auth.users(id,email) values('${u}','reunioes@invariant.test');
insert into public.user_organizations(user_id,organization_id,role,accepted_at) values('${u}','${a}','viewer',now());
insert into public.contacts(id,organization_id,name) values('${ca}','${a}','Contato A'),('${cb}','${b}','Contato B');
insert into public.reunioes(id,organization_id,titulo,sala,contato_id) values('${ra}','${a}','Reunião A','sala-invariante-a','${ca}'),('${rb}','${b}','Reunião B','sala-invariante-b','${cb}');
insert into public.reunioes_participantes(id,organization_id,reuniao_id,nome,sessao_hash) values('${pa}','${a}','${ra}','Pessoa A','hash-a'),('${pb}','${b}','${rb}','Pessoa B','hash-b');
insert into public.reunioes_mensagens(organization_id,reuniao_id,participante_id,chave_cliente,texto) values('${a}','${ra}','${pa}',gen_random_uuid(),'Mensagem A'),('${b}','${rb}','${pb}',gen_random_uuid(),'Mensagem B');
`;
describe("Reuniões: módulo opcional e fronteiras no Postgres real", () => {
  it("o baseline contém a migration; instalar é explícito e idempotente", () => {
    expect(readFileSync("supabase/baseline.sql", "utf8")).toContain(migration);
    expect(sql("select to_regclass('public.reunioes') is null;", false)).toBe("t");
    expect(sql("select public.fn_reunioes_provisionar(); select 'ok';")).toBe("ok");
  });
  it("a instalação oficial cria tabelas e confirma o módulo", () => {
    expect(
      sql(
        `insert into auth.users(id,email) values('${u}','reunioes-admin@invariant.test');insert into public.platform_admins(user_id,granted_by,scope,mfa_required,reason) values('${u}','${u}','full',false,'Teste');select public.fn_modulo_instalar('${u}',gen_random_uuid(),'reunioes');select exists(select 1 from public.modulos_instalados where modulo='reunioes' and estado='ativo') and to_regclass('public.reunioes_mensagens') is not null;`,
        false,
      ),
    ).toBe("t");
  });
  it("a configuração começa desativada", () =>
    expect(
      sql(
        `select not habilitado and retencao_dias=90 from public.reunioes_config where organization_id='${a}';`,
      ),
    ).toBe("t"));
  for (const role of ["anon", "authenticated"]) {
    it(`${role} não provisiona nem lê convites ou hashes`, () => {
      expect(
        sql(`set local role ${role};${denied("perform public.fn_reunioes_provisionar()")}`),
      ).toBe("ok");
      expect(
        sql(
          `set local role ${role};${denied("perform segredo_hash from public.reunioes_convites")}`,
        ),
      ).toBe("ok");
      expect(
        sql(
          `set local role ${role};${denied("perform sessao_hash from public.reunioes_participantes")}`,
        ),
      ).toBe("ok");
      expect(
        sql(`set local role ${role};${denied("perform id from public.reunioes_participantes")}`),
      ).toBe("ok");
      expect(
        sql(`set local role ${role};${denied("perform id from public.reunioes_eventos")}`),
      ).toBe("ok");
    });
  }
  it("RLS lê apenas a empresa atual e não permite escrita direta", () => {
    const asUser = `set local role authenticated;select set_config('request.jwt.claims','{"sub":"${u}"}',true);`;
    expect(
      sql(
        `${asUser}select count(*)=1 and bool_and(organization_id='${a}'::uuid) from public.reunioes;`,
      ),
    ).toBe("t");
    expect(sql(`${asUser}select count(*)=1 from public.reunioes_mensagens;`)).toBe("t");
    expect(
      sql(
        `${asUser}select count(*)=1 and bool_and(organization_id='${a}'::uuid) from public.reunioes_config;`,
      ),
    ).toBe("t");
    expect(
      sql(`${asUser}${denied(`update public.reunioes set titulo='Intrusão' where id='${ra}'`)}`),
    ).toBe("ok");
  });
  it("FK impede participante e mensagem cruzados entre empresas", () => {
    expect(
      sql(
        denied(
          `insert into public.reunioes_participantes(organization_id,reuniao_id,nome) values('${b}','${ra}','Intruso')`,
          "23503",
        ),
      ),
    ).toBe("ok");
    expect(
      sql(
        denied(
          `insert into public.reunioes_mensagens(organization_id,reuniao_id,participante_id,chave_cliente,texto) values('${a}','${ra}','${pb}',gen_random_uuid(),'Intrusão')`,
          "23503",
        ),
      ),
    ).toBe("ok");
  });
  it("contato de outra empresa ou anonimizado não pode ser vinculado", () => {
    expect(
      sql(denied(`update public.reunioes set contato_id='${cb}' where id='${ra}'`, "23503")),
    ).toBe("ok");
    expect(
      sql(
        `select public.fn_lgpd_cascade_redact_contact('${a}','${ca}',gen_random_uuid());${denied(`insert into public.reunioes(organization_id,titulo,sala,contato_id) values('${a}','Reunião','invalida','${ca}')`, "23503")}`,
      ),
    ).toBe("ok");
  });
  it("LGPD redige chat, nome e título vinculados e preserva a outra empresa", () => {
    expect(
      sql(
        `select public.fn_lgpd_cascade_redact_contact('${a}','${ca}',gen_random_uuid());select (select texto is null from public.reunioes_mensagens where organization_id='${a}') and (select nome<>'Pessoa A' from public.reunioes_participantes where id='${pa}') and (select titulo<>'Reunião A' from public.reunioes where id='${ra}') and (select texto='Mensagem B' from public.reunioes_mensagens where organization_id='${b}');`,
      ),
    ).toBe("t");
  });
  it("a chave da mensagem elimina duplicação no banco", () => {
    expect(
      sql(
        `insert into public.reunioes_mensagens(organization_id,reuniao_id,participante_id,chave_cliente,texto) values('${a}','${ra}','${pa}','${u}','Uma vez'),('${a}','${ra}','${pa}','${u}','Uma vez') on conflict(participante_id,chave_cliente) do nothing;select count(*)=1 from public.reunioes_mensagens where chave_cliente='${u}';`,
      ),
    ).toBe("t");
  });
  it("recibo aceita o identificador opaco real do LiveKit e não duplica", () => {
    expect(
      sql(
        `insert into public.reunioes_eventos(id,organization_id,reuniao_id) values('EV_LiveKitExample123','${a}','${ra}'),('EV_LiveKitExample123','${a}','${ra}') on conflict do nothing;select count(*)=1 from public.reunioes_eventos where id='EV_LiveKitExample123';`,
      ),
    ).toBe("t");
  });
  it("contato anonimizado não recebe chat, convite ou participante novos", () => {
    for (const comando of [
      `insert into public.reunioes_mensagens(organization_id,reuniao_id,participante_id,chave_cliente,texto) values('${a}','${ra}','${pa}',gen_random_uuid(),'Não pode voltar')`,
      `insert into public.reunioes_participantes(organization_id,reuniao_id,nome) values('${a}','${ra}','Não pode voltar')`,
      `insert into public.reunioes_convites(organization_id,reuniao_id,segredo_hash,expira_em) values('${a}','${ra}','hash-novo',now()+interval '1 day')`,
    ])
      expect(
        sql(
          `select public.fn_lgpd_cascade_redact_contact('${a}','${ca}',gen_random_uuid());${denied(comando, "23503")}`,
        ),
      ).toBe("ok");
  });
});
