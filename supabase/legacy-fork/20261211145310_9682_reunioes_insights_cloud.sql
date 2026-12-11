-- manifest: 9682 - Insights opcionais de reunião, contexto privado, fila durável e fontes verificáveis; só provisiona nas instalações do módulo.
create or replace function public.fn_reunioes_preparar_insights()
returns void language plpgsql security definer set search_path=public,pg_temp as $body$
declare t text;
begin
  create table if not exists public.reunioes_insights_config (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null,
    configuracao jsonb default '{}'::jsonb,
    revisao integer not null default 0,
    usuario_id uuid references auth.users(id) on delete set null,
    atualizada_em timestamptz not null default now(),
    primary key(organization_id,reuniao_id),
    foreign key(organization_id,reuniao_id) references public.reunioes(organization_id,id) on delete cascade
  );
  create table if not exists public.reunioes_insights_pesquisa (
    organization_id uuid primary key references public.organizations(id) on delete cascade,
    ciphertext bytea not null, iv bytea not null, tag bytea not null, last4 text not null
  );
  create table if not exists public.reunioes_insights_documentos (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null,
    nome text, conteudo text,
    estado text not null default 'aguardando' check(estado in ('aguardando','pronto','falhou')),
    erro text, criada_em timestamptz not null default now(), atualizada_em timestamptz not null default now(), concessao uuid,
    unique(organization_id,reuniao_id,id),
    foreign key(organization_id,reuniao_id) references public.reunioes(organization_id,id) on delete cascade
  );
  create table if not exists public.reunioes_insights_trechos (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null, documento_id uuid not null,
    conteudo text, embedding vector(1536), modelo text not null, posicao integer not null,
    unique(documento_id,posicao),
    foreign key(organization_id,reuniao_id,documento_id) references public.reunioes_insights_documentos(organization_id,reuniao_id,id) on delete cascade
  );
  create unique index if not exists reunioes_transcricao_trechos_org_sala_id on public.reunioes_transcricao_trechos(organization_id,reuniao_id,id);
  create table if not exists public.reunioes_insights_trabalhos (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null, usuario_id uuid references auth.users(id) on delete set null,
    participante_id uuid not null, trecho_id bigint,
    revisao integer not null, chave text not null,
    modo text not null check(modo in ('manual','automatico')),
    estado text not null default 'aguardando' check(estado in ('aguardando','processando','concluido','ignorado','falhou','cancelado')),
    texto text, erro text, concessao uuid, pesquisou_web boolean not null default false,
    criada_em timestamptz not null default now(), prazo_em timestamptz not null default now()+interval '90 seconds',
    unique(organization_id,reuniao_id,chave), unique(organization_id,reuniao_id,id),
    foreign key(organization_id,reuniao_id,trecho_id) references public.reunioes_transcricao_trechos(organization_id,reuniao_id,id) on delete cascade,
    foreign key(organization_id,reuniao_id,participante_id) references public.reunioes_participantes(organization_id,reuniao_id,id) on delete cascade,
    foreign key(organization_id,reuniao_id) references public.reunioes(organization_id,id) on delete cascade
  );
  create unique index if not exists reunioes_insights_um_processando on public.reunioes_insights_trabalhos(organization_id,reuniao_id) where estado='processando';
  create index if not exists reunioes_insights_trabalhos_pagina on public.reunioes_insights_trabalhos(organization_id,reuniao_id,criada_em desc);
  create table if not exists public.reunioes_insights (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null, trabalho_id uuid not null,
    tipo text not null check(tipo in ('pergunta','objecao','duvida')),
    pergunta text, citacao text, resposta jsonb, fontes jsonb, chamada_id uuid references public.llm_calls(id) on delete set null,
    criada_em timestamptz not null default now(),
    unique(organization_id,reuniao_id,id), unique(trabalho_id,pergunta),
    foreign key(organization_id,reuniao_id,trabalho_id) references public.reunioes_insights_trabalhos(organization_id,reuniao_id,id) on delete cascade
  );
  create table if not exists public.reunioes_insights_feedback (
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null, insight_id uuid not null,
    usuario_id uuid not null references auth.users(id) on delete cascade,
    valor text not null check(valor in ('util','incorreto','descartado')),
    primary key(insight_id,usuario_id),
    foreign key(organization_id,reuniao_id,insight_id) references public.reunioes_insights(organization_id,reuniao_id,id) on delete cascade
  );
  foreach t in array array['reunioes_insights_config','reunioes_insights_pesquisa','reunioes_insights_documentos','reunioes_insights_trechos','reunioes_insights_trabalhos','reunioes_insights','reunioes_insights_feedback'] loop
    execute format('alter table public.%I enable row level security',t);
    -- As APIs conferem participação e papel atuais; nenhuma leitura direta chega ao convidado.
    execute format('revoke all on public.%I from public, anon, authenticated',t);
  end loop;
  -- Grants explícitos: não dependem dos privilégios padrão da Data API.
  grant all on public.reunioes_insights_config to service_role;
  grant all on public.reunioes_insights_pesquisa to service_role;
  grant all on public.reunioes_insights_documentos to service_role;
  grant all on public.reunioes_insights_trechos to service_role;
  grant all on public.reunioes_insights_trabalhos to service_role;
  grant all on public.reunioes_insights to service_role;
  grant all on public.reunioes_insights_feedback to service_role;
  drop trigger if exists reunioes_insights_fala on public.reunioes_transcricao_trechos;
  create trigger reunioes_insights_fala after insert on public.reunioes_transcricao_trechos
    for each row execute function public.fn_reunioes_insights_fala();
