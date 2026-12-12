# Stock report repair — 2026-12-12

**Verdict: STOCK_REPORT_BLOCKED**

The candidate report is implemented and checked on synthetic data. It is not ready for production until the owner runs the read-only reconciliation on DIN CHINA and reviews the 12 SKU differences. This change was not merged and was not deployed. No production stock, sales, purchases, balances, or journals were modified.

## Versions

| Item | SHA / note |
|---|---|
| Main inspected and re-verified on 2026-12-12 | `078e496508c76cd64071a50321a018b52c4593ce` |
| Previous deployed frontend SHA (2026-12-12 15:47 PKT) | `fdd3c17dae920b9947778f2e68ec508b78594905` |
| App code inside that deploy | same as main `078e4965` plus deploy-script-only commits on `cursor/gha-frontend-deploy-d130` |
| This candidate | `ecd737f3e129956761381442e03d3b5791aa915c` on `cursor/stock-report-repair-4711` |

The live database was not reachable from this environment and no production credentials were used. Live column names below are inferred from `migrations/` and the app. The read-only script prints `information_schema.columns` first so a missing column is visible without a write.

## Confirmed root causes (from the current code)

These are defects in the report that was deployed with `078e4965`. They are not yet measured against the 12 live SKUs.

1. **Unpaginated movement read.** `getMovementAggregates` loads `stock_movements` in one PostgREST response. `fetchStockMovementsBatched` chunks product ids and still does not page movement rows. A `PGRST_DB_MAX_ROWS` cap (often 1000) silently drops the rest. The Docker check is in the read-only script.
2. **Failed reads became zeros.** A movement query error was logged and returned as an empty aggregate, so the report could show sold/transferred/adjusted as 0.
3. **Sales were absolute values.** `totalSold` used `Math.abs` on `sale` rows and did not net `SALE_CANCELLED`, sale returns, or purchase returns. Opening stock and total purchased were not columns.
4. **No date scope.** The page loaded current overview stock and all-history movement totals. It did not separate opening stock (before the start date) from activity inside the range.
5. **Opening cutover could be double-counted.** A full signed sum adds historical purchases and sales that an `opening_stock` / `opening_balance` row already represents.
6. **Branch null rows were copied into every branch.** `applyBranchStockMovementFilter` keeps `branch_id IS NULL` inside each branch view. Company-wide totals then no longer equal the sum of branch views.
7. **Potential profit mixed unlike products.** Closing retail of priced rows was compared with cost of every row, including products whose selling price is missing or zero. That missing price was treated as zero revenue.
8. **Unknown movement types disappeared.** Anything other than sale, transfer, or adjustment was omitted from the old aggregate instead of being shown.

`products.current_stock` and `product_variations.stock` are not used as the report quantity. Quantity remains the signed `stock_movements` ledger. Document quantities are not added on top of the movements those documents already posted.

## Before / after for the 12 DIN CHINA SKUs

Not available yet. The screen quantities on production were not read, and this environment cannot see Postgres.

| SKU | Report qty (live) | Ledger qty | Purchase qty | Sold qty | Expected qty | Difference | Root cause |
|---|---|---|---|---|---|---|---|
| 0008, 0007, 0004, 0011, PRD-0001, 0010, 0005, 0009, 0017-1, 0012, 0003-3, 0014 | pending | pending | pending | pending | pending | pending | pending the read-only script |

Run `reports/stock-report-reconciliation-20261212/prod_readonly_reconciliation.sql` on production with `BEGIN READ ONLY`. Section `sku_reconciliation` is the per-SKU table. Section `compact` is the candidate formula's own tie-out after pre-opening rows are excluded. Section `company_movement_volume` shows whether a 1000-row cap can truncate the company. `PGRST_DB_MAX_ROWS` is usually only in the PostgREST container environment; the script says how to print it with `docker exec`.

Until that output is reviewed, do not treat the candidate closing stock as the live DIN CHINA number.

## What the candidate calculates

Opening stock is the signed ledger before the selected start date. From-start mode counts opening movements once and does not also count them as purchases. Closing stock is the signed ledger through the end date, including negatives. Pre-opening movements on the same product, variation, and branch are excluded so they are not added on top of the opening cutover.

Separate figures: total purchased, purchase returns, net purchased, gross sold, sale returns, net sold, transfers in and out, adjustments in and out, production in and out, rental out and returned, other signed movements, closing stock.

