# ERP checkpoint and rollback

Every release or repair that can change production needs a checkpoint manifest under `docs/safety/checkpoints/`. The manifest is sanitized: no passwords, tokens, dumps, or customer rows.

## Required fields

Checkpoint id, date/time, repo and branch, git SHA, production deployment SHA, candidate SHA, database environment identity, applied migration versions, schema fingerprint, backup location with checksum and size, restore verification status, app config version, storage backup refs, affected modules, rollback procedure, approval status.

Do not invent a checksum. The 2026-12-13 dinserver audit did not include one for `erp_backup_20261212_030001.tar.gz`.

The live backup is `/home/ndm313/m70q/scripts/daily_backup.sh` at 03:00. Rollback of the database uses that archive only after a restore drill has passed. PITR is not available, so a rollback cannot land between the 03:00 runs. The `erp-db` stack is not an isolated restore target.

## Rollback by layer

| Change | Rollback |
|---|---|
| Frontend | Redeploy the previous frontend SHA. The last deployed frontend recorded here is `fdd3c17dae920b9947778f2e68ec508b78594905`. |
| RPC | Install the previous function body. Do not drop stock or journals. |
| Migration | Run only the migration's own reverse statements after their preconditions hold. |
| Exact-record repair | Run the guarded rollback for those record ids. Do not restore the whole database. |
| Whole database | Disaster recovery only, with explicit approval, after confirming no newer transactions would be lost. |

If transactions were posted after the backup, stop. A blind restore deletes them.

## Release check

`scripts/safety/check-release-checkpoint.sh` fails a deploy when the change touches `migrations/` or `deploy/*.sh` and the same change does not add or update `docs/safety/checkpoints/`. The deploy workflow runs this before it opens SSH. It does not deploy by itself.

The posting migration `20261212190000_sale_final_stock_on_insert.sql` must not create a deferred insert trigger. The release check rejects `CREATE CONSTRAINT TRIGGER` in that file.
