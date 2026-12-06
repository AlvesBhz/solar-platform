-- ════════════════════════════════════════════════════════════════════
--  Desconto à vista (Pix ou dinheiro) — definido no sistema, por pousada.
--  Regras combinadas com o proprietário:
--   · o percentual é configurado no Inspect (SIT_PROPRIEDADE.VL_PERCENTUAL_DESCONTO_AVISTA; 0 = sem desconto, máximo 50);
--   · incide sobre o TOTAL da estadia (hospedagem + taxa de limpeza) e vale em cada parcela, sinal e saldo:
--     o sinal por Pix já sai com o desconto e o saldo no check-in, pago em Pix ou dinheiro, também;
--   · não soma com o desconto por permanência: vale só o maior dos dois;
--   · vale em qualquer estadia, inclusive pacote e feriado.
--  Gravação: VL_SINAL = sinal já com o desconto (é o valor do Pix e o mínimo que confirmar_sinal aceita);
--  VL_DESCONTO_AVISTA = quanto o saldo cai se for pago em Pix ou dinheiro (saldo no cartão = VL_SALDO).
--  Rodar DEPOIS de migracao_antissequestro.sql e migracao_desconto_progressivo.sql. Idempotente e transacional.
-- ════════════════════════════════════════════════════════════════════
begin;
set local search_path = "SE", extensions, pg_temp;

do $$ begin
  if to_regprocedure('"SE".criar_pre_reserva(text,date,date,integer,integer,integer,integer,text)') is null
     or to_regprocedure('"SE".prc_exigir_admin()') is null or to_regclass('"SE"."SIT_DESCONTO_PROGRESSIVO"') is null then
    raise exception 'Rode antes migracao_antissequestro.sql, migracao_precos_gestao.sql e migracao_desconto_progressivo.sql.';
  end if;
end $$;

alter table "SIT_PROPRIEDADE" add column if not exists "VL_PERCENTUAL_DESCONTO_AVISTA" numeric(5,2) not null default 0;
alter table "SIT_RESERVA" add column if not exists "VL_DESCONTO_AVISTA" numeric(10,2) not null default 0;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'CK_SIT_PROPRIEDADE_DESCONTO_AVISTA') then
    alter table "SE"."SIT_PROPRIEDADE" add constraint "CK_SIT_PROPRIEDADE_DESCONTO_AVISTA" check ("VL_PERCENTUAL_DESCONTO_AVISTA" between 0 and 50);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'CK_SIT_RESERVA_DESCONTO_AVISTA') then
    alter table "SE"."SIT_RESERVA" add constraint "CK_SIT_RESERVA_DESCONTO_AVISTA"
      check ("VL_DESCONTO_AVISTA" >= 0 and "VL_DESCONTO_AVISTA" <= "VL_HOSPEDAGEM" + "VL_TAXA_LIMPEZA" - "VL_SINAL");
  end if;
end $$;

-- a conta: dado o total da estadia (já com o desconto por permanência, se houve) e o detalhe noite a noite,
-- devolve o total à vista, o quanto ele é menor que o total normal e qual desconto vale
create or replace function avista_calcular(p_pc numeric, p_vl_total numeric, p_detalhe jsonb)
returns table (vl_total_avista numeric(10,2), vl_desconto numeric(10,2), tp_desconto text)
language sql immutable set search_path = "SE", extensions, pg_temp as $$
  with x as (
    select p_vl_total as t, coalesce(p_pc, 0) as pc,
           coalesce((select sum((e ->> 'vl_desconto')::numeric) from jsonb_array_elements(coalesce(p_detalhe, '[]'::jsonb)) e), 0) as perm
  ), y as (select t, pc, perm, t + perm as cheio, round((t + perm) * pc / 100, 2) as a from x)
  select (case when pc > 0 and a > perm then cheio - a else t end)::numeric(10,2),
         (case when pc > 0 and a > perm then t - (cheio - a) else 0 end)::numeric(10,2),
         case when pc > 0 and a > perm then 'AVISTA' when perm > 0 then 'PERMANENCIA' end
  from y
$$;
revoke all on function avista_calcular(numeric, numeric, jsonb) from public, anon, authenticated;
grant execute on function avista_calcular(numeric, numeric, jsonb) to service_role;

-- pré-reserva: o sinal (valor do Pix) já sai com o desconto à vista
create or replace function criar_pre_reserva(
  p_cd_unidade text, p_checkin date, p_checkout date, p_adultos int,
  p_criancas int default 0, p_bebes int default 0, p_criancas_maiores int default 0, p_chave_ip text default null)
returns table (cd_reserva text, dt_expira timestamptz, vl_total numeric(10,2), vl_sinal numeric(10,2))
language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare
  v_id_unidade bigint;
  v_minutos    int;
  v_percentual numeric;
  v_pc_avista  numeric;
  c record;
  a record;
