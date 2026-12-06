-- ════════════════════════════════════════════════════════════════════
--  Regras de dias de semana e ordem de preço (combinadas com o proprietário):
--   · ordem: 1º pacote (mesmo check-in e noites) · 2º desconto progressivo · 3º tarifas normais;
--   · desconto progressivo só vale se a última noite é de fim de semana (nunca em noite de semana);
--   · dias de semana (cadastro do chalé): a política é de 2 diárias; uma diária só pode ser escolhida em noite de semana, com acréscimo de X% sobre o valor da noite
--     (2 ou mais noites de semana valem pelo valor normal; o calendário do site mostra sempre o valor normal da noite)
--     (liga em SG_SEMANA_UMA_DIARIA; X em PC_ACRESCIMO_SEMANA; não vale em pacote nem em noite de valor fixado no ajuste do dia).
--  Rodar DEPOIS de migracao_desconto_progressivo.sql. Idempotente e transacional.
-- ════════════════════════════════════════════════════════════════════
begin;
set local search_path = "SE", extensions, pg_temp;

do $$ begin
  if to_regclass('"SE"."SIT_DESCONTO_PROGRESSIVO"') is null or to_regprocedure('"SE".prc_exigir_admin()') is null then
    raise exception 'Rode antes migracao_desconto_progressivo.sql.';
  end if;
end $$;

alter table "SIT_UNIDADE" add column if not exists "SG_SEMANA_UMA_DIARIA" boolean not null default false;
alter table "SIT_UNIDADE" add column if not exists "PC_ACRESCIMO_SEMANA" numeric(5,2) not null default 0;
-- quais dias da semana (ISO: 1 = segunda … 7 = domingo) contam como "dia de semana" para as regras abaixo; padrão: segunda a quinta
alter table "SIT_UNIDADE" add column if not exists "NO_DIAS_SEMANA" smallint[] not null default '{1,2,3,4}';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'CK_SIT_UNIDADE_ACRESCIMO_SEMANA') then
    alter table "SE"."SIT_UNIDADE" add constraint "CK_SIT_UNIDADE_ACRESCIMO_SEMANA" check ("PC_ACRESCIMO_SEMANA" between 0 and 100);
  end if;
