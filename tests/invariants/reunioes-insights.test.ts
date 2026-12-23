// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it, vi } from "vitest";
const manutencao = vi.hoisted(() => ({ query: vi.fn(), one: vi.fn(), embed: vi.fn() }));
vi.mock("@/lib/db", () => ({ query: manutencao.query, queryOne: manutencao.one }));
vi.mock("@/lib/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/env", () => ({ env: {} }));
vi.mock("@/lib/agent-engine/db/request-pool", () => ({ getRequestPool: () => pool }));
vi.mock("@/lib/ai/embed", () => ({ embedTexts: manutencao.embed }));
import { manterInsights } from "@/lib/reunioes/insights/retencao";
import { bloquearContatoReuniao } from "@/lib/reunioes/insights/contato";
import { indexarDocumento } from "@/lib/reunioes/insights/documentos";
const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("Rode pnpm test:db");
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 4,
});
afterAll(() => pool.end());
const migration = readFileSync(
  "supabase/legacy-fork/20261211145310_9682_reunioes_insights_cloud.sql",
  "utf8",
);
const apoio = readFileSync(
  "supabase/legacy-fork/20261214154000_9683_reunioes_apoio_automatico.sql",
  "utf8",
);
const latencia = readFileSync(
  "supabase/legacy-fork/20261214205740_9684_reunioes_insights_latencia.sql",
  "utf8",
);
const anterior = readFileSync(
  "supabase/legacy-fork/20261206234535_9668_reunioes_transcricao_cloud.sql",
  "utf8",
);
const rapidos = readFileSync(
  "supabase/legacy-fork/20261223143000_9685_reunioes_insights_respostas_prontas.sql",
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
      input: `begin;\n${anterior}\n${migration}\n${apoio}\n${latencia}\n${rapidos}\n${seed ? fixtures : ""}\n${body}\nrollback;`,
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
  it("medição não pode apontar para insight de outra empresa", () => {
    expect(
      sql(`${fala};
      insert into auth.users(id) values('${id(92)}');
      insert into public.reunioes_insights(id,organization_id,reuniao_id,trabalho_id,tipo,pergunta,citacao)
        select '${id(93)}',organization_id,reuniao_id,id,'pergunta','Prazo?','Qual é o prazo?' from public.reunioes_insights_trabalhos where organization_id='${a}' limit 1;
      ${negado(`insert into public.reunioes_insights_exibicoes(organization_id,reuniao_id,insight_id,usuario_id,recebimento_ate_tela_ms,incerteza_ms) values('${b}','${rb}','${id(93)}','${id(92)}',2000,20)`, "23503")}`),
    ).toBe("ok");
  });
  it.each(["anon", "authenticated"])(
    "%s não lê nem grava contexto ou medições privadas",
    (role) => {
      for (const tabela of ["reunioes_insights_contextos", "reunioes_insights_exibicoes"]) {
        expect(sql(`set local role ${role};${negado(`perform 1 from public.${tabela}`)}`)).toBe(
          "ok",
        );
        expect(sql(`set local role ${role};${negado(`delete from public.${tabela}`)}`)).toBe("ok");
      }
      expect(
        sql(
          `set local role ${role};${negado("perform public.fn_reunioes_preparar_insights_rapidos()")}`,
        ),
      ).toBe("ok");
    },
  );
  it("contexto tem FK composta e impede vincular participante de outra empresa", () => {
    expect(
      sql(
        negado(
          `insert into public.reunioes_insights_contextos(organization_id,reuniao_id,participante_id,revisao,referencias) values('${a}','${ra}','${pb}',1,'[]')`,
          "23503",
        ),
      ),
    ).toBe("ok");
  });
  it("reaplicar a preparação preserva referências e tempos por oportunidade", () => {
    expect(
      sql(`insert into public.reunioes_insights_contextos(organization_id,reuniao_id,participante_id,revisao,referencias) values('${a}','${ra}','${pa}',1,'[{"nome":"Pro"}]');
      select public.fn_reunioes_provisionar();
      ${rapidos}
      select referencias->0->>'nome' from public.reunioes_insights_contextos where organization_id='${a}';`),
    ).toBe("Pro");
  });
  it("anonimização apaga referências persistentes apenas do contato correspondente", () => {
    expect(
      sql(`insert into public.reunioes_insights_contextos(organization_id,reuniao_id,participante_id,revisao,referencias) values
      ('${a}','${ra}','${pa}',1,'[{"nome":"Pro"}]'),('${b}','${rb}','${pb}',1,'[{"nome":"Básico"}]');
      select public.fn_lgpd_cascade_redact_contact('${a}','${ca}',null);
      select (select referencias is null from public.reunioes_insights_contextos where organization_id='${a}')
        and (select referencias->0->>'nome'='Básico' from public.reunioes_insights_contextos where organization_id='${b}');`),
    ).toBe("t");
  });
  it("o recebimento novo é medido no banco e não exige timestamp do navegador", () => {
    expect(
      sql(
        `${fala}; select recebido_em is not null and recebido_em between now()-interval '1 second' and now()+interval '1 second' from public.reunioes_transcricao_trechos where organization_id='${a}' limit 1;`,
      ),
    ).toBe("t");
  });
  it("novas empresas permitem transcrição por padrão", () => {
    expect(
      sql(
        `select transcricao_habilitada::text from public.reunioes_config where organization_id='${a}';`,
      ),
    ).toBe("true");
  });
  it("novas empresas permitem transcrição sem reativar uma escolha anterior", () => {
    expect(
      sql(`update public.reunioes_config set transcricao_habilitada=false where organization_id='${a}';
      ${apoio}
      select (not transcricao_habilitada)::text from public.reunioes_config where organization_id='${a}';`),
    ).toBe("true");
  });
  it("convidados presentes e futuros entram no alvo sem incluir a equipe ou outro tenant", () => {
    expect(
      sql(`update public.reunioes_insights_config set configuracao='{"habilitado":true,"automatico":true,"acompanhamento":"convidados"}',usuario_id=null where organization_id='${a}' and reuniao_id='${ra}';
      select public.fn_reunioes_participante_alvo('${a}','${ra}','${pa}','{"acompanhamento":"convidados"}')
      and not public.fn_reunioes_participante_alvo('${a}','${ra}','${pb}','{"acompanhamento":"convidados"}');`),
    ).toBe("t");
  });
  it("agenda falas de convidados tardios e exclui falas da equipe", () => {
    expect(
      sql(`insert into auth.users(id) values('${id(65)}');
      insert into public.reunioes_participantes(id,organization_id,reuniao_id,nome,usuario_id) values
        ('${id(66)}','${a}','${ra}','Equipe','${id(65)}'),('${id(67)}','${a}','${ra}','Novo convidado',null);
      update public.reunioes_insights_config set configuracao='{"habilitado":true,"automatico":true,"acompanhamento":"convidados"}' where organization_id='${a}';
      ${fala};
      insert into public.reunioes_transcricao_trechos(organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto)
        select '${a}','${ra}','${sa}',p.id,p.id,now(),now(),'O suporte está incluído?' from public.reunioes_participantes p where p.id in ('${id(66)}','${id(67)}');
      select count(*) from public.reunioes_insights_trabalhos where organization_id='${a}';`),
    ).toBe("2");
  });
  it.each(["anon", "authenticated"])("%s não pode executar o seletor privado", (role) => {
    expect(
      sql(
        `set local role ${role};${negado(`perform public.fn_reunioes_participante_alvo('${a}','${ra}','${pa}','{}')`)}`,
      ),
    ).toBe("ok");
  });
  it("indexa um anexo em lote com o SQL real e embeddings sintéticos", async () => {
    const org = randomUUID(),
      sala = randomUUID(),
      doc = randomUUID();
    await pool.query("select public.fn_reunioes_provisionar()");
    await pool.query(
      "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Anexo teste','Anexo teste')",
      [org],
    );
    try {
      await pool.query(
        "insert into reunioes(id,organization_id,titulo,sala) values($1::uuid,$2,'Anexo',$1::text)",
        [sala, org],
      );
      await pool.query(
        "insert into reunioes_insights_documentos(id,organization_id,reuniao_id,nome,conteudo) values($1,$2,$3,'Privado.txt',$4)",
        [doc, org, sala, "O plano inclui suporte durante o horário comercial.\n\n".repeat(200)],
      );
      manutencao.one.mockImplementation(
        async (s: string, p: unknown[]) => (await pool.query(s, p)).rows[0] ?? null,
      );
      manutencao.query.mockImplementation(
        async (s: string, p: unknown[]) => (await pool.query(s, p)).rows,
      );
      manutencao.embed.mockImplementation(async (partes: string[]) => ({
        model: "teste",
        embeddings: partes.map(() => Array(1536).fill(0.1)),
      }));
      await indexarDocumento(org, sala, doc);
      const dados = (
        await pool.query(
          "select count(*)::int n,bool_and(vector_dims(embedding)=1536 and conteudo is not null) completos from reunioes_insights_trechos where organization_id=$1 and documento_id=$2",
          [org, doc],
        )
      ).rows[0];
      expect(dados.n).toBeGreaterThan(1);
      expect(dados.completos).toBe(true);
      expect(
        (
          await pool.query(
            "select estado,concessao from reunioes_insights_documentos where id=$1",
            [doc],
          )
        ).rows[0],
      ).toEqual({ estado: "pronto", concessao: null });
    } finally {
      manutencao.one.mockReset();
      manutencao.query.mockReset();
      await pool.query("delete from organizations where id=$1", [org]);
    }
  });
  it.each(["anonimizar", "publicar"])("concorrência LGPD: %s primeiro", async (primeiro) => {
    const org = randomUUID(),
      contato = randomUUID(),
      sala = randomUUID();
    await pool.query("select public.fn_reunioes_provisionar()");
    await pool.query(
      "insert into organizations(id,slug,legal_name,display_name) values($1::uuid,$1::text,'Locks insights','Locks insights')",
      [org],
    );
    await pool.query(
      "insert into contacts(id,organization_id,name) values($1,$2,'Lead de teste')",
      [contato, org],
    );
    await pool.query(
      "insert into reunioes(id,organization_id,titulo,sala,contato_id) values($1::uuid,$2,'Teste',$1::text,$3)",
      [sala, org, contato],
    );
    const escritor = await pool.connect(),
      anonimizador = await pool.connect();
    try {
      await escritor.query("begin; set local statement_timeout='10s'");
      await anonimizador.query("begin; set local statement_timeout='10s'");
      const pidEscritor = (await escritor.query("select pg_backend_pid() pid")).rows[0].pid;
      const pidAnonimizador = (await anonimizador.query("select pg_backend_pid() pid")).rows[0].pid;
      const redigir = () =>
        anonimizador.query("select public.fn_lgpd_cascade_redact_contact($1,$2,null)", [
          org,
          contato,
        ]);
      const esperarBloqueio = async (pid: number, dono: number) => {
        await expect
          .poll(
            async () => {
              const r = await pool.query("select pg_blocking_pids($1) donos", [pid]);
              return r.rows[0].donos.includes(dono);
            },
            { timeout: 3000, interval: 10 },
          )
          .toBe(true);
      };
      if (primeiro === "anonimizar") {
        await redigir();
        const tardio = bloquearContatoReuniao(escritor, org, sala).then(
          () => null,
          (e: unknown) => e,
        );
        await esperarBloqueio(pidEscritor, pidAnonimizador);
        await anonimizador.query("commit");
        expect(await tardio).toMatchObject({ status: 403 });
      } else {
        await bloquearContatoReuniao(escritor, org, sala);
        await escritor.query(
          "insert into reunioes_insights_documentos(organization_id,reuniao_id,nome,conteudo) values($1,$2,'Privado','Resposta privada')",
          [org, sala],
        );
        const redação = redigir().then(
          () => ({ erro: null }),
          (erro: unknown) => ({ erro }),
        );
        await esperarBloqueio(pidAnonimizador, pidEscritor);
        await escritor.query("commit");
        expect((await redação).erro).toBeNull();
        await anonimizador.query("commit");
        expect(
          (
            await pool.query(
              "select count(*)::int n from reunioes_insights_documentos where organization_id=$1 and conteudo is not null",
              [org],
            )
          ).rows[0].n,
        ).toBe(0);
      }
    } finally {
      await escritor.query("rollback");
      await anonimizador.query("rollback");
      escritor.release();
      anonimizador.release();
      await pool.query("delete from organizations where id=$1", [org]);
    }
  });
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
    expect(readFileSync("supabase/baseline.sql", "utf8")).toContain(latencia);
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

describe("etapas e notificação privada de insights", () => {
  it("aplica novamente sem apagar tempos ou etapas", () => {
    expect(
      sql(`
      insert into public.reunioes_insights_trabalhos(organization_id,reuniao_id,participante_id,usuario_id,revisao,chave,modo,etapa,tempos)
      values('${a}','${ra}','${pa}',null,1,'medicao','manual','consultando','{"fila_ms":650}');
      select public.fn_reunioes_provisionar();
      select etapa||':'||(tempos->>'fila_ms') from public.reunioes_insights_trabalhos where organization_id='${a}';`),
    ).toBe("consultando:650");
  });
  it("canal exige participação atual e nunca aceita uma empresa diferente", () => {
    expect(
      sql(`
      insert into auth.users(id) values('${id(90)}');
      insert into public.user_organizations(organization_id,user_id,role,accepted_at) values('${a}','${id(90)}','agent',now());
      select set_config('request.jwt.claim.sub','${id(90)}',true);
      do $p$ begin
        if public.fn_reunioes_insights_canal('reunioes-insights:${ra}') then raise exception 'sem participação'; end if;
      end $p$;
      update public.reunioes_participantes set usuario_id='${id(90)}' where id='${pa}';
      do $p$ begin
        if not public.fn_reunioes_insights_canal('reunioes-insights:${ra}') then raise exception 'participante bloqueado'; end if;
        if public.fn_reunioes_insights_canal('reunioes-insights:${rb}') then raise exception 'outra empresa'; end if;
      end $p$;
      update public.user_organizations set revoked_at=now() where user_id='${id(90)}';
      select not public.fn_reunioes_insights_canal('reunioes-insights:${ra}');`),
    ).toBe("t");
  });
  it("anon não executa o porteiro e authenticated não executa a provisionadora", () => {
    expect(
      sql(
        `set local role anon;${negado("perform public.fn_reunioes_insights_canal('reunioes-insights:invalido')")}`,
      ),
    ).toBe("ok");
    expect(
      sql(
        `set local role authenticated;${negado("perform public.fn_reunioes_preparar_latencia()")}`,
      ),
    ).toBe("ok");
  });
});

describe("continuidade da fala com agrupamento curto", () => {
  const final = (segundo: number) =>
    fala.replace(
      "now(),now()",
      `date_trunc('minute',now())+interval '${segundo} seconds',date_trunc('minute',now())+interval '${segundo} seconds'`,
    );
  it("atualiza o trecho pendente sem criar outro evento", () => {
    expect(
      sql(`${final(1)};${final(2)};
      select ((select count(*) from public.reunioes_insights_trabalhos where organization_id='${a}')=1
      and (select trecho_id from public.reunioes_insights_trabalhos where organization_id='${a}')=(select max(id) from public.reunioes_transcricao_trechos where organization_id='${a}')
      and (select count(*) from public.event_log where organization_id='${a}' and event_type='reunioes.insight_solicitado')=1);`),
    ).toBe("t");
  });
  it.each(["processando", "ignorado"])(
    "uma continuação cria pedido quando o anterior está %s",
    (estado) => {
      expect(
        sql(`${final(1)};
      update public.reunioes_insights_trabalhos set estado='${estado}',concessao=case when '${estado}'='processando' then extensions.gen_random_uuid() else null end where organization_id='${a}';
      ${final(2)};
      select count(*) from public.reunioes_insights_trabalhos where organization_id='${a}';`),
      ).toBe("2");
    },
  );
});
