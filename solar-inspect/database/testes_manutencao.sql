-- Testes da manutenção como cadastro próprio (rodar depois de testes_vistorias.sql e testes_agenda.sql, que deixam usuários e chalés).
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

\echo '── 11. Manutenção separada da vistoria'
:dono
select "ID_UNIDADE" as ua from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante' \gset
select "ID_UNIDADE" as ub from "SIT_UNIDADE" where "CD_UNIDADE" = 'chale-b' \gset
select (now() at time zone 'America/Sao_Paulo')::date as hoje \gset
-- estado limpo: nada de ocorrência crítica aberta nem bloqueio de manutenção dos testes anteriores
update "VST_OCORRENCIA" set "TP_STATUS" = 'RESOLVIDA', "DT_RESOLUCAO" = now() where "ID_UNIDADE" = :ua and "TP_STATUS" in ('ABERTA', 'EM_TRATAMENTO');
delete from "SIT_BLOQUEIO" where "ID_UNIDADE" = :ua and "TP_MOTIVO" = 'MANUTENCAO';
update "VST_UNIDADE" set "TP_SITUACAO" = 'LIBERADO' where "ID_UNIDADE" = :ua;

select teste.ok((select relrowsecurity from pg_class where oid = '"SE"."VST_MANUTENCAO"'::regclass), 'VST_MANUTENCAO com RLS');
select teste.ok((select count(*) = 2 from pg_trigger where tgrelid = '"SE"."VST_MANUTENCAO"'::regclass and not tgisinternal), 'VST_MANUTENCAO auditada (autor e histórico)');
select teste.ok(not has_table_privilege('authenticated', '"SE"."VST_MANUTENCAO"', 'insert,update,delete'), 'app não grava direto na tabela (só pelas funções)');
select teste.ok(not has_function_privilege('anon', '"SE".vst_criar_manutencao(bigint, text, text, date, date, boolean, uuid, bigint, boolean)', 'execute')
                and not has_function_privilege('authenticated', '"SE".vst_mnt_sincronizar(bigint)', 'execute')
                and not has_function_privilege('authenticated', '"SE".vst_mnt_concluir(bigint, boolean)', 'execute'), 'anon não cria; funções internas fechadas ao app');

-- permissões e validações
:como_ana
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'Trocar o telhado', null, current_date + 10, current_date + 15)$q$, :ua), 'perfil_sem_permissao', 'assessor não cria manutenção');
select teste.ok((select count(*) = 0 from "SE".vst_manutencoes(current_date, current_date + 60)), 'assessor não vê a lista de manutenções');
:como_gesto
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'Trocar o telhado', null, current_date + 10, current_date + 15)$q$, :ub), 'perfil_sem_permissao', 'gestor não cria em chalé de outra pousada');
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'ab', null, current_date + 10, current_date + 15)$q$, :ua), 'titulo_invalido', 'título curto é recusado');
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'Telhado', null, current_date + 10, current_date + 10)$q$, :ua), 'periodo_invalido', 'fim igual ao início é recusado');
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'Telhado', null, current_date + 10, current_date + 400)$q$, :ua), 'periodo_invalido', 'período acima de 366 dias é recusado');
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'Telhado', null, current_date - 31, current_date + 2)$q$, :ua), 'data_passada', 'início 31 dias atrás é recusado');
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'Telhado', null, current_date + 10, current_date + 15, true, '00000000-0000-4000-8000-0000000000ff')$q$, :ua), 'responsavel_invalido', 'responsável inexistente é recusado');
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'Telhado', null, current_date + 10, current_date + 15, true, null, 999999)$q$, :ua), 'ocorrencia_invalida', 'ocorrência inexistente é recusada');

