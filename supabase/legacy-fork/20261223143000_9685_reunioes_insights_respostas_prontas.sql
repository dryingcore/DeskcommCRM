-- manifest: Preservar origem, tempos por oportunidade e referências verificáveis dos insights, apenas quando o módulo está instalado.
create or replace function public.fn_reunioes_preparar_insights_rapidos()
returns void language plpgsql security definer set search_path=public,pg_temp as $insights_rapidos$
begin
  if to_regclass('public.reunioes_insights') is null then return; end if;
  -- Histórico anterior permanece sem medição de recebimento, sem backfill fictício.
  alter table public.reunioes_transcricao_trechos add column if not exists recebido_em timestamptz;
  alter table public.reunioes_transcricao_trechos alter column recebido_em set default now();
  alter table public.reunioes_insights add column if not exists origem text;
  alter table public.reunioes_insights add column if not exists tempos_oportunidade jsonb;
  alter table public.reunioes_insights add column if not exists motivo_reserva text;
  if not exists(select 1 from pg_constraint where conrelid='public.reunioes_insights'::regclass and conname='reunioes_insights_origem_check') then
    alter table public.reunioes_insights add constraint reunioes_insights_origem_check check(origem is null or origem in ('pronta','gerada'));
  end if;
  create table if not exists public.reunioes_insights_contextos (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null,
    participante_id uuid not null,
    revisao integer not null,
    referencias jsonb check(referencias is null or (jsonb_typeof(referencias)='array' and jsonb_array_length(referencias)<=5)),
    atualizada_em timestamptz not null default now(),
    primary key(organization_id,reuniao_id,participante_id),
    foreign key(organization_id,reuniao_id) references public.reunioes_insights_config(organization_id,reuniao_id) on delete cascade,
    foreign key(organization_id,reuniao_id,participante_id) references public.reunioes_participantes(organization_id,reuniao_id,id) on delete cascade
  );
  create table if not exists public.reunioes_insights_exibicoes (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null,
    insight_id uuid not null,
    usuario_id uuid not null references auth.users(id) on delete cascade,
    recebimento_ate_tela_ms integer not null check(recebimento_ate_tela_ms between 0 and 86400000),
    incerteza_ms integer not null check(incerteza_ms between 0 and 60000),
    criada_em timestamptz not null default now(),
    primary key(insight_id,usuario_id),
    foreign key(organization_id,reuniao_id,insight_id) references public.reunioes_insights(organization_id,reuniao_id,id) on delete cascade
  );
  alter table public.reunioes_insights_contextos enable row level security;
  alter table public.reunioes_insights_exibicoes enable row level security;
  revoke all on public.reunioes_insights_contextos,public.reunioes_insights_exibicoes from public,anon,authenticated;
  grant all on public.reunioes_insights_contextos,public.reunioes_insights_exibicoes to service_role;
end $insights_rapidos$;
revoke execute on function public.fn_reunioes_preparar_insights_rapidos() from public,anon,authenticated;
grant execute on function public.fn_reunioes_preparar_insights_rapidos() to service_role;

-- A provisionadora existente chama a preparação nova na instalação e no update.
do $patch$
declare corpo text;
begin
  select prosrc into corpo from pg_proc where oid=to_regprocedure('public.fn_reunioes_preparar_insights()');
  if corpo is not null and position('perform public.fn_reunioes_preparar_insights_rapidos()' in corpo)=0 then
    corpo:=regexp_replace(corpo,'[Ee][Nn][Dd][[:space:]]*;?[[:space:]]*$','perform public.fn_reunioes_preparar_insights_rapidos(); end;');
    if position('perform public.fn_reunioes_preparar_insights_rapidos()' in corpo)=0 then raise exception 'Preparação de insights não pôde ser estendida'; end if;
    execute format('create or replace function public.%I() returns void language plpgsql security definer set search_path=public,pg_temp as %L','fn_reunioes_preparar_insights',corpo);
  end if;
  perform public.fn_reunioes_preparar_insights_rapidos();
end $patch$;

insert into public.modulo_secoes_lgpd(modulo,tabela,ligacao,colunas,colunas_rotulo) values
 ('reunioes','reunioes_insights_contextos','organization_id=$1 and reuniao_id in (select id from public.reunioes where organization_id=$1 and contato_id=$2)',array['referencias'],'{}')
on conflict(modulo,tabela) do update set ligacao=excluded.ligacao,colunas=excluded.colunas,colunas_rotulo=excluded.colunas_rotulo;
