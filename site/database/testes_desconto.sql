-- Testes do desconto por permanência (banco de TESTE). Rodar depois de migracao_desconto_permanencia.sql.
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema teste_d;
grant usage on schema teste_d to public;
create function teste_d.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok  %', p_msg; end $$;
create function teste_d.erro(p_sql text, p_esperado text, p_msg text) returns void language plpgsql as $$
declare v_m text; v_s text; begin begin execute p_sql; exception when others then get stacked diagnostics v_m = message_text, v_s = returned_sqlstate;
  if v_m = p_esperado or v_s = p_esperado then raise notice 'ok  % (%)', p_msg, p_esperado; return; end if; raise exception 'FALHOU: % — veio % (%)', p_msg, v_m, v_s; end;
  raise exception 'FALHOU: % — deveria dar %', p_msg, p_esperado; end $$;
grant execute on all functions in schema teste_d to public;
\set dono 'reset role;'
\set como_ana   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}'', false); reset role; set role authenticated;'
\set como_admin 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}'', false); reset role; set role authenticated;'
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'ana@exemplo.invalid'), ('00000000-0000-4000-8000-0000000000a3', 'admin@exemplo.invalid');
insert into "VST_USUARIO" ("ID_USUARIO", "NM_USUARIO", "CD_LOGIN", "CD_CPF", "TP_PERFIL", "SG_ATIVO") values
  ('00000000-0000-4000-8000-0000000000a1', 'Ana (teste)', 'ana.teste', '52998224725', 'ASSESSOR', true),
  ('00000000-0000-4000-8000-0000000000a3', 'Admin (teste)', 'admin.teste', null, 'ADMIN', true);
select "ID_UNIDADE" as ua from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante' \gset

\echo '── Desconto por permanência'
-- fim de semana comum: sexta 2027-04-23 (1.700 sex/sáb/dom; domingo também fim de semana na tarifa padrão)
-- 2 noites sem regra: 1.700 + 1.700 (sex, sáb)
select teste_d.ok((select vl_hospedagem = 3400 from calcular_estadia(:ua, date '2027-04-23', date '2027-04-25', 2)), 'sem regra, nada muda (2 noites: R$ 3.400)');
select teste_d.ok((select vl_hospedagem = 5100 from calcular_estadia(:ua, date '2027-04-23', date '2027-04-26', 2)), 'sem regra, 3 noites sex a dom: R$ 5.100');
:como_admin
select teste_d.ok(prc_salvar_descontos(:ua, '[{"qtde_noites":3,"pc_desconto":25},{"qtde_noites":4,"pc_desconto":50}]') = 2, 'admin grava as duas regras');
select teste_d.ok((select count(*) = 2 and min(pc_desconto) = 25 from prc_descontos(:ua)), 'admin lê as regras');
:dono
select teste_d.ok((select vl_hospedagem = 3400 and not (ds_detalhe -> 1 ? 'vl_desconto') from calcular_estadia(:ua, date '2027-04-23', date '2027-04-25', 2)), '2 noites: sem desconto (abaixo da primeira regra)');
select teste_d.ok((select vl_hospedagem = 4675 and (ds_detalhe -> 2 ->> 'vl_desconto')::numeric = 425 and (ds_detalhe -> 2 ->> 'vl_noite')::numeric = 1275 and (ds_detalhe -> 0 ->> 'vl_noite')::numeric = 1700
                  from calcular_estadia(:ua, date '2027-04-23', date '2027-04-26', 2)), '3 noites: 25% só na última (R$ 5.100 − 425 = R$ 4.675)');
select teste_d.ok((select vl_hospedagem = 5050 and (ds_detalhe -> 3 ->> 'vl_desconto')::numeric = 850 and (ds_detalhe -> 0 ->> 'vl_noite')::numeric = 800
                  from calcular_estadia(:ua, date '2027-04-22', date '2027-04-26', 2)), '4 noites (qui a dom): 50% só na última (R$ 5.900 − 850 = R$ 5.050)');
select teste_d.ok((select vl_hospedagem = 5850 from calcular_estadia(:ua, date '2027-04-21', date '2027-04-26', 2)), '5 noites vale a regra de 4 ou mais (R$ 6.700 − 850 = R$ 5.850), sem somar a de 3');
select teste_d.ok((select vl_total = vl_hospedagem + vl_taxa_limpeza and disponivel from calcular_estadia(:ua, date '2027-04-23', date '2027-04-26', 2)), 'o total fecha com a taxa de limpeza');
-- criança: o desconto é na noite inteira (inclui o extra da criança)
select teste_d.ok((select (ds_detalhe -> 2 ->> 'vl_desconto')::numeric = round(((ds_detalhe -> 2 ->> 'vl_noite')::numeric + (ds_detalhe -> 2 ->> 'vl_desconto')::numeric) * 0.25, 2)
                   from calcular_estadia(:ua, date '2027-04-23', date '2027-04-26', 2, 1)), 'com criança, o desconto incide na noite inteira da última');
