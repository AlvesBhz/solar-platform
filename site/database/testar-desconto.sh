#!/usr/bin/env bash
# Testa o desconto por permanência num PostgreSQL de TESTE (nunca em produção): monta site + vistorias + preços + pacotes,
# aplica migracao_desconto_progressivo.sql duas vezes (idempotente) e roda testes_desconto.sql e os testes de preço que já existiam.
# Uso: PGHOST=... PGPORT=... PGUSER=... site/database/testar-desconto.sh      (PGUSER precisa ser superusuário)
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; INSPECT="$AQUI/../../solar-inspect/database"; DB=desconto_teste
export PGOPTIONS="-c client_min_messages=warning"
montar() {
  psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
  P="psql -v ON_ERROR_STOP=1 -q -d $DB"
  $P -f "$INSPECT/simulado_supabase.sql" >/dev/null; $P -f "$AQUI/schema.sql" >/dev/null; $P -f "$AQUI/seed_exemplo.sql" >/dev/null
  $P -f "$INSPECT/migracao_vistorias.sql" >/dev/null; $P -f "$AQUI/migracao_precos_gestao.sql" >/dev/null; $P -f "$AQUI/migracao_pacotes.sql" >/dev/null
}
rodar() { local S rc=0; S=$(PGOPTIONS="" psql -v ON_ERROR_STOP=1 -q -d $DB -f "$1" 2>&1) || rc=$?
  echo "$S" | grep -E "FALHOU|ERROR" | head -3 || true
  echo "$(echo "$S" | grep -c 'ok  ') verificações em $(basename "$1")"
  [ $rc -eq 0 ] && ! echo "$S" | grep -q "FALHOU\|ERROR" || { echo "FALHOU: $(basename "$1")"; exit 1; }; }
montar
psql -v ON_ERROR_STOP=1 -q -d $DB -f "$AQUI/migracao_desconto_progressivo.sql" >/dev/null
psql -v ON_ERROR_STOP=1 -q -d $DB -f "$AQUI/migracao_desconto_progressivo.sql" >/dev/null && echo "ok  migracao_desconto_progressivo.sql pode ser rodada de novo (idempotente)"
rodar "$AQUI/testes_desconto.sql"
montar; psql -v ON_ERROR_STOP=1 -q -d $DB -f "$AQUI/migracao_desconto_progressivo.sql" >/dev/null
rodar "$AQUI/testes_precos_gestao.sql"
rodar "$AQUI/testes_pacotes.sql"
echo "TUDO OK"
