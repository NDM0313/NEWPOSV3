# ERP backup and recovery

The production backup is one crontab job. Do not add another.

| Piece | Where | Status |
|---|---|---|
| Live script | `/home/ndm313/m70q/scripts/daily_backup.sh` | Runs daily at 03:00 as ndm313. This is the system to extend. |
| Live archive | `erp_backup_YYYYMMDD_HHMMSS.tar.gz` on rclone remote `bunny-backups` | Newest at the 2026-12-13 00:08 PKT audit: `erp_backup_20261212_030001.tar.gz`, 1.8 GB. Local copy is deleted after upload. |
| Log | `backup.log` next to that script | Success each day since 2025-10-09. |
| Repo helpers | `deploy/supabase-backup.sh`, `scripts/backup-db.sh` | Not the live cron. Do not schedule them. |
| `scripts/safety/backup-database.sh` | Refusal stub | Refuses to dump. Points at `daily_backup.sh`. |

`scripts/safety/restore-isolated.sh` and `verify-restore.sh` are for a local synthetic dump only. They are not a production restore.

## What a successful 03:00 run proves

The log line proves `pg_dump -Fc` of `supabase-db`, `evolution`, `chatwoot`, and `erp_core` finished and the tar was uploaded. It does not prove:

- the archive can be restored
- roles and ACLs are inside it (`pg_dumpall --roles-only` was not seen)
- Supabase Storage files are inside it (they are not)
- the env files in the tar are safe to copy (they contain secrets; transport is FTP; no encryption step was seen)

Checksum of `erp_backup_20261212_030001.tar.gz` was not in the audit. Do not invent one.

## PITR

Not available. `archive_mode` off, no `archive_command`, `wal_level=logical`, 0 replication slots, no WAL-G, pgBackRest, or barman. Recovery point is about 24 hours.

## Storage

Files: `/home/ndm313/m70q/supabase/docker/volumes/storage` (7.7 GB, 13,383 objects). Database `storage.objects` is 34 MB of metadata, not the files. The daily tar does not include the files. Last file archives found were 2025-10-09 (2.4 GB) and 2025-11-21 (`erp_critical_media_buckets`, 373 MB).

## Proposed extensions (not enabled)

Exact steps are in `docs/safety/DINESERVER_BACKUP_RUNBOOK.md` and `scripts/safety/propose-daily-backup-extensions.sh`. That script prints the append-only block for `daily_backup.sh` and refuses `--install`. It does not edit crontab, rclone, or the live script.

The four approvals still open:

1. Restore the newest Bunny archive into a throwaway Postgres 17.6 container on dinserver. Do not use the `erp-db` stack.
2. Add `pg_dumpall --roles-only` and the ERP-critical storage buckets to the existing script, before rclone, still one cron.
3. Encrypt the tar before FTP upload. The key stays out of the archive.
4. Change Bunny retention only after the owner accepts 14 daily / 8 weekly / 6 monthly. Live retention stays 7 / 4 / 3.

Disk has 67 GB free and the volume group has no free extents. Critical buckets are about 373 MB in the November tarball, so they fit. Do not add `raw-studio-assets` (metadata 9.6 GB) in the same change.