end $body$;
revoke execute on function public.fn_reunioes_preparar_insights() from public, anon, authenticated;
grant execute on function public.fn_reunioes_preparar_insights() to service_role;

create or replace function public.fn_reunioes_insights_fala()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $body$
declare c record; trabalho uuid;
begin
  select * into c from public.reunioes_insights_config where organization_id=new.organization_id and reuniao_id=new.reuniao_id;
  if c is null or not coalesce((c.configuracao->>'habilitado')::boolean,false)
    or not coalesce((c.configuracao->>'automatico')::boolean,false)
    or not coalesce(c.configuracao->'participantes_ids' ? new.participante_id::text,false)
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

-- Estende a provisionadora existente sem congelar uma cópia do seu corpo.
-- A reaplicação do baseline volta a passar pela provisionadora original antes deste apêndice.
do $patch$
declare corpo text;
begin
  select prosrc into corpo from pg_proc where oid='public.fn_reunioes_provisionar()'::regprocedure;
  if position('perform public.fn_reunioes_preparar_insights()' in corpo)=0 then
    corpo:=regexp_replace(corpo,'[Ee][Nn][Dd][[:space:]]*;?[[:space:]]*$','perform public.fn_reunioes_preparar_insights(); end;');
    if position('perform public.fn_reunioes_preparar_insights()' in corpo)=0 then raise exception 'A provisionadora de reuniões não pôde ser estendida'; end if;
    execute format('create or replace function public.%I() returns void language plpgsql security definer set search_path=public,pg_temp as %L','fn_reunioes_provisionar',corpo);
  end if;
  if exists(select 1 from public.modulos_instalados where modulo='reunioes') then perform public.fn_reunioes_provisionar(); end if;
end $patch$;
revoke execute on function public.fn_reunioes_provisionar() from public, anon, authenticated;
grant execute on function public.fn_reunioes_provisionar() to service_role;

insert into public.modulo_secoes_lgpd(modulo,tabela,ligacao,colunas,colunas_rotulo) values
 ('reunioes','reunioes_insights_config','organization_id=$1 and reuniao_id in (select id from public.reunioes where organization_id=$1 and contato_id=$2)',array['configuracao'],'{}'),
 ('reunioes','reunioes_insights_documentos','organization_id=$1 and reuniao_id in (select id from public.reunioes where organization_id=$1 and contato_id=$2)',array['nome','conteudo'],'{}'),
 ('reunioes','reunioes_insights_trechos','organization_id=$1 and reuniao_id in (select id from public.reunioes where organization_id=$1 and contato_id=$2)',array['conteudo','embedding'],'{}'),
 ('reunioes','reunioes_insights_trabalhos','organization_id=$1 and reuniao_id in (select id from public.reunioes where organization_id=$1 and contato_id=$2)',array['texto'],'{}'),
 ('reunioes','reunioes_insights','organization_id=$1 and reuniao_id in (select id from public.reunioes where organization_id=$1 and contato_id=$2)',array['pergunta','citacao','resposta','fontes'],'{}')
on conflict(modulo,tabela) do update set ligacao=excluded.ligacao,colunas=excluded.colunas,colunas_rotulo=excluded.colunas_rotulo;
notify pgrst,'reload schema';
