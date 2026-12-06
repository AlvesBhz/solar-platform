-- ════════════════════════════════════════════════════════════════════
--  Booking e Airbnb por calendário compartilhado (iCal), com o Inspect como painel
--   · LER: o Inspect guarda o link de calendário de cada canal (SIT_CALENDARIO_EXTERNO); a função "calendarios"
--     (a cada 15 min, pg_cron + pg_net, ou no botão "Sincronizar agora") lê o link e grava as datas como SIT_BLOQUEIO
--     CANAL_EXTERNO: o site deixa de vender essas datas.
--   · PUBLICAR: a mesma função (GET) entrega, para cada canal, um calendário com as reservas do site e as pré-reservas
--     em aberto (como "Reservado", sem dado de hóspede) e os fechamentos manuais, mais as datas dos OUTROS canais
--     (nunca as do próprio canal). O link leva um código secreto por canal.
--   · FECHAR: o ADMIN fecha e reabre períodos no Inspect (SIT_BLOQUEIO USO_PROPRIO/MANUTENCAO/OUTRO).
--  Falha de leitura nunca apaga bloqueios: só registra o erro. Tabelas sem acesso direto; leitura/gravação só por funções.
--  Rodar DEPOIS de migracao_precos_gestao.sql e migracao_desconto_progressivo.sql. Idempotente e transacional.
-- ════════════════════════════════════════════════════════════════════
begin;
set local search_path = "SE", extensions, pg_temp;

do $$ begin
  if to_regprocedure('"SE".prc_exigir_admin()') is null or to_regprocedure('"SE".prc_auditar_autor()') is null
     or to_regclass('"SE"."SIT_CALENDARIO_EXTERNO"') is null or to_regclass('"SE"."SIT_BLOQUEIO"') is null then
    raise exception 'Rode antes migracao_precos_gestao.sql (e o schema.sql do site).';
  end if;
end $$;

alter table "SIT_CALENDARIO_EXTERNO" add column if not exists "CD_TOKEN_EXPORTACAO" text not null
  default (replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''));   -- código secreto do link que o canal lê
alter table "SIT_CALENDARIO_EXTERNO" add column if not exists "DT_ULTIMA_TENTATIVA" timestamptz;
alter table "SIT_CALENDARIO_EXTERNO" add column if not exists "QTDE_EVENTOS" int not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'UQ_SIT_CALENDARIO_EXTERNO_TOKEN') then
    alter table "SE"."SIT_CALENDARIO_EXTERNO" add constraint "UQ_SIT_CALENDARIO_EXTERNO_TOKEN" unique ("CD_TOKEN_EXPORTACAO");
  end if;
  if not exists (select 1 from pg_constraint where conname = 'CK_SIT_CALENDARIO_EXTERNO_URL') then
    alter table "SE"."SIT_CALENDARIO_EXTERNO" add constraint "CK_SIT_CALENDARIO_EXTERNO_URL"
      check (length("DS_URL_IMPORTACAO") <= 1000 and "DS_URL_IMPORTACAO" ~* '^https://([a-z0-9-]+\.)*(booking\.com|airbnb\.[a-z]{2,3}(\.[a-z]{2})?)/[^[:space:]@]*$');
  end if;
end $$;

-- autoria das mudanças (T34): conhece também os bloqueios e os calendários
create or replace function prc_auditar_autor()
returns trigger language plpgsql security definer set search_path = "SE", extensions, pg_temp as $$
declare v_old jsonb := case when tg_op <> 'INSERT' then to_jsonb(old) end;
        v_new jsonb := case when tg_op <> 'DELETE' then to_jsonb(new) end;
        v_reg jsonb; v_dif jsonb;
begin
  v_reg := coalesce(v_new, v_old);
  if tg_op = 'UPDATE' then
    select coalesce(jsonb_object_agg(n.key, jsonb_build_array(o.value, n.value)), '{}'::jsonb) into v_dif
    from jsonb_each(v_new) n left join jsonb_each(v_old) o on o.key = n.key
    where n.value is distinct from o.value and n.key <> 'DT_ATUALIZACAO';
    if v_dif = '{}'::jsonb then return null; end if;
  else
    v_dif := v_reg - 'DT_CRIACAO' - 'DT_ATUALIZACAO';
  end if;
  v_dif := v_dif - 'CD_TOKEN_EXPORTACAO' - 'DS_URL_IMPORTACAO';          -- segredos não vão para o histórico
  insert into "VST_AUDITORIA" ("ID_USUARIO", "NM_PAPEL", "NM_TABELA", "TP_OPERACAO", "CD_REGISTRO", "ID_UNIDADE", "DS_ALTERACOES")
  values ((select auth.uid()),
          coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', session_user::text),
          tg_table_name, tg_op,
          case tg_table_name when 'SIT_AJUSTE_DIARIO' then (v_reg ->> 'ID_UNIDADE') || '/' || (v_reg ->> 'DT_REF')
                             when 'SIT_DESCONTO_PROGRESSIVO' then (v_reg ->> 'ID_UNIDADE') || '/' || (v_reg ->> 'QTDE_NOITES')
                             else coalesce(v_reg ->> 'ID_TARIFA', v_reg ->> 'ID_BLOQUEIO', v_reg ->> 'ID_CALENDARIO') end,
          (v_reg ->> 'ID_UNIDADE')::bigint, v_dif);
  return null;
