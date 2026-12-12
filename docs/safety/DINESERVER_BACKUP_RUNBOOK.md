# Dinserver backup runbook

Audit: 2026-12-13 00:08 PKT, read-only. Do not run this runbook until the owner approves the named step. Do not point it at the live `supabase-db` container or at `/home/ndm313/m70q/stacks/erp-db`.

The only backup job is `/home/ndm313/m70q/scripts/daily_backup.sh` at 03:00. Extend that file. Do not add a crontab line.

## Step A — restore drill (passed 2026-12-13)

Owner-approved. Run 00:12–00:32 PKT. Throwaway container `restore-test-20261212T191248Z`, image `supabase/postgres:17.6.1.136`, `--network none`, no published ports, no live mounts. Work directory removed afterward. Live containers were unchanged. Disk free stayed 67 GB.

Archive: `bunny-backups:daily/erp_backup_20261212_030001.tar.gz`, 1,826,244,493 bytes, sha256 `9f0eab3660b161fe57ca600f612938853deba0d5cc56e910e2e04ddfc8fd1509`. Bunny FTP has no checksum; the size matched and `pg_restore` parsed the dumps. Download needed `rclone --multi-thread-streams 0` because Bunny FTP rejects REST. Env files were not extracted.

`dumps/supabase.dump` (sha256 `a82d31e815721bbc95727b1871292c0349a94c39a2437a9e8a7e758035dcc784`) restored into database `restored`. Public, auth, and storage object counts matched live. As-of the dump (2026-12-11 22:00:01 UTC), row counts and the trial balance matched live exactly. Restored trial balance difference was 0.00. DIN CHINA stock at the dump was 0014 = 37,209.27 and 0003-3 = 1,284.80; live now is 30,988.67 and 733.50, and the difference is post-backup movement, not restore loss.

Full notes: `RESTORE_TEST_20261213.md`. Do not repeat the drill unless the owner asks. A later drill must keep `--network none`, must not publish a port, must not mount live files, and must download with `rclone --multi-thread-streams 0`. Restore the Supabase dump as `postgres`, or recreate `ensure_rls` afterward. The passing run used `supabase_admin`, which skipped that event trigger.

## Step B — roles and ERP storage inside the same script (not enabled)

Append to `daily_backup.sh` after the existing `pg_dump -Fc` calls and before rclone. `scripts/safety/propose-daily-backup-extensions.sh` prints the block and exits. It does not write the live file.

Roles, from the `supabase-db` container:

```bash
docker exec supabase-db pg_dumpall -U postgres --roles-only > "$STAGING/roles.sql"
```

ERP-critical storage only, from `/home/ndm313/m70q/supabase/docker/volumes/storage`:

`payment-attachments`, `sale-attachments`, `product-images`, `expense-receipts`, `purchase-attachments`, `rental-attachments`, `fx-attachments`, `company-logos`.

Leave `raw-studio-assets` out. The November critical-media tarball was 373 MB. Free disk is 67 GB and the volume group cannot grow.

## Step C — encryption (not enabled)

The tar contains env files and is uploaded over FTP with no encryption step. Before rclone, encrypt to a recipient key that is not inside the tar and not in the repo. Do not put a passphrase in `daily_backup.sh`. Bunny would then store ciphertext. Decryption is required before Step A. This is a separate approval because a wrong key makes the existing archives the only readable copies.

## Step D — retention (not enabled)

Bunny keeps dailies 7 days, Sunday weeklies 28 days, and 1st-of-month copies 90 days. Do not change that lifecycle from this branch. The local archive is deleted after upload. `/home/ndm313/m70q/backups` is a separate tree of about 160 GB and is not on Bunny. Do not prune it from here.

## Step E — restore caveats confirmed by the drill (not fixed)

These need a separate approval. Do not edit the live script or the live database for them yet.

- Custom roles `n8n_ig_migration` and `n8n_evo_mirror` are not in the dump. Four RLS policies and their grants on `din_ops` would be lost until those roles are recreated. `supabase_realtime_admin` and `supabase_functions_admin` are created by the platform init scripts.
- Event trigger `ensure_rls` did not restore under `supabase_admin` because `public.rls_auto_enable` is owned by `postgres`. Restore as `postgres`, or recreate the trigger after the load. This is not missing table data.
- `erp_core.dump` restored 125 tables and then failed 16 foreign keys because the source database already has orphan rows. Not investigated. Unrelated to the Supabase `postgres` database.

## After any approved step

Write the result into `docs/safety/checkpoints/`: archive name, sha256, size, restore database name, and whether roles and the critical buckets were present. The 2026-12-13 database restore is PASS. Storage files and the custom roles are still not in the backup.
