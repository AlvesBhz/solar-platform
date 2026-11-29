-- Agenda recorrente do Inspect: manutenções preventivas, limpezas e rotinas que se repetem por chalé.
-- Uma recorrência (VST_RECORRENCIA) gera as vistorias AGENDADAS dos próximos 30 dias; a reposição é diária (pg_cron, se houver)
-- e também acontece quando a gestão salva uma recorrência ou abre a Agenda. A vistoria avulsa continua com vst_criar_vistoria.
-- Idempotente e transacional. Pré-requisito: migracao_vistorias.sql.
begin;
set local search_path = "SE", extensions, pg_temp;

create table if not exists "VST_RECORRENCIA" (
  "ID_RECORRENCIA"   bigint generated always as identity,
  "ID_UNIDADE"       bigint not null,
  "ID_TIPO_VISTORIA" bigint not null,
  "ID_USUARIO"       uuid,                                  -- responsável fixo (vazio: quem do perfil assumir)
  "TP_REPETICAO"     text not null,                         -- DIARIA · SEMANAL (dias da semana) · INTERVALO (a cada N dias) · MENSAL (dia do mês)
  "QTDE_INTERVALO"   smallint not null default 1,
  "NO_DIAS_SEMANA"   smallint[],                            -- ISO: 1 = segunda … 7 = domingo
  "NO_DIA_MES"       smallint,                              -- 1 a 31 (mês mais curto: último dia)
  "DT_INICIO"        date not null,
  "DT_FIM"           date,
  "SG_ATIVA"         boolean not null default true,
  "DS_INSTRUCAO"     text,                                  -- o que deve ser feito (vai em cada vistoria gerada)
  "DT_CRIACAO"       timestamptz not null default now(),
  "DT_ATUALIZACAO"   timestamptz not null default now(),
  constraint "PK_VST_RECORRENCIA" primary key ("ID_RECORRENCIA"),
  constraint "FK_VST_RECORRENCIA_SIT_UNIDADE" foreign key ("ID_UNIDADE") references "SIT_UNIDADE" ("ID_UNIDADE") on delete cascade,
  constraint "FK_VST_RECORRENCIA_VST_TIPO_VISTORIA" foreign key ("ID_TIPO_VISTORIA") references "VST_TIPO_VISTORIA" ("ID_TIPO_VISTORIA"),
  constraint "FK_VST_RECORRENCIA_VST_USUARIO" foreign key ("ID_USUARIO") references "VST_USUARIO" ("ID_USUARIO") on delete set null,
  constraint "CK_VST_RECORRENCIA_TP_REPETICAO" check ("TP_REPETICAO" in ('DIARIA', 'SEMANAL', 'INTERVALO', 'MENSAL')),
  constraint "CK_VST_RECORRENCIA_INTERVALO" check ("QTDE_INTERVALO" between 1 and 365),
  constraint "CK_VST_RECORRENCIA_SEMANA" check ("TP_REPETICAO" <> 'SEMANAL' or (cardinality("NO_DIAS_SEMANA") between 1 and 7 and "NO_DIAS_SEMANA" <@ '{1,2,3,4,5,6,7}'::smallint[])),
  constraint "CK_VST_RECORRENCIA_MES" check ("TP_REPETICAO" <> 'MENSAL' or "NO_DIA_MES" between 1 and 31),
  constraint "CK_VST_RECORRENCIA_PERIODO" check ("DT_FIM" is null or "DT_FIM" >= "DT_INICIO"),
  constraint "CK_VST_RECORRENCIA_INSTRUCAO" check ("DS_INSTRUCAO" is null or length("DS_INSTRUCAO") <= 1000)
);
create index if not exists "IX_VST_RECORRENCIA_ID_UNIDADE" on "VST_RECORRENCIA" ("ID_UNIDADE");
create index if not exists "IX_VST_RECORRENCIA_ID_TIPO_VISTORIA" on "VST_RECORRENCIA" ("ID_TIPO_VISTORIA");
create index if not exists "IX_VST_RECORRENCIA_ID_USUARIO" on "VST_RECORRENCIA" ("ID_USUARIO");

