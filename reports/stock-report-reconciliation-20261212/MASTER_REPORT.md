# Stock report repair — 2026-12-12

## FINAL STATUS — 2026-12-13 13:22 PKT pass

| Area | Final status |
|---|---|
| Frontend | DEPLOYED `b5c0ac94` (main) on VPS `erp-frontend`. |
| Posting migration `migrations/20261212210000_complete_sale_stock_posting_finish.sql` | APPLIED to production (dinserver `supabase-db`) 2026-12-13 ~13:05 PKT. Not recorded in `supabase_migrations.schema_migrations` (latest there: `20260924094716`); identified by the live function comment and body: `complete_sale_stock_posting(uuid)` and `_sale_stock_completion_insert(uuid,uuid,uuid,uuid,numeric,numeric,uuid,numeric,numeric,boolean)`, trigger `sale_final_stock_movement_trigger` now AFTER UPDATE only. |
| Historical repair SL-0031 + SL-0032 (`04` with `EXCLUDE_SL0028=1`) | APPLIED. 0014 = 28,730.17 (29), 0003-3 = 397.50 (33), variation df6daa8a = 2,296.35 (9). |
| Cache `06` | APPLIED for the affected rows only. |
| RLS `08` | APPLIED; `09` passed. |
| SL-0028 | ON HOLD (owner choice). It has 0 stock movements. |
| Key rotation, firewall, backups / infra | SEPARATE PHASE. Not done, not approved. |
| PR #36 | Not merged. This branch is documentation and scripts only. |

**Checkpoint before the DB gates:** `/home/ndm313/m70q/checkpoints/20261213-1304-pre-db-gates/`, `prod_postgres.dump` sha256 `0ae6cc6f51301035f51ee8d9a8298e4a7c3a282298363d79dae586ac7fd036fe`, SHA256SUMS verified.

**Final read-only verification (re-run 13:46–13:55 PKT, BEGIN READ ONLY, PGOPTIONS default_transaction_read_only=on, nothing written):**
- **12 reporting queries — PASS.** DIN CHINA (SQL equivalents of the PostgREST reads): Q1 sales_items 170, Q2 purchase_items 51, Q3 stock_movements 200 (was 198 pre-apply; +2 = the SL-0031/SL-0032 repair rows), Q4 opening 0, Q5 products 31, Q6 variations 16, Q7 inventory_balance 14, Q8 sale_returns 5, Q9 suppliers 2, Q10 branches 2, Q11 companies 1, Q12 `get_stock_report_lifecycle` absent (404 expected). Ledger sums: 0014 = 28,730.17 and 0003-3 = 397.50, equal to products.current_stock and inventory_balance. Variation df6daa8a: ledger 2,296.35 = pv.stock. The only changes versus the pre-apply baseline are 0014, 0003-3 and df6daa8a. Differences that remain and predate this work: 0017-1 ledger 901.25 vs current_stock -9,013.00 vs ib 341.25 (cache repair for 0017-1 was never approved); 11 DIN CHINA products with current_stock different from the ledger because the cache excludes variation-level movements; 15 variations with pv.stock 0 against ledger totals.
- **New transactions since 13:04 PKT:** 0 sales, 0 sale updates, 0 stock movements, 12 `manual_receipt` journals + 1 `journal` entry, 2 payments (DIN CHINA, 30,000.00 and 1,000,000.00 at 13:26 PKT). All legitimate; no stock effect.
- **80 protected variation-grain mismatches — PASS.** The phase 2b query was re-run read-only: 80 `grain_mismatch` rows, identical (invoice, sale, product, variation, sku, doc qty, product qty, date) to the 23:23 PKT 2026-12-12 capture. The only `true_quantity_gap` row left is SL-0028 (1,725.60); SL-0031 and SL-0032 are resolved. SL-0031 and SL-0032 have 1 movement each, SL-0028 has 0.
- **Posting-path findings against the live DB — all 3 CONFIRMED.**
  1. `sale_final_stock_movement_trigger` is AFTER UPDATE only and returns on INSERT; no `sales_items` triggers exist. A direct-final INSERT posts nothing in the DB. No sale was created after 13:04, so no live direct-final case could be observed.
  2. The app's cancel reads `movement_type = 'sale'` (case-sensitive). Live types on sale references: `sale` 278, `SALE` 142, `SALE_CANCELLED` 13. 96 final sales hold only upper-case `SALE` movements, and the repair rows are `SALE`. Cancelling those would reverse nothing. All 11 cancelled sales have lower-case rows.
  3. The function's final branch counts only `sale` rows. Live: SL-0130 (DIN BRIDAL) is final, doc qty 3.5, with -3.5 `sale` and +3.5 `SALE_CANCELLED` (net stock 0); the function sees no gap. SL-0102 is the same pattern (CUSTOM item, ignored by the function).
