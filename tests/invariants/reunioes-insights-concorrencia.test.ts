// @vitest-environment node
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ one: vi.fn() }));
vi.mock("@/lib/db", () => ({ queryOne: m.one }));
import {
  guardarReferenciasAssunto,
  lerReferenciasAssunto,
} from "@/lib/reunioes/insights/contexto-assunto";
import type { AcervoInsights } from "@/lib/reunioes/insights/acervo";

if (!process.env.TEST_DB_CONTAINER) throw new Error("Rode pnpm test:db");
const pool = new pg.Pool({
  connectionString: `postgresql://postgres:postgres@127.0.0.1:${process.env.TEST_DB_PORT ?? 54329}/postgres`,
  max: 5,
});
const migration = readFileSync(
  "supabase/legacy-fork/20261223180000_9687_reunioes_insights_concorrencia.sql",
  "utf8",
);
beforeAll(async () => {
  await pool.query("select public.fn_reunioes_provisionar()");
  await pool.query(migration);
  m.one.mockImplementation(
    async (sql: string, parametros: unknown[]) =>
      (await pool.query(sql, parametros)).rows[0] ?? null,
  );
});
afterAll(() => pool.end());

async function preparar() {
  const org = randomUUID(),
    sala = randomUUID(),
    participante = randomUUID();
  await pool.query(
    "insert into public.organizations(id,slug,legal_name,display_name) values($1,$2,'Teste','Teste')",
    [org, `concorrencia-${org}`],
  );
  await pool.query("insert into public.reunioes_config(organization_id) values($1)", [org]);
  await pool.query(
    "insert into public.reunioes(id,organization_id,titulo,sala,estado) values($1,$2,'Teste',$3,'aberta')",
    [sala, org, `concorrencia-${sala}`],
  );
  await pool.query(
    "insert into public.reunioes_participantes(id,organization_id,reuniao_id,nome) values($1,$2,$3,'Participante sintético')",
    [participante, org, sala],
  );
  await pool.query(
    "insert into public.reunioes_insights_config(organization_id,reuniao_id,configuracao) values($1,$2,'{}')",
    [org, sala],
  );
  const trabalhos = [randomUUID(), randomUUID(), randomUUID()];
  for (const id of trabalhos)
    await pool.query(
      `insert into public.reunioes_insights_trabalhos(id,organization_id,reuniao_id,participante_id,revisao,chave,modo)
     values($1::uuid,$2,$3,$4,1,($1::uuid)::text,'automatico')`,
      [id, org, sala, participante],
    );
  return {
    org,
    sala,
    participante,
    trabalhos,
    limpar: () => pool.query("delete from public.organizations where id=$1", [org]),
  };
}
async function tomar(db: pg.Pool | pg.PoolClient, org: string, id: string, independente = true) {
  return (
    await db.query<{ id: string; concessao: string; vaga_processamento: number }>(
      `update public.reunioes_insights_trabalhos set estado='processando',concessao=$3,independente=$4
     where organization_id=$1 and id=$2 and estado='aguardando' and prazo_em>clock_timestamp()
     returning id,concessao,vaga_processamento`,
      [org, id, randomUUID(), independente],
    )
  ).rows;
}