-- vistoria gerada por uma recorrência: no máximo uma por dia
alter table "VST_VISTORIA" add column if not exists "ID_RECORRENCIA" bigint;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'FK_VST_VISTORIA_VST_RECORRENCIA') then
    alter table "SE"."VST_VISTORIA" add constraint "FK_VST_VISTORIA_VST_RECORRENCIA" foreign key ("ID_RECORRENCIA") references "SE"."VST_RECORRENCIA" ("ID_RECORRENCIA") on delete set null;
  end if;
end $$;
create unique index if not exists "UQ_VST_VISTORIA_RECORRENCIA_DIA" on "VST_VISTORIA" ("ID_RECORRENCIA", "DT_AGENDADA") where "ID_RECORRENCIA" is not null;

-- o que deve ser feito na vistoria (gestão escreve ao agendar; a equipe lê antes de começar)
alter table "VST_VISTORIA" add column if not exists "DS_INSTRUCAO" text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'CK_VST_VISTORIA_INSTRUCAO') then
    alter table "SE"."VST_VISTORIA" add constraint "CK_VST_VISTORIA_INSTRUCAO" check ("DS_INSTRUCAO" is null or length("DS_INSTRUCAO") <= 1000);
  end if;
end $$;

-- itens escolhidos pela gestão: a vistoria (ou cada vistoria da recorrência) confere só esses; sem linhas, o checklist todo
create table if not exists "VST_VISTORIA_ITEM" (
  "ID_VISTORIA" uuid not null,
  "ID_ITEM"     bigint not null,
  constraint "PK_VST_VISTORIA_ITEM" primary key ("ID_VISTORIA", "ID_ITEM"),
  constraint "FK_VST_VISTORIA_ITEM_VST_VISTORIA" foreign key ("ID_VISTORIA") references "VST_VISTORIA" ("ID_VISTORIA") on delete cascade,
  constraint "FK_VST_VISTORIA_ITEM_VST_ITEM" foreign key ("ID_ITEM") references "VST_ITEM" ("ID_ITEM") on delete cascade
);
create index if not exists "IX_VST_VISTORIA_ITEM_ID_ITEM" on "VST_VISTORIA_ITEM" ("ID_ITEM");
create table if not exists "VST_RECORRENCIA_ITEM" (
  "ID_RECORRENCIA" bigint not null,
  "ID_ITEM"        bigint not null,
  constraint "PK_VST_RECORRENCIA_ITEM" primary key ("ID_RECORRENCIA", "ID_ITEM"),
  constraint "FK_VST_RECORRENCIA_ITEM_VST_RECORRENCIA" foreign key ("ID_RECORRENCIA") references "VST_RECORRENCIA" ("ID_RECORRENCIA") on delete cascade,
  constraint "FK_VST_RECORRENCIA_ITEM_VST_ITEM" foreign key ("ID_ITEM") references "VST_ITEM" ("ID_ITEM") on delete cascade
);
create index if not exists "IX_VST_RECORRENCIA_ITEM_ID_ITEM" on "VST_RECORRENCIA_ITEM" ("ID_ITEM");
-- observação da gestão para o item (o que fazer nele); a equipe vê no item durante a vistoria
alter table "VST_VISTORIA_ITEM" add column if not exists "DS_OBSERVACAO" text;
alter table "VST_RECORRENCIA_ITEM" add column if not exists "DS_OBSERVACAO" text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'CK_VST_VISTORIA_ITEM_OBSERVACAO') then
    alter table "SE"."VST_VISTORIA_ITEM" add constraint "CK_VST_VISTORIA_ITEM_OBSERVACAO" check ("DS_OBSERVACAO" is null or length("DS_OBSERVACAO") <= 300);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'CK_VST_RECORRENCIA_ITEM_OBSERVACAO') then
    alter table "SE"."VST_RECORRENCIA_ITEM" add constraint "CK_VST_RECORRENCIA_ITEM_OBSERVACAO" check ("DS_OBSERVACAO" is null or length("DS_OBSERVACAO") <= 300);
  end if;
