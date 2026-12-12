# Restore test 2026-12-13

Owner-approved scope: restore test only. Run 2026-12-13 00:12–00:32 PKT on dinserver. No secrets and no customer names are in this note. Env files inside the archive were not extracted.

**Database restore: PASS.**

## Archive

- Remote: `bunny-backups:daily/erp_backup_20261212_030001.tar.gz`
- Cron 2026-12-12 03:00 PKT. Dump time 2026-12-11 22:00:01 UTC.
- Size 1,826,244,493 bytes. sha256 `9f0eab3660b161fe57ca600f612938853deba0d5cc56e910e2e04ddfc8fd1509`.
- Bunny FTP has no checksum. The listing size matched. `tar -tzf` read the archive. `pg_restore` parsed the dumps.
- First rclone attempt failed because Bunny FTP rejects REST. Retry with `--multi-thread-streams 0` succeeded. Nothing was written back to Bunny.
- Layout includes `dumps/{supabase,erp_core,evolution,chatwoot}.dump`, env files, compose files, cloudflared, inventory, and `n8n/n8n_data.tar.gz`. Only `dumps/supabase.dump` and `dumps/erp_core.dump` were extracted.
- `dumps/supabase.dump`: 40,446,284 bytes, sha256 `a82d31e815721bbc95727b1871292c0349a94c39a2437a9e8a7e758035dcc784`, pg_dump 17.6 custom format, database `postgres`, 5,188 TOC entries, 261 table-data items.
- `dumps/erp_core.dump`: 5,991,799 bytes, sha256 `75adeb5b9e2c91e14c3ac29a464d89de9610125c14ef231d1cd5e1f614ea10df`.

## Throwaway container

- Image `supabase/postgres:17.6.1.136`, already on the host. Image count 33 before and after.
- Name `restore-test-20261212T191248Z`. `--network none`. No published ports. 2 CPUs, 4 GB memory. Fresh volume. Password and JWT secret were generated and not printed. No live files mounted.
- Work directory `/home/ndm313/restore-test-20261212T191248Z`, mode 700, outside the backups folder. Removed at the end, with the container and its volume.
- Live container id, start time, and status were identical before and after (42 containers including stopped). Live SQL was `BEGIN READ ONLY` and `ROLLBACK`. Disk free stayed 67 GB.

## Supabase database

`pg_restore` as `supabase_admin` into database `restored` finished in 5 seconds with 62 ignored errors on 45 TOC items. Zero data, table, constraint, or index errors.

- 43 items were `role does not exist`. `supabase_realtime_admin` and `supabase_functions_admin` are created by platform init. Custom roles `n8n_ig_migration` (6 items, 2 policies) and `n8n_evo_mirror` (4 items, 2 policies) are not in the backup. Those four policies and their grants would be lost until the roles are recreated.
- 2 items were event trigger `ensure_rls`. `public.rls_auto_enable` is owned by `postgres`, so a superuser restore of that trigger fails. Live has the trigger. Restore as `postgres`, or recreate the trigger. Not missing table data.
- Extensions present on live restored, including `pg_cron`, `pg_net`, `pg_graphql`, and `vault`.

Public, auth, and storage object counts (tables, views, sequences, functions, triggers, policies, indexes, constraints) matched live. Seventeen schemas matched, including `public`, `auth`, `storage`, `din_ops`, and the `backup_coa_*` schemas.

Restored trial balance: debit = credit = 1,727,466,634.25, difference 0.00. All four companies differed by 0.00. DIN CHINA (`30bd8592-3384-4f34-899a-f3907e336485`) was 582,527,434.80 on each side. Orphan journal lines: 0. Live now is 1,741,619,544.14 on each side, difference 0.00.

Row counts, restored versus live now. The gap is activity after the dump. Filtering live to `created_at` at or before 2026-12-11 22:00:01 UTC made sales, sale lines, journals, journal lines, stock movements, accounts, contacts, payments, and `storage.objects` exactly equal to the restored database.

| Table | Restored | Live now | After the dump |
|---|---:|---:|---:|
| sales | 263 | 280 | +17 |
| sales_items | 401 | 419 | +18 |
| purchases | 53 | 53 | 0 |
| purchase_items | 222 | 222 | 0 |
| payments | 1451 | 1451 | 0 |
| journal_entries | 7409 | 7426 | +17 |
| journal_entry_lines | 15502 | 15570 | +68 |
| accounts | 776 | 777 | +1 |
| contacts | 486 | 487 | +1 |
| stock_movements | 1411 | 1429 | +18 |
| inventory_balance | 963 | 963 | 0 |
| products | 908 | 908 | 0 |
| product_variations | 18 | 18 | 0 |
| companies | 4 | 4 | 0 |
| branches | 8 | 8 | 0 |
| auth.users | 21 | 21 | 0 |
| storage.objects | 13346 | 13383 | +37 |
| storage.buckets | 12 | 12 | 0 |
| sale_returns | 6 | 6 | 0 |

DIN CHINA signed stock. Restored plus movements after the dump equals live now.

| SKU | At dump | Live now |
|---|---:|---:|
| 0014 | 37,209.27 (21 rows) | 30,988.67 (28 rows) |
| 0003-3 | 1,284.80 (31 rows) | 733.50 (32 rows) |
| 0017-1 | 7,516.25 | 901.25 |

0004, 0005, and 0009 matched the as-of live ledger. Sale-line orphans: 0. RLS stayed enabled on sales, purchases, payments, journals, accounts, stock, inventory, products, companies, branches, and `storage.objects`.

Roles present after restore: `anon`, `authenticated`, `authenticator`, `service_role`, `supabase_admin`, `supabase_auth_admin`, `supabase_storage_admin`, `postgres`. Missing versus live: `supabase_realtime_admin`, `supabase_functions_admin`, `n8n_ig_migration`, `n8n_evo_mirror`.

## erp_core

Restored with `--no-owner --no-acl` into `erp_core_restored`. 125 tables. 16 foreign-key errors because the source database already has orphan rows, including `journal_entries_created_by_fkey` and expense foreign keys. Not investigated. This is the CRM database, not the Supabase ERP database.

## Follow-up gates (not approved)

1. Back up roles. Without `pg_dumpall --roles-only`, `n8n_ig_migration` and `n8n_evo_mirror` and four `din_ops` policies are lost. Platform roles come back from init scripts.
2. Restore `ensure_rls` as `postgres`, or recreate it after a `supabase_admin` restore.
3. Storage files are not in this archive. Only `storage.objects` metadata was restored (13,346 rows). The 7.7 GB on disk is not covered.
4. No PITR. The restore point is 2026-12-11 22:00 UTC. Seventeen sales, seventeen journal entries, and eighteen stock movements since then exist only on live.
5. `erp_core` has 16 foreign-key orphans in the source. Not investigated.
6. Encrypt the archive before FTP. Env files with secrets are inside it and were not printed.