Approved unit cost uses `products.cost_price` when it is set, otherwise the weighted average of opening, purchase, and production-in movement costs. Sale-row `unit_cost` is not used as inventory cost (those rows store the selling price). Closing value is closing quantity times that cost. A missing or zero selling price is "Price not set" / N/A. Potential retail and potential profit use only priced products. Actual sales revenue is finalized sale lines net of header discount and finalized sale returns. Actual COGS is net sold times the approved unit cost, and only when sale documents and sale movements agree. Gross profit is blank when that COGS is not verified. No COGS or GL posting change is included.

Meters, pieces, and other units are totaled separately.

## API aggregation

`get_stock_report_lifecycle` is in `migrations/20261212170000_stock_report_lifecycle_rpc.sql`. It is `SECURITY INVOKER`, filters `company_id`, and rejects a caller whose `get_user_company_id()` is not that company when Supabase auth is present. A branch-restricted caller cannot request company-wide rows. Direct SQL sessions without `auth.uid` (the local fixture) still cannot read another company because every query is bound to `p_company_id`.

The page calls that RPC in pages of 1000. If PostgREST reports the function is missing, the page reads `stock_movements` with `ORDER BY id` and `.range()` and runs the same TypeScript contract. Any other load error is shown as "Stock report unavailable" and does not paint zero balances.

The migration was applied only to a local database named `stock_report_staging`. It was not applied to production.

## Staging results

TypeScript contract (`npx tsx --test src/app/lib/stockReportLifecycle.test.ts src/app/lib/stockLedgerSummary.test.ts`): **20 passed, 0 failed.** Cases A–L are in that file, including 1001 sale rows, two variations plus an unassigned parent movement, branch transfers, opening cutover, cross-company SKU, stock-count adjustments, draft/void/cancel documents, and an API error that does not become a zero balance.

Local Postgres 16 function checks (`staging_fixture.sql` on `stock_report_staging` only): cases A (including the February date window), B, C, D (1001 sales), E, F, G, H, and I matched the contract. The fixture refuses any other database name.

`npx vite build` completed successfully (about 22s). Full-project `tsc` still reports many existing errors outside this change. The stock-report sources were typechecked with that run; the one new test error (`companyId` on a line) was removed.

Screenshots of the real report component, fed by the synthetic fixture (not production):

- `reports/stock-report-reconciliation-20261212/screenshots/stock-report-desktop.png`
- `reports/stock-report-reconciliation-20261212/screenshots/stock-report-mobile.png`

The desktop shot shows opening 1000.00 m, purchased 605.00 m and 40.00 pcs kept separate, gross sold 315.00 m and 6.00 pcs, remaining 1311.50 m and 34.00 pcs, closing cost Rs 577,500.00, sales revenue Rs 5,100.00, gross profit Rs 3,300.00, and priced coverage 3 of 4. Silk georgette (SKU 0008) closes at 1220.00 m after opening 1000, purchase 500, gross sale 300, and net returns 20. The unpriced silk row does not create a false loss.

## Performance

The old report downloads movement rows to the browser and can stop at the PostgREST cap. The RPC aggregates in Postgres. The local fixture, including 1001 sale rows plus the other cases, finished the assertions in one `psql` run of a few hundred milliseconds. Production timing is not measured.

## Remaining blockers

1. Production read-only output for the 12 DIN CHINA SKUs is not in hand. That is why the verdict stays **STOCK_REPORT_BLOCKED**.
2. Do not apply `20261212170000_stock_report_lifecycle_rpc.sql` on production until that review. The UI still works without it by paging the ledger, but the server aggregate is the intended path.
3. No historical stock repair package was executed. If the reconciliation shows duplicate movements or a bad opening row, that repair needs its own backup, id list, and approval. This change does not update posting triggers.
4. Supplier and worker consolidation data, and the completed IBRAHIM repair, were not touched.

## Rollback

- Leave production on frontend SHA `fdd3c17dae920b9947778f2e68ec508b78594905` until this PR is accepted.
- If this frontend is deployed and must be undone, redeploy that SHA. It matches main `078e4965` for application code.
- If the migration has been applied and must be undone, run only the `DROP FUNCTION` / `DROP INDEX` statements in the migration header. Those statements do not change stock, sales, purchases, balances, or journals.
