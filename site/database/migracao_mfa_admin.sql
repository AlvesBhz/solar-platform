-- Verificação em duas etapas (MFA) obrigatória para o perfil ADMIN.
-- Um ADMIN só é tratado como ADMIN quando a sessão passou pelo segundo fator (aal2). Com a sessão só de senha (aal1),
-- vst_perfil() devolve nulo: o RLS, prc_exigir_admin() e prc_sou_admin() deixam de liberar tudo o que é de ADMIN.
-- O Inspect leva o ADMIN à tela de cadastro (primeira vez) ou de código (demais acessos) antes de qualquer tela.
-- Tokens reais do Supabase sempre trazem "aal"; a ausência (chamadas internas e testes antigos) não bloqueia.
-- Perdeu o celular? Apagar o fator do usuário em auth.mfa_factors (dono do banco) e ele cadastra de novo no próximo login.
create or replace function "SE".vst_perfil()
 returns text
 language sql
 stable security definer
 set search_path to 'SE', 'extensions', 'pg_temp'
as $function$
  select case
           when u."TP_PERFIL" = 'ADMIN'
            and coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal', 'aal2') <> 'aal2' then null
           else u."TP_PERFIL" end
    from "VST_USUARIO" u where u."ID_USUARIO" = (select auth.uid()) and u."SG_ATIVO"
$function$;