end $$;
do $$ declare t text; begin
  foreach t in array array['VST_VISTORIA_ITEM', 'VST_RECORRENCIA_ITEM'] loop
    execute format('alter table "SE".%I enable row level security', t);
    execute format('revoke all on "SE".%I from public, anon, authenticated', t);
    execute format('grant all on "SE".%I to service_role', t);
    execute format('grant select on "SE".%I to authenticated', t);
    execute format('drop trigger if exists %I on "SE".%I', 'TG_' || t || '_AUTOR', t);
    execute format('create trigger %I after insert or update or delete on "SE".%I for each row execute function "SE".vst_auditar_autor()', 'TG_' || t || '_AUTOR', t);
  end loop;
end $$;
drop policy if exists "VST_VISTORIA_ITEM_SELECT" on "VST_VISTORIA_ITEM";
create policy "VST_VISTORIA_ITEM_SELECT" on "VST_VISTORIA_ITEM" for select to authenticated
  using (exists (select 1 from "SE"."VST_VISTORIA" v where v."ID_VISTORIA" = "VST_VISTORIA_ITEM"."ID_VISTORIA" and "SE".vst_tem_acesso_unidade(v."ID_UNIDADE")));
drop policy if exists "VST_RECORRENCIA_ITEM_SELECT" on "VST_RECORRENCIA_ITEM";
create policy "VST_RECORRENCIA_ITEM_SELECT" on "VST_RECORRENCIA_ITEM" for select to authenticated
  using (exists (select 1 from "SE"."VST_RECORRENCIA" r where r."ID_RECORRENCIA" = "VST_RECORRENCIA_ITEM"."ID_RECORRENCIA" and "SE".vst_pode_gerir_unidade(r."ID_UNIDADE")));

-- itens válidos para a escolha: ativos, do chalé e do checklist do tipo; vazio = checklist todo
drop function if exists vst_itens_validos(bigint, bigint, bigint[]);
-- p_itens: [{"id_item": 1, "ds_observacao": "trocar a resistência"}]; devolve os itens já limpos
create or replace function vst_itens_validos(p_id_unidade bigint, p_id_tipo bigint, p_itens jsonb)
returns table (id_item bigint, ds_observacao text) language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
declare v bigint[]; v_ids bigint[];
begin
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then return; end if;
  select array_agg(x.id_item) into v_ids from jsonb_to_recordset(p_itens) as x(id_item bigint);
  if exists (select 1 from jsonb_to_recordset(p_itens) as x(ds_observacao text) where length(btrim(x.ds_observacao)) > 300) then
    raise exception 'observacao_longa' using errcode = 'P0001';
  end if;
  select array_agg(distinct i."ID_ITEM") into v
  from "VST_TIPO_VISTORIA_ITEM" ti
  join "VST_ITEM" i on i."ID_ITEM" = ti."ID_ITEM" and i."SG_ATIVO"
  join "VST_AMBIENTE" a on a."ID_AMBIENTE" = i."ID_AMBIENTE" and a."SG_ATIVO" and a."ID_UNIDADE" = p_id_unidade
  where ti."ID_TIPO_VISTORIA" = p_id_tipo and i."ID_ITEM" = any(v_ids);
  if v_ids is null or array_position(v_ids, null) is not null or coalesce(cardinality(v), 0) <> cardinality(array(select distinct unnest(v_ids))) then
    raise exception 'item_invalido' using errcode = 'P0001';
  end if;
  return query select distinct on (x.id_item) x.id_item, nullif(btrim(coalesce(x.ds_observacao, '')), '') from jsonb_to_recordset(p_itens) as x(id_item bigint, ds_observacao text) order by x.id_item;
end;
$$;

-- segurança e auditoria como as demais VST_
alter table "VST_RECORRENCIA" enable row level security;
revoke all on "VST_RECORRENCIA" from public, anon, authenticated;
grant all on "VST_RECORRENCIA" to service_role;
grant select on "VST_RECORRENCIA" to authenticated;
drop policy if exists "VST_RECORRENCIA_SELECT" on "VST_RECORRENCIA";
create policy "VST_RECORRENCIA_SELECT" on "VST_RECORRENCIA" for select to authenticated using ("SE".vst_pode_gerir_unidade("ID_UNIDADE"));
drop trigger if exists "TG_VST_RECORRENCIA_AUTOR" on "VST_RECORRENCIA";
create trigger "TG_VST_RECORRENCIA_AUTOR" after insert or update or delete on "VST_RECORRENCIA" for each row execute function "SE".vst_auditar_autor();
drop trigger if exists "TG_VST_RECORRENCIA_AUDITORIA" on "VST_RECORRENCIA";
create trigger "TG_VST_RECORRENCIA_AUDITORIA" after insert or update or delete on "VST_RECORRENCIA" for each row execute function "SE".auditar();

