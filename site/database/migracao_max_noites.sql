-- ════════════════════════════════════════════════════════════════════
--  Máximo de noites por reserva editável no Inspect (antes só no banco).
--  prc_salvar_max_noites: só ADMIN; vale para a propriedade do chalé; entre 1 e 60 noites. Idempotente e transacional.
-- ════════════════════════════════════════════════════════════════════
begin;
set local search_path = "SE", extensions, pg_temp;

create or replace function prc_salvar_max_noites(p_id_unidade bigint, p_noites int)
returns void language plpgsql volatile security definer set search_path = "SE", extensions, pg_temp as $$
begin
  perform "SE".prc_exigir_admin();
  if p_noites is null or p_noites < 1 or p_noites > 60 then raise exception 'max_noites_invalido' using errcode = 'P0001'; end if;
  if not exists (select 1 from "SIT_UNIDADE" where "ID_UNIDADE" = p_id_unidade) then raise exception 'unidade_inexistente' using errcode = 'P0001'; end if;
  update "SIT_PROPRIEDADE" set "QTDE_MAX_NOITES" = p_noites
   where "ID_PROPRIEDADE" = (select "ID_PROPRIEDADE" from "SIT_UNIDADE" where "ID_UNIDADE" = p_id_unidade);
end;
$$;
revoke all on function prc_salvar_max_noites(bigint, int) from public, anon, authenticated;
grant execute on function prc_salvar_max_noites(bigint, int) to authenticated;

commit;
