-- Manutenção como cadastro próprio, separada da vistoria (decisão de 11/12/2026).
--   • Vistoria = visita com UMA data (checklist, fotos, ocorrências). Manutenção = serviço com início e, em geral, fim.
--   • VST_MANUTENCAO guarda o período, o responsável e o status (PLANEJADA, EM_ANDAMENTO, CONCLUIDA, CANCELADA).
--   • Quando bloqueia a venda (padrão), a manutenção cria, estende, encurta e encerra sozinha o bloqueio SIT_BLOQUEIO (motivo MANUTENCAO)
--     do site; as tabelas do site não mudam. A ligação é por referência (ID_BLOQUEIO).
--   • A situação MANUTENCAO do chalé passa a ser calculada pela manutenção ativa (vst_config_unidade); colocar o chalé em
--     MANUTENCAO pela gestão agora abre uma manutenção com bloqueio (antes só mudava a etiqueta e o site seguia vendendo).
--   • A ocorrência crítica de uma vistoria abre a manutenção automaticamente (provisória de 7 dias, como antes).
--   • Concluir pode pedir uma vistoria de conferência (tipo Rotina, hoje) antes de o chalé voltar à venda.
-- Rodar DEPOIS de migracao_vistorias.sql (e da migracao_agenda.sql, se for usada) e sempre por último: ela redefine
-- vst_config_unidade, vst_criar_bloqueio_manutencao e vst_mudar_situacao. Rodar de novo é seguro (idempotente).
begin;
set local search_path = "SE", extensions, pg_temp;

do $$ begin
  if to_regclass('"SE"."VST_OCORRENCIA"') is null or to_regprocedure('"SE".vst_criar_bloqueio_manutencao(bigint, date)') is null then
    raise exception 'Rode antes migracao_vistorias.sql.';
  end if;
end $$;

