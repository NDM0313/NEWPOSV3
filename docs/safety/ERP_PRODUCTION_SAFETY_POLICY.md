# ERP production safety policy

Database safety, recoverability, and preservation of existing records take priority over feature work. Procedures live in `ERP_BACKUP_AND_RECOVERY.md` and `ERP_CHECKPOINT_AND_ROLLBACK.md`.

Audit source: read-only dinserver inspection, 2026-12-13 00:08 PKT. Nothing in that audit was rerun from this repo.

## The one backup system

The live job is the ndm313 crontab entry at 03:00:

`/home/ndm313/m70q/scripts/daily_backup.sh`

It is not `deploy/supabase-backup.sh` and not `scripts/backup-db.sh`. Those repo files must not be added to cron. A second scheduler would compete with the job that already runs.

What the live job does:

- `pg_dump -Fc` of four databases: `supabase-db`, `evolution`, `chatwoot`, `erp_core`.
- Packs env files, compose files, a container inventory, and the n8n volume into `erp_backup_YYYYMMDD_HHMMSS.tar.gz`.
- `backup.log` shows success every day since 2025-10-09.
- Newest archive at audit time: `erp_backup_20261212_030001.tar.gz`, 1.8 GB.
- Uploads with rclone remote `bunny-backups` (Bunny Storage over FTP) and deletes the local copy after upload.
- Bunny retention is dailies for 7 days, Sunday weeklies for 28 days, and 1st-of-month copies for 90 days.
- Older B2 buckets stopped on 2025-10-20.

No encryption step was seen. The archives contain env files, so they contain secrets, and the transport is FTP. Do not copy those archives into git or into chat.

`pg_dump -Fc` of each database does not include cluster roles. `pg_dumpall --roles-only` was not seen. Treat roles and ACLs as likely missing. That was not confirmed by opening an archive.

## What the live job does not cover

- Supabase Storage files. `STORAGE_BACKEND=file` at `/home/ndm313/m70q/supabase/docker/volumes/storage`, 7.7 GB on disk, 13,383 objects. The daily archive does not include that directory.
- Last storage tarballs found: 2025-10-09 (2.4 GB) and 2025-11-21 (`erp_critical_media_buckets`, 373 MB).
- ERP-critical buckets inside storage: `payment-attachments` 1,363 objects / 305 MB, `sale-attachments` 182 / 58 MB, `product-images` 101 / 38 MB, `expense-receipts` 25 / 11 MB, plus small `purchase-`, `rental-`, `fx-attachments`, and `company-logos`. `raw-studio-assets` metadata is 9.6 GB. Do not add that studio bucket to the daily job without a separate decision.
- Point-in-time recovery. `archive_mode` is off, `archive_command` is empty, `wal_level` is `logical`, replication slots are 0, and WAL-G, pgBackRest, and barman are absent. PITR is not available. Recovery point is about 24 hours, the gap between 03:00 runs.

Postgres on `supabase-db` is 17.6. Compose is `/home/ndm313/m70q/supabase/docker`. The `postgres` database is 334 MB (`audit_logs` 204 MB, `storage.objects` 34 MB, `journal_entry_lines` 5.7 MB, `stock_movements` 992 kB). Object rows in `storage.objects` are not the storage files.

## Disk

466 GB disk, 67 GB free (85 percent used). The volume group has 0 bytes free, so the disk cannot be grown without a separate change. `/home/ndm313/m70q/backups` is 154 GB. RAM is 30 GiB, with 19 GiB available. A throwaway restore of the 1.8 GB archive fits in the free space. Keeping another full local copy of the 154 GB tree does not.

## Staging that is not isolated

`/home/ndm313/m70q/stacks/erp-db` (web, gateway, `auth_mock.py`, meta unhealthy, studio) is not a safe staging stack. Its gateway sends `/storage` to production `supabase-envoy:8000`, and REST goes to `erp-core-api`. Do not use it for restore tests, auth tests, or repairs.

## Risk noted, not changed

Database and admin ports bind `0.0.0.0` (5432, 6543, 5433, 5434, 54323, 8000, 9000, 5678) and ufw is inactive. That is a risk. Changing binds or the firewall is out of scope for this branch.

Monitoring already present: uptime-kuma, portainer, sbmonitor, dinserver-monitor. Do not add another monitor.

## Retention proposal (not activated)

Live Bunny retention is 7 days, 28 days, and 90 days as above. A longer window and encryption need owner approval on the existing job. Do not change the Bunny lifecycle, the crontab, or `daily_backup.sh` from this repository.

## Rules

- Production merge, deploy, migration apply, data repair, crontab edits, and backup-script edits each need their own approval.
- Do not upload private dumps or production data anywhere.
- Do not restore over production, and do not restart production services.
- `pg_dump` exit 0 is not a verified restore. The 2026-12-13 throwaway restore of `erp_backup_20261212_030001.tar.gz` is verified. See `RESTORE_TEST_20261213.md`. Roles, storage files, PITR, the `ensure_rls` trigger, and the `erp_core` orphan rows remain separate approvals.
- A full-database restore is disaster recovery. If newer transactions exist, stop.
- Never disable RLS, constraints, triggers, or guards to make a report match.
- The IBRAHIM repair, the supplier/account guard migration, and party-role consolidation stay as they are.

## Gates

1. Frontend and reporting deploy.
2. RPC and schema migration.
3. Posting mechanism deploy.
4. The three-item stock repair.
5. Cache reconciliation.

Backup-script changes, encryption, retention, and a restore drill are separate approvals. They are written and not enabled.
