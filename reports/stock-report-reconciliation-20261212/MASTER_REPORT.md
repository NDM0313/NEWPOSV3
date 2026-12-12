# Stock report repair — 2026-12-12

**Verdict: INVENTORY_CORE_RECONCILIATION_BLOCKED**

Phase 2 production trace is waiting on `reports/stock-report-reconciliation-20261212/prod_readonly_phase2.sql`. That script is read-only, covers every DIN CHINA product, and looks up SL-0028, SL-0031, and SL-0037 by invoice number and bill ref. It has not been run. No production write is included.

Approval gates, each still closed:

1. Frontend and reporting deployment — not approved.
2. RPC and schema migration — written, not applied to production.
3. Future posting changes — not started.
4. Historical stock repair — not approved. Missing sale lines still have no item ids.
5. Cache reconciliation — draft only, not run.

The earlier stock-report quantity work is not system-wide approval.

The stock-report quantity fix stays in this branch and is not merged or deployed. The 2026-12-12 owner review holds the release. Cross-surface inventory, real JWT authorization, business-date versus posted-date, packing, and the SKU 0014 invoices SL-0028 (1,725.60) and SL-0031 (2,258.50) are not closed. 1,725.60 + 2,258.50 = 3,984.10, which is the net document-versus-movement gap on 0014, and 2,258.50 is the cancelled sale document quantity already in the extract. Those invoices were not confirmed by UUID, status, or posting history here, so no movement was inserted.

SKU 0003-3's parent product has more than the one variation whose SKU is 0003-3. The cache of 733.50 must not be compared with that one variation's 2,081.05, and parent sales must not be folded onto that variation alone. The report folds parent movements only when the loaded catalog has exactly one variation.

## Versions

| Item | SHA / note |
|---|---|
| Main inspected and re-verified on 2026-12-12 | `078e496508c76cd64071a50321a018b52c4593ce` |
| Previous deployed frontend SHA (2026-12-12 15:47 PKT) | `fdd3c17dae920b9947778f2e68ec508b78594905` |
| App code inside that deploy | same as main `078e4965` plus deploy-script-only commits on `cursor/gha-frontend-deploy-d130` |
| This candidate | `ecd737f3e129956761381442e03d3b5791aa915c` on `cursor/stock-report-repair-4711` |

The live database was not reachable from this environment and no production credentials were used. Live column names below are inferred from `migrations/` and the app. The read-only script prints `information_schema.columns` first so a missing column is visible without a write.

## Production facts (sections 1–9, 2026-12-12 16:49 UTC)

| Company | UUID | Movements |
|---|---|---|
| DIN CHINA | `30bd8592-3384-4f34-899a-f3907e336485` | 198 |
| DIN COLLECTION | `e08a04af-22a8-4869-9b4d-da31fce13158` | 0 |

`PGRST_DB_MAX_ROWS` is 1000. DIN CHINA has 198 movement rows, so truncation is **not** why these 12 SKUs are wrong today. The pagination and RPC stay, because a later company can pass 1000 rows. There are **no opening movements** for DIN CHINA, so an opening cutover is not the cause. Movement types are `SALE` 131, `sale` 47, `purchase` 18, `SALE_CANCELLED` 1, `sale_return` 1. Case is normalized.

## Confirmed root cause of the overstated stock

Purchases are posted on the variation. Many sales are posted on the parent product with `variation_id` NULL. The deployed Stock Report shows one row per variation and uses only that variation's movements. Parent sales never reduce that row, so remaining stock is high and total sold is short.

Example, SKU 0014 (`VELVET SETECHABLE`, product `71c8a39d-b31f-458b-801f-34c964fb9cb1`):

- Variation `efeec767-d7b8-4c41-811b-56e2b4d40dbd`: signed **54,183.35** (purchases 64,480.05, negative sales 10,724.70, positive sale-typed qty 428.00)
- Parent, 18 sale rows, variation NULL: signed **-23,194.68**
- Full ledger: **30,988.67**
- Deployed variation row shows **54,183.35**, which is **23,194.68 too high**, and it does not show those 18 sales