end;
$$;
drop trigger if exists "TG_SIT_BLOQUEIO_AUTOR" on "SIT_BLOQUEIO";
create trigger "TG_SIT_BLOQUEIO_AUTOR" after insert or update or delete on "SIT_BLOQUEIO" for each row execute function "SE".prc_auditar_autor();
drop trigger if exists "TG_SIT_CALENDARIO_EXTERNO_AUDITORIA" on "SIT_CALENDARIO_EXTERNO";
create trigger "TG_SIT_CALENDARIO_EXTERNO_AUDITORIA" after insert or update or delete on "SIT_CALENDARIO_EXTERNO" for each row execute function "SE".auditar();
drop trigger if exists "TG_SIT_CALENDARIO_EXTERNO_AUTOR" on "SIT_CALENDARIO_EXTERNO";
create trigger "TG_SIT_CALENDARIO_EXTERNO_AUTOR" after insert or update or delete on "SIT_CALENDARIO_EXTERNO" for each row execute function "SE".prc_auditar_autor();

-- ── função do site (service_role): que calendários ler agora
create or replace function cal_listar_a_sincronizar(p_forcar boolean default false, p_id_calendario bigint default null)
returns table (id_calendario bigint, tp_canal text, url text)
language sql stable security definer set search_path = "SE", extensions, pg_temp as $$
  select c."ID_CALENDARIO", c."TP_CANAL", c."DS_URL_IMPORTACAO" from "SIT_CALENDARIO_EXTERNO" c
  where c."SG_ATIVO" and (p_id_calendario is null or c."ID_CALENDARIO" = p_id_calendario)
    and (p_forcar or c."DT_ULTIMA_TENTATIVA" is null or c."DT_ULTIMA_TENTATIVA" < now() - interval '4 minutes')
  order by c."ID_CALENDARIO"
$$;

-- ── função do site (service_role): grava o que o canal devolveu. Erro: só registra. Sucesso: troca os bloqueios do canal pelo que veio
create or replace function cal_gravar_eventos(p_id_calendario bigint, p_eventos jsonb, p_erro text default null)
returns table (inseridos int, atualizados int, removidos int)
language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_cal "SIT_CALENDARIO_EXTERNO"%rowtype; v_hoje date; v_ins int := 0; v_atu int := 0; v_rem int := 0; v_n int;
begin
  select * into v_cal from "SIT_CALENDARIO_EXTERNO" where "ID_CALENDARIO" = p_id_calendario for update;
  if not found then raise exception 'calendario_inexistente' using errcode = 'P0001'; end if;
  if p_erro is not null then
    update "SIT_CALENDARIO_EXTERNO" set "DT_ULTIMA_TENTATIVA" = now(), "DS_ULTIMO_ERRO" = left(p_erro, 300) where "ID_CALENDARIO" = p_id_calendario;
    return query select 0, 0, 0; return;
  end if;
  if p_eventos is null or jsonb_typeof(p_eventos) <> 'array' or jsonb_array_length(p_eventos) > 2000 then raise exception 'eventos_invalidos' using errcode = 'P0001'; end if;
  v_hoje := (now() at time zone 'America/Sao_Paulo')::date;
  create temp table if not exists tmp_cal_ev (uid text primary key, ini date not null, fim date not null) on commit drop;
  delete from tmp_cal_ev where true;   -- "where" exigido pela API do Supabase (safeupdate)
  insert into tmp_cal_ev
    select distinct on (e.uid) e.uid, e.ini, e.fim
    from jsonb_to_recordset(p_eventos) as e(uid text, ini date, fim date)
    where e.uid is not null and length(e.uid) between 1 and 200 and e.ini is not null and e.fim > e.ini and e.fim - e.ini <= 366
      and e.fim >= v_hoje and e.ini <= v_hoje + 1100
    order by e.uid;
  delete from "SIT_BLOQUEIO" b where b."ID_CALENDARIO" = p_id_calendario and b."CD_EXTERNO" not in (select uid from tmp_cal_ev);
  get diagnostics v_rem = row_count;
  with up as (
    insert into "SIT_BLOQUEIO" as b ("ID_UNIDADE", "DT_INI", "DT_FIM", "TP_MOTIVO", "ID_CALENDARIO", "CD_EXTERNO", "DS_OBSERVACAO")
    select v_cal."ID_UNIDADE", t.ini, t.fim, 'CANAL_EXTERNO', p_id_calendario, t.uid,
           case v_cal."TP_CANAL" when 'BOOKING' then 'Booking' when 'AIRBNB' then 'Airbnb' else 'Canal externo' end
    from tmp_cal_ev t
    on conflict ("ID_CALENDARIO", "CD_EXTERNO") do update set "DT_INI" = excluded."DT_INI", "DT_FIM" = excluded."DT_FIM"
      where b."DT_INI" is distinct from excluded."DT_INI" or b."DT_FIM" is distinct from excluded."DT_FIM"
    returning (xmax = 0) as novo)
  select count(*) filter (where novo), count(*) filter (where not novo) into v_ins, v_atu from up;
  select count(*) into v_n from tmp_cal_ev;
  update "SIT_CALENDARIO_EXTERNO" set "DT_ULTIMA_SINCRONIZACAO" = now(), "DT_ULTIMA_TENTATIVA" = now(), "DS_ULTIMO_ERRO" = null, "QTDE_EVENTOS" = v_n
   where "ID_CALENDARIO" = p_id_calendario;
  return query select v_ins, v_atu, v_rem;
