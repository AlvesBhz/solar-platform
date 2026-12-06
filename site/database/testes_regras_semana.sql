-- Testes das regras de dias de semana e da ordem de preço (banco de TESTE). Rodar depois de migracao_regras_semana.sql.
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema teste_s;
grant usage on schema teste_s to public;
create function teste_s.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok  %', p_msg; end $$;
create function teste_s.erro(p_sql text, p_esperado text, p_msg text) returns void language plpgsql as $$
declare v_m text; v_s text; begin begin execute p_sql; exception when others then get stacked diagnostics v_m = message_text, v_s = returned_sqlstate;
  if v_m = p_esperado or v_s = p_esperado then raise notice 'ok  % (%)', p_msg, p_esperado; return; end if; raise exception 'FALHOU: % — veio % (%)', p_msg, v_m, v_s; end;
  raise exception 'FALHOU: % — deveria dar %', p_msg, p_esperado; end $$;
grant execute on all functions in schema teste_s to public;
\set dono 'reset role;'
\set como_ana   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}'', false); reset role; set role authenticated;'
\set como_admin 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}'', false); reset role; set role authenticated;'
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'ana@exemplo.invalid'), ('00000000-0000-4000-8000-0000000000a3', 'admin@exemplo.invalid');
insert into "VST_USUARIO" ("ID_USUARIO", "NM_USUARIO", "CD_LOGIN", "CD_CPF", "TP_PERFIL", "SG_ATIVO") values
  ('00000000-0000-4000-8000-0000000000a1', 'Ana (teste)', 'ana.teste', '52998224725', 'ASSESSOR', true),
  ('00000000-0000-4000-8000-0000000000a3', 'Admin (teste)', 'admin.teste', null, 'ADMIN', true);
select "ID_UNIDADE" as ua from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante' \gset

\echo '── Dias de semana (1 diária com acréscimo) e desconto progressivo só em fim de semana'
-- 2027-04-19 é segunda; 23 sexta (sex/sáb/dom são noites de fim de semana na tarifa padrão)
-- regra desligada (padrão): nada muda
select teste_s.ok((select disponivel and qtde_noites = 2 from calcular_estadia(:ua, date '2027-04-19', date '2027-04-21', 2)), 'regra desligada: 2 noites de semana são vendidas');
:como_ana
select teste_s.erro(format('select prc_salvar_semana(%s, true, 30, ''{1,2,3,4}'')', :ua), 'perfil_sem_permissao', 'assessor não altera a regra de semana');
:como_admin
select prc_salvar_semana(:ua, true, 30, '{1,2,3,4}');
select teste_s.ok((select so_uma_diaria and pc_acrescimo = 30 from prc_semana(:ua)), 'admin grava e lê a regra (1 diária, 30%)');
select teste_s.erro(format('select prc_salvar_semana(%s, true, 101, ''{1,2,3,4}'')', :ua), 'semana_invalida', 'acréscimo acima de 100% é recusado');
:dono
-- 1 noite de semana: +30% sobre o valor da noite
select teste_s.ok((select disponivel and (ds_detalhe -> 0 ->> 'vl_acrescimo')::numeric = round((ds_detalhe -> 0 ->> 'vl_base')::numeric * 0.30, 2)
                          and (ds_detalhe -> 0 ->> 'vl_noite')::numeric = (ds_detalhe -> 0 ->> 'vl_base')::numeric + (ds_detalhe -> 0 ->> 'vl_acrescimo')::numeric
                          and vl_hospedagem = (ds_detalhe -> 0 ->> 'vl_noite')::numeric
                   from calcular_estadia(:ua, date '2027-04-20', date '2027-04-21', 2)), '1 noite de terça: acréscimo de 30% sobre a noite');
select teste_s.ok((select disponivel and not (ds_detalhe -> 0 ? 'vl_acrescimo') and not (ds_detalhe -> 1 ? 'vl_acrescimo')
                          and vl_hospedagem = 2 * (select (d.ds_detalhe -> 0 ->> 'vl_base')::numeric from calcular_estadia(:ua, date '2027-04-20', date '2027-04-21', 2) d)
                   from calcular_estadia(:ua, date '2027-04-19', date '2027-04-21', 2)), '2 noites só de semana: vendem pelo valor normal, sem acréscimo (política de 2 diárias)');
select teste_s.ok((select disponivel and not (ds_detalhe -> 0 ? 'vl_acrescimo') from calcular_estadia(:ua, date '2027-04-19', date '2027-04-22', 2)), '3 noites só de semana: valor normal, sem acréscimo');
select teste_s.ok((select vl_noite = (select (d.ds_detalhe -> 0 ->> 'vl_base')::numeric from calcular_estadia(:ua, date '2027-04-20', date '2027-04-21', 2) d) and livre
                   from consultar_precos(date '2027-04-20', date '2027-04-21', 2)), 'calendário mostra o valor normal da noite de semana (sem os 30%)');
