# ERP backup and recovery

## Scripts to reuse

| Script | Role |
|---|---|
| `deploy/supabase-backup.sh` | Container `pg_dump` on the VPS. Prune is off unless `ERP_BACKUP_PRUNE_APPROVED=YES`. |
| `scripts/backup-db.sh` | Host `pg_dump`. Same prune gate. |
| `scripts/safety/backup-database.sh` | Calls the host dump, writes sha256 and size, refuses to prune, refuses database name `postgres` unless `ERP_BACKUP_ALLOW_PRIMARY=YES`. |
| `scripts/safety/restore-isolated.sh` | Restores one dump into a new database whose name ends in `_rehearsal`. Refuses `postgres` and `stock_report_staging`. |
| `scripts/safety/verify-restore.sh` | Runs after a restore. Checks schemas, a function, a trigger, company-scoped counts, and that trial-balance debits equal credits when the `journal_entry_lines` table exists. |

Do not run these against production from a cloud agent. Restore of a real production backup happens on the owner's server, under a separate approval.

## What a dump covers

`pg_dump` of one database covers schemas, tables, functions, triggers, and sequences when it is a full dump without `--schema-only`. The existing scripts pass `--no-acl`, so grants are not in those files. Roles live in the cluster, not in one database dump. `scripts/safety/backup-database.sh` can also write `pg_dumpall --globals-only` when `ERP_BACKUP_GLOBALS=YES`. That file contains role names. Treat it as a secret and do not commit it.

Supabase Storage objects are files outside the database. Recovery needs a copy of the storage volume as well as the dump. The volume path and size were not measured here. The owner's server audit is the source for that path. `scripts/safety/storage-backup-checklist.sh` only prints the checks. It does not archive the volume.

## Verification

A backup is `VERIFIED` only after `restore-isolated.sh` and `verify-restore.sh` both exit 0 on an isolated database. Record the dump sha256, byte size, target database name, and the time of that restore in a checkpoint manifest. A successful `pg_dump` alone is `DUMPED`, not `VERIFIED`.

This environment verified that procedure on a synthetic rehearsal database, not on a production dump. See the checkpoint manifest.

## PITR

Unknown. No tested WAL restore exists in this repo. Do not document PITR as available.