-- manutenção de 5 dias, planejada para daqui a 10 dias: fecha as 5 noites no site
select "SE".vst_criar_manutencao(:ua, '  Trocar o telhado  ', 'Telhado do quarto', :'hoje'::date + 10, :'hoje'::date + 15) as m5 \gset
:dono
select teste.ok((select "TP_STATUS" = 'PLANEJADA' and "NM_TITULO" = 'Trocar o telhado' and "SG_BLOQUEIA_VENDA" and "ID_BLOQUEIO" is not null from "VST_MANUTENCAO" where "ID_MANUTENCAO" = :m5), 'manutenção futura nasce PLANEJADA, com título aparado e bloqueio');
select teste.ok((select b."TP_MOTIVO" = 'MANUTENCAO' and b."ID_CALENDARIO" is null and b."DT_INI" = :'hoje'::date + 10 and b."DT_FIM" = :'hoje'::date + 15 and b."DS_OBSERVACAO" = 'Manutenção: Trocar o telhado'
                 from "VST_MANUTENCAO" m join "SIT_BLOQUEIO" b on b."ID_BLOQUEIO" = m."ID_BLOQUEIO" where m."ID_MANUTENCAO" = :m5), 'o site fecha as 5 noites (10 a 14); fim = dia seguinte à última noite');
select teste.ok((select tp_situacao = 'LIBERADO' from "SE".vst_config_unidade(:ua)), 'manutenção futura ainda não muda a situação do chalé');
select teste.ok((select not exists (select 1 from "SE".consultar_disponibilidade(:'hoje'::date + 11, :'hoje'::date + 13, 2, 0, 0) where disponivel and cd_unidade = 'casa-do-mirante')), 'o chalé não aparece disponível nas noites da manutenção');
:como_gesto
select "SE".vst_atualizar_manutencao(:m5, 'Trocar o telhado', 'Telhado do quarto', :'hoje'::date + 10, :'hoje'::date + 17) \gset
:dono
select teste.ok((select b."DT_FIM" = :'hoje'::date + 17 from "VST_MANUTENCAO" m join "SIT_BLOQUEIO" b on b."ID_BLOQUEIO" = m."ID_BLOQUEIO" where m."ID_MANUTENCAO" = :m5), 'estender o fim estende o bloqueio do site');
:como_gesto
select "SE".vst_atualizar_manutencao(:m5, 'Trocar o telhado', 'Telhado do quarto', :'hoje'::date + 10, :'hoje'::date + 13) \gset
:dono
select teste.ok((select b."DT_FIM" = :'hoje'::date + 13 from "VST_MANUTENCAO" m join "SIT_BLOQUEIO" b on b."ID_BLOQUEIO" = m."ID_BLOQUEIO" where m."ID_MANUTENCAO" = :m5), 'encurtar o fim encurta o bloqueio do site');
:como_gesto
select "SE".vst_atualizar_manutencao(:m5, 'Trocar o telhado', 'Telhado do quarto', :'hoje'::date + 10, :'hoje'::date + 13, false) \gset
:dono
select teste.ok((select "ID_BLOQUEIO" is null from "VST_MANUTENCAO" where "ID_MANUTENCAO" = :m5) and (select count(*) = 0 from "SIT_BLOQUEIO" where "ID_UNIDADE" = :ua and "TP_MOTIVO" = 'MANUTENCAO'), 'sem bloqueio de venda: as datas voltam ao site');
:como_gesto
select "SE".vst_atualizar_manutencao(:m5, 'Trocar o telhado', 'Telhado do quarto', :'hoje'::date + 10, :'hoje'::date + 15, true) \gset
select teste.erro(format($q$select "SE".vst_concluir_manutencao(%s)$q$, :m5), 'manutencao_nao_iniciada', 'não conclui manutenção que ainda não começou');
select "SE".vst_cancelar_manutencao(:m5);
:dono
select teste.ok((select "TP_STATUS" = 'CANCELADA' and "ID_BLOQUEIO" is null from "VST_MANUTENCAO" where "ID_MANUTENCAO" = :m5) and (select count(*) = 0 from "SIT_BLOQUEIO" where "ID_UNIDADE" = :ua and "TP_MOTIVO" = 'MANUTENCAO'), 'cancelar apaga o bloqueio: datas voltam à venda');
:como_gesto
select teste.erro(format($q$select "SE".vst_cancelar_manutencao(%s)$q$, :m5), 'manutencao_encerrada', 'cancelada não cancela de novo');
select teste.erro(format($q$select "SE".vst_atualizar_manutencao(%s, 'Telhado', null, current_date + 10, current_date + 15)$q$, :m5), 'manutencao_encerrada', 'cancelada não se altera');

