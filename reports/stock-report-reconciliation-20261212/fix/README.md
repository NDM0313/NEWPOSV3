# Sale stock forward fix — 20261213150000 (supersedes 20261213140000)

NOT applied to production. Forward behaviour only. No historical rows are changed by applying it.

Files: `20261213150000_sale_stock_forward_fix.sql`, `20261213150000_rollback.sql` (restores the exact 20261212210000 objects, verified by catalog md5), `checkpoint_before_apply.sh`, `staging_test_20261213.sh`.
The older `20261213140000_*` files are superseded; do not apply them.

## Staging run 2026-12-13 (~14:45–15:05 PKT)
Isolated erpstg stack on dinserver: internal network, new JWT/password, no host ports, restored from checkpoint 20261213-1304-pre-db-gates (sha 0ae6cc6f…). 20261212210000 was applied first, then this fix. Torn down afterwards. Prod was not touched.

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

Legacy dry run (BEGIN…ROLLBACK, function run on every final/cancelled sale): it would touch 4 historical sales (SL-0010, SL-0130, SL-0031, SL-0032; 5 rows) only if someone invoked the RPC or changed their status. Triggers fire only on status changes and new item inserts. No backfill.

## Frontend b5c0ac94 compatibility (code read)
- createSale (final): items are inserted, the DB trigger posts SALE in the same transaction, and the background Z1 sync counts 'sale' case-insensitively, so it finds delta 0 (tests A and A2).
- Edit (delete + insert items): the delete marker stops the DB posting; the app posts its own deltas, and Z1 reconciles (test C).
- Cancel: the app reverses only exact 'sale' rows, then updates the status; the DB reverses what is left (uppercase SALE), net of reversals and returns (tests D, E and G). Restore to draft/order posts nothing.
- Re-finalize: the DB posts the gap as SALE_CANCELLED negative, so Z1 (sale-typed only) sees no delta and posts nothing (test F). The finalize-only path at SalesContext:2147 skips when any sale row exists.
- Bespoke/Studio: the DB skips them and Z1 stays the only poster (test B).
- SL-0028: any app attempt to post stock errors with SALE_STOCK_ON_HOLD until it is released.

## Production operation needing approval
1. `bash checkpoint_before_apply.sh supabase-db postgres /home/ndm313/m70q/checkpoints/<stamp>-pre-sale-stock-fix` (read-only). It must print CHECKPOINT_OK.
2. `docker exec -i supabase-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 < 20261213150000_sale_stock_forward_fix.sql`
Rollback: the same command with `20261213150000_rollback.sql`. Releasing SL-0028 (`DELETE FROM public.sale_stock_posting_holds WHERE sale_id='2ba50783-d861-4bf7-9dd4-ff3faf6d4049'`) is a separate approval.
