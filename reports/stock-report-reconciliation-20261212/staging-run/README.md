# Isolated staging run order

Do not run these on production. Each apply file refuses to continue unless the matching psql variable is `yes`. Tests end in `ROLLBACK`.

```bash
# 1. Posting function, then prove it, then undo the proof.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f migrations/20261212210000_complete_sale_stock_posting_finish.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/01_posting_test.sql
# Undo the function with:
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/02_posting_rollback.sql

# 2. Three missing sale movements. Cache is a separate later file.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/03_three_item_preflight.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_THREE_ITEM_REPAIR=yes -f reports/stock-report-reconciliation-20261212/staging-run/04_three_item_apply.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/05_three_item_verify.sql
# Only after verify:
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_CACHE_RECONCILE=yes -f reports/stock-report-reconciliation-20261212/staging-run/06_cache_after_repair.sql
# Exact undo of the three movements:
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_THREE_ITEM_ROLLBACK=yes -f reports/stock-report-reconciliation-20261212/staging-run/07_three_item_rollback.sql

# 3. RLS. Not applied until approved.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_RLS_PREPARE=yes -f reports/stock-report-reconciliation-20261212/staging-run/08_rls_company_scope.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/09_rls_test.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_RLS_ROLLBACK=yes -f reports/stock-report-reconciliation-20261212/staging-run/10_rls_rollback.sql
```

Real columns used: `sales.invoice_date`, `purchases.po_date`, `contacts.type`, `sales_items`. Sale lines are not read from `sale_items`.
