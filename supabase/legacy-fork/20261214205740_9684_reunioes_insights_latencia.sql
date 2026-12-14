-- manifest: Mensurar etapas de insights e sinalizar cartões prontos em canal privado, sem conteúdo da reunião.
create or replace function public.fn_reunioes_insights_canal(topico text)
returns boolean language plpgsql stable security definer set search_path=public,pg_temp as $body$
declare reuniao_alvo uuid; permitido boolean;
begin
  if auth.uid() is null or topico !~ '^reunioes-insights:[0-9a-fA-F-]{36}$'
    or to_regclass('public.reunioes') is null then return false; end if;
  begin reuniao_alvo:=split_part(topico,':',2)::uuid; exception when invalid_text_representation then return false; end;
  select exists(
    select 1 from public.reunioes r
    join public.user_organizations u on u.organization_id=r.organization_id and u.user_id=auth.uid()
    join public.organizations o on o.id=r.organization_id
    where r.id=reuniao_alvo and u.accepted_at is not null and u.revoked_at is null
    and u.role in ('agent','manager','admin') and o.status='active'
    and (u.role in ('manager','admin') or r.criador_id=u.user_id or exists(
      select 1 from public.reunioes_participantes p where p.organization_id=r.organization_id and p.reuniao_id=r.id and p.usuario_id=u.user_id))
    and not exists(select 1 from public.contacts c where c.organization_id=r.organization_id and c.id=r.contato_id and c.is_anonymized)
    and not (r.estado='encerrada' and r.encerrada_em<now()-make_interval(days=>coalesce((select retencao_dias from public.reunioes_config where organization_id=r.organization_id),90)))
  ) into permitido;
  return permitido;
end $body$;
revoke execute on function public.fn_reunioes_insights_canal(text) from public,anon;
grant execute on function public.fn_reunioes_insights_canal(text) to authenticated,service_role;

create or replace function public.fn_reunioes_insights_sinalizar()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $body$
begin
  -- Realtime é opcional em instalações antigas. O polling continua de reserva.
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    perform realtime.send(jsonb_build_object('reuniao_id',new.reuniao_id),'atualizado','reunioes-insights:'||new.reuniao_id::text,true);
  end if;
  return new;
exception when others then
  -- Falha de notificação não desfaz um resultado já validado e pago.
  raise log 'reunioes.insights_sinal_indisponivel codigo=%', SQLSTATE;
  return new;
end $body$;
revoke execute on function public.fn_reunioes_insights_sinalizar() from public,anon,authenticated;
grant execute on function public.fn_reunioes_insights_sinalizar() to service_role;

create or replace function public.fn_reunioes_preparar_latencia()
returns void language plpgsql security definer set search_path=public,pg_temp as $body$
begin
  alter table public.reunioes_insights_trabalhos
    add column if not exists etapa text check(etapa in ('identificando','consultando','respondendo','validando')),
    add column if not exists iniciada_em timestamptz,
    add column if not exists finalizada_em timestamptz,
    add column if not exists tempos jsonb;
  drop trigger if exists reunioes_insights_sinal_trabalho on public.reunioes_insights_trabalhos;
  create trigger reunioes_insights_sinal_trabalho after insert or update of estado,etapa on public.reunioes_insights_trabalhos
    for each row execute function public.fn_reunioes_insights_sinalizar();
  drop trigger if exists reunioes_insights_sinal_cartao on public.reunioes_insights;
  create trigger reunioes_insights_sinal_cartao after insert on public.reunioes_insights
    for each row execute function public.fn_reunioes_insights_sinalizar();
end $body$;
revoke execute on function public.fn_reunioes_preparar_latencia() from public,anon,authenticated;
grant execute on function public.fn_reunioes_preparar_latencia() to service_role;

do $patch$
declare corpo text;
begin
  select prosrc into corpo from pg_proc where oid='public.fn_reunioes_provisionar()'::regprocedure;
  if position('perform public.fn_reunioes_preparar_latencia()' in corpo)=0 then
    corpo:=regexp_replace(corpo,'[Ee][Nn][Dd][[:space:]]*;?[[:space:]]*$','perform public.fn_reunioes_preparar_latencia(); end;');
    if position('perform public.fn_reunioes_preparar_latencia()' in corpo)=0 then raise exception 'A provisionadora de reuniões não pôde ser estendida'; end if;
    execute format('create or replace function public.%I() returns void language plpgsql security definer set search_path=public,pg_temp as %L','fn_reunioes_provisionar',corpo);
  end if;
  if exists(select 1 from public.modulos_instalados where modulo='reunioes') then perform public.fn_reunioes_provisionar(); end if;
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists reunioes_insights_receber on realtime.messages';
    execute $ddl$create policy reunioes_insights_receber on realtime.messages for select to authenticated
      using(extension='broadcast' and public.fn_reunioes_insights_canal(realtime.topic()))$ddl$;
    -- As restritivas protegem este prefixo mesmo se outra integração tiver
    -- uma política permissiva ampla. O cliente não publica neste canal.
    execute 'drop policy if exists reunioes_insights_isolar on realtime.messages';
    execute $ddl$create policy reunioes_insights_isolar on realtime.messages as restrictive for select to authenticated
      using(realtime.topic() not like 'reunioes-insights:%' or public.fn_reunioes_insights_canal(realtime.topic()))$ddl$;
    execute 'drop policy if exists reunioes_insights_sem_escrita on realtime.messages';
    execute $ddl$create policy reunioes_insights_sem_escrita on realtime.messages as restrictive for insert to authenticated
      with check(realtime.topic() not like 'reunioes-insights:%')$ddl$;
    execute 'drop policy if exists reunioes_insights_sem_anon on realtime.messages';
    execute $ddl$create policy reunioes_insights_sem_anon on realtime.messages as restrictive for all to anon
      using(realtime.topic() not like 'reunioes-insights:%') with check(realtime.topic() not like 'reunioes-insights:%')$ddl$;
  end if;
end $patch$;
revoke execute on function public.fn_reunioes_provisionar() from public,anon,authenticated;
grant execute on function public.fn_reunioes_provisionar() to service_role;
notify pgrst,'reload schema';
