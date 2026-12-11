-- manifest: 9668 - Transcrição cloud opcional das reuniões: credenciais por empresa, sessões com concessão, trechos e retenção; preserva dados existentes.
create or replace function public.fn_reunioes_provisionar()
returns void language plpgsql security definer set search_path=public,pg_temp as $f$
begin
  create table if not exists public.reunioes_config (
    organization_id uuid primary key references public.organizations(id) on delete cascade,
    habilitado boolean not null default false,
    retencao_dias integer not null default 90 check (retencao_dias between 1 and 3650)
  );
  create table if not exists public.reunioes (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    titulo text not null check (char_length(titulo) between 1 and 160),
    criador_id uuid references auth.users(id) on delete set null,
    contato_id uuid references public.contacts(id) on delete set null,
    sala text not null unique,
    sala_sid text,
    atividade_em timestamptz not null default now(),
    estado text not null default 'planejada' check (estado in ('planejada','aberta','encerrando','encerrada')),
    agendada_em timestamptz,
    criada_em timestamptz not null default now(),
    encerrada_em timestamptz,
    unique (organization_id,id)
  );
  drop trigger if exists reunioes_contato_da_org on public.reunioes;
  create trigger reunioes_contato_da_org before insert or update of contato_id,organization_id on public.reunioes
    for each row execute function public.fn_reunioes_validar_contato();
  create table if not exists public.reunioes_participantes (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null,
    usuario_id uuid references auth.users(id) on delete set null,
    nome text not null check (char_length(nome) between 1 and 80),
    sessao_hash text unique,
    sessao_expira_em timestamptz,
    mao_levantada boolean not null default false,
    evento_em bigint not null default 0,
    entrou_em timestamptz not null default now(),
    saiu_em timestamptz,
    unique (reuniao_id,usuario_id),
    unique (organization_id,reuniao_id,id),
    foreign key (organization_id,reuniao_id) references public.reunioes(organization_id,id) on delete cascade
  );
  create table if not exists public.reunioes_convites (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null,
    segredo_hash text not null unique,
    expira_em timestamptz not null,
    revogado_em timestamptz,
    foreign key (organization_id,reuniao_id) references public.reunioes(organization_id,id) on delete cascade
  );
  create table if not exists public.reunioes_mensagens (
    id bigint generated always as identity primary key,
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null,
    participante_id uuid not null,
    chave_cliente uuid not null,
    texto text check (char_length(btrim(texto)) between 1 and 4000),
    criada_em timestamptz not null default now(),
    unique (participante_id,chave_cliente),
    foreign key (organization_id,reuniao_id,participante_id) references public.reunioes_participantes(organization_id,reuniao_id,id) on delete cascade
  );
  -- O ID externo do LiveKit é opaco (EV_...), não um UUID do domínio.
  create table if not exists public.reunioes_eventos (
    id text primary key check(char_length(id) between 1 and 128),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null,
    criada_em timestamptz not null default now(),
    foreign key (organization_id,reuniao_id) references public.reunioes(organization_id,id) on delete cascade
  );
  alter table public.reunioes_eventos alter column id type text using id::text;
  alter table public.reunioes_eventos enable row level security;
  revoke all on public.reunioes_eventos from public, anon, authenticated;
  grant all on public.reunioes_eventos to service_role;
  drop trigger if exists reunioes_contato_ativo on public.reunioes_participantes;
  create trigger reunioes_contato_ativo before insert on public.reunioes_participantes
    for each row execute function public.fn_reunioes_validar_participacao();
  drop trigger if exists reunioes_contato_ativo on public.reunioes_convites;
  create trigger reunioes_contato_ativo before insert on public.reunioes_convites
    for each row execute function public.fn_reunioes_validar_participacao();
  drop trigger if exists reunioes_contato_ativo on public.reunioes_mensagens;
  create trigger reunioes_contato_ativo before insert on public.reunioes_mensagens
    for each row execute function public.fn_reunioes_validar_participacao();
  create index if not exists reunioes_org_criada on public.reunioes(organization_id,criada_em desc,id);
  create index if not exists reunioes_chat_pagina on public.reunioes_mensagens(organization_id,reuniao_id,id);
  create index if not exists reunioes_convite_sala on public.reunioes_convites(organization_id,reuniao_id);
  -- Como os demais módulos, policy e ON em linhas separadas preservam o
  -- leitor do baseline do update.sh até v1.63.0, onde as tabelas ainda não existem.
  alter table public.reunioes_config enable row level security;
  revoke all on public.reunioes_config from public, anon, authenticated;
  grant all on public.reunioes_config to service_role;
  grant select on public.reunioes_config to authenticated;
  drop policy if exists reunioes_config_leitura on public.reunioes_config;
  create policy reunioes_config_leitura
    on public.reunioes_config for select to authenticated
    using (organization_id in (select public.fn_user_org_ids()));
  alter table public.reunioes enable row level security;
  revoke all on public.reunioes from public, anon, authenticated;
  grant all on public.reunioes to service_role;
  grant select on public.reunioes to authenticated;
  drop policy if exists reunioes_leitura on public.reunioes;
  create policy reunioes_leitura
    on public.reunioes for select to authenticated
    using (organization_id in (select public.fn_user_org_ids()));
  alter table public.reunioes_participantes enable row level security;
  revoke all on public.reunioes_participantes from public, anon, authenticated;
  grant all on public.reunioes_participantes to service_role;
  revoke select(id,organization_id,reuniao_id,usuario_id,nome,mao_levantada,entrou_em,saiu_em) on public.reunioes_participantes from authenticated;
  drop policy if exists reunioes_participantes_leitura on public.reunioes_participantes;
  create policy reunioes_participantes_leitura
    on public.reunioes_participantes for select to authenticated
    using (organization_id in (select public.fn_user_org_ids()));
  alter table public.reunioes_convites enable row level security;
  revoke all on public.reunioes_convites from public, anon, authenticated;
  grant all on public.reunioes_convites to service_role;
  alter table public.reunioes_mensagens enable row level security;
  revoke all on public.reunioes_mensagens from public, anon, authenticated;
  grant all on public.reunioes_mensagens to service_role;
  grant select on public.reunioes_mensagens to authenticated;
  drop policy if exists reunioes_mensagens_leitura on public.reunioes_mensagens;
  create policy reunioes_mensagens_leitura
    on public.reunioes_mensagens for select to authenticated
    using (organization_id in (select public.fn_user_org_ids()));
  revoke all on sequence public.reunioes_mensagens_id_seq from public, anon, authenticated;
  grant usage,select on sequence public.reunioes_mensagens_id_seq to service_role;

  alter table public.reunioes_config add column if not exists transcricao_habilitada boolean not null default false;
  create table if not exists public.reunioes_stt_credenciais (
    organization_id uuid primary key references public.organizations(id) on delete cascade,
    provedor text not null, modelo text not null, idioma text not null, regiao text not null,
    ciphertext bytea not null, iv bytea not null, tag bytea not null, last4 text not null,
    atualizada_em timestamptz not null default now()
  );
  create table if not exists public.reunioes_transcricoes (
    id uuid primary key default gen_random_uuid(),
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null, solicitante_id uuid references auth.users(id) on delete set null,
    provedor text not null, modelo text not null, idioma text not null, regiao text not null,
    estado text not null default 'aguardando' check (estado in ('aguardando','ativa','parando','pausada','concluida','falhou')),
    concessao uuid, concessao_ate timestamptz, pulso_em timestamptz,
    criada_em timestamptz not null default now(), parada_em timestamptz, encerrada_em timestamptz,
    erro_codigo text, parciais jsonb default '{}'::jsonb,
    unique(organization_id,id,reuniao_id),
    foreign key(organization_id,reuniao_id) references public.reunioes(organization_id,id) on delete cascade
  );
  create unique index if not exists reunioes_uma_transcricao_ativa on public.reunioes_transcricoes(organization_id,reuniao_id) where estado in ('aguardando','ativa','parando');
  create index if not exists reunioes_transcricao_trabalho on public.reunioes_transcricoes(estado,concessao_ate);
  create table if not exists public.reunioes_transcricao_trechos (
    id bigint generated always as identity primary key,
    organization_id uuid not null references public.organizations(id) on delete cascade,
    reuniao_id uuid not null, sessao_id uuid not null, participante_id uuid not null,
    fluxo_id uuid not null, inicio_em timestamptz not null, fim_em timestamptz not null,
    texto text check (texto is null or char_length(btrim(texto)) between 1 and 8000),
    check(fim_em>=inicio_em and fim_em<=inicio_em+interval '10 minutes'),
    unique(sessao_id,fluxo_id,inicio_em,fim_em),
    foreign key(organization_id,sessao_id,reuniao_id) references public.reunioes_transcricoes(organization_id,id,reuniao_id) on delete cascade,
    foreign key(organization_id,reuniao_id,participante_id) references public.reunioes_participantes(organization_id,reuniao_id,id) on delete cascade
  );
  create index if not exists reunioes_transcricao_historico on public.reunioes_transcricao_trechos(organization_id,reuniao_id,id);
  drop trigger if exists reunioes_contato_ativo on public.reunioes_transcricao_trechos;
  create trigger reunioes_contato_ativo before insert on public.reunioes_transcricao_trechos
    for each row execute function public.fn_reunioes_validar_participacao();
  alter table public.reunioes_stt_credenciais enable row level security;
  alter table public.reunioes_transcricoes enable row level security;
  alter table public.reunioes_transcricao_trechos enable row level security;
  revoke all on public.reunioes_stt_credenciais,public.reunioes_transcricoes,public.reunioes_transcricao_trechos from public,anon,authenticated;
  grant all on public.reunioes_stt_credenciais,public.reunioes_transcricoes,public.reunioes_transcricao_trechos to service_role;
  revoke all on sequence public.reunioes_transcricao_trechos_id_seq from public,anon,authenticated;
  grant usage,select on sequence public.reunioes_transcricao_trechos_id_seq to service_role;
  perform public.fn_proteger_modulo_provisionado();
