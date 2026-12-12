# Backup and security hardening plan

Status: plan only. Nothing here is enabled. The live job stays `/home/ndm313/m70q/scripts/daily_backup.sh` at 03:00. Do not add a second cron.

Facts still waiting on the owner's read-only server pass are marked `PENDING`. Fill those lines in this file when the results arrive. Do not invent them.

## Completeness

The daily archive already has custom-format dumps of `supabase-db`, `evolution`, `chatwoot`, and `erp_core`, plus env files, compose files, a container inventory, and the n8n volume.

Still missing, confirmed by the 2026-12-13 restore:

- Cluster roles. `n8n_ig_migration` and `n8n_evo_mirror` did not restore. Four `din_ops` RLS policies and their grants would be lost. `supabase_realtime_admin` and `supabase_functions_admin` come back from platform init, not from this dump.
- Event trigger `ensure_rls`. A `supabase_admin` restore skips it. The recovery is to restore as `postgres`, or to recreate the trigger afterward. Table data was not lost.
- Storage files. `storage.objects` rows are metadata. The 7.7 GB under `supabase/docker/volumes/storage` is not in the daily archive.
- `erp_core` has 16 foreign-key orphans in the source. Not investigated. Do not "repair" them inside a backup change.

ERP-critical buckets to add inside the same script, before rclone, and not as a new job: `sale-attachments`, `purchase-attachments`, `payment-attachments`, `rental-attachments`, `fx-attachments`, `expense-receipts`, `product-images`, `company-logos`.

Excluded unless a later decision says otherwise: `raw-studio-assets` (metadata 9.6 GB). `PENDING: full bucket list with sizes from the server check.`

One recovery path: restore the database dump, replay `roles.sql` if present, recreate `ensure_rls` if the restore role skipped it, then unpack the critical-bucket tar into an empty storage directory. Do not mix that with the live storage volume.

## Encryption

Client-side authenticated encryption before upload. Prefer `rclone crypt` if `PENDING: rclone crypt remote exists`, otherwise `age` to a recipient key the owner holds. The key is not in the archive, not in GitHub, and not in `daily_backup.sh`. Transport stays the existing rclone remote. Do not switch the remote until an encrypted test archive has been decrypted on a throwaway directory.

Keep every current readable backup. No automatic deletion of the unencrypted set. Whether secrets inside those archives should be rotated is an owner decision. This plan does not rotate them. `PENDING: which secret names are in the env files, names only.`

## Frequency and PITR

Keep the 03:00 full archive. A 4-hourly database-only dump is reasonable only after the measured cost is filled in. `supabase.dump` from the tested archive was 40,446,284 bytes. Bunny download of the 1.7 GB full tar took 443 seconds. `PENDING: CPU, RAM, disk, and network during the 03:00 run.`

Abort rule for every download, archive, container, or restore: if free disk would fall below 20 GB, or below twice the estimated temp size, stop. RAM headroom must stay at least 4 GB. Do not start a job while the 03:00 backup is running.

PITR is not available. `archive_mode` is off. Designed RPO if WAL archiving were later tested: minutes, by replaying WAL onto the newest base backup. Designed RTO: the time to restore that base backup plus the WAL, not measured. Do not claim PITR until a throwaway recovery from a base backup plus WAL has been done. Do not turn `archive_mode` on from this branch.

## Disk

At the 2026-12-13 audit: 466 GB disk, 67 GB free, volume group 0 free, `/home/ndm313/m70q/backups` 154 GB. The restore drill left free space at 67 GB.

Cleanup candidate list: `PENDING: inventory of that 154 GB directory with dates, sizes, duplicate evidence, and which files a restore still needs.` No deletion, no `docker system prune`, no removal of unidentified volumes.

## Network

`PENDING: which of 5432, 6543, 5433, 5434, 54323, 8000, 9000, 5678 answer from outside the host.`

Until that list exists, the only statement is that those ports bind `0.0.0.0` and ufw is inactive. A later firewall must keep SSH, Cloudflare Tunnel, the ERP, Supabase as reached by the tunnel, Chatwoot, n8n, and Studio working. Do not enable ufw until a second SSH path has been tested. This plan does not change the firewall.

## Commands that stay refused

`scripts/safety/propose-daily-backup-extensions.sh` prints the append block and exits. `scripts/safety/backup-database.sh` refuses to dump. Neither edits crontab.
