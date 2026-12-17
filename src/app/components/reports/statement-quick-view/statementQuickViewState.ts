export type StatementKind = 'customer' | 'supplier' | 'worker' | 'gl' | 'cash' | 'bank' | 'wallet';

export interface StatementTarget {
  entityId: string;
  role: StatementKind;
  label: string;
}

export interface ParentReportSnapshot<T> {
  filters: T;
  page: number;
  rows: readonly unknown[];
}

export interface QuickViewSession {
  open: boolean;
  target: StatementTarget | null;
  requestId: string | null;
  companyId: string | null;
  branchId: string | null;
  dateFrom: string | null;
  dateTo: string | null;
  userId: string | null;
  generation: number;
}

export interface StatementScope {
  allBranches: boolean;
  branchId: string | null;
  /** Shown on the dialog and in the export title. Never calls all-branch data a single branch. */
  label: string;
}

const CACHE_TTL_MS = 60_000;

export function partyRoleForContact(
  contactType: 'customer' | 'supplier' | 'both' | 'worker',
  view: 'both' | 'customer' | 'supplier',
): 'customer' | 'supplier' | null {
  if (contactType === 'worker') return null;
  if (contactType === 'supplier' || view === 'supplier') return 'supplier';
  if (contactType === 'customer' || view === 'customer') return 'customer';
  if (contactType === 'both' && view === 'both') return null;
  if (contactType === 'both') return view === 'supplier' ? 'supplier' : 'customer';
  return null;
}

/** Roles the user can open. A both-contact on the combined view must be chosen explicitly. */
export function statementChoices(
  contactType: 'customer' | 'supplier' | 'both' | 'worker',
  view: 'both' | 'customer' | 'supplier',
): Array<'customer' | 'supplier' | 'worker'> {
  if (contactType === 'worker') return ['worker'];
  const role = partyRoleForContact(contactType, view);
  if (role) return [role];
  if (contactType === 'both' && view === 'both') return ['customer', 'supplier'];
  return [];
}

export function resolveStatementScope(
  branchId: string | null | undefined,
  branchLabel?: string | null,
): StatementScope {
  if (!branchId || branchId === 'all') {
    return { allBranches: true, branchId: null, label: 'All branches' };
  }
  const name = branchLabel && branchLabel !== 'all' ? branchLabel : branchId;
  return {
    allBranches: false,
    branchId,
    label: `Branch ${name}. Includes rows with no branch, matching the party-ledger query.`,
  };
}

export function statementCacheKey(input: {
  companyId: string;
  branchId: string | null;
  entityId: string;
  role: StatementKind;
  dateFrom: string;
  dateTo: string;
  basis: string;
  userId?: string | null;
}): string {
  return [
    input.companyId,
    input.userId ?? '*',
    input.branchId ?? '*',
    input.entityId,
    input.role,
    input.dateFrom,
    input.dateTo,
    input.basis,
  ].join('|');
}

export interface StatementCacheEntry<T> {
  value: T;
  storedAt: number;
  companyId: string;
  userId: string | null;
}

export function readStatementCache<T>(
  map: Map<string, StatementCacheEntry<T>>,
  key: string,
  now: number,
  companyId: string,
  userId: string | null,
): T | null {
  const hit = map.get(key);
  if (!hit) return null;
  if (hit.companyId !== companyId || hit.userId !== userId) return null;
  if (now - hit.storedAt > CACHE_TTL_MS) {
    map.delete(key);
    return null;
  }
  return hit.value;
}

export function writeStatementCache<T>(
  map: Map<string, StatementCacheEntry<T>>,
  key: string,
  value: T,
  now: number,
  companyId: string,
  userId: string | null,
): void {
  map.set(key, { value, storedAt: now, companyId, userId });
  if (map.size > 20) {
    const oldest = map.keys().next().value;
    if (oldest) map.delete(oldest);
  }
}

export function clearStatementCache<T>(map: Map<string, StatementCacheEntry<T>>): void {
  map.clear();
}

export function emptySession(): QuickViewSession {
  return {
    open: false,
    target: null,
    requestId: null,
    companyId: null,
    branchId: null,
    dateFrom: null,
    dateTo: null,
    userId: null,
    generation: 0,
  };
}

export function openQuickView(
  target: StatementTarget,
  input: { companyId: string; branchId: string | null; dateFrom: string; dateTo: string; userId: string | null; generation: number },
): QuickViewSession {
  return {
    open: true,
    target,
    requestId: null,
    companyId: input.companyId,
    branchId: input.branchId,
    dateFrom: input.dateFrom,
    dateTo: input.dateTo,
    userId: input.userId,
    generation: input.generation,
  };
}

export function closeQuickView<T>(parent: ParentReportSnapshot<T>, session: QuickViewSession): {
  parent: ParentReportSnapshot<T>;
  session: QuickViewSession;
} {
  return {
    parent,
    session: { ...session, open: false, requestId: null, generation: session.generation + 1 },
  };
}

export interface StatementResponseClaim {
  requestId: string;
  companyId: string;
  branchId: string | null;
  dateFrom: string;
  dateTo: string;
  entityId: string;
  userId: string | null;
  generation: number;
}

/** Compare the response with the live session. A request must not approve itself. */
export function acceptStatementResponse(current: QuickViewSession, claim: StatementResponseClaim): boolean {
  return current.open
    && current.requestId === claim.requestId
    && current.companyId === claim.companyId
    && current.branchId === claim.branchId
    && current.dateFrom === claim.dateFrom
    && current.dateTo === claim.dateTo
    && current.target?.entityId === claim.entityId
    && current.userId === claim.userId
    && current.generation === claim.generation;
}

export function resetQuickViewForCompany(session: QuickViewSession, companyId: string | null): QuickViewSession {
  if (session.companyId === companyId) return session;
  return { ...emptySession(), generation: session.generation + 1, companyId };
}

export function rowsMatchRequestedBranch(
  rows: ReadonlyArray<{ branchId: string | null; referenceNo: string }>,
  scope: StatementScope,
): { ok: boolean; foreign: string[] } {
  if (scope.allBranches) return { ok: true, foreign: [] };
  const foreign = rows
    .filter((row) => row.branchId != null && row.branchId !== scope.branchId)
    .map((row) => row.referenceNo);
  return { ok: foreign.length === 0, foreign };
}
