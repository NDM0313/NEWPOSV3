/**
 * Sanitized safety status for the developer center.
 * Unknowns stay unknown. This file has no credentials and no customer rows.
 */
export type SafetyFact = {
  label: string;
  value: string;
  state: 'verified' | 'unknown' | 'not_approved';
};

export const SAFETY_CENTER_FACTS: SafetyFact[] = [
  { label: 'Production deployment SHA', value: 'fdd3c17dae920b9947778f2e68ec508b78594905', state: 'verified' },
  { label: 'Candidate branch', value: 'cursor/stock-report-repair-4711', state: 'verified' },
  { label: 'Database environment from this screen', value: 'unknown — this page does not open a server shell', state: 'unknown' },
  { label: 'Last production backup', value: 'unknown — waiting on the server audit', state: 'unknown' },
  { label: 'Backup checksum', value: 'unknown', state: 'unknown' },
  { label: 'Last verified production restore', value: 'not verified', state: 'unknown' },
  { label: 'Backup age', value: 'unknown', state: 'unknown' },
  { label: 'PITR / WAL archiving', value: 'unknown — not claimed', state: 'unknown' },
  { label: 'Storage / attachment backup', value: 'unknown — a database dump does not include it', state: 'unknown' },
  { label: 'Checkpoint', value: 'CKPT-20261212-STOCK-36', state: 'verified' },
  { label: 'Synthetic rehearsal restore', value: 'see MASTER_REPORT after the local rehearsal', state: 'not_approved' },
  { label: 'Production gates', value: 'all closed', state: 'not_approved' },
];
