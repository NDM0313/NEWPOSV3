# Agent notes

Safety outranks feature work. Read these before a production change:

- `docs/safety/ERP_PRODUCTION_SAFETY_POLICY.md`
- `docs/safety/ERP_BACKUP_AND_RECOVERY.md`
- `docs/safety/ERP_CHECKPOINT_AND_ROLLBACK.md`

Do not merge, deploy, apply migrations, repair stock, edit the ndm313 crontab, or upload dumps unless that gate is approved in the same request. The live backup is `/home/ndm313/m70q/scripts/daily_backup.sh` at 03:00. The 2026-12-13 throwaway restore of `erp_backup_20261212_030001.tar.gz` passed. PITR is off. That archive does not include Supabase Storage files or the custom n8n roles. `/home/ndm313/m70q/stacks/erp-db` is not isolated from production. Real-auth staging is still missing.

Stock quantities come from signed `stock_movements`. Documents are reconciled separately and are not added onto the ledger. The three missing sale lines and the safety gates are recorded in `reports/stock-report-reconciliation-20261212/MASTER_REPORT.md`.
