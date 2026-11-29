-- Testes da agenda recorrente (rodar depois de testes_vistorias.sql, que deixa os usuários e chalés de teste).
-- Uso: tools/testar-banco.sh
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema teste;
grant usage on schema teste to public;
create function teste.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if;
  raise notice 'ok  %', p_msg;
end $$;
create function teste.erro(p_sql text, p_esperado text, p_msg text) returns void language plpgsql as $$
declare v_m text; v_s text;
begin
  begin execute p_sql;
  exception when others then
    get stacked diagnostics v_m = message_text, v_s = returned_sqlstate;
    if v_m = p_esperado or v_s = p_esperado then raise notice 'ok  % (%)', p_msg, p_esperado; return; end if;
    raise exception 'FALHOU: % — esperava %, veio % (%)', p_msg, p_esperado, v_m, v_s;
  end;
  raise exception 'FALHOU: % — deveria ter dado erro %', p_msg, p_esperado;
end $$;
grant execute on all functions in schema teste to public;
\set dono       'reset role;'
\set como_anon  'reset role; set role anon;'
\set como_ana   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}'', false); reset role; set role authenticated;'
\set como_gesto 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a2","role":"authenticated"}'', false); reset role; set role authenticated;'
\set como_admin 'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000a3","role":"authenticated"}'', false); reset role; set role authenticated;'

\echo '── 9. Agenda recorrente'
:dono
select "ID_UNIDADE" as ua from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante' \gset
select "ID_UNIDADE" as ub from "SIT_UNIDADE" where "CD_UNIDADE" = 'chale-b' \gset
select (now() at time zone 'America/Sao_Paulo')::date as hoje \gset
select teste.ok((select relrowsecurity from pg_class where oid = '"SE"."VST_RECORRENCIA"'::regclass), 'VST_RECORRENCIA com RLS');
select teste.ok((select count(*) = 2 from pg_trigger where tgrelid = '"SE"."VST_RECORRENCIA"'::regclass and not tgisinternal), 'VST_RECORRENCIA auditada (autor e histórico)');
select teste.ok(not has_function_privilege('anon', '"SE".vst_salvar_recorrencia(bigint, bigint, text, uuid, text, int, smallint[], int, date, date, boolean, text, jsonb)', 'execute')
                and not has_function_privilege('authenticated', '"SE".vst_gerar_recorrencia(bigint, int)', 'execute'), 'anon não salva; geração interna fechada ao app');
select teste.ok(not has_table_privilege('authenticated', '"SE"."VST_RECORRENCIA"', 'insert,update,delete'), 'app não grava direto na tabela (só pela função)');

-- datas: dia 31 cai no último dia dos meses curtos; semanal; a cada N dias
insert into "VST_RECORRENCIA" ("ID_UNIDADE", "ID_TIPO_VISTORIA", "TP_REPETICAO", "NO_DIA_MES", "DT_INICIO", "SG_ATIVA")
  select :ua, "ID_TIPO_VISTORIA", 'MENSAL', 31, '2027-01-01', false from "VST_TIPO_VISTORIA" where "CD_TIPO_VISTORIA" = 'MANUTENCAO' returning "ID_RECORRENCIA" as rm \gset
select teste.ok((select array_agg(d order by d) = '{2027-01-31,2027-02-28,2027-03-31,2027-04-30}'::date[]
                 from "VST_RECORRENCIA" r, "SE".vst_datas_recorrencia(r, '2026-12-01', '2027-04-30') d where r."ID_RECORRENCIA" = :rm), 'mensal no dia 31: último dia nos meses curtos, nada antes do início');
update "VST_RECORRENCIA" set "TP_REPETICAO" = 'SEMANAL', "NO_DIAS_SEMANA" = '{1,5}' where "ID_RECORRENCIA" = :rm;
select teste.ok((select array_agg(d order by d) = '{2027-01-01,2027-01-04,2027-01-08,2027-01-11}'::date[]
                 from "VST_RECORRENCIA" r, "SE".vst_datas_recorrencia(r, '2027-01-01', '2027-01-12') d where r."ID_RECORRENCIA" = :rm), 'semanal: só segundas e sextas');
update "VST_RECORRENCIA" set "TP_REPETICAO" = 'INTERVALO', "QTDE_INTERVALO" = 10 where "ID_RECORRENCIA" = :rm;
select teste.ok((select array_agg(d order by d) = '{2027-01-11,2027-01-21}'::date[]
                 from "VST_RECORRENCIA" r, "SE".vst_datas_recorrencia(r, '2027-01-05', '2027-01-25') d where r."ID_RECORRENCIA" = :rm), 'a cada 10 dias contados do início');
