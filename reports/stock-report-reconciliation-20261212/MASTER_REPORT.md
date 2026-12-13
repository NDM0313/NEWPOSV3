# Stock report repair — 2026-12-12

## SALE STOCK FORWARD FIX — APPLIED TO PRODUCTION 2026-12-13 15:34 PKT

Owner approval (chat, 15:32 PKT): "checkpoint ke baad 20261213150000_sale_stock_forward_fix.sql apply karo". Fix branch commit `3bdedc5a9beda12ed8ac5e907666bbbe8da125f2`.

- Checkpoint: `/home/ndm313/m70q/checkpoints/20261213-1535-pre-sale-stock-fix/` via `checkpoint_before_apply.sh` (read-only). `prod_postgres.dump` sha256 `addaf96775b80aac114d6294e61adf61b082d817800ca32b718eda8c8feffc7b` (40,577,178 bytes). `sha256sum -c` 4/4 OK; `pg_restore -l` lists 5,221 lines and includes stock_movements and sales table data.
- Apply: `psql -v ON_ERROR_STOP=1 -1 < 20261213150000_sale_stock_forward_fix.sql` (single transaction, file sha256 `cee884c19b354c7a07639a47b5b812e4fda2b151b48f2b84a8f99aab2cc50292`, matches the pushed file size 20,336). Exit 0, no errors. Log: `/home/ndm313/m70q/applyrun-20261213/apply.log`, with pre_snapshot.txt and post_snapshot.txt beside it.
- Post-checks (read-only):
  - Before and after, count and md5 of every row are identical for sales (280), sales_items (419), stock_movements (1,431), journal_entries (7,454), journal_entry_lines (15,626), payments (1,479) and sale_returns (6).
  - SL-0010, SL-0130, SL-0031, SL-0032 (and SL-0028): row md5 and movement md5 identical before and after.
  - SL-0028 (DIN COUTURE) has 0 movements and its hold row exists. Release was NOT done.
  - Present: functions complete_sale_stock_posting, handle_sale_final_stock_movement, _sale_stock_on_hold, _sale_line_bespoke_content, guard_sale_stock_hold, handle_sales_items_final_insert, handle_sales_items_delete_mark. Triggers on sales, sales_items (insert and delete mark) and stock_movements (hold guard) are enabled. RLS is on for both new tables, which hold 1 and 0 rows.
  - Frontend: `https://erp.ndmcore.com/` 200 and `/m/` 200, bundle `index-pqsJbfHQ.js` (b5c0ac94). No frontend deploy. No erpstg leftovers.
- Rollback: `fix/20261213150000_rollback.sql` (restores the exact 20261212210000 objects). It was not needed. Releasing SL-0028 still needs separate approval.

## SALE STOCK FORWARD FIX — 2026-12-13 ~15:05 PKT (staging PASS, not applied)

Fix branch `cursor/sale-stock-fix-cancel-refinalize-4711` @ `3bdedc5a9beda12ed8ac5e907666bbbe8da125f2`, folder `reports/stock-report-reconciliation-20261212/fix/`: migration `20261213150000_sale_stock_forward_fix.sql` (supersedes 20261213140000), exact rollback `20261213150000_rollback.sql`, `checkpoint_before_apply.sh`, `staging_test_20261213.sh`, and README with the frontend b5c0ac94 compatibility notes.

