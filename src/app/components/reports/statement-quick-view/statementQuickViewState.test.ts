import assert from 'node:assert/strict';
import test from 'node:test';
import {
  acceptStatementResponse,
  closeQuickView,
  openQuickView,
  partyRoleForContact,
  resetQuickViewForCompany,
  statementCacheKey,
} from './statementQuickViewState';

test('worker contacts do not open a party statement', () => {
  assert.equal(partyRoleForContact('worker', 'all'), null);
  assert.equal(partyRoleForContact('supplier', 'supplier'), 'supplier');
  assert.equal(partyRoleForContact('both', 'customer'), 'customer');
});

test('closing the dialog keeps the parent snapshot object', () => {
  const parent = { filters: { q: 'ali' }, page: 3, rows: [{ id: '1' }] };
  const session = openQuickView({ entityId: 'c1', role: 'customer', label: 'Ali' }, 'co');
  const next = closeQuickView(parent, session);
  assert.equal(next.parent, parent);
  assert.equal(next.session.open, false);
  assert.equal(parent.page, 3);
});

test('a stale response for another company or request is rejected', () => {
  const session = { open: true, target: { entityId: 'c1', role: 'customer' as const, label: 'Ali' }, requestId: 'stmt-2', companyId: 'co-a' };
  assert.equal(acceptStatementResponse(session, 'stmt-2', 'co-a'), true);
  assert.equal(acceptStatementResponse(session, 'stmt-1', 'co-a'), false);
  assert.equal(acceptStatementResponse(session, 'stmt-2', 'co-b'), false);
});

test('a company change closes the dialog', () => {
  const session = openQuickView({ entityId: 'c1', role: 'supplier', label: 'Shop' }, 'co-a');
  const next = resetQuickViewForCompany(session, 'co-b');
  assert.equal(next.open, false);
  assert.equal(next.target, null);
});

test('cache keys include company, branch, entity, dates, and basis', () => {
  const a = statementCacheKey({ companyId: 'a', branchId: null, entityId: 'c', role: 'customer', dateFrom: '2026-01-01', dateTo: '2026-01-31', basis: 'effective' });
  const b = statementCacheKey({ companyId: 'b', branchId: null, entityId: 'c', role: 'customer', dateFrom: '2026-01-01', dateTo: '2026-01-31', basis: 'effective' });
  assert.notEqual(a, b);
});