The same pattern is 0003-3, 0004, 0005, 0009, and 0017-1. SKU 0005's variation row is **+1,326.40** while the full ledger is **-2,498.30**. SKU 0009's variation row is **+902.30** while the full ledger is **-151.70**. Those two are the negative stocks. The deployed screen hides both negatives.

Each of these products has one variation. The candidate report now includes the unassigned sales **once** on that variation and sets integrity `sales_without_variation`. It does not copy them onto every variation. A product with two or more variations keeps a separate row labeled "Not assigned to a variation" so the sales are visible and are not double-counted. `SALE` and `sale` are the same bucket.

Other code defects remain fixed even though they are not the DIN CHINA discrepancy today: unpaged reads, errors that became zeros, absolute sale quantities, missing purchase and return columns, and potential profit that treated a missing price as zero.

## Before / after for the 12 DIN CHINA SKUs

Quantities are meters. "Deployed stock" is the variation-only signed sum the current screen shows (the parent sum for PRD-0001, which has no variation). "Deployed sold" is the absolute quantity of sale-typed rows on that same grain, which is what `Math.abs` did. "Ledger closing" is every signed movement, parent plus variation. That is the candidate closing stock. "Parent sales missed" is the negative sale quantity posted with no variation.

| SKU | Product | Deployed stock | Deployed sold | Parent sales missed | Ledger closing (candidate) | Overstatement | inventory_balance | Cache minus ledger |
|---|---|---:|---:|---:|---:|---:|---:|---:|
| 0003-3 | TR | 2,632.35 | 1,579.95 | 551.30 | 2,081.05 | 551.30 | 733.50 | -1,347.55 |
| 0004 | KATAN RIYAN | 9,951.10 | 16,835.60 | 7,196.00 | 2,755.10 | 7,196.00 | 2,755.10 | 0.00 |
| 0005 | SHAMIZ RIYAN | 1,326.40 | 22,254.20 | 3,824.70 | -2,498.30 | 3,824.70 | -2,498.30 | 0.00 |
| 0007 | GRIAB RIYAN | 1,069.80 | 0.00 | 0.00 | 1,069.80 | 0.00 | 1,069.80 | 0.00 |
| 0008 | DUBAL SHADE POLYSTER | 35.40 | 2,209.20 | 0.00 | 35.40 | 0.00 | 35.40 | 0.00 |
| 0009 | SILK COLOR POLYSTER | 902.30 | 7,058.40 | 1,054.00 | -151.70 | 1,054.00 | -151.70 | 0.00 |
| 0010 | RIYAN SILK PRINT | 1,332.00 | 685.70 | 0.00 | 1,332.00 | 0.00 | 1,332.00 | 0.00 |
| 0011 | RAD RIYAN | 768.80 | 1,898.20 | 0.00 | 768.80 | 0.00 | 768.80 | 0.00 |
| 0012 | TC | 8,840.30 | 5,569.90 | 0.00 | 8,840.30 | 0.00 | 8,840.30 | 0.00 |
| 0014 | VELVET SETECHABLE | 54,183.35 | 11,152.70 | 23,194.68 | 30,988.67 | 23,194.68 | 30,709.67 | -279.00 |
| 0017-1 | TAIBO | 9,914.25 | 33,585.75 | 9,013.00 | 901.25 | 9,013.00 | 341.25 | -560.00 |
| PRD-0001 | Raw SIlk 58G | 4,777.80 | 0.00 | 0.00 | 4,777.80 | 0.00 | 4,777.80 | 0.00 |

Deployed sold for 0005 and 0009 also includes positive sale-typed quantity on the variation (3,824.70 and 1,054.00). Those rows increase stock and are not extra outward sales. The candidate keeps them in the signed closing and does not treat them as additional gross sold. Section 9c of the fixed script lists the movement ids.

