import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page, type Route } from '@playwright/test';
import {
  BANK,
  BRANCH_NORTH,
  BRANCH_SOUTH,
  CASH,
  COMPANY_A,
  COMPANY_B,
  CUSTOMER,
  GL,
  JOURNAL,
  SUPPLIER,
  WALLET,
  WORKER,
  WORKER_ACCOUNT,
} from './fixtures';

const evidence = path.resolve('docs/evidence/export-share');
const shots = path.join(evidence, 'screenshots');
const downloadsDir = path.join(evidence, 'downloads');

const counts = { report: 0, party: 0, account: 0, worker: 0 };
const gate = {
  holdParty: false,
  flagsOn: true,
  waiting: [] as Array<() => void>,
  delayMs: 0,
};

function releaseParty() {
  const pending = gate.waiting.splice(0);
  for (const resume of pending) resume();
}

function reportRow(companyId: string, branchId: string | null) {
  const south = branchId === BRANCH_SOUTH;
  const other = companyId === COMPANY_B;
  return [
    {
      contact_id: CUSTOMER,
      contact_name: other ? 'Bilal Company B' : south ? 'Ayesha South' : 'Ayesha North',
      contact_type: 'customer',
      total_sale: other ? 9 : south ? 250 : 100,
      due: other ? 9 : south ? 250 : 100,
      opening_balance_due: 0,
      total_purchase: 0,
      total_purchase_return: 0,
      total_sell_return: 0,
      payment: 0,
      total_discount: 0,
      advance_gl: 0,
    },
    {
      contact_id: SUPPLIER,
      contact_name: other ? 'Supplier Company B' : south ? 'Hamid South' : 'Hamid North',
      contact_type: 'supplier',
      total_purchase: other ? 4 : south ? 70 : 80,
      due: other ? 4 : south ? 70 : 80,
      opening_balance_due: 0,
      total_sale: 0,
      total_purchase_return: 0,
      total_sell_return: 0,
      payment: 0,
      total_discount: 0,
      advance_gl: 0,
    },
  ];
}

function partyPayload(body: { p_company_id?: string; p_branch_id?: string | null; p_party_id?: string; p_party_type?: string }) {
  const company = body.p_company_id;
  const branch = body.p_branch_id;
  const party = body.p_party_id;
  const south = branch === BRANCH_SOUTH;
  const other = company === COMPANY_B;
  const description = other
    ? 'COMPANY-B-ONLY'
    : party === SUPPLIER
      ? (south ? 'SOUTH-SUPPLIER-BILL' : 'NORTH-SUPPLIER-BILL')
      : (south ? 'SOUTH-CUSTOMER-SALE' : 'NORTH-CUSTOMER-SALE');
  const debit = other ? 9 : party === SUPPLIER ? 80 : south ? 250 : 100;
  return {
    period_opening_balance: 10,
    rows: [{
      journal_entry_line_id: `${JOURNAL}-line`,
      journal_entry_id: JOURNAL,
      entry_date: '2026-03-02',
      entry_no: 'JE-1001',
      reference_type: 'sale',
      description,
      debit,
      credit: 0,
      running_balance: 10 + debit,
      branch_id: branch,
      branch_name: south ? 'South' : 'North',
      account_code: '1100',
      account_name: 'Accounts Receivable',
    }],
  };
}

function accountLine(accountId: string, branchId: string, description: string, companyId: string) {
  return {
    id: `${accountId}-line`,
    account_id: accountId,
    debit: description.includes('SOUTH') ? 30 : 20,
    credit: 0,
    description,
    journal_entry: {
      id: JOURNAL,
      entry_no: 'JE-2001',
      entry_date: '2026-04-01',
      description,
      reference_type: accountId === WORKER_ACCOUNT ? 'worker_payment' : 'journal',
      reference_id: accountId === WORKER_ACCOUNT ? WORKER : null,
      payment_id: null,
      branch_id: branchId,
      company_id: companyId,
      is_void: false,
      created_at: '2026-04-01T00:00:00Z',
    },
    account: { id: accountId, name: description, code: '1000' },
  };
}