- **Fix prepared, NOT applied:** branch `cursor/sale-stock-fix-cancel-refinalize-4711` (off this branch), `reports/stock-report-reconciliation-20261212/fix/`: a migration (net includes reversals; cancel branch net of active returns and case-insensitive; trigger also fires on final->cancelled; statement-level `sales_items` insert trigger), a rollback and a README. Tested only on a throwaway postgres with a synthetic schema (direct-final, edit, uppercase cancel, re-finalize, return netting, idempotency passed), not on the real schema, bespoke sales or real auth. No frontend change. Known limits are in the README. Production was not changed.

**Verdict (historical, 2026-12-13 early): INVENTORY_CORE_FULL_STAGING_BLOCKED.** Superseded by FINAL STATUS above.

| # | Area | Status |
|---|---|---|
| 1 | Database data restore | READY. `erp_backup_20261212_030001.tar.gz` restored in a throwaway container and matched live as of the dump. |
| 2 | Full disaster-recovery completeness | BLOCKED. Roles, `ensure_rls`, storage files, and PITR are not in that restore. |
| 3 | Backup encryption | BLOCKED. Plan only. Existing readable backups are kept. |
| 4 | Attachment backup | BLOCKED. Daily archive has `storage.objects` metadata, not the files. |
| 5 | Role and RLS recovery | PARTIAL. Platform roles come from init. `n8n_ig_migration` and `n8n_evo_mirror` and four policies do not. `ensure_rls` needs a `postgres` restore or a recreate. |
| 6 | Network security | BLOCKED. Database and admin ports are open on the home LAN. ufw is inactive. An outside test was inconclusive. The `erp-stage` gateway can sign production storage. Firewall is not enabled. |
| 7 | Isolated real-auth staging | BLOCKED. Compose is written and not started. The `erp-db` stack is not isolated. |
| 8 | Inventory core integration | DONE (updated 13:22 PKT). Frontend `b5c0ac94` deployed. Posting migration `20261212210000` applied to production. See the cancel / re-finalize findings in FINAL STATUS. |
| 9 | Historical repair readiness | DONE for SL-0031 and SL-0032 (updated 13:22 PKT), applied on production with `EXCLUDE_SL0028=1`. SL-0028 on hold. The 80 grain mismatches are not in it. |
| 10 | Cache repair readiness | DONE for the affected rows (updated 13:22 PKT): `06` applied on production. |

The 2026-12-13 00:46 PKT server pass is now in `docs/safety/BACKUP_HARDENING_PLAN.md`: 269 backup-folder entries and about 160 GB, of which about 135 GB is Studio build output; Bunny retention is 7 days, Sunday weeklies 28 days, and month-start copies 90 days; `gpg` is installed and `age` is not; 12 storage buckets with two file/record mismatches. No deletion and no firewall change was made.

## Reporting-only release

Branch `release/reporting-only` at `cf7e1cb46b427a7605633bfb4914bab6c1295a03`, cut from main `078e4965`. It contains the stock report, the net-sold ledger total, bill reference, packing, and attachment preview. It does not contain posting, migrations, repair scripts, backup scripts, or the Safety Center. Production has no `get_stock_report_lifecycle`, so the page reads paginated `stock_movements`. Sale lines are `sales_items` filtered by `sales.company_id`. Purchase lines are `purchase_items` filtered by `purchases.company_id`. Variations are loaded only for product ids from that company. Not merged.

## FINAL RELEASE

**Verdict: REPORTING_RELEASE_DEPLOYED_PASS**

