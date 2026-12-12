# ERP production safety policy

Database safety, recoverability, and preservation of existing records take priority over feature work. This file is the policy. Procedures live in `ERP_BACKUP_AND_RECOVERY.md` and `ERP_CHECKPOINT_AND_ROLLBACK.md`.

## What is already in the repo

- `deploy/supabase-backup.sh` dumps the self-hosted Postgres container with `pg_dump` (full and schema-only) and, until this change, deleted files older than 7 days.
- `scripts/backup-db.sh` dumps via `pg_dump` and, until this change, deleted files older than 30 days.
- Both use `--no-owner --no-acl`. Those files do not contain role memberships or grants. A globals dump is a separate step and is not turned on here.
- Neither script copies Supabase Storage. A database dump does not restore attachments.
- No file in this repo proves that point-in-time recovery or WAL archiving is enabled or has been restored. PITR is **unknown**. Do not claim it.

Prune in those two scripts now runs only when `ERP_BACKUP_PRUNE_APPROVED=YES`. Existing backup files are not deleted by this change.

## Proposed retention (not activated)

Daily encrypted backup, a checkpoint before each release, a backup before each migration, and an exact-record backup before each repair. Retention to keep: 14 daily, 8 weekly, 6 monthly, plus an encrypted copy off the server, and a periodic restore test.

This is stronger than the old 7-day and 30-day delete windows. Do not enable a scheduler, upload a backup, or delete an old backup until the owner approves it and the storage check from the server audit is in hand. Disk free on the server was not measured from this environment.

## Rules

- Production merge, deploy, migration apply, data repair, scheduler changes, and backup-infra activation each need their own approval.
- Do not upload private dumps or production data anywhere.
- Do not restore over production, and do not restart production services from these scripts.
- `pg_dump` exit code 0 is not a verified restore.
- A full-database restore is a disaster-recovery action. If newer transactions exist, stop. Rolling the whole database back would drop them.
- Never disable RLS, constraints, triggers, or guards to make a report match.
- Do not rewrite posted history so a screen looks right.
- The IBRAHIM repair, the supplier/account guard migration, and party-role consolidation stay as they are.

## Gates for the stock-report work

1. Frontend and reporting deploy.
2. RPC and schema migration.
3. Posting mechanism deploy.
4. The three-item stock repair.
5. Cache reconciliation.

Backup activation is a sixth approval, separate from those five.