function linesFor(url: string, companyId: string, branchId: string) {
  const accounts = [
    [CASH, 'NORTH-CASH'],
    [BANK, 'NORTH-BANK'],
    [WALLET, 'NORTH-WALLET'],
    [GL, 'NORTH-GL'],
    ['dddddddd-dddd-4ddd-8ddd-dddddddddddd', 'NORTH-EXPENSE'],
    [WORKER_ACCOUNT, 'NORTH-WORKER'],
  ] as const;
  return accounts
    .filter(([id]) => url.includes(id))
    .map(([id, label]) => accountLine(
      id,
      branchId,
      companyId === COMPANY_B ? `COMPANY-B-${label}` : branchId === BRANCH_SOUTH ? label.replace('NORTH', 'SOUTH') : label,
      companyId,
    ));
}

async function installMock(page: Page) {
  counts.report = 0;
  counts.party = 0;
  counts.account = 0;
  counts.worker = 0;
  gate.holdParty = false;
  gate.flagsOn = true;
  releaseParty();
  await page.route('**/supabase/**', async (route: Route) => {
    const request = route.request();
    const url = request.url();
    const json = (body: unknown, status = 200) => route.fulfill({
      status,
      contentType: 'application/json',
      headers: {
        'cache-control': 'no-store, no-cache, must-revalidate',
        pragma: 'no-cache',
        expires: '0',
      },
      body: JSON.stringify(body),
    });
    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204 });
      return;
    }
    if (url.includes('/rpc/get_customers_suppliers_report')) {
      counts.report += 1;
      const body = request.postDataJSON() as { p_company_id?: string; p_branch_id?: string | null };
      await json(reportRow(body.p_company_id || COMPANY_A, body.p_branch_id ?? null));
      return;
    }
    if (url.includes('/rpc/get_unified_trial_balance')) {
      await json({
        total_debit: 180,
        total_credit: 500,
        difference: -320,
        account_count: 3,
        accounts: [
          { account_id: CASH, account_code: '1000', account_name: 'Cash In Hand', account_type: 'cash', total_debit: 100, total_credit: 0, net_balance: 100 },
          { account_id: GL, account_code: '4000', account_name: 'Sales', account_type: 'revenue', total_debit: 0, total_credit: 500, net_balance: -500 },
          { account_id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', account_code: '6100', account_name: 'Operating Expense', account_type: 'expense', total_debit: 80, total_credit: 0, net_balance: 80 },
        ],
      });
      return;
    }
    if (url.includes('/rpc/get_unified_cash_bank_ledger')) {
      const body = request.postDataJSON() as { p_branch_id?: string | null };
      await json({
        period_opening_balance: 10,
        rows: [{
          journal_entry_line_id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
          journal_entry_id: JOURNAL,
          entry_date: '2026-04-01',
          entry_no: 'JE-4001',
          reference_type: 'journal',
          description: 'ROZNAMCHA-CASH-IN',
          debit: 40,
          credit: 0,
          running_balance: 50,
          branch_id: body.p_branch_id ?? BRANCH_NORTH,
          account_code: '1000',
          account_name: 'Cash In Hand',
        }],
      });
      return;
    }
    if (url.includes('/rpc/get_unified_party_ledger')) {
      counts.party += 1;
      const body = request.postDataJSON() as { p_company_id?: string; p_branch_id?: string | null; p_party_id?: string };
      if (gate.holdParty) {
        await new Promise<void>((resolve) => gate.waiting.push(resolve));
      }
      await json(partyPayload(body));
      return;
    }
    if (url.includes('/rest/v1/feature_flags')) {
      const key = decodeURIComponent(url);
      const enabled = gate.flagsOn && !key.includes('unified_ledger_kill_switch');
      await json({ feature_key: key, enabled });
      return;
    }
    if (url.includes('/rest/v1/accounts')) {
      const accept = request.headers().accept || '';
      const rows = [
        { id: CASH, code: '1000', name: 'Cash In Hand', type: 'cash', is_active: true, company_id: COMPANY_A, parent_id: null, is_group: false },
        { id: BANK, code: '1010', name: 'HBL', type: 'bank', is_active: true, company_id: COMPANY_A, parent_id: null, is_group: false },
        { id: WALLET, code: '1020', name: 'JazzCash', type: 'mobile_wallet', is_active: true, company_id: COMPANY_A, parent_id: null, is_group: false },
        { id: GL, code: '4000', name: 'Sales', type: 'revenue', is_active: true, company_id: COMPANY_A, parent_id: null, is_group: false },
        { id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', code: '6100', name: 'Operating Expense', type: 'expense', is_active: true, company_id: COMPANY_A, parent_id: null, is_group: false },
        { id: WORKER_ACCOUNT, code: '2010', name: 'Worker Payable', type: 'liability', is_active: true, company_id: COMPANY_A, parent_id: null, is_group: false },
      ];
      await json(accept.includes('vnd.pgrst.object') ? rows[0] : rows);
      return;
    }
    if (url.includes('/rest/v1/journal_entry_lines')) {
      const companyId = url.includes(COMPANY_B) ? COMPANY_B : COMPANY_A;
      const branchId = url.includes(BRANCH_SOUTH) ? BRANCH_SOUTH : BRANCH_NORTH;
      if (gate.delayMs) await new Promise((resolve) => setTimeout(resolve, gate.delayMs));
      if (url.includes('journal_entry_id=')) {
        await json([{
          id: `${JOURNAL}-line`,
          journal_entry_id: JOURNAL,
          account_id: GL,
          debit: 100,
          credit: 0,
          description: 'DAYBOOK-SALE',
        }]);
        return;
      }
      if (url.includes(WORKER_ACCOUNT)) counts.worker += 1;
      if (url.includes(CASH) || url.includes(BANK) || url.includes(WALLET) || url.includes(GL)) counts.account += 1;
      await json(linesFor(url, companyId, branchId));
      return;
    }
    if (url.includes('/rest/v1/journal_entries')) {
      const entry = {
        id: JOURNAL,
        entry_no: 'JE-3001',
        entry_date: '2026-04-02',
        description: 'Day book fixture',
        reference_type: 'journal',
        company_id: COMPANY_A,
        branch_id: BRANCH_NORTH,
        is_void: false,
        total_debit: 100,
        total_credit: 100,
        created_at: '2026-04-02T08:00:00Z',
        payment_id: null,
      };
      if ((request.headers().accept || '').includes('vnd.pgrst.object')) {
        await json({
          ...entry,
          lines: [{
            id: `${JOURNAL}-line`,
            debit: 100,
            credit: 0,
            description: 'Fixture journal line',
            account: { id: GL, name: 'Sales', code: '4000', type: 'revenue' },
          }],
        });
        return;
      }
      await json([entry]);
      return;
    }
    await json([]);
  });
}

