-- Testes de Booking/Airbnb por calendário e do fechamento de datas (banco de TESTE). Rodar depois de todas as migrações (testar-cadeia.sh).
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema teste_c;
grant usage on schema teste_c to public;
create function teste_c.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok  %', p_msg; end $$;
create function teste_c.erro(p_sql text, p_esperado text, p_msg text) returns void language plpgsql as $$
declare v_m text; v_s text; begin begin execute p_sql; exception when others then get stacked diagnostics v_m = message_text, v_s = returned_sqlstate;
  if v_m = p_esperado or v_s = p_esperado then raise notice 'ok  % (%)', p_msg, p_esperado; return; end if; raise exception 'FALHOU: % — veio % (%)', p_msg, v_m, v_s; end;
  raise exception 'FALHOU: % — deveria dar %', p_msg, p_esperado; end $$;
-- a conta de estadia é interna do banco (ninguém do app a chama); o teste a consulta pelo dono
create function teste_c.est(p_ini date, p_fim date) returns table (disponivel boolean, motivo text) language sql security definer set search_path = "SE", extensions, pg_temp as $$
  select c.disponivel, c.motivo from calcular_estadia((select "ID_UNIDADE" from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante'), p_ini, p_fim, 2) c $$;
grant execute on all functions in schema teste_c to public;
\set dono 'reset role;'
\set servico 'reset role; set role service_role;'
\set como_anon  'reset role; set role anon;'
\set como_ana   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}'', false); reset role; set role authenticated;'
\set como_admin 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}'', false); reset role; set role authenticated;'
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000a1', 'ana@exemplo.invalid'), ('00000000-0000-4000-8000-0000000000a3', 'admin@exemplo.invalid');
insert into "VST_USUARIO" ("ID_USUARIO", "NM_USUARIO", "CD_LOGIN", "CD_CPF", "TP_PERFIL", "SG_ATIVO") values
  ('00000000-0000-4000-8000-0000000000a1', 'Ana (teste)', 'ana.teste', '52998224725', 'ASSESSOR', true),
  ('00000000-0000-4000-8000-0000000000a3', 'Admin (teste)', 'admin.teste', null, 'ADMIN', true);
select "ID_UNIDADE" as ua from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante' \gset
select (now() at time zone 'America/Sao_Paulo')::date as hoje \gset
-- datas fixas, longe de feriado (o mínimo de noites de um feriado vem antes da checagem de ocupação)
select date '2028-08-01' as b \gset

