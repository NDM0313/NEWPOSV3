# Isolated staging run order

Do not run these on production. A missing guard variable raises and the script exits non-zero. Do not use `\quit` with an extra argument; psql ignores it and exits 0.

```bash
# 1. Posting function, then prove it, then undo the proof.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f migrations/20261212210000_complete_sale_stock_posting_finish.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/01_posting_test.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/02_posting_rollback.sql

# 2. Three missing sale movements.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/03_three_item_preflight.sql
# SL-0028 shipping_status is pending. Add -v ALLOW_PENDING_SHIPPING_SL0028=1 only if the owner accepts that.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_THREE_ITEM_REPAIR=yes -v ALLOW_PENDING_SHIPPING_SL0028=1 -f reports/stock-report-reconciliation-20261212/staging-run/04_three_item_apply.sql
# A second 04 is a no-op: it prints NO-OP and exits 3. No rows change.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/05_three_item_verify.sql

# 3. Cache, only after verify. Undo the cache only with 11. Undo movements and pre-insert balances with 07.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_CACHE_RECONCILE=yes -f reports/stock-report-reconciliation-20261212/staging-run/06_cache_after_repair.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_CACHE_ROLLBACK=yes -f reports/stock-report-reconciliation-20261212/staging-run/11_cache_rollback.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_THREE_ITEM_ROLLBACK=yes -f reports/stock-report-reconciliation-20261212/staging-run/07_three_item_rollback.sql

# 4. RLS. Not applied until approved. 10 restores the captured sale_returns policy.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_RLS_PREPARE=yes -f reports/stock-report-reconciliation-20261212/staging-run/08_rls_company_scope.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/09_rls_test.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_RLS_ROLLBACK=yes -f reports/stock-report-reconciliation-20261212/staging-run/10_rls_rollback.sql
```

`04` stores `products.current_stock`, `product_variations.stock`, and `inventory_balance` for the repaired rows in `stock_repair_20261212_balance_snapshot` before inserting movements. `07` deletes those movements and writes that snapshot back, because stock triggers move the balances on insert and on delete.

`06` also sets `products.current_stock` and `product_variations.stock` for those rows, after saving them in `stock_repair_20261212_cache_snapshot`. `11` restores that cache snapshot and leaves the movements in place.

Real columns: `sales.invoice_date`, `sales.shipping_status`, `purchases.po_date`, `contacts.type`, `sales_items`, `products.retail_price`, `products.current_stock`, `product_variations.stock`. Sale lines are not read from `sale_items`.