describe("admissão de insights entre cron e réplicas no Postgres real", () => {
  it("duas análises independentes da mesma sala; terceira aguarda", async () => {
    const f = await preparar();
    try {
      expect(await tomar(pool, f.org, f.trabalhos[0]!)).toHaveLength(1);
      expect(await tomar(pool, f.org, f.trabalhos[1]!)).toHaveLength(1);
      expect(await tomar(pool, f.org, f.trabalhos[2]!)).toHaveLength(0);
      const r = await pool.query(
        "select vaga_processamento from public.reunioes_insights_trabalhos where organization_id=$1 and estado='processando' order by vaga_processamento",
        [f.org],
      );
      expect(r.rows.map((x: { vaga_processamento: number }) => x.vaga_processamento)).toEqual([
        1, 2,
      ]);
    } finally {
      await f.limpar();
    }
  });

  it.each([false, true])(
    "dependência de qualquer lado serializa a sala (primeiro independente=%s)",
    async (primeiro) => {
      const f = await preparar();
      try {
        expect(await tomar(pool, f.org, f.trabalhos[0]!, primeiro)).toHaveLength(1);
        expect(await tomar(pool, f.org, f.trabalhos[1]!, !primeiro)).toHaveLength(0);
      } finally {
        await f.limpar();
      }
    },
  );

  it("o teto global inclui empresas e salas diferentes, sem misturar dados", async () => {
    const a = await preparar(),
      b = await preparar();
    try {
      expect(await tomar(pool, a.org, a.trabalhos[0]!)).toHaveLength(1);
      expect(await tomar(pool, b.org, b.trabalhos[0]!)).toHaveLength(1);
      expect(await tomar(pool, a.org, a.trabalhos[1]!)).toHaveLength(0);
      expect(await tomar(pool, a.org, b.trabalhos[1]!)).toHaveLength(0);
    } finally {
      await a.limpar();
      await b.limpar();
    }
  });

  it("admissões simultâneas não esperam um advisory lock segurando outra linha", async () => {
    const f = await preparar(),
      a = await pool.connect(),
      b = await pool.connect();
    try {
      await a.query("begin");
      expect(await tomar(a, f.org, f.trabalhos[0]!)).toHaveLength(1);
      await b.query("set statement_timeout='2s'");
      expect(await tomar(b, f.org, f.trabalhos[1]!)).toHaveLength(0);
      await a.query("commit");
      expect(await tomar(b, f.org, f.trabalhos[1]!)).toHaveLength(1);
      expect(await tomar(b, f.org, f.trabalhos[2]!)).toHaveLength(0);
    } finally {
      await a.query("rollback");
      await b.query("reset statement_timeout");
      a.release();
      b.release();
      await f.limpar();
    }
  });

  it("prazo expirado libera vaga; token antigo não encerra outra concessão", async () => {
    const f = await preparar();
    try {
      const [primeiro] = await tomar(pool, f.org, f.trabalhos[0]!);
      await tomar(pool, f.org, f.trabalhos[1]!);
      await pool.query(
        "update public.reunioes_insights_trabalhos set prazo_em=clock_timestamp()-interval '1 second' where organization_id=$1 and id=$2",
        [f.org, f.trabalhos[0]],
      );
      expect(await tomar(pool, f.org, f.trabalhos[2]!)).toHaveLength(1);
      const vencido = await pool.query(
        "select estado,concessao,vaga_processamento from public.reunioes_insights_trabalhos where organization_id=$1 and id=$2",
        [f.org, f.trabalhos[0]],
      );
      expect(vencido.rows[0]).toEqual({
        estado: "falhou",
        concessao: null,
        vaga_processamento: null,
      });
      const errado = await pool.query(
        "update public.reunioes_insights_trabalhos set estado='cancelado',concessao=null where organization_id=$1 and id=$2 and estado='processando' and concessao=$3 returning id",
        [f.org, f.trabalhos[2], primeiro!.concessao],
      );
      expect(errado.rows).toEqual([]);
    } finally {
      await f.limpar();
    }
  });

  it("uma concessão vigente não pode trocar token nem ganhar independência depois do claim", async () => {
    const f = await preparar();
    try {
      const [tomado] = await tomar(pool, f.org, f.trabalhos[0]!, false);
      expect(
        (
          await pool.query(
            "update public.reunioes_insights_trabalhos set concessao=$3 where organization_id=$1 and id=$2 returning id",
            [f.org, f.trabalhos[0], randomUUID()],
          )
        ).rows,
      ).toEqual([]);
      await pool.query(
        "update public.reunioes_insights_trabalhos set independente=true where organization_id=$1 and id=$2 and concessao=$3",
        [f.org, f.trabalhos[0], tomado!.concessao],
      );
      expect(await tomar(pool, f.org, f.trabalhos[1]!)).toHaveLength(0);
    } finally {
      await f.limpar();
    }
  });

  it("reaplicar e provisionar mantém concessão, referências vazias e watermark", async () => {
    const f = await preparar();
    try {
      const [tomado] = await tomar(pool, f.org, f.trabalhos[0]!);
      await tomar(pool, f.org, f.trabalhos[1]!);
      await pool.query(
        `insert into public.reunioes_insights_contextos(organization_id,reuniao_id,participante_id,revisao,referencias,ancora_id,ancora_fim_em)
         values($1,$2,$3,1,'[]',42,'2026-12-23T12:00:00Z')`,
        [f.org, f.sala, f.participante],
      );
      await pool.query(migration);
      await pool.query("select public.fn_reunioes_provisionar()");
      const r = await pool.query(
        "select concessao,vaga_processamento from public.reunioes_insights_trabalhos where organization_id=$1 and id=$2",
        [f.org, f.trabalhos[0]],
      );
      expect(r.rows[0]).toEqual({
        concessao: tomado!.concessao,
        vaga_processamento: tomado!.vaga_processamento,
      });
      const c = await pool.query(
        "select referencias,ancora_id from public.reunioes_insights_contextos where organization_id=$1 and reuniao_id=$2",
        [f.org, f.sala],
      );
      expect(c.rows[0]).toEqual({ referencias: [], ancora_id: "42" });
    } finally {
      await f.limpar();
    }
  });

  it("o bloco histórico do baseline não recria exclusão serial quando duas análises estão ativas", async () => {
    const f = await preparar();
    try {
      await tomar(pool, f.org, f.trabalhos[0]!);
      await tomar(pool, f.org, f.trabalhos[1]!);
      const antigo = readFileSync(
        "supabase/legacy-fork/20261211145310_9682_reunioes_insights_cloud.sql",
        "utf8",
      );
      await pool.query(antigo);
      // Mesmo sem o módulo registrado pela fixture, exercita a chamada que o
      // bloco histórico executa em instalações com o módulo instalado.
      await pool.query("select public.fn_reunioes_preparar_insights()");
      const indice = await pool.query(
        "select indisunique from pg_index where indexrelid='public.reunioes_insights_um_processando'::regclass",
      );
      expect(indice.rows[0]).toEqual({ indisunique: false });
      await pool.query(
        readFileSync(
          "supabase/legacy-fork/20261223143000_9685_reunioes_insights_respostas_prontas.sql",
          "utf8",
        ),
      );
      await pool.query(
        readFileSync(
          "supabase/legacy-fork/20261223180401_9686_reunioes_insights_recorte_ancorado.sql",
          "utf8",
        ),
      );
      await pool.query(migration);
      const ativos = await pool.query(
        "select count(*)::int as total from public.reunioes_insights_trabalhos where organization_id=$1 and estado='processando'",
        [f.org],
      );
      expect(ativos.rows[0]).toEqual({ total: 2 });
      expect(await tomar(pool, f.org, f.trabalhos[2]!)).toHaveLength(0);
    } finally {
      await f.limpar();
    }
  });

  it("limpeza mais recente não é desfeita por resposta antiga; revisão nova prevalece", async () => {
    const f = await preparar(),
      db = await pool.connect();
    const fonte = randomUUID(),
      versao = randomUUID();
    const referencia = {
      nome: "profissional",
      fonte_id: fonte,
      versao_id: versao,
      trecho_id: "40",
    };
    const escopo = { org: f.org, reuniao: f.sala, participante: f.participante, revisao: 1 };
    const fim = "2026-12-23T12:00:00Z";
    try {
      await guardarReferenciasAssunto(db, { ...escopo, ancora_id: "40", ancora_fim_em: fim }, [
        referencia,
      ]);
      await guardarReferenciasAssunto(db, { ...escopo, ancora_id: "43", ancora_fim_em: fim }, []);
      await guardarReferenciasAssunto(db, { ...escopo, ancora_id: "41", ancora_fim_em: fim }, [
        referencia,
      ]);
      let r = await db.query(
        "select referencias,ancora_id,revisao from public.reunioes_insights_contextos where organization_id=$1 and reuniao_id=$2",
        [f.org, f.sala],
      );
      expect(r.rows[0]).toEqual({ referencias: [], ancora_id: "43", revisao: 1 });
      await guardarReferenciasAssunto(
        db,
        { ...escopo, revisao: 2, ancora_id: "1", ancora_fim_em: fim },
        [],
      );
      await guardarReferenciasAssunto(db, { ...escopo, ancora_id: "100", ancora_fim_em: fim }, [
        referencia,
      ]);
      r = await db.query(
        "select referencias,ancora_id,revisao from public.reunioes_insights_contextos where organization_id=$1 and reuniao_id=$2",
        [f.org, f.sala],
      );
      expect(r.rows[0]).toEqual({ referencias: [], ancora_id: "1", revisao: 2 });
    } finally {
      db.release();
      await f.limpar();
    }
  });

  it("leitura de trabalho antigo não recebe referência futura nem contexto legado sem âncora", async () => {
    const f = await preparar(),
      db = await pool.connect();
    const fonte = randomUUID(),
      versao = randomUUID();
    const referencia = {
      nome: "profissional",
      fonte_id: fonte,
      versao_id: versao,
      trecho_id: "44",
    };
    const escopo = { org: f.org, reuniao: f.sala, participante: f.participante, revisao: 1 };
    const fim = "2026-12-23T12:00:00Z";
    const acervo: AcervoInsights = {
      ids: [fonte],
      assinatura: "teste",
      agente: null,
      materiais: [
        { id: fonte, nome: "FAQ", estado: "ready", versao_id: versao, atualizada_em: fim },
      ],
    };
    try {
      await guardarReferenciasAssunto(db, escopo, [referencia]);
      expect(
        await lerReferenciasAssunto({ ...escopo, ancora_id: "44", ancora_fim_em: fim }, acervo),
      ).toEqual([]);
      await guardarReferenciasAssunto(db, { ...escopo, ancora_id: "44", ancora_fim_em: fim }, [
        referencia,
      ]);
      expect(
        await lerReferenciasAssunto({ ...escopo, ancora_id: "43", ancora_fim_em: fim }, acervo),
      ).toEqual([]);
      expect(
        await lerReferenciasAssunto({ ...escopo, ancora_id: "44", ancora_fim_em: fim }, acervo),
      ).toEqual([referencia]);
      await guardarReferenciasAssunto(db, escopo, []);
      expect(
        await lerReferenciasAssunto({ ...escopo, ancora_id: "44", ancora_fim_em: fim }, acervo),
      ).toEqual([referencia]);
    } finally {
      db.release();
      await f.limpar();
    }
  });

  it.each(["anon", "authenticated"])(
    "%s não executa as funções privilegiadas de admissão",
    async (role) => {
      const r = await pool.query(
        "select has_function_privilege($1,'public.fn_reunioes_insights_admitir()','execute') as trigger,has_function_privilege($1,'public.fn_reunioes_preparar_insights_concorrentes()','execute') as preparar",
        [role],
      );
      expect(r.rows[0]).toEqual({ trigger: false, preparar: false });
    },
  );
});