-- datas em que a recorrência acontece dentro do período [p_ini, p_fim]
create or replace function vst_datas_recorrencia(r "VST_RECORRENCIA", p_ini date, p_fim date)
returns setof date language sql stable set search_path = "SE", extensions, pg_temp as $$
  select d::date from generate_series(greatest(r."DT_INICIO", p_ini), least(coalesce(r."DT_FIM", p_fim), p_fim), interval '1 day') d
  where case r."TP_REPETICAO"
          when 'DIARIA' then true
          when 'INTERVALO' then (d::date - r."DT_INICIO") % r."QTDE_INTERVALO" = 0
          when 'SEMANAL' then extract(isodow from d)::smallint = any(r."NO_DIAS_SEMANA")
          when 'MENSAL' then extract(day from d)::int = least(r."NO_DIA_MES", extract(day from (date_trunc('month', d) + interval '1 month - 1 day'))::int)
        end
$$;

-- gera as vistorias AGENDADAS que faltam (hoje até hoje + p_dias) de uma recorrência ativa; devolve quantas criou
create or replace function vst_gerar_recorrencia(p_id_recorrencia bigint, p_dias int default 30)
returns int language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare r "VST_RECORRENCIA"%rowtype; v_hoje date; n int;
begin
  select * into r from "VST_RECORRENCIA" where "ID_RECORRENCIA" = p_id_recorrencia;
  if not found or not r."SG_ATIVA" then return 0; end if;
  if not exists (select 1 from "VST_TIPO_VISTORIA" where "ID_TIPO_VISTORIA" = r."ID_TIPO_VISTORIA" and "SG_ATIVO") then return 0; end if;
  select (now() at time zone p."DS_FUSO_HORARIO")::date into v_hoje
  from "SIT_UNIDADE" u join "SIT_PROPRIEDADE" p on p."ID_PROPRIEDADE" = u."ID_PROPRIEDADE" where u."ID_UNIDADE" = r."ID_UNIDADE";
  insert into "VST_VISTORIA" ("ID_UNIDADE", "ID_TIPO_VISTORIA", "ID_USUARIO", "DT_AGENDADA", "ID_RECORRENCIA", "DS_INSTRUCAO")
  select r."ID_UNIDADE", r."ID_TIPO_VISTORIA", r."ID_USUARIO", d, r."ID_RECORRENCIA", r."DS_INSTRUCAO"
  from "SE".vst_datas_recorrencia(r, v_hoje, v_hoje + least(greatest(p_dias, 1), 120)) d
  on conflict do nothing;
  get diagnostics n = row_count;
  insert into "VST_VISTORIA_ITEM" ("ID_VISTORIA", "ID_ITEM", "DS_OBSERVACAO")
  select v."ID_VISTORIA", ri."ID_ITEM", ri."DS_OBSERVACAO" from "VST_VISTORIA" v join "VST_RECORRENCIA_ITEM" ri on ri."ID_RECORRENCIA" = v."ID_RECORRENCIA"
  where v."ID_RECORRENCIA" = r."ID_RECORRENCIA" and v."TP_STATUS" = 'AGENDADA' and v."DT_AGENDADA" >= v_hoje
    and not exists (select 1 from "VST_VISTORIA_ITEM" x where x."ID_VISTORIA" = v."ID_VISTORIA")
  on conflict do nothing;
  return n;
end;
$$;

