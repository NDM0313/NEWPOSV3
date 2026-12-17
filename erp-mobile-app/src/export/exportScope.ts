import { ExportScopeError, type DatasetStamp, type ExportLiveContext, type ExportScope } from './types';

export function normalizeBranchId(branchId: string | null | undefined): string | null {
  const value = String(branchId ?? '').trim();
  if (!value || value === 'all') return null;
  return value;
}

/** Seal the company and branch that this request actually fetched. */
export function sealDataset(input: {
  companyId: string;
  branchId: string | null | undefined;
  allBranches: boolean;
  requestId: string;
}): DatasetStamp {
  const companyId = String(input.companyId || '').trim();
  const requestId = String(input.requestId || '').trim();
  if (!companyId || !requestId) {
    throw new ExportScopeError('missing');
  }
  if (input.allBranches) {
    return { companyId, branchId: null, allBranches: true, requestId };
  }
  const branchId = normalizeBranchId(input.branchId);
  if (!branchId) throw new ExportScopeError('unauthorized');
  return { companyId, branchId, allBranches: false, requestId };
}

/**
 * Fail closed.
 * The stamp is the fetch. The live context is the signed-in company and the
 * branch selection at export time. They are compared; one is never copied onto the other.
 * All-branch remains valid only when both the fetch and the current selection are all-branch.
 */
export function assertExportScope(scope: ExportScope | undefined): void {
  if (!scope?.stamp || !scope.live) throw new ExportScopeError('missing');
  const { stamp, live } = scope;
  const liveCompany = String(live.companyId || '').trim();
  if (!stamp.companyId || !stamp.requestId || !liveCompany) throw new ExportScopeError('missing');
  if (stamp.companyId !== liveCompany) throw new ExportScopeError('company');
  if (!live.currentRequestId || stamp.requestId !== live.currentRequestId) throw new ExportScopeError('stale');
  if (stamp.allBranches) {
    if (!live.allBranches) throw new ExportScopeError('branch');
    return;
  }
  if (live.allBranches) throw new ExportScopeError('branch');
  const liveBranch = normalizeBranchId(live.branchId);
  if (!stamp.branchId || !liveBranch || stamp.branchId !== liveBranch) throw new ExportScopeError('unauthorized');
}

export function scopeFromStamp(stamp: DatasetStamp | null, live: ExportLiveContext): ExportScope | undefined {
  if (!stamp) return undefined;
  return { stamp, live };
}
