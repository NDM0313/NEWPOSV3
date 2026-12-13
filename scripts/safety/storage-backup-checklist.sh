#!/usr/bin/env bash
# Prints the 2026-12-13 audit facts. Does not archive storage or contact Bunny.
set -euo pipefail
cat <<'EOF'
Live backup: /home/ndm313/m70q/scripts/daily_backup.sh at 03:00.
Newest DB archive: erp_backup_20261212_030001.tar.gz, 1.8 GB, rclone bunny-backups, local copy deleted after upload.
That archive does not include storage files.

Storage path: /home/ndm313/m70q/supabase/docker/volumes/storage
On disk: 7.7 GB, 13,383 objects. STORAGE_BACKEND=file.
Last storage tarballs: 2025-10-09 (2.4 GB), 2025-11-21 erp_critical_media_buckets (373 MB).

PITR: not available. archive_mode off, no archive_command, wal_level logical, 0 slots.

Do not tar the live volume from this script.
Do not use /home/ndm313/m70q/stacks/erp-db as a restore target.
EOF
