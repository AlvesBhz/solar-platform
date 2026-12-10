-- ════════════════════════════════════════════════════════════════════
--  Dados públicos da pousada no banco (contato, endereço e chave Pix).
--  Antes ficavam copiados à mão no site (reserva.js, index.html) e no agente WhatsApp (AGENTS.md).
--  Agora vivem em SIT_PROPRIEDADE e são lidos por:
--   · o site (reserva.js), pela função pública consultar_dados_propriedade();
--   · o agente WhatsApp (Edge Function openclaw-tarifas, ferramenta dados_solar).
--  São só dados que o site já mostra a qualquer visitante; nada sigiloso.
--  A carga inicial repete os valores que estavam no site; depois, editar direto na tabela (ou no Inspect).
--  Idempotente e transacional.
-- ════════════════════════════════════════════════════════════════════
begin;
set local search_path = "SE", extensions, pg_temp;

alter table "SIT_PROPRIEDADE" add column if not exists "DS_CHAVE_PIX"      text;  -- chave Pix que recebe o sinal
alter table "SIT_PROPRIEDADE" add column if not exists "NM_TITULAR_PIX"    text;  -- nome do titular, como na conta (até 25 caracteres no Pix copia e cola)
alter table "SIT_PROPRIEDADE" add column if not exists "NM_CIDADE_PIX"     text;  -- cidade do titular, sem acento (até 15 caracteres)
alter table "SIT_PROPRIEDADE" add column if not exists "NR_WHATSAPP"       text;  -- WhatsApp de atendimento, só dígitos com DDI (o do site)
alter table "SIT_PROPRIEDADE" add column if not exists "NR_TELEFONE_ANFITRIAO" text; -- telefone do anfitrião para emergência, só dígitos com DDI
alter table "SIT_PROPRIEDADE" add column if not exists "DS_EMAIL"          text;
alter table "SIT_PROPRIEDADE" add column if not exists "DS_INSTAGRAM"      text;  -- sem @
alter table "SIT_PROPRIEDADE" add column if not exists "DS_SITE"           text;
alter table "SIT_PROPRIEDADE" add column if not exists "DS_ENDERECO"       text;
alter table "SIT_PROPRIEDADE" add column if not exists "DS_LINK_MAPA"      text;

update "SIT_PROPRIEDADE" set
  "DS_CHAVE_PIX"          = coalesce("DS_CHAVE_PIX", 'solardoespinhaco@gmail.com'),
  "NM_TITULAR_PIX"        = coalesce("NM_TITULAR_PIX", 'Cristian Arlan Alves'),
  "NM_CIDADE_PIX"         = coalesce("NM_CIDADE_PIX", 'SAO PAULO'),
  "NR_WHATSAPP"           = coalesce("NR_WHATSAPP", '5531981209792'),
  "NR_TELEFONE_ANFITRIAO" = coalesce("NR_TELEFONE_ANFITRIAO", '5531997555245'),
  "DS_EMAIL"              = coalesce("DS_EMAIL", 'reservas@solardoespinhaco.com.br'),
  "DS_INSTAGRAM"          = coalesce("DS_INSTAGRAM", 'solardoespinhaco'),
  "DS_SITE"               = coalesce("DS_SITE", 'https://www.solardoespinhaco.com.br'),
  "DS_ENDERECO"           = coalesce("DS_ENDERECO", 'Rua Olhos D''água, nº 22, Lapinha da Serra, Santana do Riacho, MG'),
  "DS_LINK_MAPA"          = coalesce("DS_LINK_MAPA", 'https://maps.app.goo.gl/XfvBXTmR62YSmWRt5')
where "ID_PROPRIEDADE" = 1;

-- Leitura pública só destas colunas (a tabela continua fechada para anon).
create or replace function consultar_dados_propriedade()
returns table (nm_propriedade text, ds_chave_pix text, nm_titular_pix text, nm_cidade_pix text,
               nr_whatsapp text, nr_telefone_anfitriao text, ds_email text, ds_instagram text,
               ds_site text, ds_endereco text, ds_link_mapa text)
language sql stable security definer set search_path = "SE", extensions, pg_temp as $$
  select "NM_PROPRIEDADE", "DS_CHAVE_PIX", "NM_TITULAR_PIX", "NM_CIDADE_PIX", "NR_WHATSAPP", "NR_TELEFONE_ANFITRIAO",
         "DS_EMAIL", "DS_INSTAGRAM", "DS_SITE", "DS_ENDERECO", "DS_LINK_MAPA"
  from "SIT_PROPRIEDADE" where "ID_PROPRIEDADE" = 1;
$$;
revoke all on function consultar_dados_propriedade() from public;
grant execute on function consultar_dados_propriedade() to anon, authenticated, service_role;

commit;
