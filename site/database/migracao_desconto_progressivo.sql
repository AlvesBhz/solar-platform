-- ════════════════════════════════════════════════════════════════════
--  Desconto progressivo (cadastro do chalé): "se o cliente fechar N diárias, a última tem X% de desconto".
--  Vale o ano todo, sem datas: é uma lógica do chalé, não de uma tarifa. Ex.: 3 diárias = 25% na última; 4 ou mais = 50%.
--  Vale a maior regra que a estadia alcança (a partir de N). NÃO mexe nos pacotes (feriados): estadia de pacote paga o
--  preço do pacote; também não vale se a última noite tem valor fixado no ajuste do dia. A conta é a mesma do site, da
--  pré-reserva e do Pix (calcular_estadia). Rodar DEPOIS de migracao_pacotes.sql. Idempotente e transacional.
--    prc_descontos(unidade)               regras do chalé
--    prc_salvar_descontos(unidade, regras) troca todas as regras ([{"qtde_noites":3,"pc_desconto":25},…])
-- ════════════════════════════════════════════════════════════════════
begin;
set local search_path = "SE", extensions, pg_temp;

do $$ begin
  if to_regprocedure('"SE".prc_exigir_admin()') is null or to_regprocedure('"SE".prc_auditar_autor()') is null
     or to_regclass('"SE"."SIT_PACOTE"') is null then
    raise exception 'Rode antes migracao_precos_gestao.sql e migracao_pacotes.sql.';
  end if;
end $$;

create table if not exists "SIT_DESCONTO_PROGRESSIVO" (
  "ID_UNIDADE"    bigint not null,
  "QTDE_NOITES"   smallint not null,                        -- "se fechar N diárias" (vale de N em diante)
  "PC_DESCONTO"   numeric(5,2) not null,                    -- % abatido só da última noite
  "DT_CRIACAO"    timestamptz not null default now(),
  constraint "PK_SIT_DESCONTO_PROGRESSIVO" primary key ("ID_UNIDADE", "QTDE_NOITES"),
  constraint "FK_SIT_DESCONTO_PROGRESSIVO_SIT_UNIDADE" foreign key ("ID_UNIDADE") references "SIT_UNIDADE" ("ID_UNIDADE") on delete cascade,
  constraint "CK_SIT_DESCONTO_PROGRESSIVO_NOITES" check ("QTDE_NOITES" between 2 and 30),
  constraint "CK_SIT_DESCONTO_PROGRESSIVO_PC" check ("PC_DESCONTO" > 0 and "PC_DESCONTO" <= 100)
);
alter table "SIT_DESCONTO_PROGRESSIVO" enable row level security;
revoke all on "SIT_DESCONTO_PROGRESSIVO" from public, anon, authenticated;
grant all on "SIT_DESCONTO_PROGRESSIVO" to service_role;

-- a autoria das mudanças (T34) passa a conhecer a nova tabela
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
drop trigger if exists "TG_SIT_DESCONTO_PROGRESSIVO_AUDITORIA" on "SIT_DESCONTO_PROGRESSIVO";
create trigger "TG_SIT_DESCONTO_PROGRESSIVO_AUDITORIA" after insert or update or delete on "SIT_DESCONTO_PROGRESSIVO" for each row execute function "SE".auditar();
drop trigger if exists "TG_SIT_DESCONTO_PROGRESSIVO_AUTOR" on "SIT_DESCONTO_PROGRESSIVO";
create trigger "TG_SIT_DESCONTO_PROGRESSIVO_AUTOR" after insert or update or delete on "SIT_DESCONTO_PROGRESSIVO" for each row execute function "SE".prc_auditar_autor();

CREATE OR REPLACE FUNCTION "SE".calcular_estadia(p_id_unidade bigint, p_checkin date, p_checkout date, p_adultos integer, p_criancas integer DEFAULT 0, p_bebes integer DEFAULT 0, p_criancas_maiores integer DEFAULT 0)
 RETURNS TABLE(disponivel boolean, motivo text, qtde_noites integer, qtde_min_noites integer, vl_hospedagem numeric, vl_taxa_limpeza numeric, vl_total numeric, ds_detalhe jsonb)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'SE', 'extensions', 'pg_temp'
