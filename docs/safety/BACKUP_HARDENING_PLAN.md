# Backup and security hardening plan

Status: plan only. Nothing here is enabled. The live job stays `/home/ndm313/m70q/scripts/daily_backup.sh` at 03:00. Do not add a second cron.

The 2026-12-13 00:46 PKT read-only server pass is filled in below. Nothing in that pass was rerun, and nothing here is enabled.

## Completeness

`daily_backup.sh` has no helper scripts. It dumps `supabase`, `evolution`, `chatwoot`, and `erp_core`, then copies plaintext env files, compose files, an inventory, and the n8n volume. It uploads to `bunny-backups:daily/` over rclone FTP. The local archive is deleted after upload. There is no encryption, checksum, or restore check in the script. `retention.py` is a dry run unless `--apply`. `release-retention-registry.py` only reports. Remotes present: `b2-remote` (B2) and `bunny-backups` (FTP).

Still missing, confirmed by the 2026-12-13 restore:

- Cluster roles. `n8n_ig_migration` and `n8n_evo_mirror` did not restore. Four `din_ops` RLS policies and their grants would be lost. `supabase_realtime_admin` and `supabase_functions_admin` come back from platform init, not from this dump.
- Event trigger `ensure_rls`. A `supabase_admin` restore skips it. The recovery is to restore as `postgres`, or to recreate the trigger afterward. Table data was not lost.
- Storage files, and Chatwoot media. `storage.objects` rows are metadata. The files under `supabase/docker/volumes/storage` are not in the daily archive.
- `erp_core` has 16 foreign-key orphans in the source. Not investigated. Do not "repair" them inside a backup change.

Twelve buckets, 13,383 objects, about 10 GB of metadata and 7.7 GB on disk. Public buckets: `ai-studio-generated`, `ai-studio-presets`, `ai-studio-defaults`. ERP attachment and image buckets: 1,703 objects, about 421 MB, and those records match the files on disk.

Mismatch, not a backup by itself: `raw-studio-assets` has 10,991 records but 9,379 files (about 2.5 GB short). `ai-studio-generated` has 681 records but 469 files. Copies that do exist: 2025-10-09 full tarball, 2.58 GB, local only; 2025-11-21 critical-media tarball, 373 MB, on Bunny.

Add inside the same script, before rclone: `sale-attachments`, `purchase-attachments`, `payment-attachments`, `rental-attachments`, `fx-attachments`, `expense-receipts`, `product-images`, `company-logos`. Leave the three public AI buckets and `raw-studio-assets` out until the file/record mismatch is understood.

One recovery path: restore the database dump, replay `roles.sql` if present, recreate `ensure_rls` if the restore role skipped it, then unpack the critical-bucket tar into an empty storage directory. Do not mix that with the live storage volume.

## Encryption

`gpg` 2.4.8 and `openssl` 3.5.5 are installed. `age` and `restic` are not. No rclone crypt remote was found. Use `gpg` for a test archive, with the private key only on a machine the owner controls. Do not put the key in the tar, in GitHub, or in `daily_backup.sh`. Do not copy the WordPress `din-recovery-export.py` pattern: that 02:15 job stores `.key` files next to its encrypted archives.

Keep every current readable backup. No automatic deletion of the unencrypted set. Plaintext env files are inside the Bunny archives, and the `erp-stage` gateway holds the production `service_role` key. Controlled rotation of those secrets is a separate approval after an encrypted archive has been decrypted in a throwaway directory. This plan does not rotate them.

## Frequency and PITR

Keep the 03:00 full archive. The host has 12 CPUs and a load of about 0.5 to 0.9. RAM is 30 GiB with 19 GiB available. Swap is already 3.6 GiB of 4.0 GiB used. Disk I/O was idle. Thirty-nine containers use about 5.7 GiB. The last seven backups were 1.5 to 2.1 GB, uploaded in 6 to 9 minutes at about 4 MB/s, and the full run took 10 to 12 minutes (worst 18). The Supabase database itself is 334 MB, and the tested `supabase.dump` was 40,446,284 bytes, so a database-only extra copy is small next to that full run. A 4-hourly database-only job would fit the idle CPU and the free disk, and it is still not enabled. Do not schedule it while swap is this full or during the 03:00 window.