-- 1 noite por dia (calendário do site): nunca desconta
select teste_d.ok((select bool_and(vl_noite = 1700) from consultar_precos(date '2027-04-23', date '2027-04-24', 2)), 'calendário do site (noite avulsa) não tem desconto');
-- é uma regra do chalé, sem datas: vale o ano todo (outro ano, outra tarifa) — sexta a segunda em abril de 2028
select teste_d.ok((select (ds_detalhe -> 2 ->> 'pc_desconto')::numeric = 25 from calcular_estadia(:ua, date '2028-04-21', date '2028-04-24', 2)), 'vale o ano todo: 3 diárias em 2028 também têm 25% na última');
select teste_d.ok((select (ds_detalhe -> 2 ->> 'pc_desconto')::numeric = 25 from calcular_estadia(:ua, date '2027-10-15', date '2027-10-18', 2)), 'vale em qualquer época do ano (outubro de 2027)');
-- ajuste do dia com valor fixo na última noite: sem desconto
:como_admin
select prc_salvar_ajustes(:ua, array[date '2027-04-25'], 1500, null, false, false, false, null);
:dono
select teste_d.ok((select vl_hospedagem = 1700 + 1700 + 1500 from calcular_estadia(:ua, date '2027-04-23', date '2027-04-26', 2)), 'última noite com valor fixado no ajuste do dia: sem desconto');
:como_admin
select prc_remover_ajustes(:ua, array[date '2027-04-25']);
:dono
-- pacote: nunca desconta (Natal 2027, 3 noites)
select teste_d.ok((select vl_hospedagem = 5100 from calcular_estadia(:ua, date '2027-12-24', date '2027-12-27', 2)), 'pacote de data especial: preço do pacote, sem desconto');
-- validações e permissão
:como_admin
select teste_d.erro($q$select prc_salvar_descontos(1, '[{"qtde_noites":3,"pc_desconto":0}]')$q$, 'desconto_invalido', '0% é recusado');
select teste_d.erro(format($q$select prc_salvar_descontos(%s, '[{"qtde_noites":3,"pc_desconto":101}]')$q$, :ua), 'desconto_invalido', 'acima de 100% é recusado');
select teste_d.erro(format($q$select prc_salvar_descontos(%s, '[{"qtde_noites":1,"pc_desconto":10}]')$q$, :ua), 'desconto_invalido', 'a partir de 1 noite é recusado (mínimo 2)');
select teste_d.erro(format($q$select prc_salvar_descontos(%s, '[{"qtde_noites":3,"pc_desconto":10},{"qtde_noites":3,"pc_desconto":20}]')$q$, :ua), 'desconto_invalido', 'duas regras para as mesmas noites são recusadas');
select teste_d.erro($q$select prc_salvar_descontos(999999, '[]')$q$, 'unidade_inexistente', 'chalé inexistente');
select teste_d.ok((select count(*) = 2 from prc_descontos(:ua)), 'regra inválida não apaga as boas (a troca é atômica)');
:como_ana
select teste_d.erro(format($q$select prc_salvar_descontos(%s, '[]')$q$, :ua), 'perfil_sem_permissao', 'assessor não altera descontos');
select teste_d.erro($q$select count(*) from "SIT_DESCONTO_PROGRESSIVO"$q$, '42501', 'ninguém lê a tabela direto');
reset role; set role anon;
select teste_d.erro(format($q$select prc_salvar_descontos(%s, '[]')$q$, :ua), '42501', 'visitante não altera descontos');
:dono
select teste_d.ok((select count(*) >= 1 from "SIT_AUDITORIA" where "NM_TABELA" = 'SIT_DESCONTO_PROGRESSIVO'), 'mudanças ficam na auditoria do site');
select teste_d.ok((select count(*) >= 1 from "VST_AUDITORIA" where "NM_TABELA" = 'SIT_DESCONTO_PROGRESSIVO'), 'e na auditoria do Inspect, com o autor');
:como_admin
select teste_d.ok(prc_salvar_descontos(:ua, '[]') = 0, 'lista vazia remove todas as regras');
:dono
select teste_d.ok((select vl_hospedagem = 5100 from calcular_estadia(:ua, date '2027-04-23', date '2027-04-26', 2)), 'sem regras, volta ao preço cheio');
drop schema teste_d cascade;
\echo 'TODOS OS TESTES PASSARAM'