AS $function$
declare
  u        "SIT_UNIDADE"%rowtype;
  p        "SIT_PROPRIEDADE"%rowtype;
  v_hoje   date;
  v_noites int;
  v_min    int;
  v_total  numeric(10,2);
  v_det    jsonb;
  v_sem_tarifa boolean;
  v_fechado    boolean;
  v_pac        "SIT_PACOTE"%rowtype;
  v_toca       boolean := false;
  v_pc         numeric;
  v_desc       numeric;
begin
  p_criancas := coalesce(p_criancas, 0);
  p_bebes    := coalesce(p_bebes, 0);
  p_criancas_maiores := coalesce(p_criancas_maiores, 0);
  select * into u from "SIT_UNIDADE" where "ID_UNIDADE" = p_id_unidade;
  if not found then
    return query select false, 'unidade_inativa', 0, 0, 0::numeric(10,2), 0::numeric(10,2), 0::numeric(10,2), '[]'::jsonb;
    return;
  end if;
  select * into p from "SIT_PROPRIEDADE" where "ID_PROPRIEDADE" = u."ID_PROPRIEDADE";

  v_hoje   := (now() at time zone p."DS_FUSO_HORARIO")::date;
  v_noites := p_checkout - p_checkin;

  -- 1 · datas e ocupação
  motivo := case
    when p_checkin is null or p_checkout is null or v_noites < 1          then 'datas_invalidas'
    when p_checkin < v_hoje                                                then 'data_passada'
    when v_noites > p."QTDE_MAX_NOITES"                                      then 'estadia_longa'
    when not u."SG_ATIVO"                                                    then 'unidade_inativa'
    when coalesce(p_adultos, 0) < 1 or p_criancas < 0 or p_bebes < 0 or p_criancas_maiores < 0
      or p_adultos > u."QTDE_MAX_ADULTOS"
      or p_criancas + p_criancas_maiores + p_bebes > u."QTDE_MAX_CRIANCAS"   -- até 4 anos também ocupa vaga
      or p_adultos + p_criancas + p_criancas_maiores + p_bebes > u."QTDE_MAX_HOSPEDES" then 'capacidade'
  end;
  if motivo is not null then
    return query select false, motivo, greatest(coalesce(v_noites, 0), 0), 0,
                        0::numeric(10,2), 0::numeric(10,2), 0::numeric(10,2), '[]'::jsonb;
    return;
  end if;

  -- 2 · preço noite a noite: ajuste do dia > tarifa de maior prioridade
  with noites as (
    select gs::date as data
    from generate_series(p_checkin::timestamp, (p_checkout - 1)::timestamp, interval '1 day') gs
  ),
  base as (
    select n.data,
           t."NM_TARIFA" as tarifa,
           a."SG_FECHADO" as fechado,
           greatest(coalesce(a."QTDE_MIN_NOITES", t."QTDE_MIN_NOITES", 1), 1) as min_n,
           coalesce(
             a."VL_NOITE",
             case when extract(isodow from n.data)::smallint = any(t."NO_DIAS_FDS")   -- dias do segundo valor (padrão: sexta a domingo)
                  then coalesce(t."VL_NOITE_FDS", t."VL_NOITE")
                  else t."VL_NOITE" end
           ) as valor_base,
           t."QTDE_ADULTOS_INCLUSOS" as inclusos, t."VL_ADULTO_EXTRA" as vl_adulto_extra,
           t."PC_CRIANCA" as pc_crianca, t."PC_CRIANCA_MAIOR" as pc_maior, t."PC_BEBE" as pc_bebe,
           t."ID_TARIFA" is null as sem_tarifa
    from noites n
    left join lateral (
      select * from "SIT_TARIFA" tr
      where tr."ID_UNIDADE" = p_id_unidade and tr."SG_ATIVO"
        and n.data >= tr."DT_INI" and n.data < tr."DT_FIM"
      order by tr."NO_PRIORIDADE" desc
      limit 1
    ) t on true
    left join "SIT_AJUSTE_DIARIO" a on a."ID_UNIDADE" = p_id_unidade and a."DT_REF" = n.data
  ),
  -- o valor da noite cobre os adultos inclusos; cada criança paga um percentual do valor por pessoa
  -- (valor da noite ÷ adultos inclusos): 5 a 8 anos PC_CRIANCA, 9 a 13 PC_CRIANCA_MAIOR, até 4 PC_BEBE (hoje 0)
  calc0 as (
    select b.*,
           greatest(p_adultos - b.inclusos, 0) * b.vl_adulto_extra as vl_adultos_extra,
           round(b.valor_base / b.inclusos * (p_criancas * b.pc_crianca + p_criancas_maiores * b.pc_maior) / 100, 2) as vl_criancas,
           round(b.valor_base / b.inclusos * p_bebes * b.pc_bebe / 100, 2) as vl_bebes
    from base b
  ),
  calc as (select c0.*, c0.vl_adultos_extra + c0.vl_criancas + c0.vl_bebes as extras from calc0 c0)
  select bool_or(c.sem_tarifa),
         bool_or(coalesce(c.fechado, false)),
         max(c.min_n),
         sum(c.valor_base + c.extras),
         jsonb_agg(jsonb_build_object(
           'dt_ref', c.data, 'nm_tarifa', c.tarifa,
           'vl_base', c.valor_base,
           'qtde_criancas', p_criancas, 'qtde_criancas_maiores', p_criancas_maiores, 'vl_criancas', c.vl_criancas,
           'qtde_bebes', p_bebes, 'vl_bebes', c.vl_bebes,
           'vl_adultos_extra', c.vl_adultos_extra,
           'vl_extras', c.extras,
           'vl_noite', c.valor_base + c.extras) order by c.data)
    into v_sem_tarifa, v_fechado, v_min, v_total, v_det
  from calc c;

  -- 2b · pacote de data especial: a estadia que coincide com um pacote ativo (mesmo check-in e mesmas noites)
  --      paga o preço final dele, que cobre a hospedagem dos adultos inclusos; adulto extra e crianças seguem
  --      por noite, como na tarifa. A estadia que só toca o período de um pacote não é vendida (motivo 'pacote').
  select * into v_pac from "SIT_PACOTE" pk
  where pk."ID_UNIDADE" = p_id_unidade and pk."SG_ATIVO" and pk."DT_CHECKIN" = p_checkin and pk."QTDE_NOITES" = v_noites
  limit 1;
  if v_pac."ID_PACOTE" is not null and not coalesce(v_sem_tarifa, false) then
    select sum(n.vl_base_pac + coalesce((e.x ->> 'vl_extras')::numeric, 0)),
           jsonb_agg(e.x || jsonb_build_object('nm_tarifa', 'Pacote ' || v_pac."NM_PACOTE", 'nm_pacote', v_pac."NM_PACOTE",
                                               'vl_base', n.vl_base_pac,
                                               'vl_noite', n.vl_base_pac + coalesce((e.x ->> 'vl_extras')::numeric, 0)) order by e.i)
      into v_total, v_det
    from jsonb_array_elements(v_det) with ordinality e(x, i)
    cross join lateral (select case when e.i < v_noites then round(v_pac."VL_TOTAL" / v_noites, 2)
                                    else v_pac."VL_TOTAL" - round(v_pac."VL_TOTAL" / v_noites, 2) * (v_noites - 1) end as vl_base_pac) n;
    v_min := v_noites;                                     -- o pacote define a estadia: o mínimo por dia não se aplica
  else
    v_toca := exists (select 1 from "SIT_PACOTE" pk
                      where pk."ID_UNIDADE" = p_id_unidade and pk."SG_ATIVO"
                        and daterange(pk."DT_CHECKIN", pk."DT_CHECKIN" + pk."QTDE_NOITES") && daterange(p_checkin, p_checkout));

    -- 2c · desconto progressivo (cadastro do chalé, vale o ano todo): a maior regra "se fechar N diárias" que a estadia alcança
    --      abate um percentual só da última noite. Não vale em pacote (feriado), nem se a última noite tem valor fixado no ajuste do dia.
    if not v_toca and not coalesce(v_sem_tarifa, false) and v_noites >= 2 and v_det is not null then
      select d."PC_DESCONTO" into v_pc
      from "SIT_DESCONTO_PROGRESSIVO" d
      where d."ID_UNIDADE" = p_id_unidade and d."QTDE_NOITES" <= v_noites
        and not exists (select 1 from "SIT_AJUSTE_DIARIO" a where a."ID_UNIDADE" = p_id_unidade and a."DT_REF" = p_checkout - 1 and a."VL_NOITE" is not null)
      order by d."QTDE_NOITES" desc limit 1;
      if v_pc is not null and v_pc > 0 then
        v_desc  := round((v_det -> (v_noites - 1) ->> 'vl_noite')::numeric * v_pc / 100, 2);
        v_total := v_total - v_desc;
        v_det   := jsonb_set(v_det, array[(v_noites - 1)::text],
                             (v_det -> (v_noites - 1)) || jsonb_build_object('vl_desconto', v_desc, 'pc_desconto', v_pc,
                                                                            'vl_noite', (v_det -> (v_noites - 1) ->> 'vl_noite')::numeric - v_desc));
      end if;
    end if;
  end if;

  -- 3 · regras de venda
  motivo := case
    when v_sem_tarifa then 'sem_tarifa'                    -- venda ainda não aberta para alguma noite
    when v_fechado    then 'fechado'
    when exists (select 1 from "SIT_AJUSTE_DIARIO" a
                 where a."ID_UNIDADE" = p_id_unidade and a."DT_REF" = p_checkin and a."SG_SEM_CHEGADA")   then 'sem_chegada'
    when exists (select 1 from "SIT_AJUSTE_DIARIO" a
                 where a."ID_UNIDADE" = p_id_unidade and a."DT_REF" = p_checkout and a."SG_SEM_SAIDA")    then 'sem_saida'
    when v_toca then 'pacote'                              -- nas datas de pacote, só se vende pacote
    when v_noites < v_min then 'min_noites'                -- vale o maior mínimo entre as noites da estadia
    -- 4 · conflitos: reservas ativas (pré-reserva vencida não conta) e bloqueios
    when exists (select 1 from "SIT_RESERVA" r
                 where r."ID_UNIDADE" = p_id_unidade
                   and daterange(r."DT_CHECKIN", r."DT_CHECKOUT") && daterange(p_checkin, p_checkout)
                   and (r."TP_STATUS" = 'CONFIRMADA' or (r."TP_STATUS" = 'PENDENTE' and r."DT_EXPIRA" > now())))
      or exists (select 1 from "SIT_BLOQUEIO" b
                 where b."ID_UNIDADE" = p_id_unidade
                   and daterange(b."DT_INI", b."DT_FIM") && daterange(p_checkin, p_checkout)) then 'ocupado'
  end;

  return query select motivo is null, motivo, v_noites, coalesce(v_min, 1),
                      coalesce(v_total, 0)::numeric(10,2),
                      u."VL_TAXA_LIMPEZA",
                      (coalesce(v_total, 0) + u."VL_TAXA_LIMPEZA")::numeric(10,2),
                      coalesce(v_det, '[]'::jsonb);
