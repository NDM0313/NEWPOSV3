# Agent notes

Safety outranks feature work. Read these before a production change:

- `docs/safety/ERP_PRODUCTION_SAFETY_POLICY.md`
- `docs/safety/ERP_BACKUP_AND_RECOVERY.md`
- `docs/safety/ERP_CHECKPOINT_AND_ROLLBACK.md`

Do not merge, deploy, apply migrations, repair stock, enable backup schedulers, prune backups, or upload dumps unless that gate is approved in the same request. Production PITR is unknown until a restore test says otherwise. A database dump does not include Supabase Storage.

Stock quantities come from signed `stock_movements`. Documents are reconciled separately and are not added onto the ledger. The three missing sale lines and the safety gates are recorded in `reports/stock-report-reconciliation-20261212/MASTER_REPORT.md`.