| Test | Result | Evidence |
|---|---|---|
| A direct-final INSERT (real JWT, PostgREST, packing + variation) | PASS | SALE -3, SALE -2 (box -1, piece -2), net -5, Z1 delta 0 |
| A2 lines in 2 insert statements | PASS | SALE -2, SALE -3, net -5 |
| B bespoke (CUSTOM sku + notes line) | PASS | nothing posted by DB (app Z1 owns it) |
| C edit delete + reinsert | PASS | no extra rows |
| D cancel, uppercase SALE rows | PASS | SALE_CANCELLED +5, net 0 |
| E cancel, lowercase sale + app reversal | PASS | no extra row, net 0 |
| F re-finalize | PASS | SALE_CANCELLED -5 once, Z1 delta 0, rpc again = 0; cancel/final/cancel loop nets 0 |
| G returns (10 sold, 4 returned) | PASS | cancel +6 (not +10); re-finalize -6; Z1 delta 0 |
| I concurrency (2 parallel rpc) | PASS | [1,0], one SALE -4; repeat rpc 0 |
| J SL-0028 hold | PASS | fn returns 0; guard raises SALE_STOCK_ON_HOLD; final->cancelled->final in tx posts 0 |
| anon rpc | PASS | SALE_STOCK_AUTH_REQUIRED |
| Rollback exactness | PASS | catalog md5 after rollback = pre-fix 7c143dbd…; re-apply = a03fd5f9… |
| Checkpoint method | PASS | checkpoint_before_apply.sh on staging: sha256sum -c 4/4 OK |
| Teardown | PASS | 0 erpstg containers/volumes/networks, run dir removed |

Production approval needed: run the checkpoint script (read-only, must print CHECKPOINT_OK), then apply 20261213150000 to supabase-db in one transaction. Rollback: `20261213150000_rollback.sql`. The SL-0028 hold is seeded by the migration; releasing it needs a separate approval. No backfill. SL-0130, SL-0028 and IBRAHIM are unchanged.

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
| SL-0032 | `87abb7e9-10f5-48a4-92ed-ceb93e60dfdd` | `b1094207-be44-429f-bef0-ed87de3ba322` | 0003-3 | 336.00 | final | | 2026-11-29 17:46Z | 2026-12-11 17:50:55Z |

1,725.60 + 2,258.50 = 3,984.10. Both velvet lines are final. SL-0031 is not a cancelled document. Variation on both lines is null. Bill refs are 3926 and 3925. Branch `92f4184e-ee9b-4b6c-8e76-10ee1d166f55`.

SL-0037 (`9735d010-335d-4bee-af71-8286fd6859b7`, item `fa45a821-f2dd-438a-be0f-0db12caa0843`) posted movement `841bc28c-c258-4ed4-a580-e6a101261213` for -5,175, box change -1, piece change -11. Business date 2026-12-06, posted 2026-12-12 11:17:14Z. Line unit is `piece`, product unit is meter, money is 5,175 × 400 = 2,070,000. The stock quantity matches the invoice quantity. Packing counts were stored; this is not a silent meters-per-piece conversion.

The first sale-line check compared each line with the movements of the whole invoice and product. Twelve lines on DC-0008, DC-0009, DC-0012, DC-0016, and SL-0024 are false mismatches: the split lines sum to the movement. Section 6 now sums lines per sale, product, and variation before comparing.

Phase 2b (23:23 PKT) then compared the summed lines two ways. 80 rows are `grain_mismatch`: the product total matches, the document variation is NULL, and the movement is on a variation. Those are not missing stock and this repair does not rewrite `variation_id`. Three rows are `true_quantity_gap` with zero movements: SL-0028 (1,725.60), SL-0031 (2,258.50), and SL-0032 (336.00 on variation `df6daa8a-4790-49c4-8820-de568ff9bfd7`). SL-0037 still has one movement of -5,175.

The future posting function now treats INSERT separately, because `OLD` is not assigned on insert. The insert trigger is deferred until commit so the sale lines exist. On `stock_report_staging`, a sale inserted already final posted -12.50 at commit, a draft promoted to final posted one movement, and a second update of that final sale did not post again. The test rows were deleted. The three production invoices are not backfilled.

`staging_jwt_access.sql` ran on `stock_report_staging` and rolled back. `auth.uid()` was a local stand-in, not a live Supabase login. A missing uid with a JWT subject was rejected. The other company was rejected. A cashier could not read company-wide and could not read an unassigned branch. The assigned branch was allowed. An admin could read company-wide.

The stock report drill-down uses the shared bill-reference helper, shows packing counts, and shows the posted day when it is not the business day. The paperclip uses the existing attachment loader.

## Versions

