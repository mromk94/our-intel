#!/usr/bin/env bash
# Our Intel — Postgres backup. Produces a compressed custom-format dump
# in $BACKUP_DIR (default ./backups) with a retention sweep.
# Usage: ./scripts/backup-db.sh
# Env:   DB_CONTAINER (default our-intel-db), POSTGRES_USER/POSTGRES_DB,
#        BACKUP_DIR, RETENTION_DAYS (default 30)
set -euo pipefail

DB_CONTAINER="${DB_CONTAINER:-our-intel-db}"
PGUSER="${POSTGRES_USER:-our_intel}"
PGDB="${POSTGRES_DB:-our_intel}"
BACKUP_DIR="${BACKUP_DIR:-$(pwd)/backups}"
RETENTION_DAYS="${RETENTION_DAYS:-30}"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
OUT="${BACKUP_DIR}/our_intel_${STAMP}.pgdump"

mkdir -p "$BACKUP_DIR"
docker exec "$DB_CONTAINER" pg_dump \
  -U "$PGUSER" -d "$PGDB" \
  --format=custom --compress=6 --no-owner --no-privileges \
  > "$OUT"

# SHA-256 manifest so restores can verify integrity.
( cd "$BACKUP_DIR" && shasum -a 256 "$(basename "$OUT")" > "$(basename "$OUT").sha256" )

# Retention sweep.
find "$BACKUP_DIR" -name 'our_intel_*.pgdump' -mtime "+${RETENTION_DAYS}" -delete
find "$BACKUP_DIR" -name 'our_intel_*.pgdump.sha256' -mtime "+${RETENTION_DAYS}" -delete

echo "backup: $OUT ($(du -h "$OUT" | cut -f1))"