-- reposição de toda a agenda recorrente: a gestão (só as unidades que gere) ou o agendador do banco (todas)
create or replace function vst_gerar_agenda(p_dias int default 30)
returns int language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare r record; n int := 0; v_gestao boolean := (select auth.uid()) is not null;
begin
  if v_gestao and coalesce("SE".vst_perfil(), '') not in ('GESTOR', 'ADMIN') then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  for r in select "ID_RECORRENCIA", "ID_UNIDADE" from "VST_RECORRENCIA" where "SG_ATIVA" loop
    if not v_gestao or "SE".vst_pode_gerir_unidade(r."ID_UNIDADE") then n := n + "SE".vst_gerar_recorrencia(r."ID_RECORRENCIA", p_dias); end if;
  end loop;
  return n;
end;
$$;

-- inclui (p_id vazio) ou altera uma recorrência; as vistorias futuras ainda não iniciadas são refeitas pela regra nova
create or replace function vst_salvar_recorrencia(p_id_recorrencia bigint, p_id_unidade bigint, p_cd_tipo_vistoria text, p_id_usuario uuid,
                                                  p_tp_repeticao text, p_qtde_intervalo int, p_no_dias_semana smallint[], p_no_dia_mes int,
                                                  p_dt_inicio date, p_dt_fim date, p_sg_ativa boolean default true, p_ds_instrucao text default null,
                                                  p_itens jsonb default null)
returns bigint language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_tipo bigint; v_id bigint; v_hoje date; v_ant "VST_RECORRENCIA"%rowtype;
begin
  perform "SE".vst_usuario_atual();
  if p_id_recorrencia is not null then
    select * into v_ant from "VST_RECORRENCIA" where "ID_RECORRENCIA" = p_id_recorrencia;
    if not found then raise exception 'recorrencia_inexistente' using errcode = 'P0001'; end if;
    if not "SE".vst_pode_gerir_unidade(v_ant."ID_UNIDADE") then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  end if;
  if not "SE".vst_pode_gerir_unidade(p_id_unidade) then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  select "ID_TIPO_VISTORIA" into v_tipo from "VST_TIPO_VISTORIA" where "CD_TIPO_VISTORIA" = p_cd_tipo_vistoria and "SG_ATIVO";
  if v_tipo is null then raise exception 'tipo_inexistente' using errcode = 'P0001'; end if;
  if p_id_usuario is not null and not exists (select 1 from "VST_USUARIO" x where x."ID_USUARIO" = p_id_usuario and x."SG_ATIVO" and "SE".vst_alcanca_unidade(x."ID_USUARIO", p_id_unidade)
                                                                  and "SE".vst_perfil_pode_tipo(x."TP_PERFIL", v_tipo)) then
    raise exception 'responsavel_invalido' using errcode = 'P0001';
  end if;
  select (now() at time zone p."DS_FUSO_HORARIO")::date into v_hoje
  from "SIT_UNIDADE" u join "SIT_PROPRIEDADE" p on p."ID_PROPRIEDADE" = u."ID_PROPRIEDADE" where u."ID_UNIDADE" = p_id_unidade;
  if p_dt_inicio is null then raise exception 'recorrencia_invalida' using errcode = 'P0001'; end if;
  perform "SE".vst_itens_validos(p_id_unidade, v_tipo, p_itens);          -- valida antes de gravar
  begin
    if p_id_recorrencia is null then
      insert into "VST_RECORRENCIA" ("ID_UNIDADE", "ID_TIPO_VISTORIA", "ID_USUARIO", "TP_REPETICAO", "QTDE_INTERVALO", "NO_DIAS_SEMANA", "NO_DIA_MES",
                                     "DT_INICIO", "DT_FIM", "SG_ATIVA", "DS_INSTRUCAO")
      values (p_id_unidade, v_tipo, p_id_usuario, p_tp_repeticao, coalesce(p_qtde_intervalo, 1), p_no_dias_semana, p_no_dia_mes,
              p_dt_inicio, p_dt_fim, coalesce(p_sg_ativa, true), nullif(btrim(coalesce(p_ds_instrucao, '')), ''))
      returning "ID_RECORRENCIA" into v_id;
    else
      update "VST_RECORRENCIA" set "ID_UNIDADE" = p_id_unidade, "ID_TIPO_VISTORIA" = v_tipo, "ID_USUARIO" = p_id_usuario, "TP_REPETICAO" = p_tp_repeticao,
             "QTDE_INTERVALO" = coalesce(p_qtde_intervalo, 1), "NO_DIAS_SEMANA" = p_no_dias_semana, "NO_DIA_MES" = p_no_dia_mes,
             "DT_INICIO" = p_dt_inicio, "DT_FIM" = p_dt_fim, "SG_ATIVA" = coalesce(p_sg_ativa, true),
             "DS_INSTRUCAO" = nullif(btrim(coalesce(p_ds_instrucao, '')), ''), "DT_ATUALIZACAO" = now()
      where "ID_RECORRENCIA" = p_id_recorrencia returning "ID_RECORRENCIA" into v_id;
      -- regra mudou (ou pausou): as vistorias futuras que ninguém começou são canceladas e geradas de novo
      update "VST_VISTORIA" set "TP_STATUS" = 'CANCELADA', "DT_ATUALIZACAO" = now()
      where "ID_RECORRENCIA" = v_id and "TP_STATUS" = 'AGENDADA' and "DT_AGENDADA" >= v_hoje;
      update "VST_VISTORIA" set "ID_RECORRENCIA" = null
      where "ID_RECORRENCIA" = v_id and "TP_STATUS" = 'CANCELADA' and "DT_AGENDADA" >= v_hoje;   -- libera o dia para a regra nova
    end if;
  exception when check_violation or not_null_violation then raise exception 'recorrencia_invalida' using errcode = 'P0001';
  end;
  delete from "VST_RECORRENCIA_ITEM" ri where ri."ID_RECORRENCIA" = v_id
    and not exists (select 1 from "SE".vst_itens_validos(p_id_unidade, v_tipo, p_itens) x where x.id_item = ri."ID_ITEM");
  insert into "VST_RECORRENCIA_ITEM" ("ID_RECORRENCIA", "ID_ITEM", "DS_OBSERVACAO")
  select v_id, x.id_item, x.ds_observacao from "SE".vst_itens_validos(p_id_unidade, v_tipo, p_itens) x
  on conflict ("ID_RECORRENCIA", "ID_ITEM") do update set "DS_OBSERVACAO" = excluded."DS_OBSERVACAO"
  where "VST_RECORRENCIA_ITEM"."DS_OBSERVACAO" is distinct from excluded."DS_OBSERVACAO";
  perform "SE".vst_gerar_recorrencia(v_id, 30);
  return v_id;