Section 9 of the first run summed parent and variation together, so it matched the candidate closing and did **not** match the deployed screen. Section `deployed_screen` in the updated script is the screen comparison.

## inventory_balance

`inventory_balance` has no `variation_id`. It is one product-level quantity. For 9 of the 12 SKUs it already equals the full signed movement sum, including the parent sales the screen omitted. That is why 0004, 0005, and 0009 agree with the ledger and disagree with the deployed variation row.

Three products do not match the ledger:

| SKU | Product id | Cache | Ledger | Gap |
|---|---|---:|---:|---:|
| 0003-3 | `45e72f65-67aa-48b9-8e3b-2533f543e86b` | 733.50 | 2,081.05 | -1,347.55 |
| 0014 | `71c8a39d-b31f-458b-801f-34c964fb9cb1` | 30,709.67 | 30,988.67 | -279.00 |
| 0017-1 | `b881fbdd-b5c4-4fab-8e4b-5330263b2e42` | 341.25 | 901.25 | -560.00 |

The report shows the movement total and flags `cached_balance_mismatch`. It does not switch to the cache. Section 12 returned no duplicate movements, so the cache is the side that drifted. The repair still must not write the company total onto every branch row. The package aborts unless each of these products has exactly one `inventory_balance` row.

No repair of sale `variation_id` is included. Rewriting posted movement ids would change other stock screens. The report attributes those sales without editing them.

`reports/stock-report-reconciliation-20261212/OPTIONAL_inventory_balance_repair_NOT_TO_RUN.sql` is the cache-only package. It requires an explicit session setting, checks the ledger totals still match this snapshot, copies the old rows, refuses a product with more than one balance row, and ends with `ROLLBACK`. It was not executed. It does not insert the missing sale movements below, because this read did not return the sale line ids.

## Purchase reconciliation

Received purchase documents match purchase movements on every SKU. `cancelled` is excluded from stock, which is correct: SKU 0008 has a cancelled purchase line of 1.00 and no movement for it, and the received 2,244.60 matches the movement.

Purchase lines are stored with `variation_id` NULL for every SKU except 0003-3. The purchase movements for those SKUs are on the variation. PRD-0001 is the other exception: both the document and the movement are on the parent. After the single-variation fold, document quantity and movement quantity sit on the same report row, so this grain difference does not create a purchase mismatch and does not change stock.

| SKU | Received document qty | Document variation | Purchase movements | Match |
|---|---:|---|---:|---|
| 0003-3 | 4,212.30 | on the variation | 4,212.30 on the variation | Yes |
| 0004 | 26,786.70 | none | 26,786.70 on the variation | Yes, grain differs |
| 0005 | 15,931.20 | none | 15,931.20 on the variation | Yes, grain differs |
| 0007 | 1,069.80 | none | 1,069.80 on the variation | Yes, grain differs |
| 0008 | 2,244.60 received; 1.00 cancelled | none | 2,244.60 on the variation | Yes. Cancelled line did not post |
| 0009 | 5,852.70 | none | 5,852.70 on the variation | Yes, grain differs |
| 0010 | 2,017.70 | none | 2,017.70 on the variation | Yes, grain differs |
| 0011 | 2,667.00 | none | 2,667.00 on the variation | Yes, grain differs |
| 0012 | 14,410.20 | none | 14,410.20 on the variation | Yes, grain differs |
| 0014 | 64,480.05 (2 lines) | none | 64,480.05 on the variation | Yes, grain differs |
| 0017-1 | 43,500.00 | none | 43,500.00 on the variation | Yes, grain differs |
| PRD-0001 | 4,777.80 | none | 4,777.80 on the parent | Yes |

## Sale reconciliation

Final sale documents are the comparison set. Cancelled documents are out of that set. There are no duplicate movements. Company-wide there is one `SALE_CANCELLED` movement of +1, so the large gaps are not that cancellation type.

