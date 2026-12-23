// @vitest-environment node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CONSULTA_RECORTE_INSIGHTS } from "@/lib/reunioes/insights/recorte";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("Rode pnpm test:db");
const migrations = [
  "20261206234535_9668_reunioes_transcricao_cloud.sql",
  "20261211145310_9682_reunioes_insights_cloud.sql",
  "20261214154000_9683_reunioes_apoio_automatico.sql",
  "20261214205740_9684_reunioes_insights_latencia.sql",
  "20261223143000_9685_reunioes_insights_respostas_prontas.sql",
  "20261223180401_9686_reunioes_insights_recorte_ancorado.sql",
]
  .map((nome) => readFileSync(`supabase/legacy-fork/${nome}`, "utf8"))
  .join("\n");
const id = (n: number) => `dcc96860-0000-4000-8000-${n.toString().padStart(12, "0")}`;
const [a, b, ra, rb, pa, pb, sa, sb] = Array.from({ length: 8 }, (_, n) => id(n + 1));
const fixtures = `
select public.fn_reunioes_provisionar();
insert into public.organizations(id,slug,legal_name,display_name) values('${a}','recorte-a','A','A'),('${b}','recorte-b','B','B');
insert into public.reunioes_config(organization_id,habilitado) values('${a}',true),('${b}',true);
insert into public.reunioes(id,organization_id,titulo,sala,estado) values('${ra}','${a}','A','recorte-a','aberta'),('${rb}','${b}','B','recorte-b','aberta');
insert into public.reunioes_participantes(id,organization_id,reuniao_id,nome) values('${pa}','${a}','${ra}','Lead A'),('${pb}','${b}','${rb}','Lead B');
insert into public.reunioes_transcricoes(id,organization_id,reuniao_id,provedor,modelo,idioma,regiao) values('${sa}','${a}','${ra}','deepgram','nova-3','pt-BR','global'),('${sb}','${b}','${rb}','deepgram','nova-3','pt-BR','global');
insert into public.reunioes_insights_config(organization_id,reuniao_id,configuracao) values
('${a}','${ra}','{"habilitado":true,"automatico":true,"participantes_ids":["${pa}"]}'),
('${b}','${rb}','{"habilitado":true,"automatico":true,"participantes_ids":["${pb}"]}');
`;
function fala(trecho: number, texto: string, segundos: number, outraEmpresa = false) {
  const [org, sala, sessao, participante] = outraEmpresa ? [b, rb, sb, pb] : [a, ra, sa, pa];
  return `insert into public.reunioes_transcricao_trechos(id,organization_id,reuniao_id,sessao_id,participante_id,fluxo_id,inicio_em,fim_em,texto)
    overriding system value
    values(${trecho},'${org}','${sala}','${sessao}','${participante}','${participante}',
    now()-interval '${segundos + 1} seconds',now()-interval '${segundos} seconds','${texto}');`;
}
function sql(body: string) {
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
      input: `begin;\n${migrations}\n${fixtures}\n${body}\nrollback;`,
      stdio: ["pipe", "pipe", "pipe"],
    },
  )
    .trim()
    .split("\n")
    .at(-1)!;
}
function consultar(trecho: number, org = a, sala = ra, participante = pa) {
  return `prepare recorte(uuid,uuid,uuid,bigint) as select row_to_json(r) from (${CONSULTA_RECORTE_INSIGHTS}) r;
    execute recorte('${org}','${sala}','${participante}',${trecho});`;
}

