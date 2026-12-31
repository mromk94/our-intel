#!/usr/bin/env bash
# Our Intel — Postgres restore.
#   DEFAULT: restores into a scratch database (our_intel_restore_check)
#            and reports table/row counts — safe restore verification.
#   --promote: after a successful scratch restore, swap scratch into the
#            live database name (old DB kept as *_replaced_<ts>).
# NEVER point this straight at production without --promote intent.
# Usage: ./scripts/restore-db.sh <dump-file> [--promote]
set -euo pipefail

DUMP="${1:?usage: restore-db.sh <dump-file> [--promote]}"
PROMOTE="${2:-}"
DB_CONTAINER="${DB_CONTAINER:-our-intel-db}"
PGUSER="${POSTGRES_USER:-our_intel}"
PGDB="${POSTGRES_DB:-our_intel}"
SCRATCH="our_intel_restore_check"

# Integrity check when a manifest exists.
if [ -f "${DUMP}.sha256" ]; then
  ( cd "$(dirname "$DUMP")" && shasum -a 256 -c "$(basename "${DUMP}.sha256")" )
fi

# 1. Restore into a scratch DB — validates the dump is actually usable.
docker exec "$DB_CONTAINER" psql -U "$PGUSER" -c "DROP DATABASE IF EXISTS ${SCRATCH};" >/dev/null
docker exec "$DB_CONTAINER" psql -U "$PGUSER" -c "CREATE DATABASE ${SCRATCH};" >/dev/null
docker exec -i "$DB_CONTAINER" pg_restore -U "$PGUSER" -d "$SCRATCH" \
  --no-owner --no-privileges --exit-on-error < "$DUMP"
TABLES=$(docker exec "$DB_CONTAINER" psql -U "$PGUSER" -d "$SCRATCH" -tAc \
  "SELECT count(*) FROM information_schema.tables WHERE table_schema='public'")
REPORTS=$(docker exec "$DB_CONTAINER" psql -U "$PGUSER" -d "$SCRATCH" -tAc \
  "SELECT count(*) FROM intel_reports")
USERS=$(docker exec "$DB_CONTAINER" psql -U "$PGUSER" -d "$SCRATCH" -tAc \
  "SELECT count(*) FROM users")
echo "scratch restore OK — ${TABLES} tables, ${REPORTS} reports, ${USERS} users in ${SCRATCH}"

if [ "$PROMOTE" != "--promote" ]; then
  echo "restore verification complete (scratch DB ${SCRATCH} left for inspection; drop it when done)."
  exit 0
fi

# 2. Promote: rename live aside, scratch into place.
docker exec "$DB_CONTAINER" psql -U "$PGUSER" -c \
  "ALTER DATABASE ${PGDB} RENAME TO ${PGDB}_replaced_$(date -u +%s);"
docker exec "$DB_CONTAINER" psql -U "$PGUSER" -c \
  "ALTER DATABASE ${SCRATCH} RENAME TO ${PGDB};"
echo "restored: $DUMP -> $PGDB (previous database kept as *_replaced_<ts> — drop after verification)"