-- reserva no período: avisa; confirmando, fecha mesmo assim
:dono
insert into "SIT_RESERVA" ("ID_UNIDADE", "ID_HOSPEDE", "DT_CHECKIN", "DT_CHECKOUT", "QTDE_ADULTOS", "TP_STATUS", "TP_CANAL", "VL_HOSPEDAGEM")
  select :ua, "ID_HOSPEDE", current_date + 100, current_date + 102, 2, 'CONFIRMADA', 'TELEFONE', 3400 from "SIT_HOSPEDE" where "DS_EMAIL" = 'vistoria@exemplo.invalid';
:como_gesto
select teste.ok((select count(*) = 1 and bool_and(cd_reserva is not null) from "SE".vst_mnt_conflitos(:ua, :'hoje'::date + 99, :'hoje'::date + 103)), 'conflitos: a reserva do período aparece (só código e datas)');
select teste.ok((select count(*) = 0 from "SE".vst_mnt_conflitos(:ua, :'hoje'::date + 102, :'hoje'::date + 105)), 'check-out no dia do início não conflita');
select teste.erro(format($q$select "SE".vst_criar_manutencao(%s, 'Pintura', null, current_date + 99, current_date + 103)$q$, :ua), 'ha_reserva', 'reserva no período pede confirmação');
select "SE".vst_criar_manutencao(:ua, 'Pintura', null, :'hoje'::date + 99, :'hoje'::date + 103, true, null, null, true) as mr \gset
select "SE".vst_criar_manutencao(:ua, 'Inspeção sem fechar o chalé', null, :'hoje'::date + 99, :'hoje'::date + 103, false) is not null as sem_bloq \gset
select teste.ok(:'sem_bloq' = 't', 'sem bloqueio de venda não pede confirmação');
select "SE".vst_cancelar_manutencao(:mr);
:dono
delete from "VST_MANUTENCAO" where "ID_UNIDADE" = :ua;
delete from "SIT_RESERVA" where "ID_UNIDADE" = :ua and "DT_CHECKIN" = current_date + 100;

-- manutenção de 5 dias que começa hoje: chalé em MANUTENCAO, conclui com vistoria de conferência
:como_gesto
select "SE".vst_criar_manutencao(:ua, 'Reforma do banheiro', 'Trocar piso', :'hoje'::date, :'hoje'::date + 5, true, '00000000-0000-4000-8000-0000000000a5') as mh \gset
:dono
select teste.ok((select "TP_STATUS" = 'EM_ANDAMENTO' from "VST_MANUTENCAO" where "ID_MANUTENCAO" = :mh), 'manutenção que começa hoje nasce EM_ANDAMENTO');
select teste.ok((select tp_situacao = 'MANUTENCAO' from "SE".vst_config_unidade(:ua)) and (select "TP_SITUACAO" = 'MANUTENCAO' from "VST_UNIDADE" where "ID_UNIDADE" = :ua), 'o chalé passa a MANUTENCAO (calculado e gravado)');
select teste.ok((select count(*) = 1 from "SIT_BLOQUEIO" where "ID_UNIDADE" = :ua and "TP_MOTIVO" = 'MANUTENCAO' and "DT_INI" = :'hoje'::date and "DT_FIM" = :'hoje'::date + 5), 'as 5 noites ficam fechadas no site');
select teste.ok((select count(*) = 1 from "SE".vst_manutencoes(:'hoje'::date, :'hoje'::date + 30, :ua) where nm_responsavel is not null and tem_bloqueio), 'a lista traz o responsável e o bloqueio');
:como_gesto
select "SE".vst_concluir_manutencao(:mh) as vconf \gset
:dono
select teste.ok(:'vconf' <> '', 'concluir pede a vistoria de conferência');
select teste.ok((select v."DT_AGENDADA" = :'hoje'::date and t."CD_TIPO_VISTORIA" = 'ROTINA' and v."TP_STATUS" = 'AGENDADA' and v."ID_USUARIO" = '00000000-0000-4000-8000-0000000000a5'
                 from "VST_VISTORIA" v join "VST_TIPO_VISTORIA" t on t."ID_TIPO_VISTORIA" = v."ID_TIPO_VISTORIA" where v."ID_VISTORIA" = :'vconf'), 'a conferência é uma vistoria de Rotina de hoje para o responsável');
