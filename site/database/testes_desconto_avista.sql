-- Testes do desconto à vista (banco de TESTE). Rodar depois de todas as migrações (veja testar-cadeia.sh).
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema teste_a;
grant usage on schema teste_a to public;
create function teste_a.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok  %', p_msg; end $$;
create function teste_a.erro(p_sql text, p_esperado text, p_msg text) returns void language plpgsql as $$
declare v_m text; v_s text; begin begin execute p_sql; exception when others then get stacked diagnostics v_m = message_text, v_s = returned_sqlstate;
  if v_m = p_esperado or v_s = p_esperado then raise notice 'ok  % (%)', p_msg, p_esperado; return; end if; raise exception 'FALHOU: % — veio % (%)', p_msg, v_m, v_s; end;
  raise exception 'FALHOU: % — deveria dar %', p_msg, p_esperado; end $$;
grant execute on all functions in schema teste_a to public;
\set dono 'reset role;'
\set como_anon  'reset role; set role anon;'
\set como_ana   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}'', false); reset role; set role authenticated;'
\set como_admin 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}'', false); reset role; set role authenticated;'
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'ana@exemplo.invalid'), ('00000000-0000-4000-8000-0000000000a3', 'admin@exemplo.invalid');
insert into "VST_USUARIO" ("ID_USUARIO", "NM_USUARIO", "CD_LOGIN", "CD_CPF", "TP_PERFIL", "SG_ATIVO") values
  ('00000000-0000-4000-8000-0000000000a1', 'Ana (teste)', 'ana.teste', '52998224725', 'ASSESSOR', true),
  ('00000000-0000-4000-8000-0000000000a3', 'Admin (teste)', 'admin.teste', null, 'ADMIN', true);
select "ID_UNIDADE" as ua from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante' \gset
select "ID_TARIFA" as tp from "SIT_TARIFA" where "ID_UNIDADE" = :ua and "NM_TARIFA" = 'Tarifa padrão' \gset

\echo '── Desconto à vista'
-- sem percentual configurado: tudo como antes
select teste_a.ok((select pc_avista = 0 and vl_total_avista = vl_total and vl_desconto_avista = 0 and tp_desconto is null and vl_sinal = round(vl_total * 0.5, 2)
                   from consultar_disponibilidade(date '2027-04-23', date '2027-04-26', 2)), 'sem percentual: total à vista = total e sinal = 50% (como antes)');
-- permissões
:como_ana
select teste_a.erro('select prc_salvar_desconto_avista(1, 10)', 'perfil_sem_permissao', 'assessor não define o desconto');
select teste_a.erro('select prc_desconto_avista(1)', 'perfil_sem_permissao', 'assessor não lê o desconto');
:como_anon
select teste_a.erro('select prc_salvar_desconto_avista(1, 10)', '42501', 'visitante não define o desconto');
select teste_a.erro($q$select * from avista_calcular(10, 100, '[]')$q$, '42501', 'visitante não chama a conta interna');
select teste_a.erro($q$update "SIT_PROPRIEDADE" set "VL_PERCENTUAL_DESCONTO_AVISTA" = 50$q$, '42501', 'visitante não grava o percentual direto na tabela');
:como_admin
select teste_a.erro(format('select prc_salvar_desconto_avista(%s, 51)', :ua), 'desconto_invalido', 'acima de 50% é recusado');
select teste_a.erro(format('select prc_salvar_desconto_avista(%s, -1)', :ua), 'desconto_invalido', 'negativo é recusado');
select teste_a.erro('select prc_salvar_desconto_avista(999999, 10)', 'unidade_inexistente', 'chalé inexistente');
select prc_salvar_desconto_avista(:ua, 10);
select teste_a.ok(prc_desconto_avista(:ua) = 10, 'admin define 10% e lê de volta');

-- 3 noites sex→seg, sem desconto por permanência: 5.100; à vista −10% = 4.590; sinal 50% = 2.295 (Pix já com desconto)
:como_admin
select teste_a.ok((select vl_total = 5100 and vl_total_avista = 4590 and vl_desconto_avista = 510 and tp_desconto = 'AVISTA' and vl_sinal = 2295 and vl_saldo_avista = 2295 and vl_saldo_cartao = 2805
                   from prc_avista(:ua, date '2027-04-23', date '2027-04-26', 2)), '10% à vista sobre R$ 5.100: total R$ 4.590, sinal R$ 2.295, saldo R$ 2.295 (cartão R$ 2.805)');
:como_anon
select teste_a.ok((select pc_avista = 10 and vl_total = 5100 and vl_total_avista = 4590 and vl_desconto_avista = 510 and vl_sinal = 2295
                   from consultar_disponibilidade(date '2027-04-23', date '2027-04-26', 2)), 'o site (anônimo) vê o total, o total à vista e o sinal já com desconto');
