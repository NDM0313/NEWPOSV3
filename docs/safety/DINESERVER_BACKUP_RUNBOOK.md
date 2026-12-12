# Dinserver backup runbook

Audit: 2026-12-13 00:08 PKT, read-only. Do not run this runbook until the owner approves the named step. Do not point it at the live `supabase-db` container or at `/home/ndm313/m70q/stacks/erp-db`.

The only backup job is `/home/ndm313/m70q/scripts/daily_backup.sh` at 03:00. Extend that file. Do not add a crontab line.

## Step A — restore drill (not run)

Goal: prove `erp_backup_20261212_030001.tar.gz` (1.8 GB on `bunny-backups`) restores. `backup.log` success is not that proof.

Guards:

- Work under `/home/ndm313/m70q/restore-throwaway/`, a new directory.
- Container name `erp-restore-throwaway`, image `postgres:17.6`, publish `127.0.0.1:55432` only. Do not bind `0.0.0.0` and do not use 5432, 5433, 5434, or 6543.
- Do not `docker stop` or `docker restart` any existing container.
- Do not restore into `supabase-db`, `erp_core`, or the `erp-db` stack. That stack's gateway already reaches production storage.
- Delete the throwaway container and directory at the end. Do not delete `/home/ndm313/m70q/backups` (154 GB) or the storage volume.

Commands, for the owner on dinserver after approval:

```bash
mkdir -p /home/ndm313/m70q/restore-throwaway
cd /home/ndm313/m70q/restore-throwaway
rclone copy bunny-backups:erp_backup_20261212_030001.tar.gz .
tar -tzf erp_backup_20261212_030001.tar.gz | head
# Unpack only the supabase-db custom dump. Do not source any env file from the archive.
docker run -d --name erp-restore-throwaway \
  -p 127.0.0.1:55432:5432 \
  -e POSTGRES_PASSWORD=throwaway-not-prod \
  postgres:17.6
pg_restore -h 127.0.0.1 -p 55432 -U postgres -d postgres --no-owner --exit-on-error ./supabase-db.dump
# Then: schemas exist, stock_movements and journal_entry_lines counts are non-zero,
# journal debits equal credits, companies and stock_movements share company ids.
docker rm -f erp-restore-throwaway
rm -rf /home/ndm313/m70q/restore-throwaway
```

The dump filename inside the tar was not opened in the audit. If it is not `supabase-db.dump`, stop and record the real name. Do not guess. Record sha256 of the tar before `pg_restore`. That checksum is still unknown.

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

Bunny is 7 daily / 4 weekly / 3 monthly. Do not change that lifecycle from this branch. Local files are deleted after upload, so a longer local retention is not what the cron does today. The 154 GB in `/home/ndm313/m70q/backups` is a separate tree. Do not prune it from here.

## After any approved step

Write the result into `docs/safety/checkpoints/` : archive name, sha256, size, restore database name, and whether roles and the critical buckets were present. Until Step A passes, production restore status stays `not verified`.
