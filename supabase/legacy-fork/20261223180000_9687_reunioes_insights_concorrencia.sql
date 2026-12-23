-- manifest: Admitir no máximo duas análises cloud no banco inteiro e ordenar referências pela âncora, sem serviço adicional.
create or replace function public.fn_reunioes_insights_admitir()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $admitir$
declare ocupadas integer; mesma_sala integer; vaga smallint;
begin
  if new.estado<>'processando' then
    new.vaga_processamento:=null;
    return new;
  end if;
  if tg_op='UPDATE' and old.estado='processando' then
    -- A concessão já tomada não pode ser substituída ou ganhar independência.
    if new.concessao is distinct from old.concessao then return null; end if;
    new.independente:=old.independente;
    new.vaga_processamento:=old.vaga_processamento;
    return new;
  end if;
  if new.concessao is null or new.prazo_em<=clock_timestamp() then return null; end if;
  -- Não espera segurando a linha do trabalho: evita inversão de locks entre
  -- configuração, agrupador, reaper, cron e réplicas. O chamador reagenda.
  if not pg_try_advisory_xact_lock(9687,1) then return null; end if;
  -- Uma transação final pode estar usando a linha. SKIP LOCKED jamais espera
  -- por ela enquanto segura a admissão global; essa vaga continua ocupada.
  with expirados as (
    select id from public.reunioes_insights_trabalhos
    where estado='processando' and prazo_em<=clock_timestamp() and id<>new.id
    for update skip locked
  ) update public.reunioes_insights_trabalhos j
    set estado='falhou',erro='prazo_esgotado',concessao=null,vaga_processamento=null
    from expirados e where j.id=e.id;
  select count(*),count(*) filter(where organization_id=new.organization_id and reuniao_id=new.reuniao_id)
    into ocupadas,mesma_sala from public.reunioes_insights_trabalhos where estado='processando' and id<>new.id;
  if ocupadas>=2 or mesma_sala>=2 then return null; end if;
  if mesma_sala>0 and (not new.independente or exists(
    select 1 from public.reunioes_insights_trabalhos
    where organization_id=new.organization_id and reuniao_id=new.reuniao_id
      and estado='processando' and id<>new.id and not independente
  )) then return null; end if;
  select n::smallint into vaga from generate_series(1,2) n where not exists(
    select 1 from public.reunioes_insights_trabalhos where estado='processando' and vaga_processamento=n
  ) order by n limit 1;
  if vaga is null then return null; end if;
  new.vaga_processamento:=vaga;
  return new;
end $admitir$;
revoke execute on function public.fn_reunioes_insights_admitir() from public,anon,authenticated;
grant execute on function public.fn_reunioes_insights_admitir() to service_role;

create or replace function public.fn_reunioes_preparar_insights_concorrentes()
returns void language plpgsql security definer set search_path=public,pg_temp as $preparar$
begin
  if to_regclass('public.reunioes_insights_trabalhos') is null then return; end if;
  alter table public.reunioes_insights_trabalhos add column if not exists independente boolean not null default false;
  alter table public.reunioes_insights_trabalhos add column if not exists vaga_processamento smallint;
  if not exists(select 1 from pg_constraint where conrelid='public.reunioes_insights_trabalhos'::regclass and conname='reunioes_insights_vaga_valida') then
    alter table public.reunioes_insights_trabalhos add constraint reunioes_insights_vaga_valida check(vaga_processamento is null or vaga_processamento between 1 and 2);
  end if;
  -- Trabalhos legados em andamento continuam sem vaga e contam na admissão.
  -- Não interrompe chamadas durante atualização; novos claims aguardam o teto.
  drop index if exists public.reunioes_insights_um_processando;
  -- O baseline reaplica a preparação histórica ANTES deste apêndice. Conservar
  -- o nome com índice não único faz seu CREATE UNIQUE INDEX IF NOT EXISTS pular
  -- a criação antiga, mesmo quando duas análises já estão em andamento.
  create index if not exists reunioes_insights_um_processando on public.reunioes_insights_trabalhos(organization_id,reuniao_id) where estado='processando';
  create unique index if not exists reunioes_insights_vaga_global on public.reunioes_insights_trabalhos(vaga_processamento) where estado='processando' and vaga_processamento is not null;
  drop trigger if exists reunioes_insights_admissao on public.reunioes_insights_trabalhos;
  create trigger reunioes_insights_admissao before insert or update of estado,concessao,independente,vaga_processamento on public.reunioes_insights_trabalhos
    for each row execute function public.fn_reunioes_insights_admitir();
  alter table public.reunioes_insights_contextos add column if not exists ancora_id bigint;
  alter table public.reunioes_insights_contextos add column if not exists ancora_fim_em timestamptz;
end $preparar$;
revoke execute on function public.fn_reunioes_preparar_insights_concorrentes() from public,anon,authenticated;
grant execute on function public.fn_reunioes_preparar_insights_concorrentes() to service_role;

do $patch$
declare corpo text;
begin
  -- A preparação antiga recriava o índice de uma análise por sala em cada
  -- provisionamento. Remova essa declaração antes de permitir duas análises,
  -- inclusive para reprovisionar com dois trabalhos já em andamento.
  select prosrc into corpo from pg_proc where oid=to_regprocedure('public.fn_reunioes_preparar_insights()');
  if corpo is not null and position('reunioes_insights_um_processando' in corpo)>0 then
    corpo:=regexp_replace(corpo,'create[[:space:]]+unique[[:space:]]+index[[:space:]]+if[[:space:]]+not[[:space:]]+exists[[:space:]]+reunioes_insights_um_processando[^;]*;','','gi');
    if position('reunioes_insights_um_processando' in corpo)>0 then raise exception 'Índice serial antigo não pôde ser removido da preparação'; end if;
    execute format('create or replace function public.%I() returns void language plpgsql security definer set search_path=public,pg_temp as %L','fn_reunioes_preparar_insights',corpo);
  end if;
  select prosrc into corpo from pg_proc where oid=to_regprocedure('public.fn_reunioes_preparar_insights_rapidos()');
  if corpo is not null and position('perform public.fn_reunioes_preparar_insights_concorrentes()' in corpo)=0 then
    corpo:=regexp_replace(corpo,'[Ee][Nn][Dd][[:space:]]*;?[[:space:]]*$','perform public.fn_reunioes_preparar_insights_concorrentes(); end;');
    if position('perform public.fn_reunioes_preparar_insights_concorrentes()' in corpo)=0 then raise exception 'Preparação concorrente não pôde ser instalada'; end if;
    execute format('create or replace function public.%I() returns void language plpgsql security definer set search_path=public,pg_temp as %L','fn_reunioes_preparar_insights_rapidos',corpo);
  end if;
  perform public.fn_reunioes_preparar_insights_concorrentes();
end $patch$;
revoke execute on function public.fn_reunioes_preparar_insights() from public,anon,authenticated;
grant execute on function public.fn_reunioes_preparar_insights() to service_role;
revoke execute on function public.fn_reunioes_preparar_insights_rapidos() from public,anon,authenticated;
grant execute on function public.fn_reunioes_preparar_insights_rapidos() to service_role;
notify pgrst,'reload schema';
