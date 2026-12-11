// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
const manutencao = vi.hoisted(() => ({ query: vi.fn(), one: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: manutencao.query, queryOne: manutencao.one }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
import { manterInsights } from "@/lib/reunioes/insights/retencao";
const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("Rode pnpm test:db");
const migration = readFileSync(
  "supabase/legacy-fork/20261211145310_9682_reunioes_insights_cloud.sql",
  "utf8",
);
const anterior = readFileSync(
  "supabase/legacy-fork/20261206234535_9668_reunioes_transcricao_cloud.sql",
  "utf8",
);
const id = (n: number) => `dcc96820-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const [a, b, ra, rb, pa, pb, sa, sb] = Array.from({ length: 8 }, (_, n) => id(n + 1));
const ca = id(20),
  cb = id(21);
const fixtures = `
select public.fn_reunioes_provisionar();
insert into public.organizations(id,slug,legal_name,display_name) values('${a}','insights-a','A','A'),('${b}','insights-b','B','B');
insert into public.reunioes_config(organization_id,habilitado) values('${a}',true),('${b}',true);
insert into public.contacts(id,organization_id,name) values('${ca}','${a}','Contato A'),('${cb}','${b}','Contato B');
insert into public.reunioes(id,organization_id,titulo,sala,estado,contato_id) values('${ra}','${a}','A','insights-a','aberta','${ca}'),('${rb}','${b}','B','insights-b','aberta','${cb}');
insert into public.reunioes_participantes(id,organization_id,reuniao_id,nome) values('${pa}','${a}','${ra}','Lead A'),('${pb}','${b}','${rb}','Lead B');
insert into public.reunioes_transcricoes(id,organization_id,reuniao_id,provedor,modelo,idioma,regiao) values('${sa}','${a}','${ra}','deepgram','nova-3','pt-BR','global'),('${sb}','${b}','${rb}','deepgram','nova-3','pt-BR','global');
insert into public.reunioes_insights_config(organization_id,reuniao_id,configuracao) values('${a}','${ra}','{"habilitado":true,"automatico":true,"participantes_ids":["${pa}"]}'),('${b}','${rb}','{}');
insert into public.reunioes_insights_documentos(organization_id,reuniao_id,nome,conteudo) values('${a}','${ra}','Privado A','Conteúdo A'),('${b}','${rb}','Privado B','Conteúdo B');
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
      input: `begin;\n${anterior}\n${migration}\n${seed ? fixtures : ""}\n${body}\nrollback;`,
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
const fala = `insert into public.reunioes_transcricao_trechos(organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto) values('${a}','${ra}','${sa}','${pa}','${pa}',now(),now(),'Qual é o prazo de entrega?')`;
describe("insights opcionais: banco, privacidade e atualização", () => {
  it("a limpeza alcança a próxima página mesmo quando as primeiras 20 reuniões já estão vazias", async () => {
    manutencao.one.mockResolvedValue({ existe: true });
    manutencao.query.mockResolvedValue([]);
    await manterInsights("retencao-teste");
    const limpeza = manutencao.query.mock.calls.find(([comando]) =>
      comando.includes("delete from public.reunioes_insights_documentos"),
    )?.[0];
    expect(limpeza).toBeTruthy();
    // Executa a consulta REAL do serviço; não mantém uma segunda cópia dela.
    expect(
      sql(`
      create temporary table antigas(id uuid, ordem integer);
      insert into antigas select gen_random_uuid(),g from generate_series(1,21) g;
      insert into public.reunioes(id,organization_id,titulo,sala,estado,encerrada_em)
        select id,'${a}','Antiga',id::text,'encerrada',now()-interval '100 days'+ordem*interval '1 second' from antigas;
      insert into public.reunioes_insights_documentos(organization_id,reuniao_id,nome,conteudo)
        select '${a}',id,'Página seguinte','Conteúdo vencido' from antigas where ordem=21;
      ${limpeza};
      select count(*) from public.reunioes_insights_documentos where organization_id='${a}' and nome='Página seguinte';
    `),
    ).toBe("0");
  });
  it.each(["tela", "pedido"])(
    "anonimização por %s apaga os derivados de A sem tocar em B",
    (caminho) => {
      const anonimizar =
        caminho === "pedido"
          ? `select public.fn_lgpd_cascade_redact_contact('${a}', '${ca}', null);`
          : `update public.contacts set name=null, display_name='Contato Anonimizado', email=null,
          phone_number=null, cpf_encrypted=null, cpf_hash=null, birthdate=null,
          is_anonymized=true, anonymized_at=now(), updated_at=now()
          where organization_id='${a}' and id='${ca}';`;
      expect(
        sql(`${fala};
      insert into public.reunioes_insights(organization_id,reuniao_id,trabalho_id,tipo,pergunta,citacao,resposta,fontes)
        select organization_id,reuniao_id,id,'pergunta','Prazo?','Qual é o prazo?','{"resposta":"Privado"}','[]' from public.reunioes_insights_trabalhos where organization_id='${a}';
      insert into public.reunioes_insights_trechos(organization_id,reuniao_id,documento_id,conteudo,embedding,modelo,posicao)
        select '${a}','${ra}',id,'Trecho privado',array_fill(1::real,array[1536])::vector,'teste',0 from public.reunioes_insights_documentos where organization_id='${a}';
      ${anonimizar}
      select (select bool_and(conteudo is null and nome is null) from public.reunioes_insights_documentos where organization_id='${a}')
        and (select bool_and(pergunta is null and citacao is null and resposta is null and fontes is null) from public.reunioes_insights where organization_id='${a}')
        and (select bool_and(configuracao is null) from public.reunioes_insights_config where organization_id='${a}')
        and (select bool_and(conteudo is null and embedding is null) from public.reunioes_insights_trechos where organization_id='${a}')
        and (select bool_and(conteudo='Conteúdo B') from public.reunioes_insights_documentos where organization_id='${b}');`),
      ).toBe("t");
    },
  );
  it("baseline inclui a migration integral; provisionar novamente preserva os dados", () => {
    expect(readFileSync("supabase/baseline.sql", "utf8")).toContain(migration);
    expect(
      sql(
        `select public.fn_reunioes_provisionar();select count(*) from public.reunioes_insights_documentos where organization_id in ('${a}','${b}');`,
      ),
    ).toBe("2");
  });
  for (const table of [
    "reunioes_insights_config",
    "reunioes_insights_pesquisa",
    "reunioes_insights_documentos",
    "reunioes_insights_trechos",
    "reunioes_insights_trabalhos",
    "reunioes_insights",
    "reunioes_insights_feedback",
  ]) {
    for (const role of ["anon", "authenticated"])
      it(`${role} não consulta nem escreve ${table}`, () => {
        expect(
          sql(`set local role ${role};${negado(`perform organization_id from public.${table}`)}`),
        ).toBe("ok");
        expect(sql(`set local role ${role};${negado(`delete from public.${table}`)}`)).toBe("ok");
      });
    it(`${table} tem RLS e acesso de serviço`, () =>
      expect(
        sql(
          `select relrowsecurity and has_table_privilege('service_role','public.${table}','select') from pg_class where oid='public.${table}'::regclass;`,
        ),
      ).toBe("t"));
  }
  it("anexo não pode apontar para reunião de outra empresa", () =>
    expect(
      sql(
        negado(
          `insert into public.reunioes_insights_documentos(organization_id,reuniao_id,nome) values('${a}','${rb}','Intruso')`,
          "23503",
        ),
      ),
    ).toBe("ok"));
  it("fala final agenda trabalho e evento atomicamente; reentrega não duplica", () => {
    expect(
      sql(
        `${fala};${fala} on conflict do nothing;select (select count(*) from public.reunioes_insights_trabalhos where organization_id='${a}')=1 and (select count(*) from public.event_log where organization_id='${a}' and event_type='reunioes.insight_solicitado')=1;`,
      ),
    ).toBe("t");
  });
  it("desligar os insights impede novos eventos", () =>
    expect(
      sql(
        `update public.reunioes_insights_config set configuracao='{}' where organization_id='${a}';${fala};select count(*) from public.reunioes_insights_trabalhos where organization_id='${a}';`,
      ),
    ).toBe("0"));
  it("outro participante não dispara o acompanhamento", () =>
    expect(
      sql(
        `update public.reunioes_insights_config set configuracao=jsonb_set(configuracao,'{participantes_ids}','[]') where organization_id='${a}';${fala};select count(*) from public.reunioes_insights_trabalhos where organization_id='${a}';`,
      ),
    ).toBe("0"));
  it("reunião e trecho são ligados pela mesma empresa", () =>
    expect(
      sql(
        `${fala};${negado(`insert into public.reunioes_insights_trabalhos(organization_id,reuniao_id,participante_id,trecho_id,revisao,chave,modo) select '${b}','${rb}','${pb}',id,0,'intruso','manual' from public.reunioes_transcricao_trechos where organization_id='${a}'`, "23503")}`,
      ),
    ).toBe("ok"));
  it("funções privilegiadas não podem ser chamadas por usuário autenticado", () =>
    expect(
      sql(
        `set local role authenticated;${negado("perform public.fn_reunioes_preparar_insights()")}`,
      ),
    ).toBe("ok"));
  it("todas as seções com conteúdo derivado participam da cascata LGPD", () =>
    expect(
      sql(
        "select count(*) from public.modulo_secoes_lgpd where modulo='reunioes' and tabela in ('reunioes_insights_config','reunioes_insights_documentos','reunioes_insights_trechos','reunioes_insights_trabalhos','reunioes_insights');",
      ),
    ).toBe("5"));
});
