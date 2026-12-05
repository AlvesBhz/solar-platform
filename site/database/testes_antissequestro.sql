-- Testes do anti-"sequestro de datas" (banco de TESTE). Rodar depois de migracao_antissequestro.sql.
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema teste_as;
create function teste_as.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok  %', p_msg; end $$;
create function teste_as.erro(p_sql text, p_esperado text, p_msg text) returns void language plpgsql as $$
declare v_m text; begin begin execute p_sql; exception when others then get stacked diagnostics v_m = message_text;
  if v_m = p_esperado then raise notice 'ok  % (%)', p_msg, p_esperado; return; end if; raise exception 'FALHOU: % — veio %', p_msg, v_m; end;
  raise exception 'FALHOU: % — deveria dar %', p_msg, p_esperado; end $$;

\echo '── Anti-sequestro de datas'
select teste_as.ok(not has_function_privilege('anon', '"SE".criar_pre_reserva(text,date,date,int,int,int,int,text)', 'execute')
               and not has_function_privilege('authenticated', '"SE".pre_reserva_em_aberto(text,text,text,text)', 'execute'), 'funções continuam só para a função do site (service_role)');
select teste_as.ok(to_regprocedure('"SE".criar_pre_reserva(text,date,date,int,int,int,int)') is null
               and to_regprocedure('"SE".pre_reserva_em_aberto(text,text,text)') is null, 'assinaturas antigas removidas (sem chamada ambígua)');
-- 1º pedido do IP A: segura as datas, guarda só o hash
select cd_reserva as r1 from criar_pre_reserva('casa-do-mirante', current_date + 400, current_date + 403, 2, 0, 0, 0, 'hash-ip-A') \gset
select teste_as.ok((select "DS_CHAVE_IP" = 'hash-ip-A' from "SIT_RESERVA" where "CD_RESERVA" = :'r1'), 'pré-reserva guarda o hash do IP');
-- sem cadastro do hóspede (confirmar_reserva não rodou): a checagem pelo IP pega assim mesmo
select teste_as.ok(pre_reserva_em_aberto('outro@exemplo.com', '86288366757', null, 'hash-ip-A'), 'mesmo IP com outro e-mail e CPF: tem pré-reserva em aberto');
select teste_as.ok(not pre_reserva_em_aberto('outro@exemplo.com', '86288366757', null, 'hash-ip-B'), 'outro IP e outro hóspede: livre');
select teste_as.erro($q$select * from criar_pre_reserva('casa-do-mirante', current_date + 410, current_date + 413, 2, 0, 0, 0, 'hash-ip-A')$q$, 'pendente_em_aberto',
                     'mesmo IP não segura outras datas enquanto a primeira não vence (conferido dentro da função)');
select teste_as.ok((select count(*) = 1 from criar_pre_reserva('casa-do-mirante', current_date + 410, current_date + 413, 2, 0, 0, 0, 'hash-ip-B')), 'outro IP reserva normalmente');
-- vencida não segura mais
update "SIT_RESERVA" set "DT_EXPIRA" = now() - interval '1 minute' where "CD_RESERVA" = :'r1';
select teste_as.ok(not pre_reserva_em_aberto('x@exemplo.com', null, null, 'hash-ip-A'), 'pré-reserva vencida libera o IP');
select teste_as.ok((select count(*) = 1 from criar_pre_reserva('casa-do-mirante', current_date + 420, current_date + 423, 2, 0, 0, 0, 'hash-ip-A')), 'IP liberado volta a reservar');
-- compatível: sem p_chave_ip (função antiga) segue funcionando, sem checagem por IP
select teste_as.ok((select count(*) = 1 from criar_pre_reserva('casa-do-mirante', current_date + 430, current_date + 433, 2)), 'chamada sem o hash (código antigo) continua funcionando');
select teste_as.ok((select count(*) = 1 from criar_pre_reserva('casa-do-mirante', current_date + 440, current_date + 443, 2)), 'sem o hash não há trava por IP (comportamento de antes)');
drop schema teste_as cascade;
\echo 'TODOS OS TESTES PASSARAM'
