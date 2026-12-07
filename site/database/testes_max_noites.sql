-- Testes do máximo de noites editável (banco de TESTE). Rodar depois de migracao_regras_semana.sql.
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema teste_m;
grant usage on schema teste_m to public;
create function teste_m.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok  %', p_msg; end $$;
create function teste_m.erro(p_sql text, p_esperado text, p_msg text) returns void language plpgsql as $$
declare v_m text; v_s text; begin begin execute p_sql; exception when others then get stacked diagnostics v_m = message_text, v_s = returned_sqlstate;
  if v_m = p_esperado or v_s = p_esperado then raise notice 'ok  % (%)', p_msg, p_esperado; return; end if; raise exception 'FALHOU: % — veio % (%)', p_msg, v_m, v_s; end;
  raise exception 'FALHOU: % — deveria dar %', p_msg, p_esperado; end $$;
grant execute on all functions in schema teste_m to public;
\set dono 'reset role;'
\set como_ana   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}'', false); reset role; set role authenticated;'
\set como_admin 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}'', false); reset role; set role authenticated;'
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'ana@exemplo.invalid'), ('00000000-0000-4000-8000-0000000000a3', 'admin@exemplo.invalid');
insert into "VST_USUARIO" ("ID_USUARIO", "NM_USUARIO", "CD_LOGIN", "CD_CPF", "TP_PERFIL", "SG_ATIVO") values
  ('00000000-0000-4000-8000-0000000000a1', 'Ana (teste)', 'ana.teste', '52998224725', 'ASSESSOR', true),
  ('00000000-0000-4000-8000-0000000000a3', 'Admin (teste)', 'admin.teste', null, 'ADMIN', true);
select "ID_UNIDADE" as ua from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante' \gset


\echo '── Máximo de noites editável (prc_salvar_max_noites)'
:como_ana
select teste_m.erro(format('select prc_salvar_max_noites(%s, 14)', :ua), 'perfil_sem_permissao', 'assessor não altera o máximo de noites');
:como_admin
select prc_salvar_max_noites(:ua, 14);
:dono
select teste_m.ok((select "QTDE_MAX_NOITES" = 14 from "SIT_PROPRIEDADE" limit 1), 'admin grava o máximo de noites');
select teste_m.ok((select disponivel or motivo is distinct from 'estadia_longa' from calcular_estadia(:ua, date '2027-04-06', date '2027-04-18', 2)), '12 noites passam a valer com máximo 14');
select teste_m.ok((select not disponivel and motivo = 'estadia_longa' from calcular_estadia(:ua, date '2027-04-06', date '2027-04-21', 2)), '15 noites: estadia_longa');
:como_admin
select teste_m.erro(format('select prc_salvar_max_noites(%s, 0)', :ua), 'max_noites_invalido', 'zero noites é recusado');
select teste_m.erro(format('select prc_salvar_max_noites(%s, 61)', :ua), 'max_noites_invalido', 'acima de 60 noites é recusado');
select prc_salvar_max_noites(:ua, 7);
:dono
drop schema teste_m cascade;
\echo 'TODOS OS TESTES PASSARAM'
