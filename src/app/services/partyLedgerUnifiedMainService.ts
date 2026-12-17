/**
 * Party Ledger — unified engine main loader (Phase 2.13).
 */

import type { UnifiedLedgerBasis } from '@/app/lib/unifiedLedgerBasisFilter';
import { mapUnifiedToEffectiveLedgerResult } from '@/app/lib/partyLedgerUnifiedMainMapper';
import { buildPartyLedgerPreviewRpcScope } from '@/app/lib/partyLedgerUnifiedPreviewScope';
import { previewBasisFromPartyLedgerMode } from '@/app/lib/partyLedgerUnifiedPreviewDiff';
import type { EffectiveLedgerResult } from '@/app/services/effectivePartyLedgerService';
import type { UnifiedLedgerResult, UnifiedLedgerRow } from '@/app/services/unifiedLedgerService';

export type PartyLedgerUnifiedMainResult = EffectiveLedgerResult & {
  unifiedRows: UnifiedLedgerRow[];
};

export async function loadPartyLedgerUnifiedMain(params: {
  companyId: string;
  contactId: string;
  partyType: 'customer' | 'supplier';
  dateFrom: string;
  dateTo: string;
  mode: 'effective' | 'audit';
  showReversals: boolean;
  partyName: string;
  basis?: UnifiedLedgerBasis;
  /**
   * Omit for the established all-branch preview.
   * Quick view passes the selected branch so the RPC scope matches the label.
   */
  branchScope?: string | null;
  /** Test seam. Production calls getUnifiedPartyLedger. */
  getLedger?: (params: {
    companyId: string;
    partyType: 'customer' | 'supplier';
    contactId: string;
    branchId?: string | null;
    dateFrom?: string | null;
    dateTo?: string | null;
    basis: UnifiedLedgerBasis;
    shadowForce?: boolean;
  }) => Promise<UnifiedLedgerResult>;
}): Promise<PartyLedgerUnifiedMainResult> {
  if (!params.getLedger) {
    const { isUnifiedLedgerKillSwitchActive } = await import('@/app/lib/unifiedLedgerEngineState');
    if (await isUnifiedLedgerKillSwitchActive(params.companyId)) {
      throw new Error('Unified main loader blocked — kill switch active.');
    }
  }

  const basis = previewBasisFromPartyLedgerMode(params.mode, params.showReversals, params.basis);
  const rpcScope = buildPartyLedgerPreviewRpcScope({
    contactId: params.contactId,
    partyType: params.partyType,
    dateFrom: params.dateFrom,
    dateTo: params.dateTo,
    mode: params.mode,
    showReversals: params.showReversals,
    ...(Object.prototype.hasOwnProperty.call(params, 'branchScope')
      ? { branchScope: params.branchScope }
      : {}),
  });

  const getLedger = params.getLedger
    ?? (await import('@/app/services/unifiedLedgerService')).getUnifiedPartyLedger;
  const unified = await getLedger({
    companyId: params.companyId,
    partyType: params.partyType,
    contactId: params.contactId,
    branchId: rpcScope.branchId,
    dateFrom: rpcScope.dateFrom,
    dateTo: rpcScope.dateTo,
    basis,
    shadowForce: false,
  });

  return mapUnifiedToEffectiveLedgerResult({
    unified,
    partyName: params.partyName,
    partyType: params.partyType,
  });
}