end;
$function$;

create or replace function prc_descontos(p_id_unidade bigint)
returns table (qtde_noites int, pc_desconto numeric)
language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
begin
  perform "SE".prc_exigir_admin();
  return query select d."QTDE_NOITES"::int, d."PC_DESCONTO" from "SIT_DESCONTO_PROGRESSIVO" d where d."ID_UNIDADE" = p_id_unidade order by d."QTDE_NOITES";
end;
$$;

create or replace function prc_salvar_descontos(p_id_unidade bigint, p_regras jsonb)
returns int language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare n int;
begin
  perform "SE".prc_exigir_admin();
  if not exists (select 1 from "SIT_UNIDADE" where "ID_UNIDADE" = p_id_unidade) then raise exception 'unidade_inexistente' using errcode = 'P0001'; end if;
  if p_regras is null or jsonb_typeof(p_regras) <> 'array' or jsonb_array_length(p_regras) > 10 then raise exception 'desconto_invalido' using errcode = 'P0001'; end if;
  begin
    delete from "SIT_DESCONTO_PROGRESSIVO" where "ID_UNIDADE" = p_id_unidade;
    insert into "SIT_DESCONTO_PROGRESSIVO" ("ID_UNIDADE", "QTDE_NOITES", "PC_DESCONTO")
      select p_id_unidade, x.qtde_noites, x.pc_desconto from jsonb_to_recordset(p_regras) as x(qtde_noites smallint, pc_desconto numeric);
    get diagnostics n = row_count;
  exception when check_violation or not_null_violation or unique_violation or numeric_value_out_of_range or invalid_text_representation then
    raise exception 'desconto_invalido' using errcode = 'P0001';
  end;
  return n;
end;
$$;
revoke all on function prc_descontos(bigint) from public, anon, authenticated;
revoke all on function prc_salvar_descontos(bigint, jsonb) from public, anon, authenticated;
grant execute on function prc_descontos(bigint) to authenticated;
grant execute on function prc_salvar_descontos(bigint, jsonb) to authenticated;

commit;
