/**
 * Sanitized safety status from the 2026-12-13 00:08 PKT dinserver audit.
 * No credentials, no archive contents, no customer rows.
 */
export type SafetyFact = {
  label: string;
  value: string;
  state: 'verified' | 'unknown' | 'not_approved' | 'risk';
};

export const SAFETY_CENTER_FACTS: SafetyFact[] = [
  { label: 'Production deployment SHA', value: 'fdd3c17dae920b9947778f2e68ec508b78594905', state: 'verified' },
  { label: 'Database', value: 'supabase-db, Postgres 17.6, postgres DB 334 MB', state: 'verified' },
  { label: 'Live backup', value: '/home/ndm313/m70q/scripts/daily_backup.sh at 03:00. Log success daily since 2025-10-09.', state: 'verified' },
  { label: 'Newest archive', value: 'erp_backup_20261212_030001.tar.gz, 1.8 GB, Bunny remote bunny-backups. Checksum not in the audit.', state: 'verified' },
  { label: 'Encryption', value: 'No encryption step. Archive contains env files. Transport is FTP.', state: 'risk' },
  { label: 'Roles / ACLs', value: 'pg_dumpall --roles-only was not seen. Likely missing. Not confirmed.', state: 'unknown' },
  { label: 'PITR', value: 'Not available. archive_mode off, wal_level logical, 0 slots. RPO about 24 hours.', state: 'verified' },
  { label: 'Production restore test', value: 'None found. Dump success is not a verified restore.', state: 'not_approved' },
  { label: 'Storage files', value: '7.7 GB at supabase/docker/volumes/storage. Not in the daily archive. Last critical-bucket tar 2025-11-21, 373 MB.', state: 'risk' },
  { label: 'Disk', value: '466 GB, 67 GB free. Volume group has no free space. /home/ndm313/m70q/backups is 154 GB.', state: 'verified' },
  { label: 'Bunny retention', value: '7 daily / 4 weekly / 3 monthly. Not changed.', state: 'verified' },
  { label: 'erp-db stack', value: 'Not isolated. Gateway storage and REST reach production.', state: 'risk' },
  { label: 'Listening ports', value: 'DB and admin ports bind 0.0.0.0 and ufw is inactive. Noted only. Not changed.', state: 'risk' },
  { label: 'Checkpoint', value: 'CKPT-20261212-STOCK-36', state: 'verified' },
  { label: 'Production gates', value: 'All closed. Backup extensions are written and not enabled.', state: 'not_approved' },
];
