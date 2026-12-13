# Isolated staging run order

Do not run these on production. A missing guard variable raises and the script exits non-zero. Do not use `\quit` with an extra argument; psql ignores it and exits 0.

```bash
# 1. Posting function, then prove it, then undo the proof.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f migrations/20261212210000_complete_sale_stock_posting_finish.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/01_posting_test.sql
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/02_posting_rollback.sql

# 2. Three missing sale movements.
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -f reports/stock-report-reconciliation-20261212/staging-run/03_three_item_preflight.sql
# SL-0028 shipping_status is pending.
# Post all three only with -v ALLOW_PENDING_SHIPPING_SL0028=1.
# Post only SL-0031 and SL-0032 with -v EXCLUDE_SL0028=1 (no shipping flag).
psql "$STAGING_URL" -v ON_ERROR_STOP=1 -v ALLOW_THREE_ITEM_REPAIR=yes -v EXCLUDE_SL0028=1 -f reports/stock-report-reconciliation-20261212/staging-run/04_three_item_apply.sql
# A second 04 of the same set prints NO-OP and exits 3. No rows change.
# 2-item ledger: 0014 28730.17 / 29 movements; 0003-3 397.50 / 33; variation df6daa8a 2296.35.
# 3-item ledger: 0014 27004.57 / 30 movements; 0003-3 and the variation are the same.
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

`04` stores `products.current_stock`, `product_variations.stock`, and `inventory_balance` for the included rows in `erp_repair.stock_repair_20261212_balance_snapshot` before inserting movements. `07` deletes whichever of the two or three repair movements exist and writes that snapshot back.

`06` and `11` follow the same 2-item or 3-item set. Cache rows live in `erp_repair.stock_repair_20261212_cache_snapshot`. The `sale_returns` policy capture is `erp_repair.erp_rls_policy_snapshot`. Schema `erp_repair` is not granted to `anon` or `authenticated` and is not a PostgREST schema.

Real columns: `sales.invoice_date`, `sales.shipping_status`, `purchases.po_date`, `contacts.type`, `sales_items`, `products.retail_price`, `products.current_stock`, `product_variations.stock`. Sale lines are not read from `sale_items`.