-- ── VST_MANUTENCAO ──────────────────────────────────────────────────────
create table if not exists "VST_MANUTENCAO" (
  "ID_MANUTENCAO"           bigint generated always as identity,
  "ID_UNIDADE"              bigint not null,
  "NM_TITULO"               text not null,
  "DS_DESCRICAO"            text,
  "DT_INI"                  date not null,                     -- primeira noite do chalé fora de uso
  "DT_FIM"                  date,                              -- dia seguinte à última noite (como em SIT_BLOQUEIO); vazio = sem previsão de término
  "TP_STATUS"               text not null default 'PLANEJADA',
  "SG_BLOQUEIA_VENDA"       boolean not null default true,     -- fecha as datas no site
  "ID_RESPONSAVEL"          uuid,
  "ID_OCORRENCIA"           bigint,                            -- ocorrência de vistoria que originou, quando houver
  "ID_BLOQUEIO"             bigint,                            -- bloqueio criado no site (gerido só por estas funções)
  "ID_VISTORIA_CONFERENCIA" uuid,
  "DT_CONCLUSAO"            timestamptz,
  "DT_CRIACAO"              timestamptz not null default now(),
  "DT_ATUALIZACAO"          timestamptz not null default now(),
  constraint "PK_VST_MANUTENCAO" primary key ("ID_MANUTENCAO"),
  constraint "FK_VST_MANUTENCAO_SIT_UNIDADE" foreign key ("ID_UNIDADE") references "SIT_UNIDADE" ("ID_UNIDADE") on delete cascade,
  constraint "FK_VST_MANUTENCAO_VST_USUARIO" foreign key ("ID_RESPONSAVEL") references "VST_USUARIO" ("ID_USUARIO") on delete set null,
  constraint "FK_VST_MANUTENCAO_VST_OCORRENCIA" foreign key ("ID_OCORRENCIA") references "VST_OCORRENCIA" ("ID_OCORRENCIA") on delete set null,
  constraint "FK_VST_MANUTENCAO_SIT_BLOQUEIO" foreign key ("ID_BLOQUEIO") references "SIT_BLOQUEIO" ("ID_BLOQUEIO") on delete set null,
  constraint "FK_VST_MANUTENCAO_VST_VISTORIA" foreign key ("ID_VISTORIA_CONFERENCIA") references "VST_VISTORIA" ("ID_VISTORIA") on delete set null,
  constraint "CK_VST_MANUTENCAO_TP_STATUS" check ("TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO', 'CONCLUIDA', 'CANCELADA')),
  constraint "CK_VST_MANUTENCAO_PERIODO" check ("DT_FIM" is null or "DT_FIM" > "DT_INI"),
  constraint "CK_VST_MANUTENCAO_TITULO" check (length("NM_TITULO") between 1 and 120),
  constraint "CK_VST_MANUTENCAO_DESCRICAO" check ("DS_DESCRICAO" is null or length("DS_DESCRICAO") <= 1000),
  constraint "CK_VST_MANUTENCAO_CONCLUSAO" check (("TP_STATUS" = 'CONCLUIDA') = ("DT_CONCLUSAO" is not null))
);
create index if not exists "IX_VST_MANUTENCAO_UNIDADE_STATUS" on "VST_MANUTENCAO" ("ID_UNIDADE", "TP_STATUS");
create index if not exists "IX_VST_MANUTENCAO_ID_RESPONSAVEL" on "VST_MANUTENCAO" ("ID_RESPONSAVEL");
create index if not exists "IX_VST_MANUTENCAO_ID_OCORRENCIA" on "VST_MANUTENCAO" ("ID_OCORRENCIA");
create index if not exists "IX_VST_MANUTENCAO_ID_BLOQUEIO" on "VST_MANUTENCAO" ("ID_BLOQUEIO");
create index if not exists "IX_VST_MANUTENCAO_ID_VISTORIA" on "VST_MANUTENCAO" ("ID_VISTORIA_CONFERENCIA");

alter table "VST_MANUTENCAO" enable row level security;
revoke all on "VST_MANUTENCAO" from public, anon, authenticated;
grant all on "VST_MANUTENCAO" to service_role;
grant select on "VST_MANUTENCAO" to authenticated;
drop policy if exists "VST_MANUTENCAO_SELECT" on "VST_MANUTENCAO";
create policy "VST_MANUTENCAO_SELECT" on "VST_MANUTENCAO" for select to authenticated using ("SE".vst_pode_gerir_unidade("ID_UNIDADE"));
drop trigger if exists "TG_VST_MANUTENCAO_AUTOR" on "VST_MANUTENCAO";
create trigger "TG_VST_MANUTENCAO_AUTOR" after insert or update or delete on "VST_MANUTENCAO" for each row execute function "SE".vst_auditar_autor();
drop trigger if exists "TG_VST_MANUTENCAO_AUDITORIA" on "VST_MANUTENCAO";
create trigger "TG_VST_MANUTENCAO_AUDITORIA" after insert or update or delete on "VST_MANUTENCAO" for each row execute function "SE".auditar();

-- ── internas (sem checagem de perfil: quem chama já conferiu) ────────────

-- fecha ou abre as datas no site conforme o estado da manutenção
create or replace function vst_mnt_sincronizar(p_id bigint)
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare m "VST_MANUTENCAO"%rowtype; v_hoje date; v_fim date; v_obs text; v_bloq bigint;
begin
  select * into m from "VST_MANUTENCAO" where "ID_MANUTENCAO" = p_id for update;
  if not found then return; end if;
  v_hoje := "SE".vst_hoje(m."ID_UNIDADE");
  v_obs := left(case when m."ID_OCORRENCIA" is not null then 'Vistoria · ocorrência ' || m."ID_OCORRENCIA" || ': ' || m."NM_TITULO"
                     else 'Manutenção: ' || m."NM_TITULO" end, 300);
  if m."TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO') and m."SG_BLOQUEIA_VENDA" then
    v_fim := coalesce(m."DT_FIM", greatest(m."DT_INI", v_hoje) + 365);          -- sem previsão: fechado por 1 ano ou até concluir
    if m."ID_BLOQUEIO" is null then
      insert into "SIT_BLOQUEIO" ("ID_UNIDADE", "DT_INI", "DT_FIM", "TP_MOTIVO", "DS_OBSERVACAO")
      values (m."ID_UNIDADE", m."DT_INI", v_fim, 'MANUTENCAO', v_obs) returning "ID_BLOQUEIO" into v_bloq;
      update "VST_MANUTENCAO" set "ID_BLOQUEIO" = v_bloq where "ID_MANUTENCAO" = p_id;
      update "VST_OCORRENCIA" set "ID_BLOQUEIO" = v_bloq where "ID_OCORRENCIA" = m."ID_OCORRENCIA" and "ID_BLOQUEIO" is null;
    else
      update "SIT_BLOQUEIO" set "DT_INI" = m."DT_INI", "DT_FIM" = v_fim, "DS_OBSERVACAO" = v_obs where "ID_BLOQUEIO" = m."ID_BLOQUEIO";
    end if;
  elsif m."ID_BLOQUEIO" is not null then
    if m."TP_STATUS" = 'CONCLUIDA' and m."DT_FIM" is not null then
      update "SIT_BLOQUEIO" set "DT_FIM" = m."DT_FIM" where "ID_BLOQUEIO" = m."ID_BLOQUEIO";   -- fica no histórico até o último dia fechado
    else
      delete from "SIT_BLOQUEIO" where "ID_BLOQUEIO" = m."ID_BLOQUEIO";                        -- cancelada ou sem bloqueio: as datas voltam à venda
    end if;
  end if;
end;
$$;

-- a situação do chalé segue a manutenção: ativa hoje = MANUTENCAO; acabou e nada mais crítico aberto = LIBERADO
create or replace function vst_mnt_reavaliar(p_id_unidade bigint)
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_hoje date := "SE".vst_hoje(p_id_unidade);
begin
  if exists (select 1 from "VST_MANUTENCAO" m where m."ID_UNIDADE" = p_id_unidade and m."TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO')
               and m."DT_INI" <= v_hoje and (m."DT_FIM" is null or m."DT_FIM" > v_hoje)) then
    perform "SE".vst_aplicar_situacao(p_id_unidade, 'MANUTENCAO');
  elsif coalesce((select vu."TP_SITUACAO" from "VST_UNIDADE" vu where vu."ID_UNIDADE" = p_id_unidade), 'LIBERADO') = 'MANUTENCAO'
        and not exists (select 1 from "VST_OCORRENCIA" o where o."ID_UNIDADE" = p_id_unidade and o."TP_GRAVIDADE" = 'CRITICA' and o."TP_STATUS" in ('ABERTA', 'EM_TRATAMENTO')) then
    perform "SE".vst_aplicar_situacao(p_id_unidade, 'LIBERADO');
  end if;
end;
$$;

-- valida os dados de criar/atualizar
create or replace function vst_mnt_validar(p_id_unidade bigint, p_nm_titulo text, p_ds_descricao text, p_dt_ini date, p_dt_fim date,
                                           p_id_responsavel uuid, p_id_ocorrencia bigint)
returns void language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
declare v_hoje date := "SE".vst_hoje(p_id_unidade);
begin
  if length(btrim(coalesce(p_nm_titulo, ''))) not between 3 and 120 then raise exception 'titulo_invalido' using errcode = 'P0001'; end if;
  if length(coalesce(p_ds_descricao, '')) > 1000 then raise exception 'descricao_longa' using errcode = 'P0001'; end if;
  if p_dt_ini is null or (p_dt_fim is not null and p_dt_fim <= p_dt_ini) or (p_dt_fim is not null and p_dt_fim - p_dt_ini > 366) then
    raise exception 'periodo_invalido' using errcode = 'P0001';
  end if;
  if p_dt_ini < v_hoje - 30 then raise exception 'data_passada' using errcode = 'P0001'; end if;
  if p_id_responsavel is not null and not "SE".vst_alcanca_unidade(p_id_responsavel, p_id_unidade) then raise exception 'responsavel_invalido' using errcode = 'P0001'; end if;
  if p_id_ocorrencia is not null and not exists (select 1 from "VST_OCORRENCIA" o where o."ID_OCORRENCIA" = p_id_ocorrencia and o."ID_UNIDADE" = p_id_unidade) then
    raise exception 'ocorrencia_invalida' using errcode = 'P0001';
  end if;
end;
$$;

-- encerra uma manutenção (também chamada ao liberar o chalé): a data de fim vira "hoje + 1" no máximo; devolve a vistoria de conferência, se pedida
create or replace function vst_mnt_concluir(p_id bigint, p_pedir_conferencia boolean default false)
returns uuid language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare m "VST_MANUTENCAO"%rowtype; v_hoje date; v_vist uuid;
begin
  select * into m from "VST_MANUTENCAO" where "ID_MANUTENCAO" = p_id for update;
  if not found then raise exception 'manutencao_inexistente' using errcode = 'P0001'; end if;
  if m."TP_STATUS" not in ('PLANEJADA', 'EM_ANDAMENTO') then raise exception 'manutencao_encerrada' using errcode = 'P0001'; end if;
  v_hoje := "SE".vst_hoje(m."ID_UNIDADE");
  if m."DT_INI" > v_hoje then raise exception 'manutencao_nao_iniciada' using errcode = 'P0001'; end if;
  if p_pedir_conferencia then
    begin
      v_vist := "SE".vst_criar_vistoria(m."ID_UNIDADE", 'ROTINA', v_hoje, null, null, m."ID_RESPONSAVEL");
      if exists (select 1 from information_schema.columns where table_schema = 'SE' and table_name = 'VST_VISTORIA' and column_name = 'DS_INSTRUCAO') then
        execute 'update "SE"."VST_VISTORIA" set "DS_INSTRUCAO" = $1 where "ID_VISTORIA" = $2'
          using left('Conferência após a manutenção: ' || m."NM_TITULO", 1000), v_vist;
      end if;
    exception when others then v_vist := null;                                 -- sem tipo Rotina ativo ou responsável que não faz Rotina: conclui sem a conferência
    end;
  end if;
  update "VST_MANUTENCAO" set "TP_STATUS" = 'CONCLUIDA', "DT_CONCLUSAO" = now(), "ID_VISTORIA_CONFERENCIA" = v_vist, "DT_ATUALIZACAO" = now(),
         "DT_FIM" = least(coalesce("DT_FIM", date 'infinity'), greatest(v_hoje + 1, "DT_INI" + 1))
   where "ID_MANUTENCAO" = p_id;
  perform "SE".vst_mnt_sincronizar(p_id);
  perform "SE".vst_mnt_reavaliar(m."ID_UNIDADE");
  return v_vist;
end;
$$;

-- reservas que já ocupam o período (só código e datas; nunca dados do hóspede)
create or replace function vst_mnt_conflitos(p_id_unidade bigint, p_dt_ini date, p_dt_fim date default null)
returns table (cd_reserva text, dt_checkin date, dt_checkout date, tp_status text)
language plpgsql stable security definer set search_path = "SE", extensions, pg_temp as $$
begin
  if not "SE".vst_pode_gerir_unidade(p_id_unidade) then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  return query
    select r."CD_RESERVA", r."DT_CHECKIN", r."DT_CHECKOUT", r."TP_STATUS"
    from "SIT_RESERVA" r
    where r."ID_UNIDADE" = p_id_unidade and p_dt_ini is not null
      and daterange(r."DT_CHECKIN", r."DT_CHECKOUT") && daterange(p_dt_ini, coalesce(p_dt_fim, p_dt_ini + 366))
      and (r."TP_STATUS" = 'CONFIRMADA' or (r."TP_STATUS" = 'PENDENTE' and r."DT_EXPIRA" > now()))
    order by r."DT_CHECKIN";
end;
$$;

-- ── funções do app (gestão) ─────────────────────────────────────────────
create or replace function vst_criar_manutencao(p_id_unidade bigint, p_nm_titulo text, p_ds_descricao text, p_dt_ini date, p_dt_fim date,
                                                p_sg_bloqueia boolean default true, p_id_responsavel uuid default null, p_id_ocorrencia bigint default null,
                                                p_confirmar_conflito boolean default false)
returns bigint language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_id bigint; v_hoje date;
begin
  if not "SE".vst_pode_gerir_unidade(p_id_unidade) then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  perform "SE".vst_mnt_validar(p_id_unidade, p_nm_titulo, p_ds_descricao, p_dt_ini, p_dt_fim, p_id_responsavel, p_id_ocorrencia);
  if coalesce(p_sg_bloqueia, true) and not coalesce(p_confirmar_conflito, false)
     and exists (select 1 from "SE".vst_mnt_conflitos(p_id_unidade, p_dt_ini, p_dt_fim)) then
    raise exception 'ha_reserva' using errcode = 'P0001';            -- há hóspede no período: a gestão confirma que quer fechar mesmo assim
  end if;
  v_hoje := "SE".vst_hoje(p_id_unidade);
  insert into "VST_MANUTENCAO" ("ID_UNIDADE", "NM_TITULO", "DS_DESCRICAO", "DT_INI", "DT_FIM", "TP_STATUS", "SG_BLOQUEIA_VENDA", "ID_RESPONSAVEL", "ID_OCORRENCIA")
  values (p_id_unidade, btrim(p_nm_titulo), nullif(btrim(coalesce(p_ds_descricao, '')), ''), p_dt_ini, p_dt_fim,
          case when p_dt_ini <= v_hoje then 'EM_ANDAMENTO' else 'PLANEJADA' end, coalesce(p_sg_bloqueia, true), p_id_responsavel, p_id_ocorrencia)
  returning "ID_MANUTENCAO" into v_id;
  perform "SE".vst_mnt_sincronizar(v_id);
  perform "SE".vst_mnt_reavaliar(p_id_unidade);
  return v_id;
end;
$$;

create or replace function vst_atualizar_manutencao(p_id bigint, p_nm_titulo text, p_ds_descricao text, p_dt_ini date, p_dt_fim date,
                                                    p_sg_bloqueia boolean default true, p_id_responsavel uuid default null,
                                                    p_confirmar_conflito boolean default false)
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare m "VST_MANUTENCAO"%rowtype; v_hoje date;
begin
  select * into m from "VST_MANUTENCAO" where "ID_MANUTENCAO" = p_id for update;
  if not found then raise exception 'manutencao_inexistente' using errcode = 'P0001'; end if;
  if not "SE".vst_pode_gerir_unidade(m."ID_UNIDADE") then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  if m."TP_STATUS" not in ('PLANEJADA', 'EM_ANDAMENTO') then raise exception 'manutencao_encerrada' using errcode = 'P0001'; end if;
  perform "SE".vst_mnt_validar(m."ID_UNIDADE", p_nm_titulo, p_ds_descricao, p_dt_ini, p_dt_fim, p_id_responsavel, m."ID_OCORRENCIA");
  if coalesce(p_sg_bloqueia, true) and not coalesce(p_confirmar_conflito, false)
     and exists (select 1 from "SE".vst_mnt_conflitos(m."ID_UNIDADE", p_dt_ini, p_dt_fim)) then
    raise exception 'ha_reserva' using errcode = 'P0001';
  end if;
  v_hoje := "SE".vst_hoje(m."ID_UNIDADE");
  update "VST_MANUTENCAO" set "NM_TITULO" = btrim(p_nm_titulo), "DS_DESCRICAO" = nullif(btrim(coalesce(p_ds_descricao, '')), ''), "DT_INI" = p_dt_ini, "DT_FIM" = p_dt_fim,
         "SG_BLOQUEIA_VENDA" = coalesce(p_sg_bloqueia, true), "ID_RESPONSAVEL" = p_id_responsavel,
         "TP_STATUS" = case when p_dt_ini <= v_hoje then 'EM_ANDAMENTO' else 'PLANEJADA' end, "DT_ATUALIZACAO" = now()
   where "ID_MANUTENCAO" = p_id;
  perform "SE".vst_mnt_sincronizar(p_id);
  perform "SE".vst_mnt_reavaliar(m."ID_UNIDADE");
end;
$$;

create or replace function vst_concluir_manutencao(p_id bigint, p_pedir_conferencia boolean default true)
returns uuid language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_unidade bigint;
begin
  select "ID_UNIDADE" into v_unidade from "VST_MANUTENCAO" where "ID_MANUTENCAO" = p_id;
  if v_unidade is null then raise exception 'manutencao_inexistente' using errcode = 'P0001'; end if;
  if not "SE".vst_pode_gerir_unidade(v_unidade) then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  return "SE".vst_mnt_concluir(p_id, coalesce(p_pedir_conferencia, true));
end;
$$;

create or replace function vst_cancelar_manutencao(p_id bigint)
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare m "VST_MANUTENCAO"%rowtype;
begin
  select * into m from "VST_MANUTENCAO" where "ID_MANUTENCAO" = p_id for update;
  if not found then raise exception 'manutencao_inexistente' using errcode = 'P0001'; end if;
  if not "SE".vst_pode_gerir_unidade(m."ID_UNIDADE") then raise exception 'perfil_sem_permissao' using errcode = 'P0001'; end if;
  if m."TP_STATUS" not in ('PLANEJADA', 'EM_ANDAMENTO') then raise exception 'manutencao_encerrada' using errcode = 'P0001'; end if;
  update "VST_MANUTENCAO" set "TP_STATUS" = 'CANCELADA', "DT_ATUALIZACAO" = now() where "ID_MANUTENCAO" = p_id;
  perform "SE".vst_mnt_sincronizar(p_id);
  perform "SE".vst_mnt_reavaliar(m."ID_UNIDADE");
end;
$$;

-- lista para a tela: o que se sobrepõe à janela [p_dt_ini, p_dt_fim) ou ainda está aberto; a manutenção planejada que já chegou à data vira EM_ANDAMENTO
create or replace function vst_manutencoes(p_dt_ini date, p_dt_fim date, p_id_unidade bigint default null)
returns table (id_manutencao bigint, id_unidade bigint, nm_unidade text, nm_titulo text, ds_descricao text, dt_ini date, dt_fim date, tp_status text,
               sg_bloqueia_venda boolean, id_responsavel uuid, nm_responsavel text, id_ocorrencia bigint, id_vistoria_conferencia uuid,
               dt_conclusao timestamptz, tem_bloqueio boolean)
language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
begin
  perform "SE".vst_usuario_atual();
  update "VST_MANUTENCAO" m set "TP_STATUS" = 'EM_ANDAMENTO', "DT_ATUALIZACAO" = now()
   where m."TP_STATUS" = 'PLANEJADA' and m."DT_INI" <= "SE".vst_hoje(m."ID_UNIDADE") and "SE".vst_pode_gerir_unidade(m."ID_UNIDADE");
  return query
    select m."ID_MANUTENCAO", m."ID_UNIDADE", u."NM_UNIDADE", m."NM_TITULO", m."DS_DESCRICAO", m."DT_INI", m."DT_FIM", m."TP_STATUS", m."SG_BLOQUEIA_VENDA",
           m."ID_RESPONSAVEL", r."NM_USUARIO", m."ID_OCORRENCIA", m."ID_VISTORIA_CONFERENCIA", m."DT_CONCLUSAO", m."ID_BLOQUEIO" is not null
    from "VST_MANUTENCAO" m
    join "SIT_UNIDADE" u on u."ID_UNIDADE" = m."ID_UNIDADE"
    left join "VST_USUARIO" r on r."ID_USUARIO" = m."ID_RESPONSAVEL"
    where "SE".vst_pode_gerir_unidade(m."ID_UNIDADE") and (p_id_unidade is null or m."ID_UNIDADE" = p_id_unidade)
      and (m."TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO') or daterange(m."DT_INI", coalesce(m."DT_FIM", m."DT_INI" + 1)) && daterange(p_dt_ini, p_dt_fim))
    order by m."DT_INI", m."ID_MANUTENCAO";
end;
$$;

-- ── redefinições (a vistoria e a situação do chalé passam a usar a manutenção) ──
create or replace function vst_config_unidade(p_id_unidade bigint)
returns table (id_propriedade bigint, tp_validacao text, vl_latitude numeric, vl_longitude numeric, qtde_raio_metros int,
               qtde_precisao_max_metros int, qtde_minutos_min_vistoria int, ds_fuso_horario text, cd_hash_qr text, tp_situacao text)
language sql stable security definer set search_path = "SE", extensions, pg_temp as $$
  select u."ID_PROPRIEDADE",
         coalesce(vu."TP_VALIDACAO", vp."TP_VALIDACAO", 'QR_E_GPS'),
         case when vu."VL_LATITUDE" is not null then vu."VL_LATITUDE" else vp."VL_LATITUDE" end,
         case when vu."VL_LATITUDE" is not null then vu."VL_LONGITUDE" else vp."VL_LONGITUDE" end,
         coalesce(vu."QTDE_RAIO_METROS", vp."QTDE_RAIO_METROS", 100)::int,
         coalesce(vp."QTDE_PRECISAO_MAX_METROS", 50)::int,
         coalesce(vp."QTDE_MINUTOS_MIN_VISTORIA", 10)::int,
         p."DS_FUSO_HORARIO", vu."CD_HASH_QR",
         -- manutenção ativa hoje manda; senão vale a situação gravada
         case when exists (select 1 from "VST_MANUTENCAO" m
                           where m."ID_UNIDADE" = u."ID_UNIDADE" and m."TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO')
                             and m."DT_INI" <= (now() at time zone p."DS_FUSO_HORARIO")::date
                             and (m."DT_FIM" is null or m."DT_FIM" > (now() at time zone p."DS_FUSO_HORARIO")::date))
              then 'MANUTENCAO' else coalesce(vu."TP_SITUACAO", 'LIBERADO') end
  from "SIT_UNIDADE" u
  join "SIT_PROPRIEDADE" p on p."ID_PROPRIEDADE" = u."ID_PROPRIEDADE"
  left join "VST_PROPRIEDADE" vp on vp."ID_PROPRIEDADE" = u."ID_PROPRIEDADE"
  left join "VST_UNIDADE" vu on vu."ID_UNIDADE" = u."ID_UNIDADE"
  where u."ID_UNIDADE" = p_id_unidade
$$;

-- a ocorrência crítica abre (ou reaproveita) uma manutenção com bloqueio; a data de fim padrão continua sendo hoje + 7
create or replace function vst_criar_bloqueio_manutencao(p_id_ocorrencia bigint, p_dt_fim date default null)
returns bigint language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare o "VST_OCORRENCIA"%rowtype; m "VST_MANUTENCAO"%rowtype; v_hoje date; v_fim date; v_id bigint; v_bloq bigint;
begin
  select * into o from "VST_OCORRENCIA" where "ID_OCORRENCIA" = p_id_ocorrencia for update;
  if not found then raise exception 'ocorrencia_inexistente' using errcode = 'P0001'; end if;
  if o."ID_BLOQUEIO" is not null then return o."ID_BLOQUEIO"; end if;
  v_hoje := "SE".vst_hoje(o."ID_UNIDADE");
  v_fim := coalesce(p_dt_fim, v_hoje + 7);                     -- prazo provisório de 7 dias; liberar a unidade encurta
  if v_fim <= v_hoje then raise exception 'data_fim_invalida' using errcode = 'P0001'; end if;
  select * into m from "VST_MANUTENCAO" x
  where x."ID_UNIDADE" = o."ID_UNIDADE" and x."TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO') and x."SG_BLOQUEIA_VENDA" and x."ID_BLOQUEIO" is not null
    and x."DT_INI" <= v_hoje and (x."DT_FIM" is null or x."DT_FIM" > v_hoje)
  order by coalesce(x."DT_FIM", date 'infinity') desc limit 1;
  if found then
    if p_dt_fim is not null and m."DT_FIM" is not null and p_dt_fim > m."DT_FIM" then
      update "VST_MANUTENCAO" set "DT_FIM" = p_dt_fim, "DT_ATUALIZACAO" = now() where "ID_MANUTENCAO" = m."ID_MANUTENCAO";
      perform "SE".vst_mnt_sincronizar(m."ID_MANUTENCAO");
    end if;
    v_bloq := m."ID_BLOQUEIO";
  else
    insert into "VST_MANUTENCAO" ("ID_UNIDADE", "NM_TITULO", "DT_INI", "DT_FIM", "TP_STATUS", "SG_BLOQUEIA_VENDA", "ID_OCORRENCIA")
    values (o."ID_UNIDADE", left(coalesce(nullif(btrim(o."DS_OCORRENCIA"), ''), 'Ocorrência crítica'), 120), v_hoje, v_fim, 'EM_ANDAMENTO', true, o."ID_OCORRENCIA")
    returning "ID_MANUTENCAO" into v_id;
    perform "SE".vst_mnt_sincronizar(v_id);
    select "ID_BLOQUEIO" into v_bloq from "VST_MANUTENCAO" where "ID_MANUTENCAO" = v_id;
  end if;
  update "VST_OCORRENCIA" set "ID_BLOQUEIO" = v_bloq where "ID_OCORRENCIA" = p_id_ocorrencia;
  perform "SE".vst_aplicar_situacao(o."ID_UNIDADE", 'MANUTENCAO');
  return v_bloq;
end;
$$;

-- LIBERADO conclui as manutenções em andamento (sem ocorrência crítica aberta); MANUTENCAO pela gestão abre uma manutenção com bloqueio
create or replace function vst_mudar_situacao(p_id_unidade bigint, p_tp_situacao text, p_perfil text, p_ignorar_ocorrencia bigint default null)
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
declare v_hoje date; v_id bigint; v_m record;
begin
  if p_tp_situacao is null or p_tp_situacao not in ('EM_LIMPEZA', 'LIBERADO', 'OCUPADO', 'BLOQUEADO', 'MANUTENCAO') then
    raise exception 'situacao_invalida' using errcode = 'P0001';
  end if;
  if p_tp_situacao in ('BLOQUEADO', 'MANUTENCAO') and p_perfil not in ('GESTOR', 'ADMIN') then
    raise exception 'perfil_sem_permissao' using errcode = 'P0001';
  end if;
  v_hoje := "SE".vst_hoje(p_id_unidade);
  if p_tp_situacao = 'LIBERADO' then
    if exists (select 1 from "VST_OCORRENCIA" o
               where o."ID_UNIDADE" = p_id_unidade and o."TP_GRAVIDADE" = 'CRITICA' and o."TP_STATUS" in ('ABERTA', 'EM_TRATAMENTO')
                 and o."ID_OCORRENCIA" is distinct from p_ignorar_ocorrencia) then
      raise exception 'ocorrencias_criticas_abertas' using errcode = 'P0001';
    end if;
    for v_m in select "ID_MANUTENCAO" from "VST_MANUTENCAO"
               where "ID_UNIDADE" = p_id_unidade and "TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO') and "DT_INI" <= v_hoje loop
      perform "SE".vst_mnt_concluir(v_m."ID_MANUTENCAO", false);
    end loop;
  elsif p_tp_situacao = 'MANUTENCAO' and not exists (select 1 from "VST_MANUTENCAO" m where m."ID_UNIDADE" = p_id_unidade and m."TP_STATUS" in ('PLANEJADA', 'EM_ANDAMENTO')
                                                       and m."DT_INI" <= v_hoje and (m."DT_FIM" is null or m."DT_FIM" > v_hoje)) then
    insert into "VST_MANUTENCAO" ("ID_UNIDADE", "NM_TITULO", "DT_INI", "TP_STATUS", "SG_BLOQUEIA_VENDA")
    values (p_id_unidade, 'Chalé em manutenção (definido pela gestão)', v_hoje, 'EM_ANDAMENTO', true) returning "ID_MANUTENCAO" into v_id;
    perform "SE".vst_mnt_sincronizar(v_id);
  end if;
  perform "SE".vst_aplicar_situacao(p_id_unidade, p_tp_situacao);
end;
$$;

-- permissões
revoke all on function vst_mnt_sincronizar(bigint) from public, anon, authenticated;
revoke all on function vst_mnt_reavaliar(bigint) from public, anon, authenticated;
revoke all on function vst_mnt_validar(bigint, text, text, date, date, uuid, bigint) from public, anon, authenticated;
revoke all on function vst_mnt_concluir(bigint, boolean) from public, anon, authenticated;
revoke all on function vst_mnt_conflitos(bigint, date, date) from public, anon;
revoke all on function vst_criar_manutencao(bigint, text, text, date, date, boolean, uuid, bigint, boolean) from public, anon;
revoke all on function vst_atualizar_manutencao(bigint, text, text, date, date, boolean, uuid, boolean) from public, anon;
revoke all on function vst_concluir_manutencao(bigint, boolean) from public, anon;
revoke all on function vst_cancelar_manutencao(bigint) from public, anon;
revoke all on function vst_manutencoes(date, date, bigint) from public, anon;
grant execute on function vst_mnt_conflitos(bigint, date, date) to authenticated;
grant execute on function vst_criar_manutencao(bigint, text, text, date, date, boolean, uuid, bigint, boolean) to authenticated;
grant execute on function vst_atualizar_manutencao(bigint, text, text, date, date, boolean, uuid, boolean) to authenticated;
grant execute on function vst_concluir_manutencao(bigint, boolean) to authenticated;
grant execute on function vst_cancelar_manutencao(bigint) to authenticated;
grant execute on function vst_manutencoes(date, date, bigint) to authenticated;

commit;
