#!/usr/bin/env bash
# Refusal stub. Production backup is already /home/ndm313/m70q/scripts/daily_backup.sh
# at 03:00. This file must not grow a second dump or a second cron entry.
set -euo pipefail
echo "REFUSED: production backups are daily_backup.sh (03:00, ndm313 crontab)." >&2
echo "Do not run deploy/supabase-backup.sh or scripts/backup-db.sh on dinserver." >&2
echo "Extensions are printed by scripts/safety/propose-daily-backup-extensions.sh and are not installed." >&2
exit 2
