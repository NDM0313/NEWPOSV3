// @vitest-environment jsdom
import React, { useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
import type { PartyLedgerUnifiedMainResult } from '@/app/services/partyLedgerUnifiedMainService';
import type { UnifiedLedgerRow } from '@/app/services/unifiedLedgerService';
import { useStatementQuickView } from './useStatementQuickView';

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: vi.fn(async () => ({ data: null, error: { message: 'mocked supabase rpc was not used' } })),
    from: vi.fn(() => {
      throw new Error('mocked supabase query was not used');
    }),
  },
}));

const COMPANY_A = '11111111-1111-4111-8111-111111111111';
const COMPANY_B = '22222222-2222-4222-8222-222222222222';
const NORTH = '33333333-3333-4333-8333-333333333333';
const SOUTH = '44444444-4444-4444-8444-444444444444';
const CUSTOMER = '55555555-5555-4555-8555-555555555555';
const SUPPLIER = '66666666-6666-4666-8666-666666666666';

function ledger(description: string, branchId: string | null): PartyLedgerUnifiedMainResult {
  const unified: UnifiedLedgerRow = {
    journalEntryLineId: `${description}-line`,
    journalEntryId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    entryDate: '2026-03-01',
    entryNo: 'JE-1001',
    referenceType: 'sale',
    description,
    debit: 25,
    credit: 0,
    runningBalance: 25,
    periodOpeningBalance: 0,
    paymentId: null,
    branchId,
    branchName: null,
    accountCode: '1100',
    accountName: 'Accounts Receivable',
    partyResolved: description,
  };
  return {
    partyName: description,
    partyType: 'customer',
    unifiedRows: [unified],
    summary: {
      openingBalance: 0,
      totalDebit: 25,
      totalCredit: 0,
      closingBalance: 25,
      totalSales: 25,
      totalReceived: 0,
      totalPurchases: 0,
      totalPaid: 0,
    },
    rows: [{
      id: unified.journalEntryLineId,
      date: unified.entryDate,
      referenceNo: 'JE-1001',
      type: 'sale',
      typeLabel: 'Sale',
      description,
      effectiveAmount: 25,
      effectiveAccountName: 'Accounts Receivable',
      effectiveAccountCode: '1100',
      debit: 25,
      credit: 0,
      runningBalance: 25,
      status: 'active',
      paymentId: null,
      sourceDocumentId: null,
      sourceDocumentType: 'sale',
      mutationCount: 0,
      mutations: [],
      journalEntryNos: ['JE-1001'],
      isCollapsed: false,
    }],
  };
}

const flags = {
  source: 'unified' as const,
  killSwitchActive: false,
  loaderFlagEnabled: true,
  companyEngineEnabled: true,
  screenFlagEnabled: true,
};

function Probe(props: {
  companyId: string;
  branchId: string | null;
  userId: string | null;
  loadParty: (params: { partyName?: string; branchScope?: string | null; contactId: string }) => Promise<PartyLedgerUnifiedMainResult>;
}) {
  const [branchId, setBranchId] = useState(props.branchId);
  const [companyId, setCompanyId] = useState(props.companyId);
  const [userId, setUserId] = useState(props.userId);
  const quick = useStatementQuickView({
    companyId,
    branchId,
    dateFrom: '2026-01-01',
    dateTo: '2026-12-31',
    userId,
    loadParty: async (params) => props.loadParty(params),
    resolveFlags: async () => flags,
  });
  return (
    <div>
      <button type="button" id="open-customer" onClick={() => quick.open({ entityId: CUSTOMER, role: 'customer', label: 'Customer' })}>Open customer</button>
      <button type="button" id="open-supplier" onClick={() => quick.open({ entityId: SUPPLIER, role: 'supplier', label: 'Supplier' })}>Open supplier</button>
      <button type="button" id="close" onClick={() => quick.close()}>Close</button>
      <button type="button" id="branch" onClick={() => setBranchId(SOUTH)}>Branch</button>
      <button type="button" id="company" onClick={() => setCompanyId(COMPANY_B)}>Company</button>
      <button type="button" id="logout" onClick={() => setUserId(null)}>Logout</button>
      <span id="open">{String(quick.session.open)}</span>
      <span id="rows">{quick.result?.rows.map((row) => row.description).join('|') ?? ''}</span>
      <span id="error">{quick.error ?? ''}</span>
      <span id="user">{quick.session.userId ?? ''}</span>
      <span id="company-shown">{quick.session.companyId ?? ''}</span>
    </div>
  );
}

let root: Root | null = null;

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  root = null;
});

async function render(loadParty: Probe['props']['loadParty'], userId: string | null = 'user-1') {
  const host = document.createElement('div');
  document.body.appendChild(host);
  await act(async () => {
    root = createRoot(host);
    root.render(
      <Probe companyId={COMPANY_A} branchId={NORTH} userId={userId} loadParty={loadParty} />,
    );
  });
}

function text(id: string) {
  return document.getElementById(id)?.textContent ?? '';
}

async function click(id: string) {
  await act(async () => {
    document.getElementById(id)?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  });
}

describe('useStatementQuickView deferred responses', () => {
  it('drops a response that arrives after close, branch change, company change, entity switch, or logout', async () => {
    const { supabase } = await import('@/lib/supabase');
    expect(vi.isMockFunction(supabase.rpc)).toBe(true);
    const pending: Array<(value: PartyLedgerUnifiedMainResult) => void> = [];
    const loadParty = (params: { contactId: string; branchScope?: string | null }) => new Promise<PartyLedgerUnifiedMainResult>((resolve) => {
      pending.push(() => resolve(ledger(`${params.contactId}:${params.branchScope ?? 'all'}`, params.branchScope ?? null)));
    });
    await render(loadParty);

    await click('open-customer');
    expect(text('open')).toBe('true');
    expect(pending).toHaveLength(1);
    await click('close');
    expect(text('open')).toBe('false');
    await act(async () => {
      pending.shift()?.();
    });
    expect(text('rows')).toBe('');
    expect(text('open')).toBe('false');

    await click('open-customer');
    expect(pending).toHaveLength(1);
    await click('branch');
    await act(async () => {
      pending.shift()?.();
    });
    expect(text('rows')).toBe('');

    await click('open-customer');
    await click('open-supplier');
    expect(pending).toHaveLength(2);
    await act(async () => {
      pending.shift()?.();
    });
    expect(text('rows')).toBe('');
    await act(async () => {
      pending.shift()?.();
    });
    expect(text('rows')).toContain(SUPPLIER);

    await click('company');
    expect(text('rows')).toBe('');
    expect(text('open')).toBe('false');

    await click('open-customer');
    await act(async () => {
      pending.shift()?.();
    });
    expect(text('rows')).not.toBe('');
    const cached = text('rows');
    await click('open-supplier');
    expect(pending).toHaveLength(1);
    await click('logout');
    await act(async () => {
      pending.shift()?.();
    });
    expect(text('rows')).toBe('');
    expect(text('open')).toBe('false');
    expect(text('user')).toBe('');
    await click('open-customer');
    expect(text('rows')).toBe('');
    expect(text('rows')).not.toBe(cached);
    await act(async () => {
      pending.shift()?.();
    });
    expect(text('rows')).toContain(CUSTOMER);
  });
});