select teste.ok((select m."TP_STATUS" = 'CONCLUIDA' and m."DT_CONCLUSAO" is not null and m."DT_FIM" = :'hoje'::date + 1 and m."ID_VISTORIA_CONFERENCIA" = :'vconf'
                 and b."DT_FIM" = :'hoje'::date + 1 from "VST_MANUTENCAO" m join "SIT_BLOQUEIO" b on b."ID_BLOQUEIO" = m."ID_BLOQUEIO" where m."ID_MANUTENCAO" = :mh), 'concluir antes do fim encurta o período e o bloqueio (fica o histórico)');
select teste.ok((select tp_situacao = 'LIBERADO' from "SE".vst_config_unidade(:ua)), 'concluída: o chalé volta a LIBERADO');
:como_gesto
select teste.erro(format($q$select "SE".vst_concluir_manutencao(%s)$q$, :mh), 'manutencao_encerrada', 'concluída não conclui de novo');

-- sem previsão de término e sem conferência
select "SE".vst_criar_manutencao(:ua, 'Obra no deck', null, :'hoje'::date, null, true, null, null, true) as ms \gset
:dono
select teste.ok((select b."DT_FIM" = :'hoje'::date + 365 from "VST_MANUTENCAO" m join "SIT_BLOQUEIO" b on b."ID_BLOQUEIO" = m."ID_BLOQUEIO" where m."ID_MANUTENCAO" = :ms), 'sem previsão de fim: fechado por 1 ano até concluir');
:como_gesto
select "SE".vst_concluir_manutencao(:ms, false) is null as sem_conf \gset
:dono
select teste.ok(:'sem_conf' = 't' and (select b."DT_FIM" = :'hoje'::date + 1 from "VST_MANUTENCAO" m join "SIT_BLOQUEIO" b on b."ID_BLOQUEIO" = m."ID_BLOQUEIO" where m."ID_MANUTENCAO" = :ms), 'concluir sem conferência; o bloqueio termina amanhã');

-- planejada que chega à data vira EM_ANDAMENTO ao listar
insert into "VST_MANUTENCAO" ("ID_UNIDADE", "NM_TITULO", "DT_INI", "DT_FIM", "TP_STATUS") values (:ua, 'Jardim', :'hoje'::date, :'hoje'::date + 3, 'PLANEJADA');
:como_gesto
select teste.ok((select tp_status = 'EM_ANDAMENTO' from "SE".vst_manutencoes(:'hoje'::date, :'hoje'::date + 10, :ua) where nm_titulo = 'Jardim'), 'planejada que chegou à data aparece EM_ANDAMENTO');
:dono
delete from "VST_MANUTENCAO" where "ID_UNIDADE" = :ua and "NM_TITULO" = 'Jardim';

