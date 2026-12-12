#!/usr/bin/env bash
# Restore one gzip dump into a new database. Never targets postgres or stock_report_staging.
set -euo pipefail
DUMP="${1:-}"
TARGET="${2:-}"
if [ -z "$DUMP" ] || [ -z "$TARGET" ]; then
  echo "Usage: restore-isolated.sh <dump.sql.gz> <target_db_ending_in_rehearsal>" >&2
  exit 2
fi
case "$TARGET" in
  postgres|stock_report_staging|*prod*|*production*) echo "REFUSED: $TARGET" >&2; exit 2 ;;
esac
case "$TARGET" in
  *_rehearsal) ;;
  *) echo "REFUSED: target must end with _rehearsal" >&2; exit 2 ;;
esac
if [ ! -f "$DUMP" ]; then
  echo "REFUSED: dump missing" >&2
  exit 2
fi
sudo -u postgres psql -d postgres -v ON_ERROR_STOP=1 -c "SELECT 1 FROM pg_database WHERE datname = '$TARGET'" | grep -q 1 && {
  echo "REFUSED: $TARGET already exists. Drop it only if it is a rehearsal you own." >&2
  exit 2
}
sudo -u postgres createdb "$TARGET"
gunzip -c "$DUMP" | sudo -u postgres psql -d "$TARGET" -v ON_ERROR_STOP=1
echo "Restored into $TARGET. Run verify-restore.sh next."