end;
$$;

-- ── função do site (service_role): as datas ocupadas do chalé para o calendário de UM canal (sem dado de hóspede, sem as datas do próprio canal)
create or replace function cal_exportar(p_token text)
returns table (cd_evento text, dt_ini date, dt_fim date)
language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
declare v_cal "SIT_CALENDARIO_EXTERNO"%rowtype; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  select * into v_cal from "SIT_CALENDARIO_EXTERNO" c where c."CD_TOKEN_EXPORTACAO" = p_token and c."SG_ATIVO";
  if not found then raise exception 'token_invalido' using errcode = 'P0001'; end if;
  return query
    select 'r' || r."ID_RESERVA" || '@solardoespinhaco', r."DT_CHECKIN", r."DT_CHECKOUT" from "SIT_RESERVA" r
    where r."ID_UNIDADE" = v_cal."ID_UNIDADE" and r."DT_CHECKOUT" >= v_hoje
      and (r."TP_STATUS" = 'CONFIRMADA' or (r."TP_STATUS" = 'PENDENTE' and r."DT_EXPIRA" > now()))
    union all
    select 'b' || b."ID_BLOQUEIO" || '@solardoespinhaco', b."DT_INI", b."DT_FIM" from "SIT_BLOQUEIO" b
    where b."ID_UNIDADE" = v_cal."ID_UNIDADE" and b."DT_FIM" >= v_hoje and b."ID_CALENDARIO" is distinct from v_cal."ID_CALENDARIO"
    order by 2, 3;
end;
$$;

-- ── Inspect (só ADMIN)
create or replace function prc_sou_admin()
returns boolean language sql stable security definer set search_path = "SE", extensions, pg_temp as $$
  select coalesce("SE".vst_perfil() = 'ADMIN', false)
$$;

create or replace function prc_calendarios(p_id_unidade bigint)
returns table (id_calendario bigint, tp_canal text, ds_url_importacao text, sg_ativo boolean, dt_ultima_sincronizacao timestamptz,
               dt_ultima_tentativa timestamptz, ds_ultimo_erro text, qtde_eventos int, cd_token_exportacao text)
language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
begin
  perform "SE".prc_exigir_admin();
  return query select c."ID_CALENDARIO", c."TP_CANAL", c."DS_URL_IMPORTACAO", c."SG_ATIVO", c."DT_ULTIMA_SINCRONIZACAO", c."DT_ULTIMA_TENTATIVA",
                      c."DS_ULTIMO_ERRO", c."QTDE_EVENTOS", c."CD_TOKEN_EXPORTACAO"
               from "SIT_CALENDARIO_EXTERNO" c where c."ID_UNIDADE" = p_id_unidade order by c."TP_CANAL";
end;
$$;