\echo '── Calendários (Booking e Airbnb) e fechamento de datas'
-- quem pode
:como_ana
select teste_c.erro(format($q$select * from prc_calendarios(%s)$q$, :ua), 'perfil_sem_permissao', 'assessor não vê os calendários');
select teste_c.erro(format($q$select prc_fechar_datas(%s, current_date + 5, current_date + 7, 'OUTRO')$q$, :ua), 'perfil_sem_permissao', 'assessor não fecha datas');
select teste_c.ok(not prc_sou_admin(), 'prc_sou_admin: assessor não é admin');
:como_anon
select teste_c.erro('select * from cal_exportar(''x'')', '42501', 'visitante não chama a exportação direto');
select teste_c.erro('select * from cal_gravar_eventos(1, ''[]'')', '42501', 'visitante não grava eventos');
select teste_c.erro('select * from cal_listar_a_sincronizar()', '42501', 'visitante não lista os links');
select teste_c.erro('select count(*) from "SIT_CALENDARIO_EXTERNO"', '42501', 'ninguém lê a tabela de links direto');
:como_admin
select teste_c.ok(prc_sou_admin(), 'prc_sou_admin: admin é admin');
-- links: só https dos domínios do Booking e do Airbnb
select teste_c.erro(format($q$select prc_salvar_calendario(%s, 'BOOKING', 'http://ical.booking.com/v1/export?t=abc', true)$q$, :ua), 'link_invalido', 'http (sem https) é recusado');
select teste_c.erro(format($q$select prc_salvar_calendario(%s, 'BOOKING', 'https://evil.example.com/x.ics', true)$q$, :ua), 'link_invalido', 'domínio fora do Booking/Airbnb é recusado');
select teste_c.erro(format($q$select prc_salvar_calendario(%s, 'BOOKING', 'https://ical.booking.com.evil.com/x', true)$q$, :ua), 'link_invalido', 'domínio parecido (booking.com.evil.com) é recusado');
select teste_c.erro(format($q$select prc_salvar_calendario(%s, 'BOOKING', 'https://usuario@ical.booking.com/x', true)$q$, :ua), 'link_invalido', 'link com usuário@ é recusado');
select teste_c.erro(format($q$select prc_salvar_calendario(%s, 'BOOKING', 'https://localhost/x', true)$q$, :ua), 'link_invalido', 'localhost é recusado');
select teste_c.erro(format($q$select prc_salvar_calendario(%s, 'OUTRO', 'https://ical.booking.com/x', true)$q$, :ua), 'canal_invalido', 'canal fora de Booking/Airbnb é recusado');
select prc_salvar_calendario(:ua, 'BOOKING', 'https://ical.booking.com/v1/export?t=SEGREDO-BOOKING', true) as cb \gset
select prc_salvar_calendario(:ua, 'AIRBNB', 'https://www.airbnb.com.br/calendar/ical/123.ics?s=SEGREDO-AIRBNB', true) as ca \gset
select teste_c.ok((select count(*) = 2 from prc_calendarios(:ua)), 'os dois canais ficam cadastrados');
select teste_c.ok((select bool_and(length(cd_token_exportacao) = 64 and cd_token_exportacao ~ '^[0-9a-f]+$') and count(distinct cd_token_exportacao) = 2 from prc_calendarios(:ua)), 'cada canal tem um código secreto próprio de 64 caracteres');

