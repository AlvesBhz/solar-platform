-- Simulação de ataques ao sistema de reservas e preços (banco de TESTE, nunca produção).
-- Ordem: simulado_supabase.sql, schema.sql, seed_exemplo.sql, migracao_vistorias.sql, migracao_precos_gestao.sql,
-- migracao_pacotes.sql, migracao_auditoria_seguranca.sql, este. Cada ataque precisa ser RECUSADO; qualquer sucesso aborta.
\set ON_ERROR_STOP on
\set QUIET on
set client_min_messages = notice;
set search_path = "SE", extensions, public;
create schema if not exists teste;
grant usage on schema teste to public;
create or replace function teste.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin if p_cond is not true then raise exception 'FALHOU: %', p_msg; end if; raise notice 'ok  %', p_msg; end $$;
-- o ataque tem de dar erro; qualquer erro serve (permissão, regra ou RLS), mas sucesso é falha
create or replace function teste.recusa(p_sql text, p_msg text) returns void language plpgsql as $$
declare v_m text; v_n bigint;
begin
  begin execute p_sql; get diagnostics v_n = row_count;
  exception when others then get stacked diagnostics v_m = message_text; raise notice 'ok  % (recusado: %)', p_msg, left(v_m, 60); return; end;
  if v_n = 0 and p_sql ~* '^\s*(update|delete)' then raise notice 'ok  % (RLS: 0 linhas afetadas)', p_msg; return; end if;
  raise exception 'FALHOU: % — o ataque passou (% linhas)', p_msg, v_n;
end $$;
grant execute on all functions in schema teste to public;

\set dono       'reset role;'
\set como_anon  'reset role; set role anon;'
\set como_ana   'select set_config(''request.jwt.claims'', ''{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated"}'', false); reset role; set role authenticated;'

:dono
insert into auth.users (id, email) values ('00000000-0000-4000-8000-0000000000b1', 'vistoriador@exemplo.invalid');
insert into "VST_USUARIO" ("ID_USUARIO", "NM_USUARIO", "CD_LOGIN", "CD_CPF", "TP_PERFIL", "SG_ATIVO")
  values ('00000000-0000-4000-8000-0000000000b1', 'Vistoriador (teste)', 'vist.teste', null, 'ASSESSOR', true);
select "ID_UNIDADE" as ua from "SIT_UNIDADE" where "CD_UNIDADE" = 'casa-do-mirante' \gset
-- uma pré-reserva legítima para servir de alvo (pelo caminho do site: criar + confirmar)
select cd_reserva as cd from criar_pre_reserva('casa-do-mirante', '2027-05-10', '2027-05-12', 2, 0, 0, 0) \gset
select vl_total as total, vl_sinal as sinal from confirmar_reserva(:'cd', 'Hóspede Teste', 'h@exemplo.invalid', '31999990000', 'BR',
  '52998224725', null, null, null, null, null, '1990-01-01') \gset
select teste.ok(:sinal > 0 and :total >= :sinal, 'alvo: pré-reserva criada pelo caminho do site, com sinal calculado no banco');

\echo '── 1. Visitante anônimo tentando mexer em valores'
:como_anon
select teste.recusa($$update "SE"."SIT_TARIFA" set "VL_NOITE" = 1$$, 'anon: baixar a diária (UPDATE SIT_TARIFA)');
select teste.recusa($$update "SE"."SIT_RESERVA" set "VL_SINAL" = 1, "VL_TOTAL" = 1$$, 'anon: baixar o valor da reserva');
select teste.recusa($$update "SE"."SIT_RESERVA" set "TP_STATUS" = 'CONFIRMADA'$$, 'anon: confirmar a própria reserva sem pagar');
select teste.recusa(format($$insert into "SE"."SIT_PAGAMENTO" ("ID_RESERVA","TP_PARCELA","TP_PROVEDOR","TP_METODO","VL_PAGAMENTO","TP_STATUS","DT_PAGAMENTO","NM_REGISTRADO_POR")
  select "ID_RESERVA",'SINAL','MANUAL','PIX',1,'RECEBIDO',now(),'x' from "SE"."SIT_RESERVA" where "CD_RESERVA" = %L$$, :'cd'), 'anon: lançar pagamento falso');
