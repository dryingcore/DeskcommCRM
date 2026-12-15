-- manifest: 9683 - Apoio automático na entrada, alvo por convidados e permissão de transcrição preselecionada em novas empresas; preserva pausas e escolhas anteriores.
create or replace function public.fn_reunioes_participante_alvo(org uuid, reuniao uuid, participante uuid, cfg jsonb)
returns boolean language plpgsql stable security invoker set search_path=public,pg_temp as $body$
begin
  return exists(select 1 from public.reunioes_participantes p
    join public.reunioes r on r.organization_id=p.organization_id and r.id=p.reuniao_id
    where p.organization_id=org and p.reuniao_id=reuniao and p.id=participante
    and case coalesce(cfg->>'acompanhamento','selecionados')
      when 'convidados' then p.usuario_id is null
      else coalesce(cfg->'participantes_ids' ? p.id::text,false) end);
end $body$;
revoke execute on function public.fn_reunioes_participante_alvo(uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.fn_reunioes_participante_alvo(uuid,uuid,uuid,jsonb) to service_role;

create or replace function public.fn_reunioes_insights_fala()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $body$
declare c record; trabalho uuid;
begin
  select * into c from public.reunioes_insights_config where organization_id=new.organization_id and reuniao_id=new.reuniao_id;
  if c is null or not coalesce((c.configuracao->>'habilitado')::boolean,false)
    or not coalesce((c.configuracao->>'automatico')::boolean,false)
    or not public.fn_reunioes_participante_alvo(new.organization_id,new.reuniao_id,new.participante_id,c.configuracao)
    or new.texto is null or length(new.texto)<4 then return new; end if;
  if (select count(*) from public.reunioes_insights_trabalhos where organization_id=new.organization_id and reuniao_id=new.reuniao_id)>=300 then return new; end if;
  if (select count(*) from public.reunioes_insights where organization_id=new.organization_id and reuniao_id=new.reuniao_id and pergunta is not null)>=coalesce((c.configuracao->>'limite_por_reuniao')::integer,30) then return new; end if;
  -- Uma oportunidade por participante e janela de oito segundos. O consumidor reúne as falas finais.
  insert into public.reunioes_insights_trabalhos(organization_id,reuniao_id,usuario_id,participante_id,trecho_id,revisao,chave,modo)
    values(new.organization_id,new.reuniao_id,c.usuario_id,new.participante_id,new.id,c.revisao,
      'auto:'||new.participante_id||':'||floor(extract(epoch from new.fim_em)/8)::text,'automatico')
    on conflict(organization_id,reuniao_id,chave) do nothing returning id into trabalho;
  if trabalho is not null then
    insert into public.event_log(organization_id,event_type,entity_kind,entity_id,payload)
      values(new.organization_id,'reunioes.insight_solicitado','reunioes',new.reuniao_id,jsonb_build_object('trabalho_id',trabalho));
  end if;
  return new;
end $body$;
revoke execute on function public.fn_reunioes_insights_fala() from public, anon, authenticated;
grant execute on function public.fn_reunioes_insights_fala() to service_role;

create or replace function public.fn_reunioes_preparar_apoio()
returns void language plpgsql security definer set search_path=public,pg_temp as $body$
begin
  alter table public.reunioes_config alter column transcricao_habilitada set default true;
end $body$;
revoke execute on function public.fn_reunioes_preparar_apoio() from public,anon,authenticated;
grant execute on function public.fn_reunioes_preparar_apoio() to service_role;

do $patch$
declare corpo text;
begin
  select prosrc into corpo from pg_proc where oid='public.fn_reunioes_provisionar()'::regprocedure;
  if position('perform public.fn_reunioes_preparar_apoio()' in corpo)=0 then
    corpo:=regexp_replace(corpo,'[Ee][Nn][Dd][[:space:]]*;?[[:space:]]*$','perform public.fn_reunioes_preparar_apoio(); end;');
    if position('perform public.fn_reunioes_preparar_apoio()' in corpo)=0 then raise exception 'A provisionadora de reuniões não pôde ser estendida'; end if;
    execute format('create or replace function public.%I() returns void language plpgsql security definer set search_path=public,pg_temp as %L','fn_reunioes_provisionar',corpo);
  end if;
  if exists(select 1 from public.modulos_instalados where modulo='reunioes') then perform public.fn_reunioes_provisionar(); end if;
end $patch$;
revoke execute on function public.fn_reunioes_provisionar() from public,anon,authenticated;
grant execute on function public.fn_reunioes_provisionar() to service_role;
notify pgrst,'reload schema';