"Negative sale movements" is the outward quantity (`sold_qty` on the parent plus the variation). "Positive sale-typed" is sale rows with a positive quantity. The candidate treats those as reversals, not as extra goods sold. Net sale effect is negative minus positive.

| SKU | Final document qty | Negative sale movements | Positive sale-typed | Net sale effect | Document minus net | Cause |
|---|---:|---:|---:|---:|---:|---|
| 0003-3 | 2,467.25 | 2,131.25 | 0.00 | 2,131.25 | +336.00 | Missing movements |
| 0004 | 24,031.60 | 24,031.60 | 0.00 | 24,031.60 | 0.00 | Match. Documents have no variation; movements are split 16,835.60 on the variation and 7,196.00 on the parent |
| 0005 | 18,429.50 | 22,254.20 | 3,824.70 | 18,429.50 | 0.00 | Positive rows offset the parent sales |
| 0007 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | No sales |
| 0008 | 2,209.20 | 2,209.20 | 0.00 | 2,209.20 | 0.00 | Match. Document has no variation; movement is on the variation |
| 0009 | 6,004.40 | 7,058.40 | 1,054.00 | 6,004.40 | 0.00 | Positive row offsets the parent sale |
| 0010 | 685.70 | 685.70 | 0.00 | 685.70 | 0.00 | Match. Document has no variation; movement is on the variation |
| 0011 | 1,898.20 | 1,898.20 | 0.00 | 1,898.20 | 0.00 | Match. Same grain difference as 0010 |
| 0012 | 5,569.90 | 5,569.90 | 0.00 | 5,569.90 | 0.00 | Match. Same grain difference as 0010 |
| 0014 | 37,475.48 final; 2,258.50 cancelled | 33,919.38 | 428.00 | 33,491.38 | +3,984.10 | Missing final movements. Cancelled line is not the gap |
| 0017-1 | 42,598.75 | 42,598.75 | 0.00 | 42,598.75 | 0.00 | Match. 9,013.00 of the movements also have no variation |
| PRD-0001 | 0.00 | 0.00 | 0.00 | 0.00 | 0.00 | No sales |

**0003-3, missing 336.00.** Final documents are 1,915.95 on variation `df6daa8a-4790-49c4-8820-de568ff9bfd7` (7 lines) plus 551.30 with no variation (1 line). Movements are 1,579.95 on that variation plus the parent sale `147d4467-9c6c-4fa5-bd8d-bb8f47ab0bde` for -551.30. The parent line matches. The variation is short 336.00. There is no cancelled sale document and no positive sale movement. This is not a status filter and not a cancellation. Final sale lines of 336.00 did not post stock. The screen flags `sale_document_mismatch` and does not treat the missing quantity as a profit figure. Sale line ids were not in this extract, so no movement insert is in the repair package.

**0005, the 22,254.20 figure is outward sales only.** Negative movements are 18,429.50 on the variation plus 3,824.70 on the parent (movements `8cb73d54-7eac-44b2-8827-ba7bb2285ac4` -1,055.50, `c8fc38f1-d2f9-48ff-aa4a-ec98e6f11c58` -2,009.80, `3d110458-1a96-417e-8ef3-ee068d2cb8c5` -759.40). The variation also has +3,824.70 of sale-typed quantity. Those positive rows are not `SALE_CANCELLED`. Net stock effect is 18,429.50, which is exactly the 12 final document lines. Documents were not under-counted, and no sale movement is missing.

**0009, same offset.** Negative movements are 6,004.40 on the variation plus parent sale `0a528b41-96d1-4c32-85f8-ebd63da91b44` for -1,054.00. The variation has +1,054.00 sale-typed quantity. Net is 6,004.40, equal to the 3 final document lines.

