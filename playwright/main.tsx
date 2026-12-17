import React, { useState } from 'react';
import { GlobalFilterProvider } from '@/app/context/GlobalFilterContext';
import { TrialBalancePage } from '@/app/components/reports/TrialBalancePage';
import { BalanceSheetPage } from '@/app/components/reports/BalanceSheetPage';
import { ProfitLossPage } from '@/app/components/reports/ProfitLossPage';
import { RoznamchaReport } from '@/app/components/reports/RoznamchaReport';
import { DayBookReport } from '@/app/components/reports/DayBookReport';
import { createRoot } from 'react-dom/client';
import { SupabaseContext, harnessSupabaseValue } from '@/app/context/SupabaseContext';
import { NavigationProvider } from '@/app/context/NavigationContext';
import { AccountingProvider } from '@/app/context/AccountingContext';
import { LoadingProvider } from '@/app/context/LoadingContext';
import { TooltipProvider } from '@/app/components/ui/tooltip';
import { CustomersSuppliersReportPage } from '@/app/components/reports/CustomersSuppliersReportPage';
import { StatementQuickViewProvider } from '@/app/components/reports/statement-quick-view/StatementQuickViewProvider';
import { AccountsHierarchyList } from '@/app/components/accounting/AccountsHierarchyList';
import { ChartOfAccountsPartyDropdown } from '@/app/components/accounting/ChartOfAccountsPartyDropdown';
import type { AccountsHierarchyRowModel } from '@/app/components/accounting/useAccountsHierarchyModel';
import '../src/styles/index.css';
import {
  BANK,
  BRANCH_NORTH,
  BRANCH_SOUTH,
  CASH,
  COMPANY_A,
  COMPANY_B,
  CUSTOMER,
  DATE_FROM,
  DATE_TO,
  GL,
  SUPPLIER,
  WALLET,
  WORKER,
} from './fixtures';

function accountRow(id: string, name: string, type: string, code: string): AccountsHierarchyRowModel {
  return {
    account: { id, name, type, code, accountType: type } as AccountsHierarchyRowModel['account'],
    depth: 0,
    hasChildRows: false,
    hasDescendantsInFullChart: false,
    isCollapsed: false,
    displayBalance: 10,
    entryCount: 1,
    trendPct: null,
    onToggleCollapse: () => {},
    coaPrimaryLabel: name,
    coaPartyRoleLabel: null,
    coaDetailLine: code,
  };
}

class PageBoundary extends React.Component<{ name: string; children: React.ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: Error) {
    return { error: error.message };
  }
  render() {
    if (this.state.error) return <p data-page-error={this.props.name}>{this.props.name}: {this.state.error}</p>;
    return this.props.children;
  }
}

function Harness() {
  const [companyId, setCompanyId] = useState(COMPANY_A);
  const [branchId, setBranchId] = useState(BRANCH_NORTH);
  return (
    <SupabaseContext.Provider value={harnessSupabaseValue(companyId, branchId)}>
      <TooltipProvider>
        <NavigationProvider>
          <LoadingProvider>
          <AccountingProvider>
          <GlobalFilterProvider>
          <StatementQuickViewProvider>
            <main data-testid="parent-report" className="p-4 space-y-6">
              <label>
                Company
                <select data-testid="company" value={companyId} onChange={(event) => setCompanyId(event.target.value)}>
                  <option value={COMPANY_A}>Company A</option>
                  <option value={COMPANY_B}>Company B</option>
                </select>
              </label>
              <label>
                Branch
                <select data-testid="branch" value={branchId} onChange={(event) => setBranchId(event.target.value)}>
                  <option value={BRANCH_NORTH}>North</option>
                  <option value={BRANCH_SOUTH}>South</option>
                </select>
              </label>
              <CustomersSuppliersReportPage startDate={DATE_FROM} endDate={DATE_TO} branchId={branchId} />
              <section data-testid="account-lists">
                <AccountsHierarchyList
                  rows={[
                    accountRow(CASH, 'Cash In Hand', 'cash', '1000'),
                    accountRow(BANK, 'HBL', 'bank', '1010'),
                    accountRow(WALLET, 'JazzCash', 'mobile_wallet', '1020'),
                    accountRow(GL, 'Sales', 'revenue', '4000'),
                  ]}
                  accountsViewMode="operational"
                  formatCurrency={(value) => String(value)}
                  renderRowMenu={() => null}
                />
              </section>
              <section data-testid="party-lists">
                <ChartOfAccountsPartyDropdown
                  formatCurrency={(value) => String(value)}
                  onCollapse={() => {}}
                  scopeLabel="Receivables, payables, and workers"
                  partyRows={[
                    { contactId: CUSTOMER, name: 'Ayesha Receivable', contactCode: 'C-1', subledgerAccountCode: '1100', glAmount: 100, kind: 'ar' },
                    { contactId: SUPPLIER, name: 'Hamid Payable', contactCode: 'S-1', subledgerAccountCode: '2000', glAmount: 80, kind: 'ap' },
                    { contactId: WORKER, name: 'Rashid Worker', contactCode: 'W-1', subledgerAccountCode: '2010', glAmount: 40, kind: 'worker_net' },
                  ]}
                />
              </section>
              <section data-testid="financial-pages">
                <div data-report="trial-balance"><PageBoundary name="Trial balance"><TrialBalancePage startDate={DATE_FROM} endDate={DATE_TO} branchId={branchId} /></PageBoundary></div>
                <div data-report="balance-sheet"><PageBoundary name="Balance sheet"><BalanceSheetPage asOfDate={DATE_TO} branchId={branchId} /></PageBoundary></div>
                <div data-report="profit-loss"><PageBoundary name="Profit and loss"><ProfitLossPage startDate={DATE_FROM} endDate={DATE_TO} branchId={branchId} /></PageBoundary></div>
                <div data-report="roznamcha"><PageBoundary name="Roznamcha"><RoznamchaReport globalStartDate={DATE_FROM} globalEndDate={DATE_TO} /></PageBoundary></div>
                <div data-report="day-book"><PageBoundary name="Day book"><DayBookReport globalStartDate={DATE_FROM} globalEndDate={DATE_TO} /></PageBoundary></div>
              </section>
            </main>
          </StatementQuickViewProvider>
          </GlobalFilterProvider>
          </AccountingProvider>
          </LoadingProvider>
        </NavigationProvider>
      </TooltipProvider>
    </SupabaseContext.Provider>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
