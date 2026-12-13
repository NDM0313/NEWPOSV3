# Sale stock follow-up fix (branch cursor/sale-stock-fix-cancel-refinalize-4711, off cursor/stock-report-repair-4711)

Status: **NOT APPLIED to production. Not reviewed. Tested only on a throwaway `postgres:16-alpine` (network none, removed afterwards) with a synthetic 5-table schema. Not tested on the real schema, real auth or bespoke/studio sales.**

Files: `20261213140000_sale_stock_cancel_refinalize_insert.sql` (migration), `20261213140000_rollback.sql` (restores 20261212210000 and drops the new trigger; deletes no stock rows).

## Confirmed on live DB (read only, 2026-12-13 ~13:50 PKT)
1. The trigger fires on UPDATE only (`sale_final_stock_movement_trigger`, tgtype update). A direct-final INSERT posts nothing in the DB; the app's Z1 sync is the only poster. No sale was created after 13:04, so no live direct-final case was available to observe.
2. App cancel (`saleService.updateSaleStatus`) selects `movement_type = 'sale'` (case-sensitive). Live: 96 final sales hold only upper-case `SALE` movements (the type the old trigger wrote and the repair rows use), so cancelling them would reverse nothing. Every currently cancelled sale has lower-case `sale` rows.
3. The function's final branch counted only `sale` rows, not `SALE_CANCELLED`. Live: SL-0130 (DIN BRIDAL, PRD-0001-6 / PRD-0009-20) is final, doc qty 3.5, with -3.5 'sale' and +3.5 SALE_CANCELLED (net 0), and the function sees no gap.

## Changes
1. Final branch: net actual counts `sale` + `sale_cancelled` (3 queries). Re-finalize deducts again.
2. Cancelled branch: net of `sale`/`sale_cancelled` movements plus movements of active (non-void) returns of that sale, matched case-insensitively. The trigger now also calls it on final -> cancelled, so uppercase-only sales are put back and nothing is put back twice when the app already reversed.
3. Statement-level trigger on `sales_items` posts a direct-final sale's lines when the sale is final and has no sale movement yet. Edits of a posted sale are skipped.

## Scratch results (synthetic)
Before the fix (20261212210000 only): direct-final insert 0/0; uppercase-only cancel leaves -5; re-finalize stays 0.
After the fix: direct-final batch insert -5/2; edit of posted sale unchanged; uppercase-only cancel 0; app-reversed cancel 0 with no extra row; re-finalize -4; cancel with an active return of 4 and reversal 6 puts nothing back twice (-4); repeat call posts 0; rollback script path restores the original body.

## Known limits / review before any apply
- Lines inserted in separate statements post only the first statement's lines (the app uses one batch insert in `insertSaleItemsOrdered`; Z1 covers the rest).
- Bespoke/studio: the app links child lines to parents after the insert, so at trigger time children have no parent link and could be over-posted. Needs a staging test with a bespoke sale before use.
- Editing the items of a final sale with zero movements (SL-0028 on hold, SL-0091) would post through the new trigger.
- Reversal rows written by the function use movement_type `SALE` (as in 20261212210000), not `SALE_CANCELLED`.
- Legacy sales whose net is wrong (for example SL-0130, SL-0102) are not repaired by this migration; they would only be corrected if the function is called for them.
