#!/usr/bin/env bash
# Read-only checklist. Prints commands. Does not archive storage or contact production.
set -euo pipefail
cat <<'EOF'
Supabase Storage is not inside pg_dump.
On the owner server, under a separate approval, record:
- docker volume or bind mount that holds storage objects
- du -sh of that path
- a checksum of the archive after it is copied to the backup disk
- confirmation the archive is not the live volume
Do not delete objects. Do not restart containers.
PITR/WAL: record archive_mode, archive_command, and the newest WAL file time.
If those are empty, PITR is not available. Do not write that it is.
EOF