begin
  -- trava a unidade: pedidos simultâneos para o mesmo chalé entram em fila,
  -- o que também protege os bloqueios (que não estão na restrição EXCLUDE)
  select u."ID_UNIDADE", p."QTDE_MINUTOS_PRE_RESERVA", p."VL_PERCENTUAL_SINAL", p."VL_PERCENTUAL_DESCONTO_AVISTA"
    into v_id_unidade, v_minutos, v_percentual, v_pc_avista
  from "SIT_UNIDADE" u join "SIT_PROPRIEDADE" p on p."ID_PROPRIEDADE" = u."ID_PROPRIEDADE"
  where u."CD_UNIDADE" = p_cd_unidade and u."SG_ATIVO"
  for update of u;
  if v_id_unidade is null then
    raise exception 'unidade_inativa' using errcode = 'P0001';
  end if;

  -- libera pré-reservas vencidas desta unidade antes de verificar
  update "SIT_RESERVA" r set "TP_STATUS" = 'EXPIRADA', "DT_ATUALIZACAO" = now()
  where r."ID_UNIDADE" = v_id_unidade and r."TP_STATUS" = 'PENDENTE' and r."DT_EXPIRA" <= now();

  -- um IP, uma pré-reserva sem sinal por vez (sob a trava: dois pedidos ao mesmo tempo não passam juntos)
  if p_chave_ip is not null and exists (select 1 from "SIT_RESERVA" r
                                        where r."DS_CHAVE_IP" = p_chave_ip and r."TP_STATUS" = 'PENDENTE' and r."DT_EXPIRA" > now()) then
    raise exception 'pendente_em_aberto' using errcode = 'P0001';
  end if;

  select * into c from calcular_estadia(v_id_unidade, p_checkin, p_checkout, p_adultos, p_criancas, p_bebes, p_criancas_maiores);
  if not c.disponivel then
    raise exception '%', c.motivo using errcode = 'P0001';
  end if;
  select * into a from avista_calcular(v_pc_avista, c.vl_total, c.ds_detalhe);

  return query
  insert into "SIT_RESERVA" as r ("ID_UNIDADE", "DT_CHECKIN", "DT_CHECKOUT", "QTDE_ADULTOS", "QTDE_CRIANCAS", "QTDE_BEBES", "QTDE_CRIANCAS_MAIORES",
                            "TP_STATUS", "TP_CANAL", "VL_HOSPEDAGEM", "VL_TAXA_LIMPEZA", "VL_SINAL", "VL_DESCONTO_AVISTA",
                            "DS_DETALHE_PRECOS", "DT_EXPIRA", "DS_CHAVE_IP")
  values (v_id_unidade, p_checkin, p_checkout, p_adultos, p_criancas, p_bebes, coalesce(p_criancas_maiores, 0),
          'PENDENTE', 'SITE', c.vl_hospedagem, c.vl_taxa_limpeza,
          round(a.vl_total_avista * v_percentual / 100, 2), a.vl_desconto,
          c.ds_detalhe, now() + make_interval(mins => v_minutos), p_chave_ip)
  returning r."CD_RESERVA", r."DT_EXPIRA", r."VL_TOTAL", r."VL_SINAL";
end;
$$;
revoke all on function criar_pre_reserva(text, date, date, int, int, int, int, text) from public, anon, authenticated;
grant execute on function criar_pre_reserva(text, date, date, int, int, int, int, text) to service_role;

-- consulta pública do site: o sinal já vem com o desconto e 4 colunas novas no fim (o site antigo ignora as que não conhece)
drop function if exists consultar_disponibilidade(date, date, int, int, int, int);
create or replace function consultar_disponibilidade(
  p_checkin   date,
  p_checkout  date,
  p_adultos   int,
  p_criancas  int default 0,
  p_bebes     int default 0,
  p_criancas_maiores int default 0
)
returns table (
  cd_unidade        text,
  nm_unidade        text,
  disponivel        boolean,
  motivo            text,
  qtde_noites       int,
  qtde_min_noites   int,
  vl_hospedagem     numeric(10,2),
  vl_taxa_limpeza   numeric(10,2),
  vl_total          numeric(10,2),
  vl_medio_noite    numeric(10,2),
  vl_sinal          numeric(10,2),
  ds_detalhe        jsonb,
  pc_avista         numeric(5,2),       -- % de desconto à vista da pousada
  vl_total_avista   numeric(10,2),      -- total pago em Pix ou dinheiro (igual ao total quando não há desconto à vista)
  vl_desconto_avista numeric(10,2),     -- quanto o total à vista é menor que o total normal
  tp_desconto       text                -- AVISTA, PERMANENCIA ou vazio: qual desconto está valendo
)
language sql
stable
security definer                       -- lê as tabelas sem expô-las ao visitante
set search_path = "SE", extensions, pg_temp
as $$
  select u."CD_UNIDADE", u."NM_UNIDADE", c.disponivel, c.motivo, c.qtde_noites, c.qtde_min_noites,
         case when c.disponivel then c.vl_hospedagem end,
         case when c.disponivel then c.vl_taxa_limpeza end,
         case when c.disponivel then c.vl_total end,
         case when c.disponivel and c.qtde_noites > 0 then round(c.vl_hospedagem / c.qtde_noites, 2) end,
         case when c.disponivel then round(av.vl_total_avista * p."VL_PERCENTUAL_SINAL" / 100, 2) end,
         case when c.disponivel then c.ds_detalhe end,
         case when c.disponivel then p."VL_PERCENTUAL_DESCONTO_AVISTA" end,
         case when c.disponivel then av.vl_total_avista end,
         case when c.disponivel then av.vl_desconto end,
         case when c.disponivel then av.tp_desconto end
  from "SIT_UNIDADE" u
  join "SIT_PROPRIEDADE" p on p."ID_PROPRIEDADE" = u."ID_PROPRIEDADE"
  cross join lateral calcular_estadia(u."ID_UNIDADE", p_checkin, p_checkout, p_adultos, p_criancas, p_bebes, p_criancas_maiores) c
  cross join lateral avista_calcular(p."VL_PERCENTUAL_DESCONTO_AVISTA", c.vl_total, c.ds_detalhe) av
  where u."SG_ATIVO"
  order by c.disponivel desc, c.vl_total, u."NO_ORDEM";