describe("recorte ancorado: fala, contexto e pedidos duráveis no Postgres", () => {
  it("duas perguntas em menos de oito segundos conservam âncoras e eventos distintos", () => {
    expect(
      sql(`${fala(9686001, "Como funciona o suporte?", 4)}
      ${fala(9686002, "Quanto custa o Plano Profissional?", 2)}
      select (select count(*)=2 and count(distinct trecho_id)=2 from public.reunioes_insights_trabalhos where organization_id='${a}' and reuniao_id='${ra}')
        and (select count(*)=2 from public.event_log where organization_id='${a}' and entity_id='${ra}' and event_type='reunioes.insight_solicitado');`),
    ).toBe("t");
  });

  it("fragmentos contíguos no mesmo fluxo permanecem disponíveis no contexto, cada um com seu pedido", () => {
    const resultado = JSON.parse(
      sql(`${fala(9686010, "Quanto custa", 4)}
      ${fala(9686011, "o Plano Profissional?", 2)}${consultar(9686011)}`),
    );
    expect(resultado.texto).toBe("o Plano Profissional?");
    expect(resultado.contexto).toEqual([{ id: "9686010", nome: "Lead A", texto: "Quanto custa" }]);
  });

  it("sete segundos de atraso não incorporam uma pergunta futura", () => {
    const resultado = JSON.parse(
      sql(`${fala(9686020, "Quero conhecer o produto.", 9)}
      ${fala(9686021, "Como funciona o suporte?", 7)}
      ${fala(9686022, "Quanto custa o Plano Empresa?", 0)}${consultar(9686021)}`),
    );
    expect(resultado.texto).toBe("Como funciona o suporte?");
    expect(resultado.contexto.map((c: { id: string }) => c.id)).toEqual(["9686020"]);
  });

  it("uma inserção atrasada com data antiga não muda o snapshot da âncora", () => {
    const resultado = JSON.parse(
      sql(`${fala(9686030, "Contexto conhecido.", 9)}
      ${fala(9686031, "Como funciona o suporte?", 7)}
      ${fala(9686032, "Chegou depois mas tem data antiga.", 8)}${consultar(9686031)}`),
    );
    expect(resultado.contexto.map((c: { id: string }) => c.id)).toEqual(["9686030"]);
  });

  it("mais de doze trechos não retiram a âncora e o contexto conserva os dezesseis anteriores mais recentes", () => {
    const anteriores = Array.from({ length: 20 }, (_, n) =>
      fala(9686100 + n, `Contexto ${n}`, 30 - n),
    ).join("\n");
    const resultado = JSON.parse(
      sql(`${anteriores}${fala(9686120, "Como funciona o suporte?", 7)}${consultar(9686120)}`),
    );
    expect(resultado.id).toBe("9686120");
    expect(resultado.texto).toBe("Como funciona o suporte?");
    expect(resultado.contexto).toHaveLength(16);
    expect(resultado.contexto[0].id).toBe("9686119");
    expect(resultado.contexto[15].id).toBe("9686104");
  });

  it("contexto com mais de quarenta e cinco segundos fica fora do recorte", () => {
    const resultado = JSON.parse(
      sql(`${fala(9686200, "Contexto vencido.", 60)}
      ${fala(9686201, "Contexto recente.", 10)}${fala(9686202, "Como funciona o suporte?", 7)}${consultar(9686202)}`),
    );
    expect(resultado.contexto.map((c: { id: string }) => c.id)).toEqual(["9686201"]);
  });

  it("âncora de outra empresa ou participante não é retornada", () => {
    expect(
      sql(`${fala(9686300, "Pergunta privada B.", 1, true)}
      prepare recorte(uuid,uuid,uuid,bigint) as select count(*) from (${CONSULTA_RECORTE_INSIGHTS}) r;
      execute recorte('${a}','${ra}','${pa}',9686300);`),
    ).toBe("0");
  });

  it("reaplicar a migration e reprovisionar preserva os pedidos por âncora", () => {
    const recorte = readFileSync(
      "supabase/legacy-fork/20261223180401_9686_reunioes_insights_recorte_ancorado.sql",
      "utf8",
    );
    expect(readFileSync("supabase/baseline.sql", "utf8")).toContain(recorte);
    expect(
      sql(`${recorte}\nselect public.fn_reunioes_provisionar();
      ${fala(9686400, "Como funciona o suporte?", 2)}${fala(9686401, "Quanto custa a implantação?", 0)}
      select count(*)=2 from public.reunioes_insights_trabalhos where organization_id='${a}' and reuniao_id='${ra}';`),
    ).toBe("t");
  });

  it.each(["habilitado", "automatico"])("%s desligado continua sem criar pedidos", (campo) => {
    expect(
      sql(`update public.reunioes_insights_config set configuracao=jsonb_set(configuracao,'{${campo}}','false') where organization_id='${a}' and reuniao_id='${ra}';
      ${fala(9686500, "Como funciona o suporte?", 1)}
      select count(*)=0 from public.reunioes_insights_trabalhos where organization_id='${a}' and reuniao_id='${ra}';`),
    ).toBe("t");
  });

  it("o teto de trezentos trabalhos permanece ativo", () => {
    expect(
      sql(`insert into public.reunioes_insights_trabalhos(organization_id,reuniao_id,participante_id,revisao,chave,modo)
      select '${a}','${ra}','${pa}',1,'limite:'||n,'manual' from generate_series(1,300) n;
      ${fala(9686600, "Como funciona o suporte?", 1)}
      select count(*)=300 from public.reunioes_insights_trabalhos where organization_id='${a}' and reuniao_id='${ra}';`),
    ).toBe("t");
  });

  it.each(["anon", "authenticated"])("%s continua sem executar o trigger privilegiado", (role) => {
    expect(
      sql(
        `select not has_function_privilege('${role}','public.fn_reunioes_insights_fala()','execute');`,
      ),
    ).toBe("t");
  });
});