select teste_a.ok((select not exists (select 1 from consultar_disponibilidade(date '2027-04-23', date '2027-04-26', 2) where false)), 'consulta pública continua funcionando');
-- a taxa de limpeza entra no total (o desconto é sobre o total)
:dono
update "SIT_UNIDADE" set "VL_TAXA_LIMPEZA" = 100 where "ID_UNIDADE" = :ua;
select teste_a.ok((select vl_total = 5200 and vl_total_avista = 4680 and vl_desconto_avista = 520 from consultar_disponibilidade(date '2027-04-23', date '2027-04-26', 2)), 'com taxa de limpeza R$ 100: 10% sobre R$ 5.200 = R$ 4.680');
update "SIT_UNIDADE" set "VL_TAXA_LIMPEZA" = 0 where "ID_UNIDADE" = :ua;
-- não soma com a permanência: vale só o maior
:como_admin
select prc_salvar_descontos(:tp, '[{"qtde_noites":3,"pc_desconto":25},{"qtde_noites":4,"pc_desconto":50}]');
-- 3 noites: permanência 425 (total 4.675); à vista 10% de 5.100 = 510 > 425 → vale o à vista (4.590), sem somar
select teste_a.ok((select vl_total = 4675 and vl_total_avista = 4590 and vl_desconto_avista = 85 and tp_desconto = 'AVISTA' from prc_avista(:ua, date '2027-04-23', date '2027-04-26', 2)),
                  '3 noites: à vista 510 > permanência 425: vale só o à vista (R$ 4.590, não R$ 4.165)');
select prc_salvar_desconto_avista(:ua, 5);
select teste_a.ok((select vl_total = 4675 and vl_total_avista = 4675 and vl_desconto_avista = 0 and tp_desconto = 'PERMANENCIA' and vl_sinal = 2337.50 from prc_avista(:ua, date '2027-04-23', date '2027-04-26', 2)),
                  '5% à vista (255) < permanência (425): vale só a permanência, sem desconto extra');
select prc_salvar_desconto_avista(:ua, 10);
-- 4 noites qui→seg: permanência 850 (5.050); à vista 10% de 5.900 = 590 < 850 → permanência
select teste_a.ok((select vl_total = 5050 and vl_desconto_avista = 0 and tp_desconto = 'PERMANENCIA' from prc_avista(:ua, date '2027-04-22', date '2027-04-26', 2)), '4 noites: permanência 850 > à vista 590: vale a permanência');
-- pacote: o desconto à vista vale
select teste_a.ok((select vl_total = 5100 and vl_total_avista = 4590 and tp_desconto = 'AVISTA' from prc_avista(:ua, date '2027-12-24', date '2027-12-27', 2)), 'pacote de data especial: o desconto à vista vale (R$ 5.100 → R$ 4.590)');
:dono
delete from "SIT_TARIFA_DESCONTO";

-- reserva gravada: o sinal do Pix já com o desconto e o desconto do saldo guardado; o banco não deixa gravar inconsistente
select cd_reserva as r1, vl_sinal as sinal1 from criar_pre_reserva('casa-do-mirante', date '2027-05-07', date '2027-05-10', 2, 0, 0, 0, 'hash-av') \gset
select teste_a.ok((select "VL_SINAL" = 2295 and "VL_DESCONTO_AVISTA" = 510 and "VL_TOTAL" = 5100 and "VL_SALDO" = 2805 and "VL_SALDO" - "VL_DESCONTO_AVISTA" = 2295
                   from "SIT_RESERVA" where "CD_RESERVA" = :'r1'), 'pré-reserva grava sinal R$ 2.295, desconto à vista R$ 510 e saldo R$ 2.805 (R$ 2.295 em Pix ou dinheiro)');
select teste_a.ok(:'sinal1'::numeric = 2295, 'a função devolve o sinal com desconto (é o valor do Pix)');
select teste_a.erro($q$update "SIT_RESERVA" set "VL_DESCONTO_AVISTA" = 9999 where "CD_RESERVA" = 'SE-NAOEXISTE' or true$q$, '23514', 'desconto à vista maior que o saldo é recusado pelo banco');
-- sem percentual (0): reserva igual à de antes
update "SIT_PROPRIEDADE" set "VL_PERCENTUAL_DESCONTO_AVISTA" = 0;
select cd_reserva as r2 from criar_pre_reserva('casa-do-mirante', date '2027-06-04', date '2027-06-07', 2, 0, 0, 0, 'hash-av2') \gset
select teste_a.ok((select "VL_SINAL" = 2550 and "VL_DESCONTO_AVISTA" = 0 and "VL_SALDO" = 2550 from "SIT_RESERVA" where "CD_RESERVA" = :'r2'), 'percentual 0: sinal de 50% de R$ 5.100, como antes');
drop schema teste_a cascade;
\echo 'TODOS OS TESTES PASSARAM'