$$;
revoke all on function consultar_disponibilidade(date, date, int, int, int, int) from public, anon, authenticated;
grant execute on function consultar_disponibilidade(date, date, int, int, int, int) to anon, authenticated;

-- Inspect (só ADMIN): o percentual da pousada do chalé e a conta do simulador com o desconto à vista
create or replace function prc_desconto_avista(p_id_unidade bigint)
returns numeric language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
declare v numeric;
begin
  perform "SE".prc_exigir_admin();
  select p."VL_PERCENTUAL_DESCONTO_AVISTA" into v from "SIT_UNIDADE" u join "SIT_PROPRIEDADE" p on p."ID_PROPRIEDADE" = u."ID_PROPRIEDADE" where u."ID_UNIDADE" = p_id_unidade;
  if v is null then raise exception 'unidade_inexistente' using errcode = 'P0001'; end if;
  return v;
end;
$$;

create or replace function prc_salvar_desconto_avista(p_id_unidade bigint, p_pc numeric)
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_prop bigint;
begin
  perform "SE".prc_exigir_admin();
  select u."ID_PROPRIEDADE" into v_prop from "SIT_UNIDADE" u where u."ID_UNIDADE" = p_id_unidade;
  if v_prop is null then raise exception 'unidade_inexistente' using errcode = 'P0001'; end if;
  if p_pc is null or p_pc < 0 or p_pc > 50 then raise exception 'desconto_invalido' using errcode = 'P0001'; end if;
  update "SIT_PROPRIEDADE" set "VL_PERCENTUAL_DESCONTO_AVISTA" = round(p_pc, 2) where "ID_PROPRIEDADE" = v_prop;
end;
$$;

create or replace function prc_avista(p_id_unidade bigint, p_checkin date, p_checkout date, p_adultos int,
                                      p_criancas int default 0, p_bebes int default 0, p_criancas_maiores int default 0)
returns table (pc_avista numeric, vl_total numeric, vl_total_avista numeric, vl_desconto_avista numeric, tp_desconto text,
               vl_sinal numeric, vl_saldo_avista numeric, vl_saldo_cartao numeric)
language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
declare c record; a record; v_pc numeric; v_sinal_pc numeric; v_sinal numeric;
begin
  perform "SE".prc_exigir_admin();
  select p."VL_PERCENTUAL_DESCONTO_AVISTA", p."VL_PERCENTUAL_SINAL" into v_pc, v_sinal_pc
  from "SIT_UNIDADE" u join "SIT_PROPRIEDADE" p on p."ID_PROPRIEDADE" = u."ID_PROPRIEDADE" where u."ID_UNIDADE" = p_id_unidade;
  if v_pc is null then raise exception 'unidade_inexistente' using errcode = 'P0001'; end if;
  select * into c from "SE".calcular_estadia(p_id_unidade, p_checkin, p_checkout, p_adultos, p_criancas, p_bebes, p_criancas_maiores);
  select * into a from "SE".avista_calcular(v_pc, c.vl_total, c.ds_detalhe);
  v_sinal := round(a.vl_total_avista * v_sinal_pc / 100, 2);
  return query select v_pc, c.vl_total, a.vl_total_avista, a.vl_desconto, a.tp_desconto, v_sinal, a.vl_total_avista - v_sinal, c.vl_total - v_sinal;
end;
$$;
revoke all on function prc_desconto_avista(bigint) from public, anon, authenticated;
revoke all on function prc_salvar_desconto_avista(bigint, numeric) from public, anon, authenticated;
revoke all on function prc_avista(bigint, date, date, int, int, int, int) from public, anon, authenticated;
grant execute on function prc_desconto_avista(bigint) to authenticated;
grant execute on function prc_salvar_desconto_avista(bigint, numeric) to authenticated;
grant execute on function prc_avista(bigint, date, date, int, int, int, int) to authenticated;

commit;
