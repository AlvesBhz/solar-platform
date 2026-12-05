-- ════════════════════════════════════════════════════════════════════
--  Anti-"sequestro de datas" — auditoria de segurança de 05/12/2026
--  Problema: quem varia e-mail/CPF a cada pedido consegue segurar as mesmas datas sem pagar,
--  renovando a pré-reserva a cada 30 minutos (o bloqueio por hóspede não pega, e uma pré-reserva
--  sem cadastro nem aparecia na checagem, que dependia do hóspede).
--  Correção: a pré-reserva guarda o hash do IP de quem pediu (o mesmo da SIT_TENTATIVA; nunca o IP),
--  e um IP só segura UMA pré-reserva sem sinal por vez, conferido também dentro de criar_pre_reserva
--  (sob a trava do chalé, sem corrida entre pedidos simultâneos).
--  Compatível: p_chave_ip é opcional; a Edge Function antiga continua funcionando (sem a checagem)
--  até a nova ser publicada. Idempotente e transacional.
-- ════════════════════════════════════════════════════════════════════
begin;
set local search_path = "SE", extensions, pg_temp;

alter table "SIT_RESERVA" add column if not exists "DS_CHAVE_IP" text;   -- sha-256 do IP de quem pediu (LGPD: só o hash)
create index if not exists "IX_SIT_RESERVA_CHAVE_IP_PENDENTE" on "SIT_RESERVA" ("DS_CHAVE_IP", "DT_EXPIRA") where "TP_STATUS" = 'PENDENTE';

-- hóspede (e-mail, CPF ou passaporte) OU IP com pré-reserva aguardando o sinal; vale também sem cadastro
drop function if exists pre_reserva_em_aberto(text, text, text);
create or replace function pre_reserva_em_aberto(p_email text, p_cpf text default null, p_passaporte text default null, p_chave_ip text default null)
returns boolean language sql stable security definer set search_path = "SE", extensions, pg_temp as $$
  select exists (select 1 from "SIT_RESERVA" r left join "SIT_HOSPEDE" h using ("ID_HOSPEDE")
                 where r."TP_STATUS" = 'PENDENTE' and r."DT_EXPIRA" > now()
                   and (lower(h."DS_EMAIL") = lower(p_email)
                        or (p_cpf is not null and h."CD_CPF" = p_cpf)
                        or (p_passaporte is not null and h."CD_PASSAPORTE" = p_passaporte)
                        or (p_chave_ip is not null and r."DS_CHAVE_IP" = p_chave_ip)))
$$;
revoke all on function pre_reserva_em_aberto(text, text, text, text) from public, anon, authenticated;
grant execute on function pre_reserva_em_aberto(text, text, text, text) to service_role;

drop function if exists criar_pre_reserva(text, date, date, int, int, int, int);
create or replace function criar_pre_reserva(
  p_cd_unidade text, p_checkin date, p_checkout date, p_adultos int,
  p_criancas int default 0, p_bebes int default 0, p_criancas_maiores int default 0, p_chave_ip text default null)
returns table (cd_reserva text, dt_expira timestamptz, vl_total numeric(10,2), vl_sinal numeric(10,2))
language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare
  v_id_unidade bigint;
  v_minutos    int;
  v_percentual numeric;
  c record;
begin
  -- trava a unidade: pedidos simultâneos para o mesmo chalé entram em fila,
  -- o que também protege os bloqueios (que não estão na restrição EXCLUDE)
  select u."ID_UNIDADE", p."QTDE_MINUTOS_PRE_RESERVA", p."VL_PERCENTUAL_SINAL"
    into v_id_unidade, v_minutos, v_percentual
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

  return query
  insert into "SIT_RESERVA" as r ("ID_UNIDADE", "DT_CHECKIN", "DT_CHECKOUT", "QTDE_ADULTOS", "QTDE_CRIANCAS", "QTDE_BEBES", "QTDE_CRIANCAS_MAIORES",
                            "TP_STATUS", "TP_CANAL", "VL_HOSPEDAGEM", "VL_TAXA_LIMPEZA", "VL_SINAL",
                            "DS_DETALHE_PRECOS", "DT_EXPIRA", "DS_CHAVE_IP")
  values (v_id_unidade, p_checkin, p_checkout, p_adultos, p_criancas, p_bebes, coalesce(p_criancas_maiores, 0),
          'PENDENTE', 'SITE', c.vl_hospedagem, c.vl_taxa_limpeza,
          round(c.vl_total * v_percentual / 100, 2),
          c.ds_detalhe, now() + make_interval(mins => v_minutos), p_chave_ip)
  returning r."CD_RESERVA", r."DT_EXPIRA", r."VL_TOTAL", r."VL_SINAL";
end;
$$;
revoke all on function criar_pre_reserva(text, date, date, int, int, int, int, text) from public, anon, authenticated;
grant execute on function criar_pre_reserva(text, date, date, int, int, int, int, text) to service_role;

commit;