Deployed SHA `cf7e1cb46b427a7605633bfb4914bab6c1295a03`. Not merged. Frontend only. `supabase-db`, PostgREST, and Auth were not restarted.

Checkpoint: `/home/ndm313/m70q/checkpoints/20261213-reporting-release/` on dinserver, 00:56 PKT, prod dump sha256 `d6e7ddb8cec7a5fd653b25181c9f8100d39b526ed7ab7fac530c1e3477e6235e`. The checkpoint stays. Isolated staging `erpstg` is being torn down.

Staging on the restored production schema, real JWT: first pass on `35124272` returned HTTP 400 / `42703` for `sales.sale_date`, `purchases.purchase_date`, variation `cost_price`, and `contacts.contact_type`. `cf7e1cb4` removed those. Second pass: all 12 queries 200/206 or the expected PGRST202 404. `sales_items` 170, `purchase_items` 51, `stock_movements` 198, `products` 31, variations 16. Sums: Velvet 0014 = 30,988.67, TR 0003-3 = 733.50. Pagination ok.

Deploy run: https://github.com/NDM0313/NEWPOSV3/actions/runs/49022312022 — `workflow_dispatch` of `deploy-vps.yml` on `release/reporting-only` at `cf7e1cb4`, 01:27:11–01:29:21 PKT, success. Only `erp-frontend` was recreated. The previous container image is `erp-frontend:prev` (`fdd3c17d`).

Live checks: `https://erp.ndmcore.com/` HTTP 200, `assets/index-CEad_4QF.js` (was `index-CAfX6XIH.js`, now 404). `https://erp.ndmcore.com/m/` HTTP 200, `assets/index-CibXngNv.js` (was `index-B2DYgqA7.js`; that URL now returns the HTML shell, not the old script). Both new scripts are `application/javascript` 200. `https://api.ndmcore.com/` still HTTP 401, `User authentication failed. Missing username and password.` Production read-only after deploy, DIN CHINA: sales 130, `sales_items` 170, `stock_movements` 198, purchases 5, `journal_entries` 812, `sale_returns` 5, products 31. Velvet 0014 30,988.67. TR 0003-3 733.50.

Rollback, app only, on the VPS. `erp-frontend:prev` is `fdd3c17d`. Do not touch the database.

```
docker tag erp-frontend:prev erp-frontend:ci
bash /root/NEWPOSV3/deploy/ship-frontend.sh
```

Not applied to production: the posting migration, the three-sale repair, cache reconciliation, and the RLS changes. Staging run 2 below passed. Backup hardening, firewall, and SSH remain open. Secret rotation is ready for approval.

## Staging run 2

**Status: COMPLETE.** Real-auth isolated staging, after `5fbc439d`, `8ff550ec`, and `63ca8f5b`. Later applied to production on 2026-12-13 ~13:05 PKT (see FINAL STATUS). PR #36 not merged.

`5fbc439d` fixes the `04` snapshot so product 0014 is one row, and `04` refuses when both SL-0028 flags are set. `8ff550ec` makes `07` stop when there is nothing to roll back and clear its snapshot. `63ca8f5b` makes `11` clear its snapshot after use.

- 3-item repair: 0014 = 27,004.57 (30 movements), 0003-3 = 397.50 (33), variation 2,296.35.
- 2-item repair: 0014 = 28,730.17 (29 movements), 0003-3 = 397.50, variation 2,296.35.
- A second run is a no-op. `07` and `11` restore exactly.
- RLS `08` / `09` / `10` pass. Return writes work for the user's own company and are blocked for other companies. All 9 previously blind users are fixed. 752 journal-entry attachments are visible only to their own company (601 / 73 / 78). The 12 report queries are unchanged. All 913 policies match the original after `10`.
- Schema `erp_repair` is not exposed through the API.
- Untouched: journals, payments, IBRAHIM, and the 80 grain mismatches.
- `erpstg` is torn down.

## Production gates — final status (updated 13:22 PKT; was READY_FOR_APPROVAL)