-- leitura (feita pela função do site): guarda os eventos do Booking
:servico
select teste_c.ok((select count(*) = 2 from cal_listar_a_sincronizar()), 'lista os 2 calendários a ler');
select teste_c.ok((select inseridos = 2 and atualizados = 0 and removidos = 0 from cal_gravar_eventos(:cb, format('[{"uid":"b1","ini":"%s","fim":"%s"},{"uid":"b2","ini":"%s","fim":"%s"}]', :'b'::date + 20, :'b'::date + 23, :'b'::date + 40, :'b'::date + 42)::jsonb)), 'Booking: 2 períodos gravados como bloqueio');
select teste_c.ok((select count(*) = 0 from cal_listar_a_sincronizar(false, :cb)), 'acabou de ler: não lista de novo antes de 4 minutos');
select teste_c.ok((select count(*) = 1 from cal_listar_a_sincronizar(true, :cb)), 'forçar lista mesmo assim');
-- o site deixa de vender essas datas
select teste_c.ok((select not disponivel and motivo = 'ocupado' from teste_c.est(:'b'::date + 20, :'b'::date + 22)), 'datas do Booking: o site responde "ocupado"');
select teste_c.ok((select count(*) = 2 from "SIT_BLOQUEIO" where "ID_CALENDARIO" = :cb and "TP_MOTIVO" = 'CANAL_EXTERNO' and "DS_OBSERVACAO" = 'Booking'), 'bloqueios marcados como CANAL_EXTERNO / Booking');
-- repetir não duplica; mudar atualiza; sumir remove
select teste_c.ok((select inseridos = 0 and atualizados = 0 and removidos = 0 from cal_gravar_eventos(:cb, format('[{"uid":"b1","ini":"%s","fim":"%s"},{"uid":"b2","ini":"%s","fim":"%s"}]', :'b'::date + 20, :'b'::date + 23, :'b'::date + 40, :'b'::date + 42)::jsonb)), 'ler de novo o mesmo calendário não muda nada');
select teste_c.ok((select inseridos = 0 and atualizados = 1 and removidos = 1 from cal_gravar_eventos(:cb, format('[{"uid":"b1","ini":"%s","fim":"%s"}]', :'b'::date + 20, :'b'::date + 24)::jsonb)), 'reserva do Booking prolongada é atualizada e a cancelada é removida');
select teste_c.ok((select count(*) = 1 and max("DT_FIM") = :'b'::date + 24 from "SIT_BLOQUEIO" where "ID_CALENDARIO" = :cb), 'ficou só o período novo');
select teste_c.ok((select not disponivel is false from teste_c.est(:'b'::date + 40, :'b'::date + 42)), 'a data cancelada no Booking volta a ser vendida');
-- falha de leitura NÃO apaga nada
select teste_c.ok((select inseridos = 0 and removidos = 0 from cal_gravar_eventos(:cb, null, 'HTTP 503')), 'erro de leitura: não mexe nos bloqueios');
select teste_c.ok((select count(*) = 1 from "SIT_BLOQUEIO" where "ID_CALENDARIO" = :cb), 'os bloqueios do Booking continuam depois do erro');
:como_admin
select teste_c.ok((select ds_ultimo_erro = 'HTTP 503' and dt_ultima_tentativa is not null from prc_calendarios(:ua) where tp_canal = 'BOOKING'), 'o erro aparece para o admin');
:servico
-- eventos inválidos / passados / gigantes são ignorados
select teste_c.ok((select inseridos = 0 from cal_gravar_eventos(:ca, format('[{"uid":"x1","ini":"%s","fim":"%s"},{"uid":"x2","ini":"%s","fim":"%s"},{"uid":"x3","ini":"%s","fim":"%s"}]', :'hoje'::date - 30, :'hoje'::date - 25, :'b'::date + 5, :'b'::date + 5, :'b'::date + 5, :'b'::date + 900)::jsonb)), 'evento no passado, de zero noites ou com mais de um ano é ignorado');
select teste_c.erro(format($q$select * from cal_gravar_eventos(%s, '"não é lista"')$q$, :ca), 'eventos_invalidos', 'corpo que não é lista é recusado');
-- calendário válido e vazio (tudo cancelado no canal) limpa os bloqueios daquele canal
select cal_gravar_eventos(:ca, format('[{"uid":"a1","ini":"%s","fim":"%s"}]', :'b'::date + 60, :'b'::date + 63)::jsonb) is not null as _ \gset
select teste_c.ok((select count(*) = 1 from "SIT_BLOQUEIO" where "ID_CALENDARIO" = :ca), 'Airbnb: 1 período');
select teste_c.ok((select removidos = 1 from cal_gravar_eventos(:ca, '[]')), 'Airbnb sem nenhuma reserva: limpa os bloqueios do Airbnb');
select cal_gravar_eventos(:ca, format('[{"uid":"a1","ini":"%s","fim":"%s"}]', :'b'::date + 60, :'b'::date + 63)::jsonb) is not null as _ \gset

-- publicação: cada canal recebe as datas do site, as pré-reservas e as dos OUTROS canais; nunca as suas
:dono
insert into "SIT_HOSPEDE" ("NM_HOSPEDE", "DS_EMAIL", "CD_CPF", "SG_NACIONALIDADE") values ('Hóspede Sigiloso Cal', 'sigilo-cal@exemplo.invalid', '86288366757', 'BR');
insert into "SIT_RESERVA" ("ID_UNIDADE", "ID_HOSPEDE", "DT_CHECKIN", "DT_CHECKOUT", "QTDE_ADULTOS", "TP_STATUS", "VL_HOSPEDAGEM", "VL_SINAL", "NO_VERSAO_POLITICA", "DT_ACEITE_POLITICA")
  select :ua, "ID_HOSPEDE", :'b'::date + 80, :'b'::date + 82, 2, 'CONFIRMADA', 1600, 800, 1, now() from "SIT_HOSPEDE" where "CD_CPF" = '86288366757';
insert into "SIT_RESERVA" ("ID_UNIDADE", "DT_CHECKIN", "DT_CHECKOUT", "QTDE_ADULTOS", "TP_STATUS", "DT_EXPIRA", "VL_HOSPEDAGEM", "VL_SINAL")
  values (:ua, :'b'::date + 90, :'b'::date + 92, 2, 'PENDENTE', now() + interval '20 minutes', 1600, 800),
         (:ua, :'b'::date + 100, :'b'::date + 102, 2, 'PENDENTE', now() - interval '1 minute', 1600, 800);