select teste.erro(format($q$update "SE"."VST_RECORRENCIA" set "TP_REPETICAO" = 'SEMANAL', "NO_DIAS_SEMANA" = '{8}' where "ID_RECORRENCIA" = %s$q$, :rm), '23514', 'dia da semana inválido é recusado');
delete from "VST_RECORRENCIA" where "ID_RECORRENCIA" = :rm;

-- permissões
:como_ana
select teste.erro(format($q$select "SE".vst_salvar_recorrencia(null, %s, 'ROTINA', null, 'DIARIA', 1, null, null, current_date, null)$q$, :ua), 'perfil_sem_permissao', 'assessor não cria recorrência');
select teste.erro('select "SE".vst_gerar_agenda()', 'perfil_sem_permissao', 'assessor não repõe a agenda');
:como_gesto
select teste.erro(format($q$select "SE".vst_salvar_recorrencia(null, %s, 'ROTINA', null, 'DIARIA', 1, null, null, current_date, null)$q$, :ub), 'perfil_sem_permissao', 'gestor não cria recorrência em chalé de outra pousada');
select teste.erro(format($q$select "SE".vst_salvar_recorrencia(null, %s, 'ROTINA', '00000000-0000-4000-8000-0000000000b1', 'DIARIA', 1, null, null, current_date, null)$q$, :ua), 'responsavel_invalido', 'responsável precisa alcançar o chalé');
select teste.erro(format($q$select "SE".vst_salvar_recorrencia(null, %s, 'ROTINA', null, 'SEMANAL', 1, '{}', null, current_date, null)$q$, :ua), 'recorrencia_invalida', 'semanal sem dias é recusada');
select teste.erro(format($q$select "SE".vst_salvar_recorrencia(null, %s, 'NAO_EXISTE', null, 'DIARIA', 1, null, null, current_date, null)$q$, :ua), 'tipo_inexistente', 'tipo inexistente é recusado');

-- criação gera os próximos 30 dias
select "SE".vst_salvar_recorrencia(null, :ua, 'ROTINA', '00000000-0000-4000-8000-0000000000a1', 'DIARIA', 1, null, null, :'hoje'::date, null, true, 'Ronda diária') as r1 \gset
select teste.ok((select count(*) = 31 from "SE"."VST_VISTORIA" where "ID_RECORRENCIA" = :r1 and "TP_STATUS" = 'AGENDADA'), 'diária gera hoje + 30 dias (31 vistorias agendadas)');
select teste.ok((select bool_and("ID_USUARIO" = '00000000-0000-4000-8000-0000000000a1' and "DS_INSTRUCAO" = 'Ronda diária') from "SE"."VST_VISTORIA" where "ID_RECORRENCIA" = :r1), 'vistorias levam o responsável e a observação');
select teste.ok("SE".vst_gerar_agenda() = 0, 'repor de novo não duplica');
select teste.ok((select count(*) = 1 and bool_and(dt_proxima = :'hoje'::date and nm_tipo_vistoria is not null) from "SE".vst_recorrencias() where id_recorrencia = :r1), 'gestor vê a recorrência com a próxima data');
select teste.ok((select count(*) >= 31 from "SE".vst_agenda(:'hoje'::date, :'hoje'::date + 30, :ua) where tp_status = 'AGENDADA'), 'vistorias aparecem na agenda');
-- cancelar uma ocorrência: a reposição não a recria
select "ID_VISTORIA" as v3 from "SE"."VST_VISTORIA" where "ID_RECORRENCIA" = :r1 and "DT_AGENDADA" = :'hoje'::date + 3 \gset
select "SE".vst_atualizar_agenda(:'v3', null, null, true) as _ \gset
select teste.ok("SE".vst_gerar_agenda() = 0, 'ocorrência cancelada não volta na reposição');
:como_ana
select teste.ok((select count(*) = 0 from "SE"."VST_RECORRENCIA") and (select count(*) = 0 from "SE".vst_recorrencias()), 'assessor não vê recorrências');
:como_admin
select teste.ok((select count(*) = 1 from "SE".vst_recorrencias() where id_recorrencia = :r1), 'administrador vê todas');

