import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("Rode pnpm test:db");
const migration = readFileSync(
  "supabase/legacy-fork/20261206234535_9668_reunioes_transcricao_cloud.sql",
  "utf8",
);
const id = (n: number) => `dcc96680-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const [a, b, ra, rb, pa, pb, sa, sb, ca, cb] = Array.from({ length: 10 }, (_, n) => id(n + 1));
const fixtures = `
select public.fn_reunioes_provisionar();
insert into public.organizations(id,slug,legal_name,display_name) values('${a}','stt-a','A','A'),('${b}','stt-b','B','B');
insert into public.contacts(id,organization_id,name) values('${ca}','${a}','Contato A'),('${cb}','${b}','Contato B');
insert into public.reunioes_config(organization_id) values('${a}'),('${b}');
insert into public.reunioes(id,organization_id,titulo,sala,contato_id) values('${ra}','${a}','A','stt-a','${ca}'),('${rb}','${b}','B','stt-b','${cb}');
insert into public.reunioes_participantes(id,organization_id,reuniao_id,nome) values('${pa}','${a}','${ra}','Pessoa A'),('${pb}','${b}','${rb}','Pessoa B');
insert into public.reunioes_stt_credenciais(organization_id,provedor,modelo,idioma,regiao,ciphertext,iv,tag,last4) values('${a}','deepgram','nova-3','pt-BR','global','a','a','a','aaaa'),('${b}','deepgram','nova-3','pt-BR','global','b','b','b','bbbb');
insert into public.reunioes_transcricoes(id,organization_id,reuniao_id,provedor,modelo,idioma,regiao,parciais) values('${sa}','${a}','${ra}','deepgram','nova-3','pt-BR','global','{"fala":"Privado A"}'),('${sb}','${b}','${rb}','deepgram','nova-3','pt-BR','global','{"fala":"Privado B"}');
insert into public.reunioes_transcricao_trechos(organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto) values('${a}','${ra}','${sa}','${pa}','${pa}',now(),now(),'Texto A'),('${b}','${rb}','${sb}','${pb}','${pb}',now(),now(),'Texto B');
`;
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
function negado(comando: string, code = "42501") {
  return `do $probe$ begin begin ${comando}; exception when sqlstate '${code}' then return; end; raise exception 'Expected ${code}'; end $probe$;select 'ok';`;
}
describe("Transcrição opcional: fronteiras no banco real", () => {
  it("o baseline entrega a mesma migration; reaplicar não duplica nem habilita o recurso", () => {
    expect(readFileSync("supabase/baseline.sql", "utf8")).toContain(migration);
    expect(
      sql(
        `select public.fn_reunioes_provisionar();select count(*)=2 and bool_and(not transcricao_habilitada) from public.reunioes_config where organization_id in ('${a}','${b}');`,
      ),
    ).toBe("t");
  });
  for (const tabela of [
    "reunioes_stt_credenciais",
    "reunioes_transcricoes",
    "reunioes_transcricao_trechos",
  ]) {
    for (const role of ["anon", "authenticated"])
      it(`${role} não lê nem escreve ${tabela}, mesmo com dados de duas empresas`, () => {
        expect(
          sql(`set local role ${role};${negado(`perform organization_id from public.${tabela}`)}`),
        ).toBe("ok");
        expect(
          sql(
            `set local role ${role};${negado(`delete from public.${tabela} where organization_id='${b}'`)}`,
          ),
        ).toBe("ok");
      });
    it(`${tabela} tem RLS e concessão somente ao serviço`, () =>
      expect(
        sql(
          `select relrowsecurity and has_table_privilege('service_role','public.${tabela}','select') from pg_class where oid='public.${tabela}'::regclass;`,
        ),
      ).toBe("t"));
  }
  it("FK recusa sessão ou participante de outra empresa", () => {
    for (const [sessao, pessoa] of [
      [sb, pa],
      [sa, pb],
    ])
      expect(
        sql(
          negado(
            `insert into public.reunioes_transcricao_trechos(organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto) values('${a}','${ra}','${sessao}','${pessoa}',gen_random_uuid(),now(),now(),'Intruso')`,
            "23503",
          ),
        ),
      ).toBe("ok");
    expect(
      sql(
        negado(
          `update public.reunioes_transcricoes set reuniao_id='${rb}' where id='${sa}'`,
          "23503",
        ),
      ),
    ).toBe("ok");
  });
  it("LGPD remove texto e parciais somente do contato alvo", () =>
    expect(
      sql(
        `select public.fn_lgpd_cascade_redact_contact('${a}','${ca}',gen_random_uuid());select (select texto is null from public.reunioes_transcricao_trechos where organization_id='${a}') and (select parciais is null from public.reunioes_transcricoes where id='${sa}') and (select texto='Texto B' from public.reunioes_transcricao_trechos where organization_id='${b}');`,
      ),
    ).toBe("t"));
  it("não recria texto depois da anonimização", () =>
    expect(
      sql(
        `select public.fn_lgpd_cascade_redact_contact('${a}','${ca}',gen_random_uuid());${negado(`insert into public.reunioes_transcricao_trechos(organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto) values('${a}','${ra}','${sa}','${pa}',gen_random_uuid(),now(),now(),'Voltou')`, "23503")}`,
      ),
    ).toBe("ok"));
  it("somente uma sessão pode captar por reunião e o trecho repetido não duplica", () => {
    expect(
      sql(
        negado(
          `insert into public.reunioes_transcricoes(organization_id,reuniao_id,provedor,modelo,idioma,regiao) values('${a}','${ra}','deepgram','nova-3','pt-BR','global')`,
          "23505",
        ),
      ),
    ).toBe("ok");
    expect(
      sql(
        `insert into public.reunioes_transcricao_trechos(organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto) select organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto from public.reunioes_transcricao_trechos where organization_id='${a}' on conflict do nothing;select count(*)=1 from public.reunioes_transcricao_trechos where organization_id='${a}';`,
      ),
    ).toBe("t");
  });
});