insert into "SIT_RESERVA" ("ID_UNIDADE", "DT_CHECKIN", "DT_CHECKOUT", "QTDE_ADULTOS", "TP_STATUS", "VL_HOSPEDAGEM", "VL_SINAL", "TP_MOTIVO_CANCELAMENTO")
  values (:ua, :'b'::date + 110, :'b'::date + 112, 2, 'CANCELADA', 1600, 800, 'SEM_PAGAMENTO');
select "CD_TOKEN_EXPORTACAO" as tk_b from "SIT_CALENDARIO_EXTERNO" where "ID_CALENDARIO" = :cb \gset
select "CD_TOKEN_EXPORTACAO" as tk_a from "SIT_CALENDARIO_EXTERNO" where "ID_CALENDARIO" = :ca \gset
:servico
select teste_c.ok((select count(*) = 1 and bool_and(dt_ini = :'b'::date + 80) from cal_exportar(:'tk_b') where cd_evento like 'r%' and dt_ini = :'b'::date + 80), 'reserva confirmada do site vai para o Booking');
select teste_c.ok((select count(*) = 1 from cal_exportar(:'tk_b') where dt_ini = :'b'::date + 90), 'pré-reserva em aberto também vai (segura as datas enquanto o hóspede paga)');
select teste_c.ok((select count(*) = 0 from cal_exportar(:'tk_b') where dt_ini in (:'b'::date + 100, :'b'::date + 110)), 'pré-reserva vencida e reserva cancelada não vão');
select teste_c.ok((select count(*) = 0 from cal_exportar(:'tk_b') where dt_ini = :'b'::date + 20), 'o Booking NÃO recebe de volta as datas que ele mesmo trouxe');
select teste_c.ok((select count(*) = 1 from cal_exportar(:'tk_b') where dt_ini = :'b'::date + 60), 'o Booking recebe as datas do Airbnb (evita reserva dupla entre canais)');
select teste_c.ok((select count(*) = 1 from cal_exportar(:'tk_a') where dt_ini = :'b'::date + 20), 'o Airbnb recebe as datas do Booking');
select teste_c.ok((select count(*) = 0 from cal_exportar(:'tk_a') where dt_ini = :'b'::date + 60), 'o Airbnb NÃO recebe de volta as suas');
select teste_c.ok((select proargnames from pg_proc where proname = 'cal_exportar' and pronamespace = '"SE"'::regnamespace) = array['p_token', 'cd_evento', 'dt_ini', 'dt_fim'], 'a exportação só tem evento e datas: nenhum dado de hóspede');
select teste_c.erro('select * from cal_exportar(''0000'')', 'token_invalido', 'código errado: recusado');
select teste_c.erro(format($q$select * from cal_exportar(%L)$q$, upper(:'tk_b')), 'token_invalido', 'código só vale com as mesmas letras');
-- canal desativado não publica
:dono
update "SIT_CALENDARIO_EXTERNO" set "SG_ATIVO" = false where "ID_CALENDARIO" = :ca;
:servico
select teste_c.erro(format($q$select * from cal_exportar(%L)$q$, :'tk_a'), 'token_invalido', 'canal desativado: o link deixa de responder');
select teste_c.ok((select count(*) = 1 from cal_listar_a_sincronizar(true)), 'canal desativado não é lido');
:dono
update "SIT_CALENDARIO_EXTERNO" set "SG_ATIVO" = true where "ID_CALENDARIO" = :ca;