async function openStatement(page: Page, entityId: string) {
  await page.locator(`[data-statement-entity="${entityId}"]`).first().evaluate((button) => {
    button.scrollIntoView({ block: 'center', inline: 'nearest' });
    if (button instanceof HTMLElement) button.click();
  });
  await expect(page.getByRole('dialog')).toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.open = () => null;
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => false });
    Object.defineProperty(navigator, 'share', { configurable: true, value: async () => {} });
  });
  page.on('pageerror', (error) => console.log('PAGE', error.message));
  await installMock(page);
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Ayesha North' })).toBeVisible();
});

test('statement quick view on the real report page', async ({ page }) => {
  test.setTimeout(180_000);
  await mkdir(shots, { recursive: true });
  await mkdir(downloadsDir, { recursive: true });
  const reportBefore = counts.report;
  expect(reportBefore).toBeGreaterThan(0);
  let reportAfterClose = 0;

  const search = page.getByPlaceholder('Search…');
  await search.fill('Ayesha');
  await page.screenshot({ path: path.join(shots, '01-report-before-open.png'), fullPage: true });

  await openStatement(page, CUSTOMER);
  await expect(page.getByRole('dialog')).toContainText('NORTH-CUSTOMER-SALE');
  await expect(page.getByRole('dialog')).toContainText(BRANCH_NORTH);
  await expect(page.getByRole('dialog')).not.toContainText('SOUTH-CUSTOMER-SALE');
  await expect(page.getByRole('dialog')).not.toContainText('COMPANY-B-ONLY');
  const reportWhileOpen = counts.report;
  expect(reportWhileOpen).toBe(reportBefore);
  expect(counts.party).toBeGreaterThan(0);
  await page.screenshot({ path: path.join(shots, '02-customer-statement.png'), fullPage: true });

  await page.getByRole('button', { name: 'Close statement' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(search).toHaveValue('Ayesha');
  await page.waitForTimeout(300);
  reportAfterClose = counts.report;
  expect(reportAfterClose).toBe(reportBefore);
  await page.screenshot({ path: path.join(shots, '03-report-after-close.png'), fullPage: true });

  await page.getByTestId('branch').selectOption(BRANCH_SOUTH);
  await expect(page.getByRole('button', { name: 'Ayesha South' })).toBeVisible();
  await openStatement(page, CUSTOMER);
  await expect(page.getByRole('dialog')).toContainText('SOUTH-CUSTOMER-SALE');
  await expect(page.getByRole('dialog')).not.toContainText('NORTH-CUSTOMER-SALE');
  await page.screenshot({ path: path.join(shots, '04-branch-south.png'), fullPage: true });
  await page.getByRole('button', { name: 'Close statement' }).click();

  await search.fill('');
  await page.getByTestId('company').selectOption(COMPANY_B);
  await expect(page.getByRole('button', { name: 'Bilal Company B' })).toBeVisible();
  await openStatement(page, CUSTOMER);
  await expect(page.getByRole('dialog')).toContainText('COMPANY-B-ONLY');
  await expect(page.getByRole('dialog')).not.toContainText('SOUTH-CUSTOMER-SALE');
  await page.screenshot({ path: path.join(shots, '05-company-b.png'), fullPage: true });
  await page.getByRole('button', { name: 'Close statement' }).click();

  await page.getByTestId('company').selectOption(COMPANY_A);
  await page.getByTestId('branch').selectOption(BRANCH_NORTH);
  await expect(page.getByRole('button', { name: 'Ayesha North' })).toBeVisible();

  gate.holdParty = true;
  await page.locator(`[data-statement-entity="${CUSTOMER}"]`).first().click();
  await expect.poll(() => gate.waiting.length).toBe(1);
  await page.evaluate((supplier) => {
    (document.querySelector(`[data-statement-entity="${supplier}"]`) as HTMLButtonElement | null)?.click();
  }, SUPPLIER);
  await expect.poll(() => gate.waiting.length).toBe(2);
  releaseParty();
  gate.holdParty = false;
  await expect(page.getByRole('dialog')).toContainText('NORTH-SUPPLIER-BILL');
  await expect(page.getByRole('dialog')).not.toContainText('NORTH-CUSTOMER-SALE');
  await page.screenshot({ path: path.join(shots, '06-rapid-switch.png'), fullPage: true });

  await page.getByRole('button', { name: 'JE-1001' }).click();
  const nested = page.getByRole('dialog').filter({ hasText: /Transaction|Fixture journal|Day book fixture/ });
  await expect(nested).toBeVisible();
  await page.screenshot({ path: path.join(shots, '07-nested-detail.png'), fullPage: true });
  await nested.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog')).toContainText('NORTH-SUPPLIER-BILL');
  await page.getByRole('button', { name: 'Close statement' }).click();

  await openStatement(page, WORKER);
  await expect(page.getByRole('dialog')).toContainText('NORTH-WORKER');
  await page.screenshot({ path: path.join(shots, '08-worker.png'), fullPage: true });
  await page.getByRole('button', { name: 'Close statement' }).click();

  for (const [entity, text, file] of [
    [CASH, 'NORTH-CASH', '09-cash.png'],
    [BANK, 'NORTH-BANK', '10-bank.png'],
    [WALLET, 'NORTH-WALLET', '11-wallet.png'],
    [GL, 'NORTH-GL', '12-gl.png'],
  ] as const) {
    await openStatement(page, entity);
    await expect(page.getByRole('dialog')).toContainText(text);
    await page.screenshot({ path: path.join(shots, file), fullPage: true });
    await page.getByRole('button', { name: 'Close statement' }).click();
  }

  await openStatement(page, CUSTOMER);
  const dialog = page.getByRole('dialog');
  const excel = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'Excel', exact: true }).click();
  const excelDownload = await excel;
  await excelDownload.saveAs(path.join(downloadsDir, excelDownload.suggestedFilename() || 'statement.xlsx'));
  const csv = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'CSV', exact: true }).click();
  const csvDownload = await csv;
  await csvDownload.saveAs(path.join(downloadsDir, csvDownload.suggestedFilename() || 'statement.csv'));
  const pdf = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'PDF', exact: true }).click();
  const pdfDownload = await pdf;
  await pdfDownload.saveAs(path.join(downloadsDir, pdfDownload.suggestedFilename() || 'statement.pdf'));

  const beforeDuplicate = counts.party;
  const duplicateDownloads: string[] = [];
  page.on('download', (download) => {
    duplicateDownloads.push(download.suggestedFilename());
  });
  await dialog.getByRole('button', { name: 'Excel', exact: true }).click();
  await dialog.getByRole('button', { name: 'Excel', exact: true }).click();
  await expect.poll(() => duplicateDownloads.length).toBeGreaterThan(0);
  expect(counts.party).toBe(beforeDuplicate);
  await expect(dialog).toContainText('NORTH-CUSTOMER-SALE');

  await dialog.getByRole('button', { name: 'Preview', exact: true }).click();
  await expect(page.getByTitle('Statement PDF preview')).toBeVisible();
  await page.screenshot({ path: path.join(shots, '13-preview.png'), fullPage: true });
  await page.getByRole('button', { name: 'Close preview' }).click();
  await page.evaluate(() => {
    const patch = () => {
      document.querySelectorAll('iframe').forEach((frame) => {
        const win = (frame as HTMLIFrameElement).contentWindow;
        if (!win) return;
        win.print = () => {
          (window as unknown as { __statementPrinted?: boolean }).__statementPrinted = true;
        };
      });
    };
    patch();
    window.setInterval(patch, 20);
  });
  await dialog.getByRole('button', { name: 'Print', exact: true }).click();
  await expect(page.getByTitle('Statement PDF preview')).toBeVisible();
  if (test.info().project.name === 'chromium') {
    await expect.poll(() => page.evaluate(() => (window as unknown as { __statementPrinted?: boolean }).__statementPrinted === true)).toBe(true);
  }
  await page.getByRole('button', { name: 'Close preview' }).click();
  const share = page.waitForEvent('download');
  await dialog.getByRole('button', { name: 'WhatsApp', exact: true }).click();
  const shareDownload = await share;
  await shareDownload.saveAs(path.join(downloadsDir, `whatsapp-${shareDownload.suggestedFilename()}`));
  await dialog.getByRole('button', { name: 'Email', exact: true }).click();
  await dialog.getByRole('button', { name: 'Share', exact: true }).click();
  await page.screenshot({ path: path.join(shots, '14-share.png'), fullPage: true });

  gate.flagsOn = false;
  const refresh = page.getByRole('dialog').getByRole('button', { name: 'Refresh' });
  await refresh.evaluate((button) => {
    const toolbar = button.closest('[data-statement-toolbar="true"]');
    if (toolbar instanceof HTMLElement) {
      toolbar.scrollLeft += button.getBoundingClientRect().left - toolbar.getBoundingClientRect().left;
    }
    button.click();
  });
  await expect(page.getByRole('dialog')).toContainText('Legacy main loader retired');
  await page.screenshot({ path: path.join(shots, '15-error.png'), fullPage: true });
  gate.flagsOn = true;
  await page.getByRole('dialog').getByRole('button', { name: 'Retry' }).evaluate((button) => button.click());
  await expect(page.getByRole('dialog')).toContainText('NORTH-CUSTOMER-SALE');
  await page.getByRole('button', { name: 'Close statement' }).evaluate((button) => button.click());
  await expect(page.getByRole('dialog')).toBeHidden();

  await page.setViewportSize({ width: 390, height: 844 });
  await openStatement(page, CUSTOMER);
  const box = await page.getByRole('dialog').boundingBox();
  expect(box?.width).toBeGreaterThan(360);
  await page.screenshot({ path: path.join(shots, '16-mobile.png'), fullPage: true });

  const financial = page.getByTestId('financial-pages');
  await writeFile(path.join(evidence, 'financial-pages.json'), JSON.stringify({
    errors: await financial.locator('[data-page-error]').allTextContents(),
    statementLinks: await financial.locator('[data-statement-link]').count(),
  }, null, 2));
  await writeFile(path.join(evidence, 'network-counts.json'), JSON.stringify({
    reportRequestsBeforeOpen: reportBefore,
    reportRequestsAfterOpenAndClose: reportAfterClose,
    reportRequestsAfterBranchAndCompanyChanges: counts.report,
    partyLedgerRequests: counts.party,
    accountLedgerRequests: counts.account,
    workerLedgerRequests: counts.worker,
    measurement: 'fixture network inside Playwright. Not a production round trip.',
  }, null, 2));
});