-- alterar a regra refaz as futuras ainda não iniciadas
:como_gesto
select "SE".vst_salvar_recorrencia(:r1, :ua, 'ROTINA', null, 'INTERVALO', 7, null, null, :'hoje'::date, null) as _ \gset
select teste.ok((select count(*) = 5 from "SE"."VST_VISTORIA" where "ID_RECORRENCIA" = :r1 and "TP_STATUS" = 'AGENDADA'), 'semanal (a cada 7 dias): 5 agendadas nos 30 dias');
select teste.ok((select count(*) = 0 from "SE"."VST_VISTORIA" where "ID_RECORRENCIA" = :r1 and "TP_STATUS" = 'AGENDADA' and "ID_USUARIO" is not null), 'responsável removido nas novas');
select teste.ok((select count(*) >= 26 from "SE"."VST_VISTORIA" where "ID_UNIDADE" = :ua and "TP_STATUS" = 'CANCELADA' and "ID_RECORRENCIA" is null and "DT_AGENDADA" >= :'hoje'::date), 'as antigas ficam canceladas no histórico');
-- pausar
select "SE".vst_salvar_recorrencia(:r1, :ua, 'ROTINA', null, 'INTERVALO', 7, null, null, :'hoje'::date, null, false) as _ \gset
select teste.ok((select count(*) = 0 from "SE"."VST_VISTORIA" where "ID_RECORRENCIA" = :r1 and "TP_STATUS" = 'AGENDADA'), 'pausada: nenhuma agendada');
select teste.ok("SE".vst_gerar_agenda() = 0, 'pausada não gera na reposição');
-- data de fim
select "SE".vst_salvar_recorrencia(:r1, :ua, 'ROTINA', null, 'DIARIA', 1, null, null, :'hoje'::date, :'hoje'::date + 4) as _ \gset
select teste.ok((select count(*) = 5 from "SE"."VST_VISTORIA" where "ID_RECORRENCIA" = :r1 and "TP_STATUS" = 'AGENDADA'), 'com data de fim, para no último dia');
:dono
select teste.ok((select count(*) >= 4 from "VST_AUDITORIA" where "NM_TABELA" = 'VST_RECORRENCIA'), 'alterações da recorrência ficam na auditoria');
-- avulsa com o que deve ser feito
select "SE".vst_agendar_vistoria(:ua, 'MANUTENCAO', :'hoje'::date + 2, null, '  Trocar a resistência do chuveiro  ') as va \gset
select teste.ok((select "DS_INSTRUCAO" = 'Trocar a resistência do chuveiro' and "TP_STATUS" = 'AGENDADA' from "SE"."VST_VISTORIA" where "ID_VISTORIA" = :'va'), 'avulsa guarda o que deve ser feito');
:como_ana
select teste.ok((select "DS_INSTRUCAO" is not null from "SE"."VST_VISTORIA" where "ID_VISTORIA" = :'va'), 'a equipe lê o que deve ser feito');
select teste.erro(format($q$select "SE".vst_agendar_vistoria(%s, 'ROTINA', current_date, null, 'x')$q$, :ua), 'perfil_sem_permissao', 'assessor não agenda pela gestão');
:como_gesto
select teste.erro(format($q$select "SE".vst_agendar_vistoria(%s, 'MANUTENCAO', current_date, null, 'x')$q$, :ub), 'sem_acesso', 'gestor não agenda em chalé de outra pousada');
:dono
-- itens escolhidos: a vistoria confere só eles
select "ID_ITEM" as i_torneira from "VST_ITEM" where "NM_ITEM" = 'Torneira' \gset
select "ID_ITEM" as i_sofa from "VST_ITEM" where "NM_ITEM" = 'Sofá' \gset
select "ID_ITEM" as i_cama_b from "VST_ITEM" where "NM_ITEM" = 'Cama B' \gset
insert into "VST_TIPO_VISTORIA_ITEM" ("ID_TIPO_VISTORIA", "ID_ITEM")
  select t."ID_TIPO_VISTORIA", i."ID_ITEM" from "VST_TIPO_VISTORIA" t, "VST_ITEM" i
  where t."CD_TIPO_VISTORIA" = 'MANUTENCAO' and i."ID_ITEM" in (:i_torneira, :i_sofa) on conflict do nothing;