Abort rule for every download, archive, container, or restore: if free disk would fall below 20 GB, or below twice the estimated temp size, stop. RAM headroom must stay at least 4 GB. Do not start a job while the 03:00 backup is running.

PITR is not available. `archive_mode` is off. Designed RPO if WAL archiving were later tested: minutes, by replaying WAL onto the newest base backup. Designed RTO: the time to restore that base backup plus the WAL, not measured. Do not claim PITR until a throwaway recovery from a base backup plus WAL has been done. Do not turn `archive_mode` on from this branch.

## Disk

At the 2026-12-13 audit: 466 GB disk, 67 GB free, volume group 0 free. The restore drill left free space at 67 GB.

`/home/ndm313/m70q/backups` has 269 entries, about 160 GB, and 1.87 million files. About 135 GB is Studio release build output (`node_modules` about 28 GB, `.next` about 27 GB). Sixty-nine duplicate groups, matched by name and size, total about 49 GB: a 426 MB n8n sqlite copied 51 times, a 27.9 MB zip copied 212 times, `n8n` `database.sqlite` at 496.6 MB copied 6 times, and `verify-*.sqlite` about 592 MB copied 5 times. The retention registry has 112 entries (78.97 GiB) marked review-eligible. Nothing in this folder is on Bunny. Local-only copies that a restore may still need: ERP pre-deploy dumps from October 9 and 14, `erp_core` dumps from November 6, and the WordPress `din-recovery` exports.

List only. Do not delete. Candidates, if the owner later approves a review: `node_modules` and `.next` inside release trees, extra sqlite copies, and registry-eligible folders. Keep `permanent-staging` and protected rollback releases. No `docker system prune`. No removal of unidentified volumes.

## Network

Ports bound on `0.0.0.0` and `[::]`: 5432, 6543, 5433, 5434, 54323, 8000, 9000, 5678, 8080, 3000, 80, 443, 22, and 9786. ufw is inactive and the iptables INPUT chain accepts traffic. The host is behind a home-router NAT at LAN `192.168.87.235`. The public address is dynamic (a DuckDNS updater runs every 5 minutes). An outside test was inconclusive because the test box had no IPv4 route: 80 and 443 looked open, and the other ports timed out. Treat the database and admin ports as exposed to the whole home LAN. `sshd` allows password login.

SSH recovery that a later firewall must keep: Tailscale `dinserver-1` at `100.127.166.65`, Cloudflare `terminal.ndmcore.com` to SSH port 22, `ssh.ndmcore.com` to the web terminal on 7681, and the LAN. `cloudflared-erp` is a remotely managed token with 20 hostnames under `ndmcore.com`: erp, api, n8n, db, wa, upload, sys, erp-api-stage, api-stage, erp-stage, ssh, db-stage, chat, fx, terminal, monitor, upload-test, brand, ops, and status. `erp-stage.ndmcore.com` points at port 3011 (`autoupload-ai`, the wrong service). `erp-api-stage` points at port 3002, and `erp-core-api` is not running.

The `erp-stage` stack is a finding, not a staging environment. `erp-core-db` listens on 5433 on `0.0.0.0`. The gateway is attached to the production `supabase_default` network, holds the production `service_role` key, and proxies `/storage/v1/` to production `supabase-envoy:8000`, so that stack can read and sign production storage. Do not use it. Changing it needs a separate approval.

Do not enable ufw until one of the SSH paths above has been tested from outside the LAN after a draft ruleset. This plan does not change the firewall.

## Commands that stay refused

`scripts/safety/propose-daily-backup-extensions.sh` prints the append block and exits. `scripts/safety/backup-database.sh` refuses to dump. Neither edits crontab.