end;
$f$;
revoke execute on function public.fn_reunioes_provisionar() from public, anon, authenticated;
grant execute on function public.fn_reunioes_provisionar() to service_role;

-- O contato fica ligado à reunião. Ao anonimizar, removemos os textos pessoais das seções do encontro.
insert into public.modulo_secoes_lgpd(modulo,tabela,ligacao,colunas,colunas_rotulo) values
 ('reunioes','reunioes_transcricao_trechos','organization_id=$1 and reuniao_id in (select id from public.reunioes where organization_id=$1 and contato_id=$2)',array['texto'],'{}'),
 ('reunioes','reunioes_transcricoes','organization_id=$1 and reuniao_id in (select id from public.reunioes where organization_id=$1 and contato_id=$2)',array['parciais'],'{}')
on conflict(modulo,tabela) do update set ligacao=excluded.ligacao,colunas=excluded.colunas,colunas_rotulo=excluded.colunas_rotulo;
-- A atualização reaplica somente onde o administrador já instalou o módulo.
do $upgrade$ begin
  if exists(select 1 from public.modulos_instalados where modulo='reunioes') then
    perform public.fn_reunioes_provisionar();
    if to_regclass('public.reunioes_transcricao_trechos') is null then raise exception 'Transcrição não foi provisionada'; end if;
  end if;
end $upgrade$;
notify pgrst,'reload schema';
