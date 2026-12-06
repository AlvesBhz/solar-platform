#!/usr/bin/env bash
# Monta um banco de TESTE com todas as migrações e roda teste.mjs (função "calendarios"). Nunca roda em produção.
# Uso: PGHOST=... PGPORT=... PGUSER=... supabase/functions/calendarios/testar.sh   (PGUSER superusuário; precisa de Node 22+ e do pacote pg em NODE_PATH ou na pasta)
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; R="$AQUI/../../.."; SITE="$R/site/database"; INSPECT="$R/solar-inspect/database"; DB=calendarios_teste
export PGOPTIONS="-c client_min_messages=warning"
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
P="psql -v ON_ERROR_STOP=1 -q -d $DB"
for f in "$INSPECT/simulado_supabase.sql" "$SITE/schema.sql" "$SITE/seed_exemplo.sql" "$SITE/migracao_nascimento.sql" "$INSPECT/migracao_vistorias.sql" "$SITE/migracao_precos_gestao.sql" "$SITE/migracao_pacotes.sql" \
         "$INSPECT/migracao_agenda.sql" "$SITE/migracao_antissequestro.sql" "$SITE/migracao_desconto_progressivo.sql" "$SITE/migracao_desconto_avista.sql" "$SITE/migracao_calendarios.sql"; do $P -f "$f" >/dev/null; done
cd "$AQUI" && PGDATABASE=$DB node --experimental-strip-types --no-warnings teste.mjs
