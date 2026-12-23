-- manifest: 9686 - Preservar um pedido por trecho final do STT sem substituir perguntas distintas na janela de espera.
create or replace function public.fn_reunioes_insights_fala()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $recorte$
declare c record; trabalho uuid;
begin
  select * into c from public.reunioes_insights_config where organization_id=new.organization_id and reuniao_id=new.reuniao_id for update;
  if c is null or not coalesce((c.configuracao->>'habilitado')::boolean,false)
    or not coalesce((c.configuracao->>'automatico')::boolean,false)
    or not public.fn_reunioes_participante_alvo(new.organization_id,new.reuniao_id,new.participante_id,c.configuracao)
    or new.texto is null or length(new.texto)<4 then return new; end if;
  if (select count(*) from public.reunioes_insights_trabalhos where organization_id=new.organization_id and reuniao_id=new.reuniao_id)>=300 then return new; end if;
  if (select count(*) from public.reunioes_insights where organization_id=new.organization_id and reuniao_id=new.reuniao_id and pergunta is not null)>=coalesce((c.configuracao->>'limite_por_reuniao')::integer,30) then return new; end if;
  -- fluxo_id identifica a conexão de áudio, não o enunciado. A janela de oito
  -- segundos não permite distinguir continuação de uma nova pergunta.
  -- Cada trecho mantém sua âncora e evento; contexto não consome pedidos alheios.
  insert into public.reunioes_insights_trabalhos(organization_id,reuniao_id,usuario_id,participante_id,trecho_id,revisao,chave,modo)
    values(new.organization_id,new.reuniao_id,c.usuario_id,new.participante_id,new.id,c.revisao,
      'auto:'||new.participante_id||':'||new.id::text,'automatico')
    on conflict(organization_id,reuniao_id,chave) do nothing returning id into trabalho;
  if trabalho is not null then
    insert into public.event_log(organization_id,event_type,entity_kind,entity_id,payload)
      values(new.organization_id,'reunioes.insight_solicitado','reunioes',new.reuniao_id,jsonb_build_object('trabalho_id',trabalho));
  end if;
  return new;
end $recorte$;
revoke execute on function public.fn_reunioes_insights_fala() from public,anon,authenticated;
grant execute on function public.fn_reunioes_insights_fala() to service_role;