create or replace function prc_salvar_calendario(p_id_unidade bigint, p_tp_canal text, p_url text, p_sg_ativo boolean default true)
returns bigint language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_id bigint;
begin
  perform "SE".prc_exigir_admin();
  if not exists (select 1 from "SIT_UNIDADE" where "ID_UNIDADE" = p_id_unidade) then raise exception 'unidade_inexistente' using errcode = 'P0001'; end if;
  if p_tp_canal not in ('BOOKING', 'AIRBNB') then raise exception 'canal_invalido' using errcode = 'P0001'; end if;
  begin
    insert into "SIT_CALENDARIO_EXTERNO" ("ID_UNIDADE", "TP_CANAL", "DS_URL_IMPORTACAO", "SG_ATIVO")
    values (p_id_unidade, p_tp_canal, btrim(p_url), coalesce(p_sg_ativo, true))
    on conflict ("ID_UNIDADE", "TP_CANAL") do update
      set "DS_URL_IMPORTACAO" = excluded."DS_URL_IMPORTACAO", "SG_ATIVO" = excluded."SG_ATIVO",
          "DS_ULTIMO_ERRO" = case when "SIT_CALENDARIO_EXTERNO"."DS_URL_IMPORTACAO" is distinct from excluded."DS_URL_IMPORTACAO" then null else "SIT_CALENDARIO_EXTERNO"."DS_ULTIMO_ERRO" end,
          "DT_ULTIMA_TENTATIVA" = case when "SIT_CALENDARIO_EXTERNO"."DS_URL_IMPORTACAO" is distinct from excluded."DS_URL_IMPORTACAO" then null else "SIT_CALENDARIO_EXTERNO"."DT_ULTIMA_TENTATIVA" end
    returning "ID_CALENDARIO" into v_id;
  exception when check_violation or not_null_violation then raise exception 'link_invalido' using errcode = 'P0001';
  end;
  return v_id;
end;
$$;

-- desconectar: o canal sai e os bloqueios que ele trouxe somem (as datas voltam a ser vendidas)
create or replace function prc_remover_calendario(p_id_calendario bigint)
returns int language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare n int;
begin
  perform "SE".prc_exigir_admin();
  select count(*) into n from "SIT_BLOQUEIO" where "ID_CALENDARIO" = p_id_calendario;
  delete from "SIT_CALENDARIO_EXTERNO" where "ID_CALENDARIO" = p_id_calendario;
  if not found then raise exception 'calendario_inexistente' using errcode = 'P0001'; end if;
  return n;
end;
$$;

create or replace function prc_bloqueios(p_id_unidade bigint, p_ini date, p_fim date)
returns table (id_bloqueio bigint, dt_ini date, dt_fim date, tp_motivo text, tp_canal text, ds_observacao text, pode_reabrir boolean)
language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
begin
  perform "SE".prc_exigir_admin();
  return query
    select b."ID_BLOQUEIO", b."DT_INI", b."DT_FIM", b."TP_MOTIVO", c."TP_CANAL", b."DS_OBSERVACAO",
           (b."ID_CALENDARIO" is null and not exists (select 1 from "VST_OCORRENCIA" o where o."ID_BLOQUEIO" = b."ID_BLOQUEIO"))
    from "SIT_BLOQUEIO" b left join "SIT_CALENDARIO_EXTERNO" c on c."ID_CALENDARIO" = b."ID_CALENDARIO"
    where b."ID_UNIDADE" = p_id_unidade and b."DT_FIM" > p_ini and b."DT_INI" < p_fim
    order by b."DT_INI", b."DT_FIM", b."ID_BLOQUEIO";
end;
$$;

