import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptStatementResponse,
  clearStatementCache,
  closeQuickView,
  emptySession,
  openQuickView,
  partyRoleForContact,
  readStatementCache,
  resetQuickViewForCompany,
  resolveStatementScope,
  rowsMatchRequestedBranch,
  statementCacheKey,
  statementChoices,
  writeStatementCache,
  type QuickViewSession,
  type StatementCacheEntry,
} from './statementQuickViewState';

const live = {
  companyId: 'co',
  branchId: 'br-a' as string | null,
  dateFrom: '2026-01-01',
  dateTo: '2026-01-31',
  userId: 'user-1',
  generation: 1,
};

function session(overrides: Partial<QuickViewSession> = {}): QuickViewSession {
  return {
    ...openQuickView({ entityId: 'c1', role: 'customer', label: 'Ali' }, live),
    requestId: 'stmt-2',
    ...overrides,
  };
}

test('worker contacts do not open a customer or supplier statement', () => {
  assert.equal(partyRoleForContact('worker', 'both'), null);
  assert.deepEqual(statementChoices('worker', 'both'), ['worker']);
  assert.equal(partyRoleForContact('supplier', 'supplier'), 'supplier');
  assert.equal(partyRoleForContact('both', 'customer'), 'customer');
  assert.equal(partyRoleForContact('both', 'both'), null);
  assert.deepEqual(statementChoices('both', 'both'), ['customer', 'supplier']);
});

test('closing the dialog keeps the parent snapshot object and invalidates the generation', () => {
  const parent = { filters: { q: 'ali' }, page: 3, rows: [{ id: '1' }] };
  const next = closeQuickView(parent, session());
  assert.equal(next.parent, parent);
  assert.equal(next.session.open, false);
  assert.equal(next.session.generation, 2);
  assert.equal(parent.page, 3);
});

test('a response is accepted only against the live session', () => {
  const current = session();
  const claim = {
    requestId: 'stmt-2',
    companyId: 'co',
    branchId: 'br-a' as string | null,
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
    entityId: 'c1',
    userId: 'user-1',
    generation: 1,
  };
  assert.equal(acceptStatementResponse(current, claim), true);
  assert.equal(acceptStatementResponse(current, { ...claim, requestId: 'stmt-1' }), false);
  assert.equal(acceptStatementResponse(current, { ...claim, companyId: 'co-b' }), false);
  assert.equal(acceptStatementResponse(current, { ...claim, branchId: 'br-b' }), false);
  assert.equal(acceptStatementResponse(current, { ...claim, dateFrom: '2026-02-01' }), false);
  assert.equal(acceptStatementResponse(current, { ...claim, entityId: 'c2' }), false);
  assert.equal(acceptStatementResponse(current, { ...claim, userId: 'user-2' }), false);
  assert.equal(acceptStatementResponse({ ...current, open: false }, claim), false);
  assert.equal(acceptStatementResponse({ ...current, generation: 2 }, claim), false);
});

test('a self-built session cannot approve a response for a different live session', () => {
  const liveSession = session({ requestId: 'stmt-9', branchId: 'br-b' });
  const forged = session({ requestId: 'stmt-2', branchId: 'br-a' });
  const claim = {
    requestId: forged.requestId!,
    companyId: forged.companyId!,
    branchId: forged.branchId,
    dateFrom: forged.dateFrom!,
    dateTo: forged.dateTo!,
    entityId: forged.target!.entityId,
    userId: forged.userId,
    generation: forged.generation,
  };
  assert.equal(acceptStatementResponse(forged, claim), true);
  assert.equal(acceptStatementResponse(liveSession, claim), false);
});

test('a company change closes the dialog', () => {
  const next = resetQuickViewForCompany(session(), 'co-b');
  assert.equal(next.open, false);
  assert.equal(next.target, null);
  assert.equal(next.generation, 2);
});

test('all-branch and one branch are labelled differently', () => {
  assert.equal(resolveStatementScope(null).label, 'All branches');
  assert.equal(resolveStatementScope('all').allBranches, true);
  const one = resolveStatementScope('br-a', 'Lahore');
  assert.equal(one.allBranches, false);
  assert.equal(one.branchId, 'br-a');
  assert.match(one.label, /Lahore/);
  assert.doesNotMatch(one.label, /^All branches/);
});