end;
$$;

-- vistoria avulsa da gestão: as mesmas regras de vst_criar_vistoria, mais o que deve ser feito
create or replace function vst_agendar_vistoria(p_id_unidade bigint, p_cd_tipo_vistoria text, p_dt_agendada date, p_id_usuario uuid, p_ds_instrucao text,
                                                p_itens jsonb default null)
returns uuid language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_id uuid;
begin
  if coalesce("SE".vst_perfil(), '') not in ('GESTOR', 'ADMIN') then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  if length(coalesce(p_ds_instrucao, '')) > 1000 then raise exception 'instrucao_longa' using errcode = 'P0001'; end if;
  v_id := "SE".vst_criar_vistoria(p_id_unidade, p_cd_tipo_vistoria, p_dt_agendada, null, null, p_id_usuario);
  update "VST_VISTORIA" set "DS_INSTRUCAO" = nullif(btrim(coalesce(p_ds_instrucao, '')), '') where "ID_VISTORIA" = v_id;
  insert into "VST_VISTORIA_ITEM" ("ID_VISTORIA", "ID_ITEM", "DS_OBSERVACAO")
  select v_id, x.id_item, x.ds_observacao from "SE".vst_itens_validos(p_id_unidade, (select "ID_TIPO_VISTORIA" from "VST_VISTORIA" where "ID_VISTORIA" = v_id), p_itens) x;
  return v_id;
end;
$$;

drop function if exists vst_recorrencias();          -- o retorno mudou entre versões desta migração
-- lista para a tela Agenda (só as unidades que a pessoa gere), com a próxima vistoria agendada
create or replace function vst_recorrencias()
returns table (id_recorrencia bigint, id_unidade bigint, nm_unidade text, cd_tipo_vistoria text, nm_tipo_vistoria text, id_usuario uuid, nm_usuario text,
               tp_repeticao text, qtde_intervalo int, no_dias_semana smallint[], no_dia_mes int, dt_inicio date, dt_fim date, sg_ativa boolean,
               ds_instrucao text, dt_proxima date, itens jsonb)
