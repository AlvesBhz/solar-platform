#!/usr/bin/env bash
# Simula ataques ao sistema de reservas, preços e Pix num PostgreSQL de TESTE (NUNCA no Supabase de produção).
# Uso: PGHOST=... PGPORT=... PGUSER=... site/database/testar-ataques.sh      (PGUSER precisa ser superusuário)
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; INSPECT="$AQUI/../../solar-inspect/database"; DB=ataques_teste
export PGOPTIONS="-c client_min_messages=warning"
psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
for f in "$INSPECT/simulado_supabase.sql" "$AQUI/schema.sql" "$AQUI/seed_exemplo.sql" "$INSPECT/migracao_vistorias.sql" \
         "$AQUI/migracao_precos_gestao.sql" "$AQUI/migracao_pacotes.sql" "$AQUI/migracao_auditoria_seguranca.sql"; do
  psql -v ON_ERROR_STOP=1 -q -d $DB -f "$f" >/dev/null
done
S=$(PGOPTIONS="" psql -v ON_ERROR_STOP=1 -q -d $DB -f "$AQUI/testes_ataques.sql" 2>&1) || { echo "$S" | grep -E "FALHOU|ERROR" | head -5; exit 1; }
echo "$S" | grep -oE "ok  .*"
echo "$(echo "$S" | grep -c 'ok  ') verificações · TODOS OS ATAQUES FORAM RECUSADOS"