:como_gesto
select "SE".vst_agendar_vistoria(:ua, 'MANUTENCAO', :'hoje'::date + 3, null, 'Só a torneira', format('[{"id_item":%s,"ds_observacao":" Trocar o reparo "}]', :i_torneira)::jsonb) as vi \gset
select teste.ok((select array_agg(id_item) = array[:i_torneira]::bigint[] from "SE".vst_checklist_vistoria(:'vi')), 'avulsa com itens escolhidos: checklist só com eles');
select teste.ok((select count(*) = 2 from "SE".vst_checklist_vistoria(:'va')), 'sem escolha: checklist completo do tipo');
select teste.ok((select ds_observacao_gestao = 'Trocar o reparo' from "SE".vst_checklist_vistoria(:'vi')), 'a observação do item chega ao checklist da vistoria');
select teste.erro(format($q$select "SE".vst_agendar_vistoria(%s, 'MANUTENCAO', current_date, null, 'x', '[{"id_item":%s}]')$q$, :ua, :i_cama_b), 'item_invalido', 'item de outro chalé é recusado');
select teste.erro(format($q$select "SE".vst_agendar_vistoria(%s, 'MANUTENCAO', current_date, null, 'x', '[{"id_item":%s,"ds_observacao":"%s"}]')$q$, :ua, :i_torneira, repeat('a', 301)), 'observacao_longa', 'observação do item com mais de 300 caracteres é recusada');
select "SE".vst_salvar_recorrencia(null, :ua, 'MANUTENCAO', null, 'INTERVALO', 10, null, null, :'hoje'::date, null, true, 'Torneira', format('[{"id_item":%s,"ds_observacao":"Reparo"}]', :i_torneira)::jsonb) as ri \gset
select teste.ok((select count(*) = 4 and bool_and(c = 1) from (select (select count(*) from "SE".vst_checklist_vistoria(v."ID_VISTORIA")) c from "SE"."VST_VISTORIA" v where v."ID_RECORRENCIA" = :ri and v."TP_STATUS" = 'AGENDADA') q),
                'recorrência com itens: cada vistoria gerada confere só eles');
select teste.ok((select itens = format('[{"id_item": %s, "ds_observacao": "Reparo"}]', :i_torneira)::jsonb from "SE".vst_recorrencias() where id_recorrencia = :ri), 'a lista devolve os itens e as observações da recorrência');
select teste.ok((select bool_and(k.ds_observacao_gestao = 'Reparo') from "SE"."VST_VISTORIA" v, "SE".vst_checklist_vistoria(v."ID_VISTORIA") k where v."ID_RECORRENCIA" = :ri and v."TP_STATUS" = 'AGENDADA'), 'cada vistoria gerada leva a observação do item');
select "SE".vst_salvar_recorrencia(:ri, :ua, 'MANUTENCAO', null, 'INTERVALO', 10, null, null, :'hoje'::date, null, true, 'Tudo', null) as _ \gset
select teste.ok((select bool_and(c = 2) from (select (select count(*) from "SE".vst_checklist_vistoria(v."ID_VISTORIA")) c from "SE"."VST_VISTORIA" v where v."ID_RECORRENCIA" = :ri and v."TP_STATUS" = 'AGENDADA') q),
                'sem itens: volta ao checklist completo');
:como_ana
select teste.ok((select count(*) = 1 from "SE"."VST_VISTORIA_ITEM" where "ID_VISTORIA" = :'vi'), 'a equipe lê os itens da vistoria');
select teste.ok((select count(*) = 0 from "SE"."VST_RECORRENCIA_ITEM"), 'a equipe não vê os itens das recorrências');
-- concluir exige só os itens escolhidos
:dono
select "CD_HASH_QR" as qr from "VST_UNIDADE" where "ID_UNIDADE" = :ua \gset
:como_gesto
select tp_status from "SE".vst_iniciar_vistoria(:'vi', :'qr', -19.0849, -43.5969, 8) \gset
select tp_status as fim from "SE".vst_concluir_vistoria(:'vi', format('[{"id_item":%s,"tp_resposta":"OK"}]', :i_torneira)::jsonb, format('[{"id_item":%s,"cd_arquivo":"%s/t.jpg"}]', :i_torneira, :'vi')::jsonb) \gset
select teste.ok(:'fim' = 'CONCLUIDA', 'conclui respondendo só os itens escolhidos');
:dono
-- apagar a recorrência não apaga o histórico de vistorias
delete from "VST_RECORRENCIA" where "ID_RECORRENCIA" = :r1;
select teste.ok((select count(*) >= 5 from "VST_VISTORIA" where "ID_UNIDADE" = :ua and "TP_STATUS" = 'AGENDADA' and "ID_RECORRENCIA" is null and "DS_INSTRUCAO" is null), 'vistorias continuam sem o vínculo');
-- reposição pelo agendador do banco (sem usuário) alcança todas
reset role; select set_config('request.jwt.claims', '', false);
insert into "VST_RECORRENCIA" ("ID_UNIDADE", "ID_TIPO_VISTORIA", "TP_REPETICAO", "DT_INICIO")
  select :ub, "ID_TIPO_VISTORIA", 'DIARIA', :'hoje'::date from "VST_TIPO_VISTORIA" where "CD_TIPO_VISTORIA" = 'LIMPEZA';
select teste.ok("SE".vst_gerar_agenda(7) = 8, 'agendador do banco repõe todas as pousadas');

\echo '── 10. Limpeza dos ajudantes'
drop schema teste cascade;
reset role;
\echo 'TODOS OS TESTES PASSARAM'