end $$;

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
  v_semana     boolean := false;
  v_semana_bloq boolean := false;
  v_acr        numeric;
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
             pq.vl_pac,                                                                  -- noite de pacote: sempre o valor do pacote (feriado em dia de semana não cai na tarifa)
             a."VL_NOITE",
             case when extract(isodow from n.data)::smallint = any(t."NO_DIAS_FDS")   -- dias do segundo valor (padrão: sexta a domingo)
                  then coalesce(t."VL_NOITE_FDS", t."VL_NOITE")
                  else t."VL_NOITE" end
           ) as valor_base,
           t."QTDE_ADULTOS_INCLUSOS" as inclusos, t."VL_ADULTO_EXTRA" as vl_adulto_extra,
           t."PC_CRIANCA" as pc_crianca, t."PC_CRIANCA_MAIOR" as pc_maior, t."PC_BEBE" as pc_bebe,
           t."ID_TARIFA" is null as sem_tarifa,
           coalesce(extract(isodow from n.data)::smallint = any(t."NO_DIAS_FDS"), false) as eh_fds,   -- noite de fim de semana (dias do 2º valor da tarifa)
           coalesce(extract(isodow from n.data)::smallint = any(u."NO_DIAS_SEMANA"), false) as eh_semana,   -- noite de dia de semana (escolha do chalé)
           (a."VL_NOITE" is not null or pq.vl_pac is not null) as fixo                             -- valor fixado (ajuste do dia ou pacote)
    from noites n
    left join lateral (
      select * from "SIT_TARIFA" tr
      where tr."ID_UNIDADE" = p_id_unidade and tr."SG_ATIVO"
        and n.data >= tr."DT_INI" and n.data < tr."DT_FIM"
      order by tr."NO_PRIORIDADE" desc
      limit 1
    ) t on true
    left join "SIT_AJUSTE_DIARIO" a on a."ID_UNIDADE" = p_id_unidade and a."DT_REF" = n.data
    left join lateral (select round(pk."VL_TOTAL" / pk."QTDE_NOITES", 2) as vl_pac from "SIT_PACOTE" pk   -- valor por noite da menor opção do pacote que cobre a noite
                       where pk."ID_UNIDADE" = p_id_unidade and pk."SG_ATIVO"
                         and n.data >= pk."DT_CHECKIN" and n.data < pk."DT_CHECKIN" + pk."QTDE_NOITES"
                       order by pk."QTDE_NOITES" limit 1) pq on true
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
           'fds', c.eh_fds, 'semana', c.eh_semana, 'fixo', c.fixo,
           'vl_noite', c.valor_base + c.extras) order by c.data)
    into v_sem_tarifa, v_fechado, v_min, v_total, v_det
  from calc c;

  -- 2b · pacote de data especial: a estadia que coincide com um pacote ativo (mesmo check-in e mesmas noites)
  --      paga o preço final dele, que cobre a hospedagem dos adultos inclusos; adulto extra e crianças seguem
  --      por noite, como na tarifa. A estadia que só toca o período de um pacote é vendida pela tarifa (sem desconto de permanência).
  --      Estadia que contém o bloco completo de um pacote (começa antes e/ou termina depois): o bloco paga o preço do pacote
  --      e as noites fora dele seguem a tarifa (vale a opção mais longa que cabe na estadia).
  select * into v_pac from "SIT_PACOTE" pk
  where pk."ID_UNIDADE" = p_id_unidade and pk."SG_ATIVO" and pk."DT_CHECKIN" >= p_checkin and pk."DT_CHECKIN" + pk."QTDE_NOITES" <= p_checkout
  order by pk."QTDE_NOITES" desc, pk."DT_CHECKIN"
  limit 1;
  if v_pac."ID_PACOTE" is not null and not coalesce(v_sem_tarifa, false) then
    select sum(case when n.j between 1 and v_pac."QTDE_NOITES" then n.vl_base_pac + coalesce((e.x ->> 'vl_extras')::numeric, 0)
                    else (e.x ->> 'vl_noite')::numeric end),
           jsonb_agg(case when n.j between 1 and v_pac."QTDE_NOITES"
                          then e.x || jsonb_build_object('nm_tarifa', 'Pacote ' || v_pac."NM_PACOTE", 'nm_pacote', v_pac."NM_PACOTE",
                                                         'vl_base', n.vl_base_pac,
                                                         'vl_noite', n.vl_base_pac + coalesce((e.x ->> 'vl_extras')::numeric, 0))
                          else e.x end order by e.i)
      into v_total, v_det
    from jsonb_array_elements(v_det) with ordinality e(x, i)
    cross join lateral (select (p_checkin + (e.i::int - 1)) - v_pac."DT_CHECKIN" + 1 as j) jj                  -- posição da noite no bloco do pacote
    cross join lateral (select jj.j, case when jj.j < v_pac."QTDE_NOITES" then round(v_pac."VL_TOTAL" / v_pac."QTDE_NOITES", 2)
                                          else v_pac."VL_TOTAL" - round(v_pac."VL_TOTAL" / v_pac."QTDE_NOITES", 2) * (v_pac."QTDE_NOITES" - 1) end as vl_base_pac) n;
    v_min := v_noites;                                     -- o pacote define a estadia: o mínimo por dia não se aplica
  else
    -- 2b' · dias de semana (cadastro do chalé): política de 2 diárias; 1 diária só em noite de semana, com acréscimo de X% (não vale em pacote
    --       nem em noite de valor fixado no ajuste do dia)
    if u."SG_SEMANA_UMA_DIARIA" and not coalesce(v_sem_tarifa, false) and v_det is not null
       and not exists (select 1 from jsonb_array_elements(v_det) e where not (e ->> 'semana')::boolean) then
      v_semana := true;
      if v_noites = 1 and not (v_det -> 0 ->> 'fixo')::boolean           -- ajuste do dia (valor ou mínimo próprio) manda: data especial não vira 1 diária
         and not exists (select 1 from "SIT_AJUSTE_DIARIO" a where a."ID_UNIDADE" = p_id_unidade and a."DT_REF" = p_checkin and a."QTDE_MIN_NOITES" is not null)
         and not exists (select 1 from "SIT_PACOTE" pk where pk."ID_UNIDADE" = p_id_unidade and pk."SG_ATIVO"
                         and p_checkin >= pk."DT_CHECKIN" and p_checkin < pk."DT_CHECKIN" + pk."QTDE_NOITES") then
        v_min := 1;
        if u."PC_ACRESCIMO_SEMANA" > 0 and not (v_det -> 0 ->> 'fixo')::boolean then
          v_acr   := round((v_det -> 0 ->> 'vl_base')::numeric * u."PC_ACRESCIMO_SEMANA" / 100, 2);
          v_total := v_total + v_acr;
          v_det   := jsonb_set(v_det, array['0'], (v_det -> 0) || jsonb_build_object('vl_acrescimo', v_acr, 'pc_acrescimo', u."PC_ACRESCIMO_SEMANA",
                                                                                     'vl_noite', (v_det -> 0 ->> 'vl_noite')::numeric + v_acr));
        end if;
      end if;
    end if;
    v_toca := exists (select 1 from "SIT_PACOTE" pk
                      where pk."ID_UNIDADE" = p_id_unidade and pk."SG_ATIVO"
                        and daterange(pk."DT_CHECKIN", pk."DT_CHECKIN" + pk."QTDE_NOITES") && daterange(p_checkin, p_checkout));

    -- 2c · desconto progressivo (cadastro do chalé, vale o ano todo): a maior regra "se fechar N diárias" que a estadia alcança
    --      abate um percentual só da última noite. Não vale em pacote (feriado), nem se a última noite tem valor fixado no ajuste do dia.
    if not v_toca and not v_semana and not coalesce(v_sem_tarifa, false) and v_noites >= 2 and v_det is not null
       and not (v_det -> (v_noites - 1) ->> 'semana')::boolean then      -- o desconto não vale em dia de semana (última noite fora dos dias de semana)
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
    when v_semana_bloq then 'semana_uma_diaria'
    -- estadia que começa no meio de um pacote (depois do check-in dele): datas travadas para o pacote
    when exists (select 1 from "SIT_PACOTE" pk where pk."ID_UNIDADE" = p_id_unidade and pk."SG_ATIVO"
                 and pk."DT_CHECKIN" < p_checkin and p_checkin < pk."DT_CHECKIN" + pk."QTDE_NOITES") then 'pacote'
    -- estadia que começa antes de um pacote e entra nas noites dele precisa fechar o bloco completo de uma das opções do pacote
    when exists (select 1 from "SIT_PACOTE" pk where pk."ID_UNIDADE" = p_id_unidade and pk."SG_ATIVO"
                 and pk."DT_CHECKIN" > p_checkin and pk."DT_CHECKIN" < p_checkout
                 and not exists (select 1 from "SIT_PACOTE" p2 where p2."ID_UNIDADE" = p_id_unidade and p2."SG_ATIVO"
                                 and p2."DT_CHECKIN" = pk."DT_CHECKIN" and p2."DT_CHECKIN" + p2."QTDE_NOITES" <= p_checkout)) then 'pacote'
    when exists (select 1 from "SIT_AJUSTE_DIARIO" a
                 where a."ID_UNIDADE" = p_id_unidade and a."DT_REF" = p_checkin and a."SG_SEM_CHEGADA")   then 'sem_chegada'
    when exists (select 1 from "SIT_AJUSTE_DIARIO" a
                 where a."ID_UNIDADE" = p_id_unidade and a."DT_REF" = p_checkout and a."SG_SEM_SAIDA")    then 'sem_saida'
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

