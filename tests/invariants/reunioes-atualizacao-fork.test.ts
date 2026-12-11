import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const container = process.env.TEST_DB_CONTAINER;
if (!container) throw new Error("Rode pnpm test:db");

// A distribuição local já aplicou a migration privada. A atualização deve
// preservar dados e identidades e remover também seus grants por coluna.
const anterior = readFileSync(
  "supabase/legacy-fork/20261205173000_9659_reunioes_modulo_opcional.sql",
  "utf8",
);
const atual = readFileSync(
  "supabase/legacy-fork/20261206215022_9667_reunioes_modulo_opcional.sql",
  "utf8",
);

it("atualiza reuniões do fork com dados sem recriar tabelas nem manter grants antigos", () => {
  const resultado = execFileSync(
    "docker",
    [
      "exec",
      "-i",
      container,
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
      stdio: ["pipe", "pipe", "pipe"],
      input: `begin;
${anterior}
select public.fn_reunioes_provisionar();
insert into public.organizations(id,slug,legal_name,display_name)
values ('dc009911-0000-4000-8000-000000000001','reunioes-atualizacao','Teste','Teste');
insert into public.reunioes_config(organization_id,habilitado,retencao_dias)
values ('dc009911-0000-4000-8000-000000000001',true,30);
insert into public.reunioes(id,organization_id,titulo,sala,estado)
values ('dc009911-0000-4000-8000-000000000002','dc009911-0000-4000-8000-000000000001','Histórico anterior','sala-anterior','encerrada');
insert into public.reunioes_participantes(id,organization_id,reuniao_id,nome,sessao_hash)
values ('dc009911-0000-4000-8000-000000000003','dc009911-0000-4000-8000-000000000001','dc009911-0000-4000-8000-000000000002','Convidado anterior','hash-sintetico');
insert into public.reunioes_mensagens(organization_id,reuniao_id,participante_id,chave_cliente,texto)
values ('dc009911-0000-4000-8000-000000000001','dc009911-0000-4000-8000-000000000002','dc009911-0000-4000-8000-000000000003',gen_random_uuid(),'Mensagem anterior');
create temporary table objetos_anteriores as
select oid,relname from pg_class where oid in ('public.reunioes'::regclass,'public.reunioes_mensagens'::regclass);
do $prova$ begin
  if not has_column_privilege('authenticated','public.reunioes_participantes','id','select') then
    raise exception 'A fixture não representa o grant da versão antiga';
  end if;
end $prova$;
${atual}
select public.fn_reunioes_provisionar();
select public.fn_reunioes_provisionar();
select json_build_object(
  'mesmos_objetos',(select count(*)=2 from objetos_anteriores a join pg_class c on c.oid=a.oid and c.relname=a.relname),
  'reuniao',(select titulo='Histórico anterior' and estado='encerrada' from public.reunioes),
  'configuracao',(select habilitado and retencao_dias=30 from public.reunioes_config),
  'chat',(select texto='Mensagem anterior' from public.reunioes_mensagens),
  'convidado',(select nome='Convidado anterior' and sessao_hash='hash-sintetico' from public.reunioes_participantes),
  'sem_grant_antigo',not has_any_column_privilege('authenticated','public.reunioes_participantes','select'),
  'servidor_le',has_table_privilege('service_role','public.reunioes_participantes','select')
);
rollback;`,
    },
  )
    .trim()
    .split("\n")
    .at(-1)!;

  expect(JSON.parse(resultado)).toEqual({
    mesmos_objetos: true,
    reuniao: true,
    configuracao: true,
    chat: true,
    convidado: true,
    sem_grant_antigo: true,
    servidor_le: true,
  });
});