**0014, missing final movements.** 26 final document lines, all with no variation, total 37,475.48. Negative movements are 23,194.68 on the parent (18 sales, listed in section 9c) plus 10,724.70 on the variation, total 33,919.38. Final documents are higher by 3,556.10. The variation also has +428.00 sale-typed quantity, so the net stock effect is 33,491.38 and the gap versus documents is 3,984.10. The cancelled document of 2,258.50 is outside the final set. Movements are lower than final documents, so that cancelled quantity was not left behind as an unreversed sale. Company `SALE_CANCELLED` is one row of +1, not 2,258.50. Two parent movements share sale `564b74c1-1632-4799-ae4a-f9574f30afc3` (-3,968.20 and -2,090.20) with different quantities, so they are two lines, not the duplicate section. Section 12 is empty. The screen flags the document gap. No sale line id is available to insert the missing 3,556.10.

## What the screen does with this data

Candidate closing stock is the full signed ledger, which is the "Ledger closing" column above. For these single-variation products the parent sales are included once and marked `sales_without_variation`. `sale_document_mismatch` appears for 0003-3 and 0014 only. `cached_balance_mismatch` appears for 0003-3, 0014, and 0017-1. Gross profit stays blank where the sale documents and the net sale movements disagree. None of those flags changes the closing quantity.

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

TypeScript contract (`npx tsx --test src/app/lib/stockReportLifecycle.test.ts src/app/lib/stockLedgerSummary.test.ts`): **21 passed, 0 failed.** Cases A–L are in that file, plus the single-variation parent-sale case, including 1001 sale rows, two variations plus an unassigned parent movement, branch transfers, opening cutover, cross-company SKU, stock-count adjustments, draft/void/cancel documents, and an API error that does not become a zero balance.

Local Postgres 16 function checks (`staging_fixture.sql` on `stock_report_staging` only): cases A (including the February date window), B, C, D (1001 sales), E, F, G, H, and I matched the contract. The fixture refuses any other database name.

`npx vite build` completed successfully (about 22s). Full-project `tsc` still reports many existing errors outside this change. The stock-report sources were typechecked with that run; the one new test error (`companyId` on a line) was removed.

Screenshots of the real report component, fed by the synthetic fixture (not production):

- `reports/stock-report-reconciliation-20261212/screenshots/stock-report-desktop.png`
- `reports/stock-report-reconciliation-20261212/screenshots/stock-report-mobile.png`

The desktop shot shows opening 1000.00 m, purchased 605.00 m and 40.00 pcs kept separate, gross sold 315.00 m and 6.00 pcs, remaining 1311.50 m and 34.00 pcs, closing cost Rs 577,500.00, sales revenue Rs 5,100.00, gross profit Rs 3,300.00, and priced coverage 3 of 4. Silk georgette (SKU 0008) closes at 1220.00 m after opening 1000, purchase 500, gross sale 300, and net returns 20. The unpriced silk row does not create a false loss.

## Performance

The old report downloads movement rows to the browser and can stop at the PostgREST cap. The RPC aggregates in Postgres. The local fixture, including 1001 sale rows plus the other cases, finished the assertions in one `psql` run of a few hundred milliseconds. Production timing is not measured.

## Remaining blockers

1. Do not run the cache repair, and do not insert sale movements, without a separate approval. Missing sale lines for 0003-3 (336.00) and 0014 (3,556.10 outward) still have no sale-item ids.
2. Do not apply `20261212170000_stock_report_lifecycle_rpc.sql` until the owner chooses to deploy. The page folds single-variation parent sales even when that function is not installed yet.
3. Supplier and worker consolidation data, and the completed IBRAHIM repair, were not touched.

## Rollback

- Leave production on frontend SHA `fdd3c17dae920b9947778f2e68ec508b78594905` until this PR is accepted.
- If this frontend is deployed and must be undone, redeploy that SHA. It matches main `078e4965` for application code.
- If the migration has been applied and must be undone, run only the `DROP FUNCTION` / `DROP INDEX` statements in the migration header. Those statements do not change stock, sales, purchases, balances, or journals.