language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
begin
  perform "SE".vst_usuario_atual();
  return query
  select r."ID_RECORRENCIA", r."ID_UNIDADE", u."NM_UNIDADE", t."CD_TIPO_VISTORIA", t."NM_TIPO_VISTORIA", r."ID_USUARIO", us."NM_USUARIO",
         r."TP_REPETICAO", r."QTDE_INTERVALO"::int, r."NO_DIAS_SEMANA", r."NO_DIA_MES"::int, r."DT_INICIO", r."DT_FIM", r."SG_ATIVA", r."DS_INSTRUCAO",
         (select min(v."DT_AGENDADA") from "VST_VISTORIA" v where v."ID_RECORRENCIA" = r."ID_RECORRENCIA" and v."TP_STATUS" = 'AGENDADA'),
         coalesce((select jsonb_agg(jsonb_build_object('id_item', ri."ID_ITEM", 'ds_observacao', ri."DS_OBSERVACAO") order by ri."ID_ITEM") from "VST_RECORRENCIA_ITEM" ri where ri."ID_RECORRENCIA" = r."ID_RECORRENCIA"), '[]')
  from "VST_RECORRENCIA" r
  join "SIT_UNIDADE" u on u."ID_UNIDADE" = r."ID_UNIDADE"
  join "VST_TIPO_VISTORIA" t on t."ID_TIPO_VISTORIA" = r."ID_TIPO_VISTORIA"
  left join "VST_USUARIO" us on us."ID_USUARIO" = r."ID_USUARIO"
  where "SE".vst_pode_gerir_unidade(r."ID_UNIDADE")
  order by r."SG_ATIVA" desc, u."NM_UNIDADE", t."NM_TIPO_VISTORIA", r."ID_RECORRENCIA";
end;
$$;

revoke all on function vst_datas_recorrencia("VST_RECORRENCIA", date, date) from public, anon, authenticated;
revoke all on function vst_gerar_recorrencia(bigint, int) from public, anon, authenticated;
revoke all on function vst_gerar_agenda(int) from public, anon;
drop function if exists vst_salvar_recorrencia(bigint, bigint, text, uuid, text, int, smallint[], int, date, date, boolean, text);
drop function if exists vst_salvar_recorrencia(bigint, bigint, text, uuid, text, int, smallint[], int, date, date, boolean, text, bigint[]);
revoke all on function vst_salvar_recorrencia(bigint, bigint, text, uuid, text, int, smallint[], int, date, date, boolean, text, jsonb) from public, anon;
revoke all on function vst_recorrencias() from public, anon;
drop function if exists vst_agendar_vistoria(bigint, text, date, uuid, text);
drop function if exists vst_agendar_vistoria(bigint, text, date, uuid, text, bigint[]);
revoke all on function vst_agendar_vistoria(bigint, text, date, uuid, text, jsonb) from public, anon;
grant execute on function vst_agendar_vistoria(bigint, text, date, uuid, text, jsonb) to authenticated;
revoke all on function vst_itens_validos(bigint, bigint, jsonb) from public, anon, authenticated;
grant execute on function vst_gerar_agenda(int) to authenticated;
grant execute on function vst_salvar_recorrencia(bigint, bigint, text, uuid, text, int, smallint[], int, date, date, boolean, text, jsonb) to authenticated;
grant execute on function vst_recorrencias() to authenticated;

-- reposição diária às 03:05 (UTC) pelo agendador do banco, quando disponível (Supabase: pg_cron)
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') then
    begin
      create extension if not exists pg_cron;
      perform cron.unschedule(jobid) from cron.job where jobname = 'inspect-agenda-recorrente';
      perform cron.schedule('inspect-agenda-recorrente', '5 3 * * *', 'select "SE".vst_gerar_agenda(30)');
    exception when others then raise notice 'Agendador do banco indisponível (%); a agenda é reposta ao salvar e ao abrir a Agenda.', sqlerrm;
    end;
  end if;
end $$;

commit;