-- gestão marca o chalé em MANUTENCAO: agora fecha as datas no site (antes só mudava a etiqueta)
:como_gesto
select "SE".vst_alterar_situacao_unidade(:ua, 'MANUTENCAO');
:dono
select teste.ok((select count(*) = 1 from "VST_MANUTENCAO" m join "SIT_BLOQUEIO" b on b."ID_BLOQUEIO" = m."ID_BLOQUEIO"
                 where m."ID_UNIDADE" = :ua and m."TP_STATUS" = 'EM_ANDAMENTO' and m."DT_FIM" is null and b."TP_MOTIVO" = 'MANUTENCAO' and b."DT_INI" = :'hoje'::date), 'situação MANUTENCAO pela gestão abre uma manutenção com bloqueio no site');
:como_gesto
select "SE".vst_alterar_situacao_unidade(:ua, 'MANUTENCAO');
:dono
select teste.ok((select count(*) = 1 from "VST_MANUTENCAO" where "ID_UNIDADE" = :ua and "TP_STATUS" = 'EM_ANDAMENTO'), 'repetir MANUTENCAO não abre outra manutenção');
:como_gesto
select "SE".vst_alterar_situacao_unidade(:ua, 'LIBERADO');
:dono
select teste.ok((select count(*) = 0 from "VST_MANUTENCAO" where "ID_UNIDADE" = :ua and "TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO'))
                and (select "TP_SITUACAO" = 'LIBERADO' from "VST_UNIDADE" where "ID_UNIDADE" = :ua)
                and (select count(*) = 0 from "SIT_BLOQUEIO" where "ID_UNIDADE" = :ua and "TP_MOTIVO" = 'MANUTENCAO' and "DT_FIM" > :'hoje'::date + 1), 'LIBERADO conclui a manutenção e encerra o bloqueio (amanhã)');

-- ocorrência crítica de vistoria abre a manutenção (provisória de 7 dias) e liberar encerra
select "ID_OCORRENCIA" as oc from "VST_OCORRENCIA" where "ID_UNIDADE" = :ua order by "ID_OCORRENCIA" limit 1 \gset
update "VST_OCORRENCIA" set "ID_BLOQUEIO" = null where "ID_OCORRENCIA" = :oc;
select "SE".vst_criar_bloqueio_manutencao(:oc) as bq \gset
select teste.ok((select m."TP_STATUS" = 'EM_ANDAMENTO' and m."ID_OCORRENCIA" = :oc and m."DT_FIM" = :'hoje'::date + 7 and m."ID_BLOQUEIO" = :bq
                 and (select o."ID_BLOQUEIO" = :bq from "VST_OCORRENCIA" o where o."ID_OCORRENCIA" = :oc) from "VST_MANUTENCAO" m where m."ID_BLOQUEIO" = :bq), 'ocorrência crítica abre manutenção ligada ao bloqueio de 7 dias');
select teste.ok("SE".vst_criar_bloqueio_manutencao(:oc) = :bq and (select count(*) = 1 from "VST_MANUTENCAO" where "ID_UNIDADE" = :ua and "TP_STATUS" = 'EM_ANDAMENTO'), 'chamar de novo não duplica manutenção nem bloqueio');
select "SE".vst_mudar_situacao(:ua, 'LIBERADO', 'GESTOR');
select teste.ok((select m."TP_STATUS" = 'CONCLUIDA' and b."DT_FIM" = :'hoje'::date + 1 from "VST_MANUTENCAO" m join "SIT_BLOQUEIO" b on b."ID_BLOQUEIO" = m."ID_BLOQUEIO" where m."ID_BLOQUEIO" = :bq), 'liberar conclui a manutenção da ocorrência: bloqueio até amanhã');

-- auditoria: o autor das mudanças fica registrado
select teste.ok((select count(*) > 0 from "VST_AUDITORIA" where "NM_TABELA" = 'VST_MANUTENCAO'), 'a manutenção é auditada com o autor');

\echo '── 12. Limpeza dos ajudantes'
delete from "VST_MANUTENCAO" where "ID_UNIDADE" = :ua;
drop schema teste cascade;
reset role;
\echo 'TODOS OS TESTES PASSARAM'