-- fechar e reabrir à mão
:como_admin
select teste_c.erro(format($q$select prc_fechar_datas(%s, current_date - 2, current_date + 2, 'OUTRO')$q$, :ua), 'data_passada', 'não fecha data que já passou');
select teste_c.erro(format($q$select prc_fechar_datas(%s, current_date + 5, current_date + 5, 'OUTRO')$q$, :ua), 'periodo_invalido', 'período de zero noites é recusado');
select teste_c.erro(format($q$select prc_fechar_datas(%s, current_date + 5, current_date + 700, 'OUTRO')$q$, :ua), 'periodo_invalido', 'período de mais de um ano é recusado');
select teste_c.erro(format($q$select prc_fechar_datas(%s, current_date + 5, current_date + 7, 'CANAL_EXTERNO')$q$, :ua), 'motivo_invalido', 'motivo de canal não se escolhe à mão');
select teste_c.erro(format($q$select prc_fechar_datas(%s, %L::date, %L::date, 'USO_PROPRIO')$q$, :ua, :'b'::date + 79, :'b'::date + 81), 'ha_reserva', 'não fecha datas com reserva confirmada');
select teste_c.erro(format($q$select prc_fechar_datas(%s, %L::date, %L::date, 'USO_PROPRIO')$q$, :ua, :'b'::date + 91, :'b'::date + 93), 'ha_reserva', 'nem com pré-reserva em aberto');
select prc_fechar_datas(:ua, :'b'::date + 120, :'b'::date + 125, 'USO_PROPRIO', '  Férias do dono ') as bf \gset
select teste_c.ok((select tp_motivo = 'USO_PROPRIO' and ds_observacao = 'Férias do dono' and pode_reabrir and tp_canal is null from prc_bloqueios(:ua, :'b'::date + 119, :'b'::date + 126) where id_bloqueio = :bf), 'fechamento manual aparece, com observação limpa e podendo reabrir');
select teste_c.ok((select not disponivel and motivo = 'ocupado' from teste_c.est(:'b'::date + 121, :'b'::date + 123)), 'datas fechadas: o site responde "ocupado"');
:servico
select teste_c.ok((select count(*) = 1 from cal_exportar(:'tk_b') where dt_ini = :'b'::date + 120 and dt_fim = :'b'::date + 125), 'o fechamento manual vai para o Booking');
:como_admin
select teste_c.ok((select not pode_reabrir and tp_canal = 'BOOKING' from prc_bloqueios(:ua, :'b'::date + 19, :'b'::date + 30) where tp_motivo = 'CANAL_EXTERNO'), 'bloqueio de canal aparece com o canal e sem opção de reabrir');
select teste_c.erro(format($q$select prc_reabrir_datas(%s)$q$, (select id_bloqueio from prc_bloqueios(:ua, :'b'::date + 19, :'b'::date + 30) where tp_motivo = 'CANAL_EXTERNO' limit 1)), 'bloqueio_de_canal', 'bloqueio de canal não se reabre à mão');
select prc_reabrir_datas(:bf);
select teste_c.ok((select disponivel from teste_c.est(:'b'::date + 121, :'b'::date + 123)), 'reabrir devolve as datas à venda');
select teste_c.erro('select prc_reabrir_datas(999999)', 'bloqueio_inexistente', 'bloqueio inexistente');
-- desconectar remove os bloqueios do canal
:como_admin
select teste_c.ok(prc_remover_calendario(:cb) = 1, 'desconectar o Booking remove o canal e conta 1 bloqueio');
:dono
select teste_c.ok((select count(*) = 0 from "SIT_BLOQUEIO" where "ID_CALENDARIO" = :cb) and (select disponivel from teste_c.est(:'b'::date + 20, :'b'::date + 22)), 'as datas do Booking voltam à venda');
-- autoria e segredos fora do histórico
:dono
select teste_c.ok((select count(*) >= 3 from "VST_AUDITORIA" where "NM_TABELA" in ('SIT_CALENDARIO_EXTERNO', 'SIT_BLOQUEIO') and "ID_USUARIO" = '00000000-0000-4000-8000-0000000000a3'), 'conectar, fechar e reabrir ficam na auditoria com o autor');
select teste_c.ok(not exists (select 1 from "VST_AUDITORIA" where "DS_ALTERACOES"::text ~ 'SEGREDO|CD_TOKEN|DS_URL_IMPORTACAO'), 'o link e o código secreto não aparecem no histórico do Inspect');
drop schema teste_c cascade;
\echo 'TODOS OS TESTES PASSARAM'
