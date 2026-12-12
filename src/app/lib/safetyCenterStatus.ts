/**
 * Sanitized safety status. The 2026-12-13 restore test is recorded.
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
  {
    label: 'Newest archive',
    value: 'bunny-backups:daily/erp_backup_20261212_030001.tar.gz, 1,826,244,493 bytes, sha256 9f0eab3660b161fe57ca600f612938853deba0d5cc56e910e2e04ddfc8fd1509. Dump time 2026-12-11 22:00:01 UTC.',
    state: 'verified',
  },
  {
    label: 'Database restore',
    value: 'PASS, 2026-12-13 00:12–00:32 PKT. Throwaway container, network none, image supabase/postgres:17.6.1.136. Schema counts matched. Trial balance diff 0.00. As-of dump counts matched live. Container removed. Live unchanged.',
    state: 'verified',
  },
  { label: 'Encryption', value: 'No encryption in daily_backup.sh. gpg 2.4.8 is installed. age and restic are not. Plaintext env files are in the Bunny archives. Not enabled.', state: 'risk' },
  {
    label: 'Roles',
    value: 'Custom roles n8n_ig_migration and n8n_evo_mirror are not in the dump. Four din_ops policies would be lost. supabase_realtime_admin and supabase_functions_admin come from platform init. Follow-up not approved.',
    state: 'not_approved',
  },
  {
    label: 'ensure_rls',
    value: 'Event trigger did not restore as supabase_admin. Restore as postgres or recreate it. Not missing table data. Follow-up not approved.',
    state: 'not_approved',
  },
  { label: 'PITR', value: 'Not available. archive_mode off. Restore point is the 03:00 dump. RPO about 24 hours.', state: 'verified' },
  {
    label: 'Storage files',
    value: 'Not in the archive. storage.objects metadata restored (13,346 rows). 7.7 GB of files on disk are not covered. Follow-up not approved.',
    state: 'risk',
  },
  {
    label: 'erp_core dump',
    value: '125 tables restored. 16 foreign keys failed because the source database has orphan rows. Not investigated. Follow-up not approved.',
    state: 'not_approved',
  },
  { label: 'Disk', value: '67 GB free before and after the restore. Volume group has no free space.', state: 'verified' },
  { label: 'Bunny retention', value: 'Dailies 7 days, Sunday weeklies 28 days, 1st-of-month copies 90 days. Not changed.', state: 'verified' },
  { label: 'Real-auth staging', value: 'Missing. erp-stage gateway is on the production network, holds the production service_role key, and proxies storage to production. Do not use it.', state: 'not_approved' },
  { label: 'Listening ports', value: '5432, 6543, 5433, 5434, 54323, 8000, 9000, 5678 and others bind all interfaces. ufw is inactive. Exposed to the home LAN. Outside test inconclusive. Not changed.', state: 'risk' },
  { label: 'Checkpoint', value: 'CKPT-20261212-STOCK-36', state: 'verified' },
  { label: 'Production gates', value: 'All closed. Inventory verdict stays blocked without real-auth staging.', state: 'not_approved' },
];
