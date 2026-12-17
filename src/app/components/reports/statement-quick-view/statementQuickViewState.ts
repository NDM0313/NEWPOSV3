export type StatementRole = 'customer' | 'supplier';

export interface StatementTarget {
  entityId: string;
  role: StatementRole;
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
}

export function partyRoleForContact(
  contactType: 'customer' | 'supplier' | 'both' | 'worker',
  view: 'both' | 'customer' | 'supplier',
): StatementRole | null {
  if (contactType === 'worker') return null;
  if (contactType === 'supplier' || view === 'supplier') return 'supplier';
  if (contactType === 'customer' || view === 'customer') return 'customer';
  if (contactType === 'both') return view === 'supplier' ? 'supplier' : 'customer';
  return null;
}

export function statementCacheKey(input: {
  companyId: string;
  branchId: string | null;
  entityId: string;
  role: StatementRole;
  dateFrom: string;
  dateTo: string;
  basis: string;
}): string {
  return [input.companyId, input.branchId ?? '*', input.entityId, input.role, input.dateFrom, input.dateTo, input.basis].join('|');
}

export function openQuickView(target: StatementTarget, companyId: string): QuickViewSession {
  return { open: true, target, requestId: null, companyId };
}

export function closeQuickView<T>(parent: ParentReportSnapshot<T>, session: QuickViewSession): {
  parent: ParentReportSnapshot<T>;
  session: QuickViewSession;
} {
  return {
    parent,
    session: { ...session, open: false, requestId: null },
  };
}

export function acceptStatementResponse(session: QuickViewSession, requestId: string, companyId: string): boolean {
  return session.open && session.requestId === requestId && session.companyId === companyId;
}

export function resetQuickViewForCompany(session: QuickViewSession, companyId: string | null): QuickViewSession {
  if (session.companyId === companyId) return session;
  return { open: false, target: null, requestId: null, companyId };
}