drop function if exists prc_semana(bigint);
drop function if exists prc_salvar_semana(bigint, boolean, numeric);
create or replace function prc_semana(p_id_unidade bigint)
returns table (so_uma_diaria boolean, pc_acrescimo numeric, dias smallint[])
language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
begin
  perform "SE".prc_exigir_admin();
  return query select u."SG_SEMANA_UMA_DIARIA", u."PC_ACRESCIMO_SEMANA", u."NO_DIAS_SEMANA" from "SIT_UNIDADE" u where u."ID_UNIDADE" = p_id_unidade;
end;
$$;

create or replace function prc_salvar_semana(p_id_unidade bigint, p_so_uma boolean, p_pc numeric, p_dias smallint[])
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
begin
  perform "SE".prc_exigir_admin();
  if not exists (select 1 from "SIT_UNIDADE" where "ID_UNIDADE" = p_id_unidade) then raise exception 'unidade_inexistente' using errcode = 'P0001'; end if;
  if p_so_uma is null or p_pc is null or p_pc < 0 or p_pc > 100 or p_dias is null
     or exists (select 1 from unnest(p_dias) d where d is null or d not between 1 and 7) then raise exception 'semana_invalida' using errcode = 'P0001'; end if;
  update "SIT_UNIDADE" set "SG_SEMANA_UMA_DIARIA" = p_so_uma, "PC_ACRESCIMO_SEMANA" = round(p_pc, 2),
         "NO_DIAS_SEMANA" = (select coalesce(array_agg(distinct d order by d), '{}') from unnest(p_dias) d)
   where "ID_UNIDADE" = p_id_unidade;
