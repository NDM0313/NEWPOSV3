/**
 * Party Ledger preview RPC scope helpers (Phase 2.7).
 */

import type { UnifiedLedgerBasis } from '@/app/lib/unifiedLedgerBasisFilter';

export function normalizePartyLedgerPreviewBranch(branchId: string | null | undefined): string | null {
  if (!branchId || branchId === 'all') return null;
  return branchId;
}

/** Historical party-ledger preview: all branches. Other screens keep this. */
export function partyLedgerPreviewBranchScope(): string | null {
  return null;
}

/**
 * Undefined keeps the all-branch preview used by the full statement page.
 * A provided value opts this one call into that branch. `all` stays all-branch.
 */
export function partyLedgerBranchForCall(explicit?: string | null): string | null {
  if (explicit === undefined) return partyLedgerPreviewBranchScope();
  return normalizePartyLedgerPreviewBranch(explicit);
}

export function defaultUnifiedBasisForPartyLedger(
  mode: 'effective' | 'audit',
  showReversals: boolean
): UnifiedLedgerBasis {
  if (mode === 'audit' || showReversals) return 'audit_full_history';
  return 'effective_party';
}

export function buildPartyLedgerPreviewRpcScope(params: {
  contactId: string;
  partyType: 'customer' | 'supplier';
  dateFrom: string;
  dateTo: string;
  mode: 'effective' | 'audit';
  showReversals: boolean;
  /** Omit to keep the all-branch preview. Set only for an opted-in caller. */
  branchScope?: string | null;
}) {
  return {
    contactId: params.contactId,
    partyType: params.partyType,
    branchId: partyLedgerBranchForCall(
      Object.prototype.hasOwnProperty.call(params, 'branchScope') ? params.branchScope : undefined,
    ),
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    basis: defaultUnifiedBasisForPartyLedger(params.mode, params.showReversals),
  };
}
