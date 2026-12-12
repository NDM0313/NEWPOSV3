#!/usr/bin/env bash
# Host pg_dump plus sha256. Does not prune. Does not upload.
# Refuses the primary database name unless ERP_BACKUP_ALLOW_PRIMARY=YES.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
PGHOST="${PGHOST:-localhost}"
PGPORT="${PGPORT:-5432}"
PGUSER="${PGUSER:-postgres}"
PGDATABASE="${PGDATABASE:-postgres}"
OUT_DIR="${BACKUP_DIR:-$ROOT/backups}"
if [ "$PGDATABASE" = "postgres" ] && [ "${ERP_BACKUP_ALLOW_PRIMARY:-}" != "YES" ]; then
  echo "REFUSED: set ERP_BACKUP_ALLOW_PRIMARY=YES to dump the primary database" >&2
  exit 2
fi
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT_DIR/db_${PGDATABASE}_${STAMP}.sql.gz"
echo "Dumping $PGDATABASE to $FILE"
pg_dump -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" -d "$PGDATABASE" --no-owner | gzip -9 > "$FILE"
sha256sum "$FILE" | tee "$FILE.sha256"
stat -c '%s bytes %n' "$FILE"
if [ "${ERP_BACKUP_GLOBALS:-}" = "YES" ]; then
  GFILE="$OUT_DIR/globals_${STAMP}.sql"
  pg_dumpall -h "$PGHOST" -p "$PGPORT" -U "$PGUSER" --globals-only > "$GFILE"
  echo "Globals written. Do not commit this file."
fi
echo "DUMPED. Not VERIFIED until scripts/safety/restore-isolated.sh succeeds."
echo "This dump does not include Supabase Storage attachments."