-- noite de fim de semana: sem acréscimo
select teste_s.ok((select not (ds_detalhe -> 0 ? 'vl_acrescimo') and (ds_detalhe -> 0 ->> 'vl_noite')::numeric = 1700 from calcular_estadia(:ua, date '2027-04-23', date '2027-04-24', 2)), '1 noite de sexta: preço normal, sem acréscimo (o mínimo de noites do fim de semana continua valendo)');
-- estadia que inclui fim de semana: livre, sem acréscimo
select teste_s.ok((select disponivel and not (ds_detalhe -> 0 ? 'vl_acrescimo') from calcular_estadia(:ua, date '2027-04-22', date '2027-04-24', 2)), 'qui a sáb (inclui fim de semana): vende sem acréscimo');
-- ajuste do dia (data especial) manda: mínimo próprio ou valor fixado não vira 1 diária
insert into "SIT_AJUSTE_DIARIO" ("ID_UNIDADE", "DT_REF", "QTDE_MIN_NOITES") values (:ua, date '2027-04-20', 3);
insert into "SIT_AJUSTE_DIARIO" ("ID_UNIDADE", "DT_REF", "VL_NOITE", "QTDE_MIN_NOITES") values (:ua, date '2027-04-27', 1750, 3);
select teste_s.ok((select not disponivel and motivo = 'min_noites' from calcular_estadia(:ua, date '2027-04-20', date '2027-04-21', 2)), 'ajuste com mínimo de 3: 1 diária de semana é recusada');
select teste_s.ok((select not disponivel and motivo = 'min_noites' from calcular_estadia(:ua, date '2027-04-27', date '2027-04-28', 2)), 'ajuste com valor fixado (Réveillon): 1 diária de semana é recusada');
delete from "SIT_AJUSTE_DIARIO" where "ID_UNIDADE" = :ua and "DT_REF" in (date '2027-04-20', date '2027-04-27');
-- desconto progressivo: só se a última noite é de fim de semana
:como_admin
select prc_salvar_descontos(:ua, '[{"qtde_noites":3,"pc_desconto":25},{"qtde_noites":4,"pc_desconto":50}]');
:dono
select teste_s.ok((select (ds_detalhe -> 2 ->> 'pc_desconto')::numeric = 25 from calcular_estadia(:ua, date '2027-04-21', date '2027-04-24', 2)), 'qua a sex (última noite sexta): 25% na última');
select teste_s.ok((select disponivel and not (ds_detalhe -> 3 ? 'vl_desconto') from calcular_estadia(:ua, date '2027-04-23', date '2027-04-27', 2)), 'sex a seg (última noite segunda): sem desconto progressivo');
:como_admin
select prc_salvar_semana(:ua, false, 30, '{1,2,3,4}');
:dono
select teste_s.ok((select disponivel and not (ds_detalhe -> 3 ? 'vl_desconto') from calcular_estadia(:ua, date '2027-04-23', date '2027-04-27', 2)), 'com a regra de semana desligada, o desconto também não vale em noite de semana');
select teste_s.ok((select disponivel and qtde_noites = 2 from calcular_estadia(:ua, date '2027-04-19', date '2027-04-21', 2)), 'regra desligada de novo: 2 noites de semana voltam a ser vendidas');
-- pacote vem primeiro: um pacote só de noites de semana (terça a sexta, 21/12/2027) é vendido pelo preço dele, mesmo com a regra ligada
insert into "SIT_PACOTE" ("ID_UNIDADE", "NM_PACOTE", "DT_CHECKIN", "QTDE_NOITES", "VL_TOTAL") values (:ua, 'Pacote de semana (teste)', date '2027-12-21', 3, 2100);
:como_admin
select prc_salvar_semana(:ua, true, 30, '{1,2,3,4}');
:dono
select teste_s.ok((select disponivel and vl_hospedagem = 2100 from calcular_estadia(:ua, date '2027-12-21', date '2027-12-24', 2)), 'pacote tem prioridade: 3 noites de semana R$ 2.100, sem bloqueio nem acréscimo');
select teste_s.ok((select disponivel and not (ds_detalhe -> 0 ? 'vl_acrescimo') from calcular_estadia(:ua, date '2027-12-21', date '2027-12-23', 2)), 'fora do pacote (2 noites de semana): valor normal, sem acréscimo');
:como_admin
select prc_salvar_semana(:ua, true, 30, '{1,2,3,4,7}');
:dono
select teste_s.ok((select disponivel and not (ds_detalhe -> 0 ? 'vl_acrescimo') from calcular_estadia(:ua, date '2027-04-18', date '2027-04-20', 2))
                  and (select (ds_detalhe -> 0 ->> 'vl_acrescimo')::numeric > 0 from calcular_estadia(:ua, date '2027-04-18', date '2027-04-19', 2)),
                  'dias escolhidos: domingo e segunda viram dias de semana (2 noites valor normal; 1 noite com acréscimo)');
select teste_s.ok((select disponivel and qtde_noites = 2 from calcular_estadia(:ua, date '2027-04-22', date '2027-04-24', 2)), 'quinta e sexta: sexta não está entre os dias escolhidos, vale a venda normal');
select teste_s.ok((select dias = '{1,2,3,4,7}'::smallint[] from prc_semana(:ua)) is not false, 'lê de volta os dias escolhidos') ;
:como_admin
select teste_s.erro(format('select prc_salvar_semana(%s, true, 30, ''{8}'')', :ua), 'semana_invalida', 'dia fora de 1 a 7 é recusado');
:como_admin
select prc_salvar_semana(:ua, false, 0, '{1,2,3,4}');
:como_admin
select prc_salvar_descontos(:ua, '[]');
:dono
drop schema teste_s cascade;
\echo 'TODOS OS TESTES PASSARAM'