select teste.recusa(format($$select * from "SE".confirmar_sinal(%L, 'x', 'E123456789', 99999)$$, :'cd'), 'anon: chamar confirmar_sinal');
select teste.recusa($$select * from "SE".criar_pre_reserva('casa-do-mirante','2027-06-01','2027-06-03',2,0,0,0)$$, 'anon: criar pré-reserva direto no banco (sem limite nem captcha)');
select teste.recusa($$select * from "SE"."SIT_HOSPEDE"$$, 'anon: ler CPF, e-mail e telefone dos hóspedes');
select teste.recusa($$select * from "SE"."SIT_DOCUMENTO"$$, 'anon: ler a lista de documentos enviados');
select teste.recusa(format($$select * from "SE".prc_salvar_ajustes(%s, array['2027-07-01'::date], 1, null, false, false, false, 'ataque')$$, :ua), 'anon: diária de R$ 1 pela gestão de preços');
select teste.recusa(format($$select * from "SE".prc_salvar_pacote(null, %s, 'Pacote R$1', '2027-08-01', 2, 1, true)$$, :ua), 'anon: pacote de R$ 1');
select teste.recusa($$delete from "SE"."SIT_BLOQUEIO"$$, 'anon: apagar bloqueios da agenda');
select teste.recusa($$select "SE".registrar_tentativa('x', 1000000)$$, 'anon: zerar o próprio limite de tentativas');

\echo '── 2. Usuário do Inspect sem perfil de administrador'
:como_ana
select teste.recusa($$update "SE"."VST_USUARIO" set "TP_PERFIL" = 'ADMIN' where "ID_USUARIO" = auth.uid()$$, 'vistoriador: se promover a ADMIN');
select teste.recusa($$insert into "SE"."VST_USUARIO" ("ID_USUARIO","NM_USUARIO","CD_LOGIN","TP_PERFIL","SG_ATIVO") values (gen_random_uuid(),'x','x.atk','ADMIN',true)$$, 'vistoriador: criar um ADMIN');
select teste.recusa(format($$select * from "SE".prc_salvar_ajustes(%s, array['2027-07-01'::date], 1, null, false, false, false, 'ataque')$$, :ua), 'vistoriador: baixar a diária para R$ 1');
select teste.recusa(format($$select * from "SE".prc_salvar_tarifa(null, %s, 'Tarifa ataque', '2027-01-01', '2027-12-31', 999, 1, 1, 2, 0, 0, 0, 0, 1, true, array[5,6]::smallint[])$$, :ua), 'vistoriador: tarifa de prioridade máxima a R$ 1');
select teste.recusa(format($$select * from "SE".prc_salvar_pacote(null, %s, 'Pacote R$1', '2027-08-01', 2, 1, true)$$, :ua), 'vistoriador: pacote de R$ 1');
select teste.recusa($$update "SE"."SIT_RESERVA" set "VL_SINAL" = 1$$, 'vistoriador: alterar o sinal de uma reserva');
select teste.recusa($$select * from "SE"."SIT_HOSPEDE"$$, 'vistoriador: ler dados pessoais dos hóspedes');
select teste.recusa(format($$select * from "SE".confirmar_sinal(%L, 'x', 'E123456789', 99999)$$, :'cd'), 'vistoriador: confirmar sinal');

\echo '── 3. Golpes na confirmação do Pix (equipe confirmando com o extrato)'
:dono
set role service_role;
select teste.recusa(format($$select * from "SE".confirmar_sinal(%L, 'Equipe', 'E00000001', %s)$$, :'cd', :sinal - 0.01), 'Pix de valor menor que o sinal');
select teste.recusa(format($$select * from "SE".confirmar_sinal(%L, 'Equipe', '123', %s)$$, :'cd', :sinal), 'confirmar sem o id da transação do extrato');
select teste.recusa(format($$select * from "SE".confirmar_sinal(%L, '  ', 'E00000001', %s)$$, :'cd', :sinal), 'confirmar sem dizer quem conferiu');
select teste.ok((select tp_status from "SE".confirmar_sinal(:'cd', 'Equipe', 'E00000ATK1', :sinal)) = 'CONFIRMADA', 'Pix correto confirma a reserva');
select cd_reserva as cd2 from "SE".criar_pre_reserva('casa-do-mirante', '2027-05-20', '2027-05-22', 2, 0, 0, 0) \gset
select vl_sinal as sinal2 from "SE".confirmar_reserva(:'cd2', 'Outro Hóspede', 'o@exemplo.invalid', '31999990001', 'BR',
  '11144477735', null, null, null, null, null, '1990-01-01') \gset
select teste.recusa(format($$select * from "SE".confirmar_sinal(%L, 'Equipe', 'E00000ATK1', %s)$$, :'cd2', :sinal2), 'mesmo comprovante Pix usado em outra reserva');
select teste.recusa(format($$select * from "SE".confirmar_sinal(%L, 'Equipe', 'E00000ATK2', %s)$$, :'cd', :sinal), 'confirmar duas vezes a mesma reserva');
reset role;
\echo 'TODOS OS ATAQUES FORAM RECUSADOS'
