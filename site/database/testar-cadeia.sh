#!/usr/bin/env bash
# Monta o banco de TESTE com TODAS as migrações do site e do Inspect, na ordem de produção, aplica cada uma duas vezes
# (idempotência) e roda todos os testes de preço, reserva e permissão, cada um num banco limpo. Nunca roda em produção.
# Uso: PGHOST=... PGPORT=... PGUSER=... site/database/testar-cadeia.sh      (PGUSER precisa ser superusuário)
set -euo pipefail
AQUI="$(cd "$(dirname "$0")" && pwd)"; INSPECT="$AQUI/../../solar-inspect/database"; DB=cadeia_teste
export PGOPTIONS="-c client_min_messages=warning"
MIGRACOES=("$INSPECT/migracao_vistorias.sql" "$AQUI/migracao_precos_gestao.sql" "$AQUI/migracao_pacotes.sql" "$INSPECT/migracao_agenda.sql"
           "$AQUI/migracao_antissequestro.sql" "$AQUI/migracao_desconto_progressivo.sql" "$AQUI/migracao_desconto_avista.sql" "$AQUI/migracao_calendarios.sql" "$AQUI/migracao_regras_semana.sql" "$AQUI/migracao_max_noites.sql" "$AQUI/migracao_mfa_admin.sql")
montar() { # $1 = 1 aplica cada migração duas vezes
  psql -v ON_ERROR_STOP=1 -q -d postgres -c "drop database if exists $DB" -c "create database $DB" >/dev/null
  P="psql -v ON_ERROR_STOP=1 -q -d $DB"
  $P -f "$INSPECT/simulado_supabase.sql" >/dev/null; $P -f "$AQUI/schema.sql" >/dev/null; $P -f "$AQUI/seed_exemplo.sql" >/dev/null; $P -f "$AQUI/migracao_nascimento.sql" >/dev/null
  for m in "${MIGRACOES[@]}"; do $P -f "$m" >/dev/null; [ "${1:-0}" = 1 ] && $P -f "$m" >/dev/null; done
  return 0
}
rodar() { local S rc=0; S=$(PGOPTIONS="" psql -v ON_ERROR_STOP=1 -q -d $DB -f "$1" 2>&1) || rc=$?
  echo "$S" | grep -E "FALHOU|ERROR" | head -3 || true
  echo "$(echo "$S" | grep -c 'ok  ') verificações em $(basename "$1")"
  [ $rc -eq 0 ] && ! echo "$S" | grep -q "FALHOU\|ERROR" || { echo "FALHOU: $(basename "$1")"; exit 1; }; }
montar 1; echo "ok  as 7 migrações aplicadas duas vezes cada (idempotentes)"
for t in testes_precos_gestao testes_pacotes testes_desconto testes_desconto_avista testes_regras_semana testes_max_noites testes_mfa_admin testes_antissequestro testes testes_permissoes_funcoes; do montar 0; rodar "$AQUI/$t.sql"; done
echo "TUDO OK"