end;
$$;
revoke all on function prc_semana(bigint) from public, anon, authenticated;
revoke all on function prc_salvar_semana(bigint, boolean, numeric, smallint[]) from public, anon, authenticated;
grant execute on function prc_semana(bigint) to authenticated;
grant execute on function prc_salvar_semana(bigint, boolean, numeric, smallint[]) to authenticated;

-- calendário do site: valor NORMAL da noite (sem o acréscimo de 1 diária); o acréscimo aparece só quando a estadia é de 1 noite
create or replace function "SE".consultar_precos(p_inicio date, p_fim date, p_adultos integer, p_criancas integer DEFAULT 0, p_bebes integer DEFAULT 0, p_criancas_maiores integer DEFAULT 0, p_cd_unidade text DEFAULT 'casa-do-mirante'::text)
 returns table(dt_ref date, vl_noite numeric, livre boolean, min_noites integer)
 language sql stable security definer set search_path to 'SE', 'extensions', 'pg_temp' as $function$
  select d.data::date,
         ((c.ds_detalhe -> 0 ->> 'vl_noite')::numeric - coalesce((c.ds_detalhe -> 0 ->> 'vl_acrescimo')::numeric, 0))::numeric(10,2),
         coalesce(c.motivo, '') in ('', 'min_noites', 'sem_chegada', 'sem_saida', 'pacote')
         and not exists (select 1 from "SIT_RESERVA" r
                         where r."ID_UNIDADE" = u."ID_UNIDADE" and d.data >= r."DT_CHECKIN" and d.data < r."DT_CHECKOUT"
                           and (r."TP_STATUS" = 'CONFIRMADA' or (r."TP_STATUS" = 'PENDENTE' and r."DT_EXPIRA" > now())))
         and not exists (select 1 from "SIT_BLOQUEIO" b
                         where b."ID_UNIDADE" = u."ID_UNIDADE" and d.data >= b."DT_INI" and d.data < b."DT_FIM"),
         c.qtde_min_noites
  from "SIT_UNIDADE" u
  cross join lateral generate_series(p_inicio::timestamp, (p_fim - 1)::timestamp, interval '1 day') d(data)
  cross join lateral calcular_estadia(u."ID_UNIDADE", d.data::date, d.data::date + 1,
                                      p_adultos, p_criancas, p_bebes, p_criancas_maiores) c
  where u."CD_UNIDADE" = p_cd_unidade and u."SG_ATIVO" and p_fim > p_inicio and p_fim - p_inicio <= 62
    and c.motivo is distinct from 'capacidade'
  order by d.data
$function$;

commit;