| Item | Status |
|---|---|
| Staging scripts | COMPLETE. See staging run 2. |
| Posting migration | APPLIED to production 2026-12-13 ~13:05 PKT. |
| Repair SL-0031 + SL-0032 (`EXCLUDE_SL0028=1`) | APPLIED to production. SL-0028 on hold. |
| Cache `06` | APPLIED to production. |
| RLS `08` | APPLIED to production; `09` passed. |
| PR #38 merge | MERGED (`17393939`). Was: READY_FOR_APPROVAL. `sync/main-reporting` at `f7fba863`. Not merged. A push to main today still runs `deploy.sh`. |
| PR #39 frontend | MERGED into main as `b5c0ac94` and deployed. Was: READY_FOR_APPROVAL. `cursor/shared-txn-refs-4711` at `5bc68f3b`. Not merged and not deployed. |
| Key rotation | SEPARATE PHASE, not approved. `prod service_role` is still in `stacks/erp-db/.env`. The `erp-stage-gateway` container is now absent from dinserver. It was stopped at 02:40 PKT and later removed by an unknown party. |

## Owner decisions — do not repair yet (historical; SL-0031/SL-0032 were later repaired, SL-0028 on hold)

Isolated staging from the `20261213-0235` checkpoint, recorded only:

- DIN CHINA final credit notes `CN2025/0001` through `CN2026/0004`, created 2026-06-15 as an imported batch, have no stock movements.
- DIN Bridal has 9 unposted final lines, mostly `CUSTOM-*`, including SL-0131 `PRD-0001-6` quantity 2.5. Its 37-product cache differs from the ledger by 161.50.
- Couture `products.current_stock` is stale: 431 rows are zero, while `inventory_balance` matches the ledger.
- These are not in the three-item package and were not repaired.

Run order for isolated staging: `reports/stock-report-reconciliation-20261212/staging-run/README.md`.

Known issue, not changed: `sale_returns` row security compares `users.id` with `auth.uid()`, so many logins see no return documents. Return quantities on the report still come from `stock_movements`. DIN CHINA on the restored staging snapshot: Velvet 0014 ledger 30,988.67 (28 movements), TR 0003-3 ledger 733.50 (32 movements), 31 products, 198 stock movements, 130 sales, 5 purchases, 5 sale returns.

The ship that ran was GitHub Actions **Deploy frontend** on `release/reporting-only` with deploy on. It built the image in Actions, loaded `erp-frontend:ci`, tagged the running container `erp-frontend:prev`, and recreated only `erp-frontend`. It did not run `deploy.sh` and it did not touch Supabase.

Branch HEAD at the start of this pass was `13dd47f2`. Main HEAD is `078e496508c76cd64071a50321a018b52c4593ce`. The deployed frontend is `cf7e1cb46b427a7605633bfb4914bab6c1295a03`. The previous frontend, kept as `erp-frontend:prev`, is `fdd3c17dae920b9947778f2e68ec508b78594905`.

Backup restoration of `erp_backup_20261212_030001.tar.gz` is verified. See `docs/safety/RESTORE_TEST_20261213.md`. A full pass still needs a real Supabase Auth and PostgREST staging that cannot see production, the ERP save sequence through that API, and cross-screen checks on that staging. The `erp-db` stack on dinserver routes storage and REST at production, so it is not that staging. The auth stand-in from the earlier local pass is not acceptance.

What did run here, on isolated local databases:

- Sale header and lines were committed in separate transactions. The header insert posted nothing. Completion then posted two lines of the same product (3.5 and 4.0) and skipped a null quantity instead of turning it into 1. A retry posted nothing more. Sum was −7.5.
- The deferred header trigger is removed from `migrations/20261212190000_sale_final_stock_on_insert.sql`. The app calls `complete_sale_stock_posting` after the lines exist. (Historical: later, `20261212210000` was applied to production. Note: deployed b5c0ac94 does not call the RPC; it relies on the trigger and Z1 sync.)
- The three-item repair was rehearsed on `stock_report_repair_rehearsal` with synthetic rows using the confirmed ids. Preflight, backup (`sha256 ea237e59997f8a074c47770fa0e339327d0ee8e1781a9ba74a168daec10b7f99`), apply, repeat apply (0 new rows), verify (velvet 27004.57, TR 397.50), cache update to those ledger totals, rollback, and verify of the original 30988.67 and 733.50 all succeeded. The dump was restored into `stock_report_restore_rehearsal` and the restore checks passed. That dump is not a production backup and is not in git.
- SL-0028 shipping is `pending`. The rehearsal did not invent packing. Production cache gaps remain: 0014 quantity is 279 below the pre-repair ledger, with boxes −1 and pieces −210; 0017-1 is 560 below, with boxes −2 and pieces −35. Cache repair stays a separate closed gate.
- Dinserver restore test 2026-12-13 00:12–00:32 PKT passed for the Supabase database. Archive `bunny-backups:daily/erp_backup_20261212_030001.tar.gz`, 1,826,244,493 bytes, sha256 `9f0eab3660b161fe57ca600f612938853deba0d5cc56e910e2e04ddfc8fd1509`. Throwaway container, network none, then removed. Schema counts matched live. Trial balance difference 0.00. As-of the dump (2026-12-11 22:00:01 UTC), row counts matched a read-only live query. DIN CHINA 0014 was 37,209.27 at the dump and is 30,988.67 live now; 0003-3 was 1,284.80 and is 733.50 live now. The gap is movement after the dump. Follow-up gates, not approved: roles `n8n_ig_migration` and `n8n_evo_mirror` (four policies), recreate `ensure_rls` or restore as `postgres`, storage files still absent, no PITR, and 16 foreign-key orphans in the `erp_core` dump. PITR remains off. The `erp-db` stack is not isolated staging.

Production gates 1 through 5 stay closed. Backup activation is also not approved. (Historical: gates 1–5 were later done except SL-0028; see FINAL STATUS.)

The earlier local staging note below is kept as history. It is not this verdict.

Phase 2 was run in production read-only at 2026-12-12 18:17:54 UTC (23:17 PKT). The capture is `prod_phase2_output.txt`. Phase 2b was run at 23:23 PKT. The capture is `prod_phase2b_output.txt`. Both sessions ended `ROLLBACK` with no errors.

Approval gates, each still closed for production (historical; see FINAL STATUS):

1. Frontend and reporting deployment — not approved.
2. RPC and schema migration — written, applied only on local `stock_report_staging`.
3. Future posting — `migrations/20261212190000_sale_final_stock_on_insert.sql` is applied only on `stock_report_staging`. It does not backfill history and was not applied to production.
4. Historical stock repair — `OPTIONAL_missing_sale_movements_NOT_TO_RUN.sql` names the three missing lines and ends `ROLLBACK`. A run against staging without the confirm setting was refused. It was not run against production.
5. Cache reconciliation — draft covers only 0014 and 0017-1. Not run.

The stock-report quantity fix stays in this branch and is not merged or deployed. (Historical: the reporting frontend was later deployed as `b5c0ac94`.)

## Phase 2 facts (2026-12-12 18:17 UTC)

0003-3 (`45e72f65-67aa-48b9-8e3b-2533f543e86b`) has three variations. Signed ledger 733.50 equals cache 733.50 (`cache_matches_ledger`). Parent movements are -551.30. Do not fold those onto variation 0003-3, and do not repair this cache.

0014 (`71c8a39d-b31f-458b-801f-34c964fb9cb1`) ledger 30,988.67, cache 30,709.67, difference -279.00. 0017-1 (`b881fbdd-b5c4-4fab-8e4b-5330263b2e42`) ledger 901.25, cache 341.25, difference -560.00.

SL-0028 and SL-0031 have no stock movement. Named-sale movement output returned only SL-0037.

| Invoice | Sale | Item | SKU | Qty | Status | Shipping | Business date | Posted at |
|---|---|---|---|---|---|---|---|---|
| SL-0028 | `2ba50783-d861-4bf7-9dd4-ff3faf6d4049` | `06070a64-770b-4263-92b3-226556ab3f95` | 0014 | 1,725.60 | final | pending | 2026-11-15 12:35Z | 2026-11-19 12:37:58Z |
| SL-0031 | `1d7750af-2ef8-4959-99ca-ad4291495508` | `02469151-3a15-4880-bbbc-3f3a3556f41c` | 0014 | 2,258.50 | final | empty | 2026-11-15 14:40Z | 2026-11-21 14:43:41Z |
| SL-0032 | `87abb7e[+25469 bytes at .content[1].resource.text]