const widths = [320, 375, 390, 430, 768, 1280];

test('the statement dialog fits phone, tablet, and desktop widths', async ({ page }) => {
  const results = [];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width >= 768 ? 900 : 700 });
    await openStatement(page, CUSTOMER);
    const dialog = page.locator('[data-statement-dialog="true"]');
    const box = await dialog.boundingBox();
    expect(box).toBeTruthy();
    expect(box!.width).toBeLessThanOrEqual(width + 1);
    expect(box!.x).toBeGreaterThanOrEqual(-1);
    const toolbar = page.locator('[data-statement-toolbar="true"]');
    await expect(toolbar.getByRole('button', { name: 'Excel' })).toBeVisible();
    const scroll = page.locator('[data-statement-table-scroll="true"]');
    await expect(scroll).toBeVisible();
    const overflow = await scroll.evaluate((node) => ({
      scroll: node.scrollWidth > node.clientWidth + 1,
      client: node.clientWidth,
      wide: node.scrollWidth,
    }));
    expect(overflow.client).toBeLessThanOrEqual(width);
    await page.keyboard.press('Tab');
    const focusInside = await page.evaluate(() => {
      const panel = document.querySelector('[data-statement-dialog="true"]');
      return Boolean(panel && panel.contains(document.activeElement));
    });
    expect(focusInside).toBe(true);
    results.push({ width, dialogWidth: box!.width, tableScrolls: overflow.scroll });
    await page.screenshot({ path: path.join(shots, `viewport-${width}.png`) });
    await page.getByRole('button', { name: 'Close statement' }).click();
    await expect(dialog).toHaveCount(0);
  }
  await page.getByPlaceholder('Search…').fill('Ayesha');
  await openStatement(page, CUSTOMER);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-statement-dialog="true"]')).toHaveCount(0);
  await expect(page.getByPlaceholder('Search…')).toHaveValue('Ayesha');
  await openStatement(page, CUSTOMER);
  await page.goBack();
  await expect(page.locator('[data-statement-dialog="true"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Ayesha North' })).toBeVisible();
  await writeFile(path.join(evidence, 'viewports.json'), JSON.stringify(results, null, 2));
});