test('rows from another branch are rejected for a branch-specific statement', () => {
  const scope = resolveStatementScope('br-a', 'Lahore');
  const rows = [
    { branchId: 'br-a', referenceNo: 'A-1' },
    { branchId: null, referenceNo: 'UNASSIGNED' },
    { branchId: 'br-b', referenceNo: 'B-9' },
  ];
  const check = rowsMatchRequestedBranch(rows, scope);
  assert.equal(check.ok, false);
  assert.deepEqual(check.foreign, ['B-9']);
  assert.equal(rowsMatchRequestedBranch(rows, resolveStatementScope(null)).ok, true);
});

test('cache is company and user scoped, expires, and clears', () => {
  const map = new Map<string, StatementCacheEntry<{ referenceNo: string }>>();
  const key = statementCacheKey({
    companyId: 'co',
    userId: 'user-1',
    branchId: 'br-a',
    entityId: 'c1',
    role: 'customer',
    dateFrom: '2026-01-01',
    dateTo: '2026-01-31',
    basis: 'effective',
  });
  writeStatementCache(map, key, { referenceNo: 'A-1' }, 1_000, 'co', 'user-1');
  assert.equal(readStatementCache(map, key, 1_000 + 59_000, 'co', 'user-1')?.referenceNo, 'A-1');
  assert.equal(readStatementCache(map, key, 1_000 + 61_000, 'co', 'user-1'), null);
  writeStatementCache(map, key, { referenceNo: 'A-1' }, 2_000, 'co', 'user-1');
  assert.equal(readStatementCache(map, key, 2_100, 'co', 'user-2'), null);
  assert.equal(readStatementCache(map, key, 2_100, 'other', 'user-1'), null);
  clearStatementCache(map);
  assert.equal(map.size, 0);
  assert.equal(emptySession().open, false);
});

test('a deferred response is dropped after the live session moves branch', async () => {
  let release: (value: string) => void = () => {};
  const pending = new Promise<string>((resolve) => {
    release = resolve;
  });
  let current = session();
  const claim = {
    requestId: current.requestId!,
    companyId: current.companyId!,
    branchId: current.branchId,
    dateFrom: current.dateFrom!,
    dateTo: current.dateTo!,
    entityId: current.target!.entityId,
    userId: current.userId,
    generation: current.generation,
  };
  const applied = pending.then((reference) => (acceptStatementResponse(current, claim) ? reference : null));
  current = { ...current, open: false, requestId: null, branchId: 'br-b', generation: current.generation + 1 };
  release('A-ONLY');
  assert.equal(await applied, null);
});

test('two branch loads stay on their own references', () => {
  const load = (branchId: string | null) => {
    if (branchId === 'br-a') return [{ branchId: 'br-a', referenceNo: 'A-1' }];
    if (branchId === 'br-b') return [{ branchId: 'br-b', referenceNo: 'B-1' }];
    return [
      { branchId: 'br-a', referenceNo: 'A-1' },
      { branchId: 'br-b', referenceNo: 'B-1' },
    ];
  };
  const a = resolveStatementScope('br-a', 'Lahore');
  const b = resolveStatementScope('br-b', 'Karachi');
  const all = resolveStatementScope(null);
  const rowsA = load(a.branchId);
  const rowsB = load(b.branchId);
  assert.deepEqual(rowsA.map((row) => row.referenceNo), ['A-1']);
  assert.deepEqual(rowsB.map((row) => row.referenceNo), ['B-1']);
  assert.equal(rowsMatchRequestedBranch(rowsA, a).ok, true);
  assert.equal(rowsMatchRequestedBranch(rowsB, b).ok, true);
  assert.equal(rowsMatchRequestedBranch(rowsA, b).ok, false);
  const exportTitle = (scopeLabel: string, reference: string) => `${scopeLabel} | ${reference}`;
  assert.match(exportTitle(a.label, rowsA[0].referenceNo), /Lahore/);
  assert.match(exportTitle(a.label, rowsA[0].referenceNo), /A-1/);
  assert.doesNotMatch(exportTitle(a.label, rowsA[0].referenceNo), /B-1/);
  assert.match(exportTitle(all.label, 'A-1'), /^All branches/);
});