| Item | SHA / note |
|---|---|
| Main inspected and re-verified on 2026-12-12 | `078e496508c76cd64071a50321a018b52c4593ce` |
| Previous deployed frontend SHA (2026-12-12 15:47 PKT) | `fdd3c17dae920b9947778f2e68ec508b78594905` |
| App code inside that deploy | same as main `078e4965` plus deploy-script-only commits on `cursor/gha-frontend-deploy-d130` |
| This candidate | `7f515477401da22c25ed8100d90863fd6768eb3f` on `cursor/stock-report-repair-4711` |

The live database was not reachable from this environment and no production credentials were used. Live column names below are inferred from `migrations/` and the app. The read-only script prints `information_schema.columns` first so a missing column is visible without a write.

The tables below are the first extract (16:49 UTC). Where they disagree with the Phase 2 section above, Phase 2 is the later read. In particular, 0003-3 cache matches the full three-variation ledger of 733.50, and the 0014 missing stock is SL-0028 plus SL-0031, not a cancelled 2,258.50 document.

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

TypeScript contract (`npx tsx --test src/app/lib/stockReportLifecycle.test.ts src/app/lib/stockReportTrace.test.ts`): **23 passed, 0 failed** on this change, including the bill-reference drill-down and the repair-file rollback check. Cases A–L are in that file, plus the single-variation parent-sale case, including 1001 sale rows, two variations plus an unassigned parent movement, branch transfers, opening cutover, cross-company SKU, stock-count adjustments, draft/void/cancel documents, and an API error that does not become a zero balance.

Local Postgres 16 function checks (`staging_fixture.sql` on `stock_report_staging` only): cases A (including the February date window), B, C, D (1001 sales), E, F, G, H, and I matched the contract. The fixture refuses any other database name.

`npx vite build` completed successfully (about 22s). Full-project `tsc` still reports many existing errors outside this change. The stock-report sources were typechecked with that run; the one new test error (`companyId` on a line) was removed.

Screenshots of the real report component, fed by the synthetic fixture (not production):

- `reports/stock-report-reconciliation-20261212/screenshots/stock-report-desktop.png`
- `reports/stock-report-reconciliation-20261212/screenshots/stock-report-mobile.png`

The desktop shot shows opening 1000.00 m, purchased 605.00 m and 40.00 pcs kept separate, gross sold 315.00 m and 6.00 pcs, remaining 1311.50 m and 34.00 pcs, closing cost Rs 577,500.00, sales revenue Rs 5,100.00, gross profit Rs 3,300.00, and priced coverage 3 of 4. Silk georgette (SKU 0008) closes at 1220.00 m after opening 1000, purchase 500, gross sale 300, and net returns 20. The unpriced silk row does not create a false loss.

## Performance

The old report downloads movement rows to the browser and can stop at the PostgREST cap. The RPC aggregates in Postgres. The local fixture, including 1001 sale rows plus the other cases, finished the assertions in one `psql` run of a few hundred milliseconds. Production timing is not measured.

## Remaining blockers

1. Do not run the cache repair, and do not insert sale movements, without a separate approval. The only confirmed missing lines are SL-0028 item `06070a64-770b-4263-92b3-226556ab3f95` (1,725.60), SL-0031 item `02469151-3a15-4880-bbbc-3f3a3556f41c` (2,258.50), and SL-0032 item `b1094207-be44-429f-bef0-ed87de3ba322` (336.00). The other 80 classified rows are grain mismatches. Cache repair, if later approved, is only 0014 and 0017-1.
2. (Historical.) Do not apply `20261212170000_stock_report_lifecycle_rpc.sql` or `20261212190000_sale_final_stock_on_insert.sql` to production until those gates are approved. Later: `20261212210000_complete_sale_stock_posting_finish.sql` was applied with approval. Both are on local `stock_report_staging` only. The insert trigger does not backfill the three invoices.
3. Supplier and worker consolidation data, and the completed IBRAHIM repair, were not touched.

## Rollback (updated 2026-12-13 13:22 PKT)

