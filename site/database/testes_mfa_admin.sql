-- Testes da verificação em duas etapas do ADMIN (banco de TESTE). Rodar depois de migracao_mfa_admin.sql.
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema teste_f;
grant usage on schema teste_f to public;
create function teste_f.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok  %', p_msg; end $$;
grant execute on all functions in schema teste_f to public;
\set dono 'reset role;'
\set admin_aal1 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated","aal":"aal1"}'', false); reset role; set role authenticated;'
\set admin_aal2 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated","aal":"aal2"}'', false); reset role; set role authenticated;'
\set ana_aal1   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","aal":"aal1"}'', false); reset role; set role authenticated;'
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-0000000000a1', 'ana@exemplo.invalid'), ('00000000-0000-4000-8000-0000000000a3', 'admin@exemplo.invalid');
insert into "VST_USUARIO" ("ID_USUARIO", "NM_USUARIO", "CD_LOGIN", "CD_CPF", "TP_PERFIL", "SG_ATIVO") values
  ('00000000-0000-4000-8000-0000000000a1', 'Ana (teste)', 'ana.teste', '52998224725', 'ASSESSOR', true),
  ('00000000-0000-4000-8000-0000000000a3', 'Admin (teste)', 'admin.teste', null, 'ADMIN', true);

\echo '── MFA do ADMIN'
:admin_aal1
select teste_f.ok(vst_perfil() is null, 'admin só com senha (aal1) não tem perfil');
select teste_f.ok(not prc_sou_admin(), 'admin aal1 não é admin');
:admin_aal2
select teste_f.ok(vst_perfil() = 'ADMIN', 'admin com segundo fator (aal2) é ADMIN');
select teste_f.ok(prc_sou_admin(), 'admin aal2 é admin');
:ana_aal1
select teste_f.ok(vst_perfil() = 'ASSESSOR', 'outros perfis seguem sem segundo fator');
:dono
drop schema teste_f cascade;
\echo 'TODOS OS TESTES PASSARAM'