-- p_fim = dia seguinte à última noite fechada (como no resto do banco)
create or replace function prc_fechar_datas(p_id_unidade bigint, p_ini date, p_fim date, p_tp_motivo text, p_obs text default null)
returns bigint language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_id bigint; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
begin
  perform "SE".prc_exigir_admin();
  if not exists (select 1 from "SIT_UNIDADE" where "ID_UNIDADE" = p_id_unidade) then raise exception 'unidade_inexistente' using errcode = 'P0001'; end if;
  if p_tp_motivo not in ('MANUTENCAO', 'USO_PROPRIO', 'OUTRO') then raise exception 'motivo_invalido' using errcode = 'P0001'; end if;
  if p_ini is null or p_fim is null or p_fim <= p_ini or p_fim - p_ini > 366 then raise exception 'periodo_invalido' using errcode = 'P0001'; end if;
  if p_ini < v_hoje then raise exception 'data_passada' using errcode = 'P0001'; end if;
  if length(coalesce(p_obs, '')) > 200 then raise exception 'observacao_longa' using errcode = 'P0001'; end if;
  if exists (select 1 from "SIT_RESERVA" r where r."ID_UNIDADE" = p_id_unidade and daterange(r."DT_CHECKIN", r."DT_CHECKOUT") && daterange(p_ini, p_fim)
               and (r."TP_STATUS" = 'CONFIRMADA' or (r."TP_STATUS" = 'PENDENTE' and r."DT_EXPIRA" > now()))) then
    raise exception 'ha_reserva' using errcode = 'P0001';          -- há hóspede nessas datas: cancele ou remarque a reserva antes
  end if;
  insert into "SIT_BLOQUEIO" ("ID_UNIDADE", "DT_INI", "DT_FIM", "TP_MOTIVO", "DS_OBSERVACAO")
  values (p_id_unidade, p_ini, p_fim, p_tp_motivo, nullif(btrim(coalesce(p_obs, '')), '')) returning "ID_BLOQUEIO" into v_id;
  return v_id;
end;
$$;

-- só reabre o que foi fechado à mão: datas de canal saem sozinhas (ou desconectando o canal) e as de uma ocorrência crítica, resolvendo a ocorrência
create or replace function prc_reabrir_datas(p_id_bloqueio bigint)
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare b "SIT_BLOQUEIO"%rowtype;
begin
  perform "SE".prc_exigir_admin();
  select * into b from "SIT_BLOQUEIO" where "ID_BLOQUEIO" = p_id_bloqueio for update;
  if not found then raise exception 'bloqueio_inexistente' using errcode = 'P0001'; end if;
  if b."ID_CALENDARIO" is not null then raise exception 'bloqueio_de_canal' using errcode = 'P0001'; end if;
  if exists (select 1 from "VST_OCORRENCIA" o where o."ID_BLOQUEIO" = p_id_bloqueio) then raise exception 'bloqueio_de_ocorrencia' using errcode = 'P0001'; end if;
  delete from "SIT_BLOQUEIO" where "ID_BLOQUEIO" = p_id_bloqueio;
end;
$$;

revoke all on function cal_listar_a_sincronizar(boolean, bigint) from public, anon, authenticated;
revoke all on function cal_gravar_eventos(bigint, jsonb, text) from public, anon, authenticated;
revoke all on function cal_exportar(text) from public, anon, authenticated;
grant execute on function cal_listar_a_sincronizar(boolean, bigint) to service_role;
grant execute on function cal_gravar_eventos(bigint, jsonb, text) to service_role;
grant execute on function cal_exportar(text) to service_role;
revoke all on function prc_sou_admin() from public, anon, authenticated;
revoke all on function prc_calendarios(bigint) from public, anon, authenticated;
revoke all on function prc_salvar_calendario(bigint, text, text, boolean) from public, anon, authenticated;
revoke all on function prc_remover_calendario(bigint) from public, anon, authenticated;
revoke all on function prc_bloqueios(bigint, date, date) from public, anon, authenticated;
revoke all on function prc_fechar_datas(bigint, date, date, text, text) from public, anon, authenticated;
revoke all on function prc_reabrir_datas(bigint) from public, anon, authenticated;
grant execute on function prc_sou_admin() to authenticated;
grant execute on function prc_calendarios(bigint) to authenticated;
grant execute on function prc_salvar_calendario(bigint, text, text, boolean) to authenticated;
grant execute on function prc_remover_calendario(bigint) to authenticated;
grant execute on function prc_bloqueios(bigint, date, date) to authenticated;
grant execute on function prc_fechar_datas(bigint, date, date, text, text) to authenticated;
grant execute on function prc_reabrir_datas(bigint) to authenticated;

-- leitura a cada 15 minutos pelo agendador do banco (Supabase: pg_cron + pg_net), quando disponíveis; o botão "Sincronizar agora" funciona sem isso
do $$ begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron') and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    begin
      create extension if not exists pg_net;
      create extension if not exists pg_cron;
      perform cron.unschedule(jobid) from cron.job where jobname = 'sincronizar-calendarios';
      perform cron.schedule('sincronizar-calendarios', '*/15 * * * *',
        $job$select net.http_post(url := 'https://tnjpyjbqcjrowzjfnuln.supabase.co/functions/v1/calendarios', body := '{}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb, timeout_milliseconds := 30000)$job$);
    exception when others then raise notice 'Agendador do banco indisponível (%); use o botão Sincronizar agora.', sqlerrm;
    end;
  end if;
end $$;

commit;