Each step needs owner approval. Run in reverse order of applying:

1. **App:** roll `erp-frontend` back to image `erp-frontend:cf7e1cb4` or `erp-frontend:prev` (both `8ec060b74d89`, release `cf7e1cb4`). Recreate only `erp-frontend`.
2. **RLS:** `staging-run/10_rls_rollback.sql` with `-v ALLOW_RLS_ROLLBACK=yes` restores the policies saved in `erp_repair.erp_rls_policy_snapshot`.
3. **Cache:** `staging-run/11_cache_rollback.sql` restores the `06` cache snapshot (one-shot; stops if the snapshot is missing).
4. **Repair:** `staging-run/07_three_item_rollback.sql` with `-v ALLOW_THREE_ITEM_ROLLBACK=yes` deletes the 2 repair movements and restores the `04` balance snapshot.
5. **Posting migration:** `staging-run/02_posting_rollback.sql`, which re-applies `migrations/20261212190000_sale_final_stock_on_insert.sql` (previous function body). It deletes no stock rows.

Before any DB rollback, take a fresh read-only checkpoint. **Never restore a full dump over production**: newer transactions after 13:04 PKT would be lost. Restore only into a throwaway container for comparison.

## Update 2026-12-13 13:00 PKT: frontend released, database gates still on hold

**Frontend (released).**
- PR #38 is merged into main as merge commit `17393939` (tree identical to `f7fba863`). GitHub marked it merged.
- The PR #39 branch (`5bc68f3b`, the "Invoice / Bill" reference) is merged into main as merge commit `b5c0ac94`. The GitHub API refused both merges because the PRs were stacked, so the merges were done with `git merge --no-ff` and a plain push. PR #39 itself still shows open and unmerged on GitHub.
- The push runs were build-only (Actions run `49081801828` for `17393939`, `49081883146` for `b5c0ac94`). Every SSH and ship step was skipped, and `deploy.sh` did not run.
- Tests: the 5 touched suites passed 34/34 under `tsx --test`.
- Deployed to `erp-frontend` on the VPS at **`b5c0ac94`**. The workflow route failed twice (runs `49082430389` and `49082752038`: `ssh: connect to host 72.62.254.176 port 22: Connection timed out` from the GitHub runner). The same steps were then run on the VPS: fetch main, build with the existing `.env.production`, and run `deploy/ship-frontend.sh`. Only `erp-frontend` was recreated.
- Live bundles: `/` serves `index-pqsJbfHQ.js` and `App-oAdlxkiz.js`. `/m/` serves `index-DTeSlgkO.js`.
- Rollback images on the VPS: `erp-frontend:prev` and `erp-frontend:cf7e1cb4` (both image `8ec060b74d89`, the previous release `cf7e1cb4`), and `erp-frontend:fdd3c17d` (`f032ea9b1701`).
- Pre-deploy database checkpoint: `/home/ndm313/m70q/checkpoints/20261213-1229-pre-39-deploy/`. `prod_postgres.dump` sha256 `bbc9227e60fd4e7f978cf40f077d6aaed76d2edbee53b58200d44bf976929b8d`. Roles and manifest are in `SHA256SUMS` there. It was taken read-only.

**SL-0028 is excluded by the owner.** A later repair uses `-v EXCLUDE_SL0028=1`, which posts only SL-0031 and SL-0032. Staging balances for that case: 0014 = 28,730.17 (29 movements), 0003-3 = 397.50, variation df6daa8a = 2,296.35.

**Still on hold, each needing its own approval:** RLS 08, the posting migration, the 2-item repair, cache 06, and service_role key rotation. (Superseded at ~13:05 PKT: the four DB gates were approved and applied; SL-0028 and key rotation remain on hold.)

**Owner decisions still open:** the shipping_status = pending question for SL-0028, the SL-0028 future repair, the PR #36 script fixes (`5fbc439d`, `8ff550ec`, `63ca8f5b`) to review and merge, closing PR #39 (its commits are already in main), and why the GitHub runner cannot reach the VPS on port 22.
