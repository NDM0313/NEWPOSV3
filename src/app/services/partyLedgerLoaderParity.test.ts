import assert from 'node:assert/strict';
import test from 'node:test';
import { loadPartyLedgerUnifiedMain } from './partyLedgerUnifiedMainService';
import type { UnifiedLedgerResult, UnifiedLedgerRow } from './unifiedLedgerService';

const COMPANY = '11111111-1111-4111-8111-111111111111';
const NORTH = '33333333-3333-4333-8333-333333333333';
const SOUTH = '44444444-4444-4444-8444-444444444444';

const COMPANY_B = '22222222-2222-4222-8222-222222222222';

function row(partial: Pick<UnifiedLedgerRow, 'journalEntryId' | 'description' | 'debit' | 'credit' | 'runningBalance' | 'branchId'> & { companyId: string }): UnifiedLedgerRow {
  return {
    journalEntryLineId: `${partial.journalEntryId}-line`,
    journalEntryId: partial.journalEntryId,
    entryDate: '2026-03-01',
    entryNo: 'JE-1001',
    referenceType: 'sale',
    description: partial.description,
    debit: partial.debit,
    credit: partial.credit,
    runningBalance: partial.runningBalance,
    periodOpeningBalance: 10,
    paymentId: null,
    branchId: partial.branchId,
    branchName: partial.branchId === NORTH ? 'North' : 'South',
    accountCode: '1100',
    accountName: 'Accounts Receivable',
    partyResolved: 'Fixture Customer',
  };
}

const fixture: Array<UnifiedLedgerRow & { companyId: string }> = [
  { ...row({
    journalEntryId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    description: 'NORTH-SALE',
    debit: 100,
    credit: 0,
    runningBalance: 110,
    branchId: NORTH,
    companyId: COMPANY,
  }), companyId: COMPANY },
  { ...row({
    journalEntryId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    description: 'SOUTH-SALE',
    debit: 40,
    credit: 0,
    runningBalance: 150,
    branchId: SOUTH,
    companyId: COMPANY,
  }), companyId: COMPANY },
  { ...row({
    journalEntryId: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
    description: 'COMPANY-B-ONLY',
    debit: 9,
    credit: 0,
    runningBalance: 19,
    branchId: NORTH,
    companyId: COMPANY_B,
  }), companyId: COMPANY_B },
];

function resultFor(rows: UnifiedLedgerRow[]): UnifiedLedgerResult {
  return {
    rows,
    closingBalance: rows.length ? rows[rows.length - 1].runningBalance : 10,
    meta: {
      engine: 'unified_shadow',
      basis: 'effective_party',
      featureFlagEnabled: true,
      shadowForce: false,
      queryDurationMs: 1,
      rowCount: rows.length,
      periodOpeningBalance: 10,
    },
  };
}

function getLedger(params: { companyId: string; branchId?: string | null }): Promise<UnifiedLedgerResult> {
  const rows = fixture.filter((entry) => entry.companyId === params.companyId)
    .filter((entry) => !params.branchId || entry.branchId == null || entry.branchId === params.branchId);
  return Promise.resolve(resultFor(rows));
}

const shared = {
  companyId: COMPANY,
  contactId: '55555555-5555-4555-8555-555555555555',
  partyType: 'customer' as const,
  dateFrom: '2026-01-01',
  dateTo: '2026-12-31',
  mode: 'effective' as const,
  showReversals: false,
  partyName: 'Fixture Customer',
  getLedger,
};

test('the dialog loader and the full statement loader return the same rows and totals on one fixture', async () => {
  const fullPage = await loadPartyLedgerUnifiedMain(shared);
  const dialogAllBranches = await loadPartyLedgerUnifiedMain(shared);
  assert.deepEqual(
    dialogAllBranches.rows.map((entry) => [entry.id, entry.description, entry.debit, entry.credit, entry.runningBalance]),
    fullPage.rows.map((entry) => [entry.id, entry.description, entry.debit, entry.credit, entry.runningBalance]),
  );
  assert.equal(dialogAllBranches.summary.openingBalance, fullPage.summary.openingBalance);
  assert.equal(dialogAllBranches.summary.totalDebit, fullPage.summary.totalDebit);
  assert.equal(dialogAllBranches.summary.totalCredit, fullPage.summary.totalCredit);
  assert.equal(dialogAllBranches.summary.closingBalance, fullPage.summary.closingBalance);
  assert.equal(fullPage.summary.openingBalance, 10);
  assert.equal(fullPage.summary.totalDebit, 140);
  assert.equal(fullPage.summary.totalCredit, 0);
  assert.equal(fullPage.summary.closingBalance, 150);
  assert.deepEqual(fullPage.rows.map((entry) => entry.description), ['NORTH-SALE', 'SOUTH-SALE']);

  const dialogBranch = await loadPartyLedgerUnifiedMain({ ...shared, branchScope: NORTH });
  assert.deepEqual(dialogBranch.rows.map((entry) => entry.description), ['NORTH-SALE']);
  assert.equal(dialogBranch.summary.totalDebit, 100);
  assert.equal(dialogBranch.summary.closingBalance, 110);
  assert.notEqual(dialogBranch.summary.totalDebit, fullPage.summary.totalDebit);

  const companyB = await loadPartyLedgerUnifiedMain({ ...shared, companyId: COMPANY_B });
  assert.deepEqual(companyB.rows.map((entry) => entry.description), ['COMPANY-B-ONLY']);
  assert.equal(companyB.summary.totalDebit, 9);
  assert.equal(companyB.summary.closingBalance, 19);
});