test('financial reports open the account on the row', async ({ page }) => {
  const financial = page.getByTestId('financial-pages');
  await expect(financial.locator(`[data-statement-entity="${CASH}"]`).first()).toBeVisible();
  await expect(financial.locator(`[data-statement-entity="${GL}"]`).first()).toBeVisible();
  await expect(financial.getByText('ROZNAMCHA-CASH-IN')).toBeVisible();
  await expect(financial.getByText('DAYBOOK-SALE')).toBeVisible();
  const reportBefore = counts.report;
  const opened = [];
  for (const [report, entity, text] of [
    ['trial-balance', CASH, 'NORTH-CASH'],
    ['balance-sheet', CASH, 'NORTH-CASH'],
    ['profit-loss', GL, 'NORTH-GL'],
    ['day-book', GL, 'NORTH-GL'],
  ] as const) {
    gate.delayMs = report === 'trial-balance' ? 200 : 0;
    const root = financial.locator(`[data-report="${report}"]`);
    const link = root.locator(`[data-statement-entity="${entity}"]`).first();
    await expect(link).toBeVisible();
    const started = Date.now();
    await link.click();
    await expect(page.getByRole('dialog')).toContainText(text);
    await expect(page.getByRole('dialog')).toContainText(BRANCH_NORTH);
    const coldMs = Date.now() - started;
    await page.getByRole('button', { name: 'Close statement' }).click();
    const cachedStart = Date.now();
    await link.click();
    await expect(page.getByRole('dialog')).toContainText(text);
    opened.push({ report, entity, text, coldMs, cachedMs: Date.now() - cachedStart, branch: BRANCH_NORTH });
    await page.getByRole('button', { name: 'Close statement' }).click();
    expect(counts.report).toBe(reportBefore);
    if (report === 'trial-balance') expect(coldMs).toBeGreaterThanOrEqual(200);
  }
  gate.delayMs = 0;
  expect(counts.report).toBe(reportBefore);
  const roznamchaLinks = await financial.getByText('ROZNAMCHA-CASH-IN').locator('xpath=ancestor::tr').locator('[data-statement-link]').count();
  await writeFile(path.join(evidence, 'financial-pages.json'), JSON.stringify({
    errors: await financial.locator('[data-page-error]').allTextContents(),
    statementLinks: await financial.locator('[data-statement-link]').count(),
    opened,
    roznamchaStatementLinksOnCashRow: roznamchaLinks,
    roznamchaNote: 'get_unified_cash_bank_ledger returns account_code and account_name, not account_id, so that row has no statement link.',
    measurement: 'coldMs and cachedMs are local fixture timings, not production network time.',
  }, null, 2));
  await writeFile(path.join(evidence, 'performance.json'), JSON.stringify({
    source: 'Playwright fixture. Simulated latency is 0 except where the route is held.',
    notProduction: true,
    opened,
  }, null, 2));
});
