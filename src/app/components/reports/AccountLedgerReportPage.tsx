import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { Loader2, FileText, FileSpreadsheet, Filter, RotateCcw, Eye, Pencil } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useFormatCurrency } from '@/app/hooks/useFormatCurrency';
import { useFormatDate } from '@/app/hooks/useFormatDate';
import { accountingService, AccountLedgerEntry } from '@/app/services/accountingService';
import { accountService } from '@/app/services/accountService';
import { exportToPDF, exportToExcel, ExportData } from '@/app/utils/exportUtils';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import { supabase } from '@/lib/supabase';
import { DateTimeDisplay } from '@/app/components/ui/DateTimeDisplay';
import { contactService } from '@/app/services/contactService';
import { studioService } from '@/app/services/studioService';
import { StatementScopeBanner } from '@/app/components/reports/StatementScopeBanner';
import { ReportBasisBanner } from '@/app/components/accounting/ReportBasisBanner';
import {
  accountingStatementExportSlug,
  accountingStatementModeLabel,
  type AccountingStatementMode,
} from '@/app/lib/accounting/statementEngineTypes';
import { isPartySubledgerLeaf, nearestPartyControlAncestorId } from '@/app/lib/partyControlAccounts';
import { filterPreferCanonicalPartySubledgerAccounts } from '@/app/lib/preferCanonicalPartySubledgerAccounts';
import { CONTACT_BALANCES_REFRESH_EVENT } from '@/app/lib/contactBalancesRefresh';
import { subscribeAccountingReportReload } from '@/app/hooks/useAccountingReportReload';
import {
  journalEntryPresentationFromHeader,
  presentationLabel,
  type JournalLinePresentationKind,
} from '@/app/lib/journalLinePresentation';
import { Switch } from '@/app/components/ui/switch';
import { Label } from '@/app/components/ui/label';
import { SearchableSelect } from '@/app/components/ui/searchable-select';
import { cn } from '@/app/components/ui/utils';
import { isDebugErpEnabled } from '@/app/lib/debugErp';
import {
  deriveFromToForLedgerLine,
  netEconomicMeaning,
  editTargetTypeLabel,
} from '@/app/lib/accountFlowPresentation';
import { ledgerTransactionOpenEventDetail } from '@/app/lib/ledgerTransactionOpenRef';
import {
  collectRepairedControl1100SourceLineIds,
  isGlCorrectionReferenceType,
  partyEffectiveRowAuditLabel,
  partyStatementGlCorrectionAuditLabel,
  shouldHideRepairedControl1100Row,
  shouldIncludePartyEffectiveRow,
} from '@/app/lib/reportVisibilityContract';
import { resolveGlCorrectionDisplayRef } from '@/app/lib/glCorrectionDisplayRef';
import { canAccessAccountStatementUnifiedPreview } from '@/app/lib/accountStatementUnifiedPreviewAccess';
import { resolveAccountStatementPreviewTarget } from '@/app/lib/accountStatementUnifiedPreviewTarget';
import {
  compareAccountStatementUnifiedPreview,
  defaultUnifiedBasisForAccountStatement,
  type AccountStatementUnifiedPreviewDiff,
} from '@/app/lib/accountStatementUnifiedPreviewDiff';
import { loadAccountStatementUnifiedPreview } from '@/app/services/accountStatementUnifiedPreviewService';
import { useUnifiedLedgerEngineState } from '@/app/hooks/useUnifiedLedgerEngineState';
import { UNIFIED_LEDGER_SCREEN_IDS } from '@/app/lib/unifiedLedgerScreenFlags';
import type { UnifiedLedgerBasis } from '@/app/lib/unifiedLedgerBasisFilter';
import {
  MR_JALIL_CONTACT_ID,
  MR_JALIL_CONTACT_NAME,
} from '@/app/lib/unifiedLedgerGoldenFixtures';
import { AccountStatementUnifiedPreviewPanel } from '@/app/components/reports/AccountStatementUnifiedPreviewPanel';
import {
  loadPartyAttributedGlLedger,
  type PartyAttributedGlResult,
} from '@/app/services/partyAttributedGlLedgerService';
import {
  loadSupplierBusinessHistory,
  type SupplierBusinessHistoryResult,
  type SupplierStatementViewMode,
} from '@/app/lib/supplierBusinessGl';
import {
  resolveAccountStatementPreviewCompareSource,
  buildAccountStatementPreviewCompareRows,
} from '@/app/lib/resolveAccountStatementPreviewCompareSource';
import { loadAccountStatementLegacyShadowPreview } from '@/app/services/accountStatementLegacyShadowPreviewService';
import { loadAccountStatementUnifiedMain } from '@/app/services/accountStatementUnifiedMainService';
import { assertUnifiedMainLoaderSource } from '@/app/lib/r8R2LegacyMainRetired';
import {
  alignLedgerRunningBalances,
  buildReversalTwinMatcher,
  filterAuditRowsForReversals,
  isPaymentLikeLedgerRow,
  isReversalLedgerRow,
  shouldPreserveRpcRunningBalancesForAudit,
} from '@/app/lib/accountLedgerPresentation';

/** AR / AP running balance sign: highlight “inverted” party positions so refunds / prepaids are obvious. */
const PARTY_BAL_EPS = 0.005;

/** Statements ignore header/session branch; every row shows its branch in the Branch column. */
const STATEMENT_ALL_BRANCHES_SCOPE = undefined;

const STATEMENT_BRANCH_SCOPE_LABEL =
  'All branches (per-row Branch column; header branch filter does not apply)';

type PartyBalanceAttention = 'none' | 'customer_ar_credit' | 'supplier_ap_credit';

function partyBalanceAttention(mode: AccountingStatementMode, balance: number): PartyBalanceAttention {
  const b = Number(balance);
  if (!Number.isFinite(b)) return 'none';
  if (mode === 'customer' && b < -PARTY_BAL_EPS) return 'customer_ar_credit';
  if (mode === 'supplier' && b < -PARTY_BAL_EPS) return 'supplier_ap_credit';
  return 'none';
}

function partyBalanceAttentionTitle(kind: PartyBalanceAttention): string | undefined {
  if (kind === 'customer_ar_credit') {
    return 'Credit (negative) receivable: you may owe the customer — refund due, advance, or unapplied credit. Review receipts and AR.';
  }
  if (kind === 'supplier_ap_credit') {
    return 'Negative payables: prepaid supplier, supplier credit, or net recoverable — review whether collection or offset applies.';
  }
  return undefined;
}

function formatLiquidityAccountLabel(a: { name?: string | null; code?: string | null }): string {
  const name = String(a.name || '').trim();
  const code = String(a.code || '').trim();
  if (!name) return '';
  return code ? `${name} (${code})` : name;
}

/** Party column: contact join + statement-scope fallback when payment.contact_id was missing historically. */
function resolveStatementPartyDisplay(params: {
  entry: AccountLedgerEntry;
  partyByKey: Record<string, { name: string; contactId: string }>;
  statementType: AccountingStatementMode;
  selectedContactId: string;
  selectedWorkerId: string;
  selectedPartyName: string;
  workers: { id: string; name: string }[];
}): string {
  const pid = params.entry.payment_id;
  if (!pid) return '';
  const mapped = params.partyByKey[pid]?.name?.trim();
  if (mapped) return mapped;
  const st = params.statementType;
  if ((st === 'customer' || st === 'supplier' || st === 'account_contact') && params.selectedContactId) {
    return params.selectedPartyName.trim();
  }
  if (st === 'worker' && params.selectedWorkerId) {
    return params.workers.find((w) => w.id === params.selectedWorkerId)?.name?.trim() || '';
  }
  return '';
}

type SettlementColumnOpts = {
  /** Selected statement account (GL / cash_bank / account_contact). */
  viewedAccountId?: string;
  /** payments.id → payments.payment_account_id */
  paymentLiquidityAccountIdByPaymentId?: Record<string, string>;
};

/**
 * Supplier/AP: liquidity from payment; cash/bank book: if this row IS the payment liquidity book, show **offset** (AP/party),
 * not a duplicate of CASH G140 / Mobile Wallet.
 */
function settlementAccountForRow(
  e: AccountLedgerEntry,
  settlementByPaymentId: Record<string, string>,
  opts?: SettlementColumnOpts
): { primary: string; glLineNote?: string } {
  const line = String(e.account_name || '').trim();
  const counter = String(e.counter_account || '').trim();
  const pid = e.payment_id;
  const liqId = pid && opts?.paymentLiquidityAccountIdByPaymentId?.[pid];
  const viewed = opts?.viewedAccountId;

  if (pid && viewed && liqId && liqId === viewed) {
    const s = settlementByPaymentId[pid];
    if (counter) {
      return {
        primary: counter,
        glLineNote: s ? `This book: ${s}` : line ? `GL line: ${line}` : undefined,
      };
    }
    if (s) return { primary: s, glLineNote: line && line !== s ? line : undefined };
    return { primary: line || '—' };
  }

  if (pid) {
    const s = settlementByPaymentId[pid];
    if (s) {
      return line && line !== s ? { primary: s, glLineNote: line } : { primary: s };
    }
  }
  if (counter) return { primary: counter };
  return { primary: line || '—' };
}

function settlementAccountExportString(
  e: AccountLedgerEntry,
  settlementByPaymentId: Record<string, string>,
  opts?: SettlementColumnOpts
): string {
  const sd = settlementAccountForRow(e, settlementByPaymentId, opts);
  return sd.glLineNote ? `${sd.primary} · ${sd.glLineNote}` : sd.primary;
}

/** PF-14 rows (JE-0039…) vs primary cash JE (JE-0032) — same payment, different entry_no. */
function referenceExportWithCashVoucher(
  e: AccountLedgerEntry,
  primaryCashJeByPaymentId: Record<string, string>
): string {
  const cur = String(e.reference_number || '').trim();
  const cashJe = e.payment_id ? primaryCashJeByPaymentId[e.payment_id] : '';
  if (cashJe && cashJe !== cur) return `${cur} (cash/bank ${cashJe})`;
  return cur;
}

type StatementType = AccountingStatementMode;

type ContactType = 'customer' | 'supplier';
type FiltersState = {
  statementType: StatementType;
  selectedCategory: string;
  selectedAccountId: string;
  selectedContactType: ContactType | 'all';
  selectedContactId: string;
  selectedWorkerId: string;
  sourceModuleFilter: string;
  transactionTypeFilter: string;
  searchTerm: string;
  polarity: 'all' | 'debit' | 'credit';
  includeReversals: boolean;
  includeManualEntries: boolean;
  includeAdjustments: boolean;
};

type PresentedLedgerRow = AccountLedgerEntry & {
  displayDebit: number;
  displayCredit: number;
  displayRunningBalance: number;
  displayStatus: string;
  presentationKind: JournalLinePresentationKind;
};

function presentationForLedgerEntry(e: AccountLedgerEntry): JournalLinePresentationKind {
  if (e.ledger_kind === 'reversal' || normalizeLower(e.document_type).includes('reversal')) return 'reversal';
  return journalEntryPresentationFromHeader(
    e.je_reference_type ?? e.document_type ?? null,
    e.je_action_fingerprint ?? null
  );
}

const ACCOUNT_CATEGORY_ORDER = [
  'Assets',
  'Liabilities',
  'Equity',
  'Revenue',
  'Expenses',
  'Inventory',
  'Cash / Bank / Wallet',
  'Customer / Receivables',
  'Supplier / Payables',
  'Worker / Payroll',
  'Rental',
  'Courier / Shipping',
  'Other',
] as const;

function normalizeLower(x: unknown): string {
  return String(x || '').toLowerCase().trim();
}

function classifyAccountCategory(a: { code?: string; name?: string; type?: string }): (typeof ACCOUNT_CATEGORY_ORDER)[number] {
  const code = String(a.code || '').trim();
  const type = normalizeLower(a.type);
  const name = normalizeLower(a.name);

  if (
    type.includes('cash') ||
    type.includes('bank') ||
    type.includes('wallet') ||
    name.includes('cash') ||
    name.includes('bank') ||
    name.includes('wallet')
  ) return 'Cash / Bank / Wallet';

  if (code === '1100' || name.includes('receivable') || name.includes('customer subledger')) return 'Customer / Receivables';
  if (code === '2000' || name.includes('payable') || name.includes('supplier subledger')) return 'Supplier / Payables';
  if (code.startsWith('12') || name.includes('inventory') || type.includes('inventory')) return 'Inventory';
  if (code.startsWith('20') && (name.includes('worker') || name.includes('payroll'))) return 'Worker / Payroll';
  if (name.includes('rental')) return 'Rental';
  if (name.includes('courier') || name.includes('shipping')) return 'Courier / Shipping';
  if (type.includes('asset') || code.startsWith('1')) return 'Assets';
  if (type.includes('liability') || code.startsWith('2')) return 'Liabilities';
  if (type.includes('equity') || code.startsWith('3')) return 'Equity';
  if (type.includes('revenue') || type.includes('income') || code.startsWith('4')) return 'Revenue';
  if (type.includes('expense') || type.includes('cost') || code.startsWith('5') || code.startsWith('6')) return 'Expenses';
  return 'Other';
}

function isAdjustmentRow(e: AccountLedgerEntry): boolean {
  const d = normalizeLower(e.description);
  const t = normalizeLower(e.document_type);
  return d.includes('adjust') || t.includes('adjust');
}

function isPartyRowHiddenInNormalEffective(e: AccountLedgerEntry): boolean {
  return !shouldIncludePartyEffectiveRow({
    jeReferenceType: e.je_reference_type,
    jeActionFingerprint: e.je_action_fingerprint,
    linkedSaleStatus: e.linked_sale_status,
    paymentVoidedAt: e.payment_voided_at,
  });
}

function isReversalRow(e: AccountLedgerEntry): boolean {
  return isReversalLedgerRow(e);
}

function isPaymentLikeRow(e: AccountLedgerEntry): boolean {
  return isPaymentLikeLedgerRow(e);
}

function isManualRow(e: AccountLedgerEntry): boolean {
  const d = normalizeLower(e.description);
  return d.includes('manual') || normalizeLower(e.source_module) === 'accounting';
}

/** Same row set as summary cards — opening rows are immune to filters so balances stay aligned. */
function isStatementOpeningRow(e: AccountLedgerEntry): boolean {
  const d = normalizeLower(e.description);
  const t = normalizeLower(e.document_type || '');
  return d.includes('opening balance') || t.includes('opening balance');
}

function extractDocumentRefToken(e: AccountLedgerEntry): string {
  const fromDesc = String(e.description || '').match(/\b(PUR|SAL|INV|RNT|REN|PO|SO)-\d+\b/i)?.[0];
  if (fromDesc) return fromDesc.toUpperCase();
  const fromRef = String(e.reference_number || '').match(/\b(PUR|SAL|INV|RNT|REN|PO|SO)-\d+\b/i)?.[0];
  if (fromRef) return fromRef.toUpperCase();
  return '';
}

function adjustmentSubtypeLabel(e: AccountLedgerEntry): string {
  const d = normalizeLower(e.description);
  if (d.includes('cargo')) return 'Cargo Expense';
  if (d.includes('loading')) return 'Loading Expense';
  if (d.includes('stitch')) return 'Stitching Expense';
  if (d.includes('discount')) return 'Discount';
  if (d.includes('rate')) return 'Rate Correction';
  if (d.includes('quantity') || d.includes('qty')) return 'Quantity Adjustment';
  if (d.includes('value')) return 'Value Adjustment';
  if (d.includes('round')) return 'Rounding Adjustment';
  if (d.includes('expense')) return 'Extra Expense';
  return 'Adjustment';
}

function compactEffectiveDescription(base: string, parts: string[]): string {
  const compact = [...new Set(parts)].join(' + ');
  if (!compact) return `${base} — final adjusted value`;
  return `${base} (includes ${compact})`;
}

function effectiveGroupKey(e: AccountLedgerEntry): string {
  const token = extractDocumentRefToken(e);
  if (token) return `${normalizeLower(e.source_module)}::doc:${token}`;
  const ref = String(e.reference_number || '').trim();
  if (ref && !isPaymentLikeRow(e)) return `${normalizeLower(e.source_module)}::ref:${ref}`;
  return '';
}

function sortDayMs(e: AccountLedgerEntry): number {
  const d = (e.date || '').toString().slice(0, 10);
  const t = Date.parse(d);
  return Number.isNaN(t) ? 0 : t;
}

function sortTimeMs(e: AccountLedgerEntry): number {
  if (e.created_at) {
    const t = Date.parse(e.created_at);
    if (!Number.isNaN(t)) return t;
  }
  return sortDayMs(e);
}

export const AccountLedgerReportPage: React.FC<{
  startDate: string;
  endDate: string;
  branchId?: string | null;
  /** Human-readable branch line for the scope banner (e.g. “All branches” or a name). */
  branchScopeLabel?: string;
  /** Pre-select this account when opened from Chart of Accounts ⋮ → Statement. */
  initialAccountId?: string | null;
}> = ({ startDate, endDate, branchId, branchScopeLabel, initialAccountId }) => {
  const { companyId, userRole } = useSupabase();
  const dataset = useDatasetSeal({
    companyId,
    branchId: branchId ?? null,
    allBranches: !branchId || branchId === 'all',
  });
  const { formatCurrency } = useFormatCurrency();
  const { formatTime } = useFormatDate();
  const [accounts, setAccounts] = useState<
    { id: string; name: string; code?: string; type?: string; linked_contact_id?: string | null; parent_id?: string | null }[]
  >([]);
  const [contacts, setContacts] = useState<{ id: string; name: string; contact_type?: string; code?: string }[]>([]);
  const partySubledgerEnsureAttemptedRef = useRef<Set<string>>(new Set());
  const [statementType, setStatementType] = useState<StatementType>('gl');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [selectedContactType, setSelectedContactType] = useState<ContactType | 'all'>('all');
  const [selectedContactId, setSelectedContactId] = useState<string>('');
  const [selectedWorkerId, setSelectedWorkerId] = useState<string>('');
  const [workers, setWorkers] = useState<{ id: string; name: string; is_active?: boolean }[]>([]);
  const [sourceModuleFilter, setSourceModuleFilter] = useState<string>('all');
  const [transactionTypeFilter, setTransactionTypeFilter] = useState<string>('all');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [polarity, setPolarity] = useState<'all' | 'debit' | 'credit'>('all');
  const [includeReversals, setIncludeReversals] = useState(false);
  const [includeManualEntries, setIncludeManualEntries] = useState(true);
  const [includeAdjustments, setIncludeAdjustments] = useState(true);
  const [applied, setApplied] = useState<FiltersState>({
    statementType: 'gl',
    selectedCategory: 'all',
    selectedAccountId: '',
    selectedContactType: 'all',
    selectedContactId: '',
    selectedWorkerId: '',
    sourceModuleFilter: 'all',
    transactionTypeFilter: 'all',
    searchTerm: '',
    polarity: 'all',
    includeReversals: false,
    includeManualEntries: true,
    includeAdjustments: true,
  });
  const [entries, setEntries] = useState<AccountLedgerEntry[]>([]);
  const [attributedGl, setAttributedGl] = useState<PartyAttributedGlResult | null>(null);
  const [showAttributedOutsideOfficial, setShowAttributedOutsideOfficial] = useState(false);
  /** Supplier statement: Business History (default) vs Official AP. */
  const [supplierViewMode, setSupplierViewMode] = useState<SupplierStatementViewMode>('business_history');
  const [supplierBusinessHistory, setSupplierBusinessHistory] = useState<SupplierBusinessHistoryResult | null>(null);
  const [partyByKey, setPartyByKey] = useState<Record<string, { name: string; contactId: string }>>({});
  /** payment_id → label from payments.payment_account_id (cash / bank / wallet). */
  const [paymentSettlementById, setPaymentSettlementById] = useState<Record<string, string>>({});
  /** payments.payment_account_id UUID per payment — detect “viewing this liquidity book” vs offset. */
  const [paymentLiquidityAccountIdByPaymentId, setPaymentLiquidityAccountIdByPaymentId] = useState<Record<string, string>>(
    {}
  );
  /** payment_id → oldest non–payment_adjustment JE entry_no (e.g. JE-0032 / Cash G140 voucher). */
  const [primaryCashVoucherByPaymentId, setPrimaryCashVoucherByPaymentId] = useState<Record<string, string>>({});
  const [glCorrectionDisplayByJeId, setGlCorrectionDisplayByJeId] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(false);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [statementLoadedOnce, setStatementLoadedOnce] = useState(false);
  const [journalRefreshTick, setJournalRefreshTick] = useState(0);
  const statementLoadFilterKeyRef = useRef('');
  const journalRefreshTickRef = useRef(0);
  const statementLoadedOnceRef = useRef(false);
  const showUnifiedPreviewTools = canAccessAccountStatementUnifiedPreview(userRole);
  const [unifiedPreviewEnabled, setUnifiedPreviewEnabled] = useState(false);
  const [previewBasis, setPreviewBasis] = useState<UnifiedLedgerBasis>('effective_party');
  const [previewResult, setPreviewResult] = useState<Awaited<ReturnType<typeof loadAccountStatementUnifiedPreview>> | null>(null);
  const [previewDiff, setPreviewDiff] = useState<AccountStatementUnifiedPreviewDiff | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [mainLoaderSource, setMainLoaderSource] = useState<'legacy' | 'unified'>('legacy');
  /** Fail-loud load failures (R8-R2 flags, missing selection, RPC) — not the period-empty copy. */
  const [loadError, setLoadError] = useState<string | null>(null);
  /** Pure GL (non-party): summary cards use engine official totals so Closing matches Trial Balance as-of End. */
  const [officialGlSummary, setOfficialGlSummary] = useState<{
    openingBalance: number;
    totalDebit: number;
    totalCredit: number;
    closingBalance: number;
    txCount: number;
  } | null>(null);

  const previewCompareSource = useMemo(
    () => resolveAccountStatementPreviewCompareSource(mainLoaderSource),
    [mainLoaderSource],
  );

  const { state: engineState } = useUnifiedLedgerEngineState(companyId, {
    screenId: UNIFIED_LEDGER_SCREEN_IDS.ACCOUNT_STATEMENT,
    screenPreview: unifiedPreviewEnabled,
  });

  useEffect(() => {
    const bump = () => setJournalRefreshTick((n) => n + 1);
    window.addEventListener(CONTACT_BALANCES_REFRESH_EVENT, bump);
    const unsub = subscribeAccountingReportReload(bump, {
      companyId,
      branchId: branchId ?? null,
    });
    return () => {
      window.removeEventListener(CONTACT_BALANCES_REFRESH_EVENT, bump);
      unsub();
    };
  }, [companyId, branchId]);

  const isPartyStatement = applied.statementType === 'supplier' || applied.statementType === 'customer';
  const viewMode: 'effective' | 'audit' = (!applied.includeAdjustments && !applied.includeReversals) ? 'effective' : 'audit';
  /** When false, PF-14 transfer / amount-delta rows are visually de-emphasized (same idea as Day Book). */
  const [statementPresentationAudit, setStatementPresentationAudit] = useState(true);

  useEffect(() => {
    if (!companyId) return;
    setLoadingAccounts(true);
    accountService
      .getAllAccounts(companyId, branchId)
      .then((list: any[]) => {
        const active = (list || []).filter((a) => a.is_active !== false);
        setAccounts(
          active.map((a: any) => ({
            id: a.id,
            name: a.name,
            code: a.code,
            type: a.type,
            linked_contact_id: a.linked_contact_id ?? null,
            parent_id: a.parent_id ?? null,
          }))
        );
        if (active.length === 0) return;

        const pre = initialAccountId?.trim();
        const preValid = pre && active.some((a) => a.id === pre) ? pre : null;

        setApplied((prev) => {
          const isParty =
            prev.statementType === 'customer' ||
            prev.statementType === 'supplier' ||
            prev.statementType === 'worker';

          let nextId = prev.selectedAccountId;
          if (preValid) {
            nextId = preValid;
          } else if (prev.selectedAccountId && active.some((a) => a.id === prev.selectedAccountId)) {
            nextId = prev.selectedAccountId;
          } else if (isParty) {
            nextId = '';
          } else {
            nextId = active[0].id;
          }

          setSelectedAccountId(nextId);
          if (nextId === prev.selectedAccountId) return prev;
          return { ...prev, selectedAccountId: nextId };
        });
      })
      .finally(() => setLoadingAccounts(false));
    // journalRefreshTick intentionally omitted — entries reload separately; keep party/account selection stable.
  }, [companyId, branchId, initialAccountId]);

  useEffect(() => {
    const pre = initialAccountId?.trim();
    if (!pre || !accounts.some((a) => a.id === pre)) return;
    setStatementType('gl');
    setSelectedAccountId(pre);
    setApplied((prev) => ({
      ...prev,
      statementType: 'gl',
      selectedAccountId: pre,
    }));
  }, [initialAccountId, accounts]);

  useEffect(() => {
    if (!companyId) return;
    contactService
      .getAllContacts(companyId)
      .then((rows) => {
        const normalized = (rows || [])
          .filter((c: any) => c?.name && c?.id)
          .map((c: any) => ({
            id: c.id,
            name: c.name,
            // Contacts schema uses `type` as canonical column.
            contact_type: c.contact_type || c.type || '',
            code: c.code || '',
          }));
        setContacts(normalized);
      })
      .catch(() => setContacts([]));
  }, [companyId]);

  /** Mobile-created contacts may lack AR/AP subledger rows until ensured — refresh accounts when fixed. */
  useEffect(() => {
    if (!companyId || contacts.length === 0) return;
    const linkedContactIds = new Set(
      accounts.map((a) => (a.linked_contact_id ? String(a.linked_contact_id) : '')).filter(Boolean)
    );
    const pending = contacts.filter((c) => {
      if (partySubledgerEnsureAttemptedRef.current.has(c.id)) return false;
      const t = normalizeLower(c.contact_type);
      const needsAr = t.includes('customer') || t.includes('both');
      const needsAp = t.includes('supplier') || t.includes('both');
      if (!needsAr && !needsAp) return false;
      return !linkedContactIds.has(c.id);
    });
    if (pending.length === 0) return;
    let cancelled = false;
    (async () => {
      for (const c of pending.slice(0, 40)) {
        if (cancelled) return;
        partySubledgerEnsureAttemptedRef.current.add(c.id);
        await supabase.rpc('ensure_party_subledgers_for_contact', { p_contact_id: c.id });
      }
      if (!cancelled) setJournalRefreshTick((n) => n + 1);
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, contacts, accounts]);

  useEffect(() => {
    if (!companyId) {
      setWorkers([]);
      return;
    }
    studioService
      .getAllWorkers(companyId)
      .then((list) => {
        setWorkers(
          (list || []).map((w) => ({
            id: w.id,
            name: w.name || w.id,
            is_active: w.is_active,
          }))
        );
      })
      .catch(() => setWorkers([]));
  }, [companyId]);

  useEffect(() => {
    if (statementType !== 'worker') {
      setSelectedWorkerId('');
    }
  }, [statementType]);

  useEffect(() => {
    if (statementType !== 'worker' || !workers.length) return;
    if (selectedWorkerId) return;
    const first = workers.find((w) => w.is_active !== false)?.id || workers[0].id;
    if (first) setSelectedWorkerId(first);
  }, [statementType, workers, selectedWorkerId]);

  useEffect(() => {
    const ticket = dataset.beginFetch();
    if (!companyId) {
      setEntries([]);
      setLoadError(null);
      return;
    }
    const filterKey = [
      companyId,
      JSON.stringify(applied),
      startDate,
      endDate,
      viewMode,
      accounts.length,
    ].join('|');
    const filterChanged = statementLoadFilterKeyRef.current !== filterKey;
    const tickChanged = journalRefreshTickRef.current !== journalRefreshTick;
    statementLoadFilterKeyRef.current = filterKey;
    journalRefreshTickRef.current = journalRefreshTick;
    const silent = Boolean(statementLoadedOnceRef.current && !filterChanged && tickChanged);

    if (!silent) setLoading(true);
    setLoadError(null);
    (async () => {
      try {
        const { resolveAccountStatementMainLoaderSource, effectiveAccountStatementMainLoaderSource } =
          await import('@/app/lib/resolveAccountStatementMainLoaderSource');
        const resolved = await resolveAccountStatementMainLoaderSource(companyId);
        const mainSource = effectiveAccountStatementMainLoaderSource(resolved);
        setMainLoaderSource(mainSource);
        assertUnifiedMainLoaderSource(mainSource);

        let loaded: AccountLedgerEntry[] = [];
        let nextOfficialGl: typeof officialGlSummary = null;
        const target = resolveAccountStatementPreviewTarget({
          statementType: applied.statementType,
          selectedContactId: applied.selectedContactId,
          selectedWorkerId: applied.selectedWorkerId,
          selectedAccountId: applied.selectedAccountId,
          accounts,
        });
        if (target.kind === 'none') {
          setEntries([]);
          setOfficialGlSummary(null);
          setLoadError(target.reason || 'Select an account or contact to load this statement.');
          return;
        }
        const basis = defaultUnifiedBasisForAccountStatement(target, viewMode);
        const unified = await loadAccountStatementUnifiedMain({
          companyId,
          target,
          startDate,
          endDate,
          basis,
        });
        loaded = unified.rows;
        if (target.kind === 'account') {
          const body = (loaded || []).filter((e) => !isStatementOpeningRow(e));
          nextOfficialGl = {
            openingBalance: Number(unified.meta.periodOpeningBalance || 0),
            totalDebit: body.reduce((s, e) => s + Number(e.debit || 0), 0),
            totalCredit: body.reduce((s, e) => s + Number(e.credit || 0), 0),
            closingBalance: Number(unified.closingBalance || 0),
            txCount: body.length,
          };
        }

        setOfficialGlSummary(nextOfficialGl);
        setEntries(loaded || []);
        if (ticket.isCurrent()) ticket.commit();

        const partyForAttr =
          applied.statementType === 'supplier' && applied.selectedContactId
            ? applied.selectedContactId
            : applied.statementType === 'worker' && applied.selectedWorkerId
              ? applied.selectedWorkerId
              : null;
        if (partyForAttr) {
          try {
            const attr = await loadPartyAttributedGlLedger({
              companyId,
              contactId: partyForAttr,
              branchId: branchId === 'all' ? null : branchId || null,
              startDate,
              endDate,
            });
            setAttributedGl(attr);
          } catch (attrErr) {
            if (import.meta.env?.DEV) console.warn('[AccountLedgerReportPage] attributed GL', attrErr);
            setAttributedGl(null);
          }
        } else {
          setAttributedGl(null);
        }

        // Supplier Business History: Business History with opening-balance safety (omit startDate on attributed read).
        if (
          applied.statementType === 'supplier' &&
          Boolean(applied.selectedContactId)
        ) {
          try {
            const bh = await loadSupplierBusinessHistory({
              companyId,
              contactId: applied.selectedContactId,
              branchId: branchId === 'all' ? null : branchId || null,
              startDate,
              endDate,
            });
            setSupplierBusinessHistory(bh);
          } catch (bhErr) {
            if (import.meta.env?.DEV) console.warn('[AccountLedgerReportPage] supplier business history', bhErr);
            setSupplierBusinessHistory(null);
          }
        } else {
          setSupplierBusinessHistory(null);
        }

        setLoadError(null);
        if (isDebugErpEnabled()) {
          console.log('[STATEMENT_FILTER_TRACE] fetch', {
            mainLoaderSource: mainSource,
            statementType: applied.statementType,
            contactType: applied.selectedContactType,
            selectedContactId: applied.selectedContactId,
            selectedWorkerId: applied.selectedWorkerId,
            selectedAccountId: applied.selectedAccountId,
            sourceModuleFilter: applied.sourceModuleFilter,
            transactionTypeFilter: applied.transactionTypeFilter,
            polarity: applied.polarity,
            includeReversals: applied.includeReversals,
            includeManualEntries: applied.includeManualEntries,
            includeAdjustments: applied.includeAdjustments,
            rowsReturned: (loaded || []).length,
            loaderFlagEnabled: resolved.loaderFlagEnabled,
            companyEngineEnabled: resolved.companyEngineEnabled,
            screenFlagEnabled: resolved.screenFlagEnabled,
          });
        }
      } catch (err: unknown) {
        console.error('[AccountLedgerReportPage] load failed', err);
        setEntries([]);
        setOfficialGlSummary(null);
        const msg = err instanceof Error ? err.message : String(err || '');
        if (msg.includes('Legacy main loader retired') || msg.includes('R8-R2')) {
          setLoadError(
            'Account Statement needs unified ledger flags ON (engine + unified_ledger_loader_account_statement + unified_ledger_screen_account_statement). Enable them in Feature Flags / Developer Tools — Standard Ledger V2 uses a different loader flag.',
          );
        } else {
          setLoadError(msg || 'Failed to load account statement.');
        }
      } finally {
        statementLoadedOnceRef.current = true;
        setStatementLoadedOnce(true);
        if (!silent) setLoading(false);
      }
    })();
  }, [companyId, applied, startDate, endDate, accounts, journalRefreshTick, viewMode, branchId, dataset.beginFetch]);

  useEffect(() => {
    const paymentIds = [...new Set(entries.map((e) => e.payment_id).filter(Boolean))] as string[];
    if (!paymentIds.length) {
      setPartyByKey({});
      setPaymentSettlementById({});
      setPaymentLiquidityAccountIdByPaymentId({});
      setPrimaryCashVoucherByPaymentId({});
      return;
    }
    if (!companyId) return;
    (async () => {
      const { data } = await supabase
        .from('payments')
        .select('id, contact_id, payment_account_id, reference_type, reference_id, contact:contacts(name)')
        .in('id', paymentIds);
      const map: Record<string, { name: string; contactId: string }> = {};
      (data || []).forEach((p: any) => {
        map[p.id] = {
          name: p.contact?.name || '',
          contactId: String(p.contact_id || ''),
        };
      });

      const rows = (data || []) as Array<{
        id: string;
        reference_type?: string | null;
        reference_id?: string | null;
      }>;
      const saleIds = [
        ...new Set(
          rows.filter((p) => !map[p.id]?.name && String(p.reference_type || '').toLowerCase() === 'sale' && p.reference_id).map((p) => String(p.reference_id))
        ),
      ];
      const purchaseIds = [
        ...new Set(
          rows
            .filter((p) => !map[p.id]?.name && String(p.reference_type || '').toLowerCase() === 'purchase' && p.reference_id)
            .map((p) => String(p.reference_id))),
      ];
      const saleNameById: Record<string, string> = {};
      if (saleIds.length) {
        const { data: saleRows } = await supabase.from('sales').select('id, customer_name').in('id', saleIds);
        (saleRows || []).forEach((s: { id: string; customer_name?: string | null }) => {
          const nm = String(s.customer_name || '').trim();
          if (nm) saleNameById[s.id] = nm;
        });
      }
      const purchaseNameById: Record<string, string> = {};
      if (purchaseIds.length) {
        const { data: purRows } = await supabase.from('purchases').select('id, supplier_name').in('id', purchaseIds);
        (purRows || []).forEach((r: { id: string; supplier_name?: string | null }) => {
          const nm = String(r.supplier_name || '').trim();
          if (nm) purchaseNameById[r.id] = nm;
        });
      }
      rows.forEach((p) => {
        if (map[p.id]?.name) return;
        const rt = String(p.reference_type || '').toLowerCase();
        const rid = p.reference_id ? String(p.reference_id) : '';
        if (rt === 'sale' && rid && saleNameById[rid]) map[p.id].name = saleNameById[rid];
        if (rt === 'purchase' && rid && purchaseNameById[rid]) map[p.id].name = purchaseNameById[rid];
      });

      setPartyByKey(map);

      const accIds = [...new Set((data || []).map((p: any) => p.payment_account_id).filter(Boolean))] as string[];
      const settlement: Record<string, string> = {};
      if (accIds.length) {
        const { data: accs } = await supabase
          .from('accounts')
          .select('id, name, code')
          .in('id', accIds)
          .eq('company_id', companyId);
        const accById = new Map<string, { name: string; code: string }>();
        (accs || []).forEach((a: any) =>
          accById.set(a.id, { name: String(a.name || ''), code: String(a.code || '') })
        );
        (data || []).forEach((p: any) => {
          if (!p.payment_account_id) return;
          const a = accById.get(p.payment_account_id);
          const label = a ? formatLiquidityAccountLabel(a) : '';
          if (label) settlement[p.id] = label;
        });
      }
      const liqIds: Record<string, string> = {};
      (data || []).forEach((p: any) => {
        if (p.payment_account_id) liqIds[p.id] = String(p.payment_account_id);
      });
      setPaymentLiquidityAccountIdByPaymentId(liqIds);
      setPaymentSettlementById(settlement);
    })();
  }, [entries, companyId]);

  const settlementColumnOpts = useMemo((): SettlementColumnOpts => {
    const st = applied.statementType;
    const showViewed =
      (st === 'gl' || st === 'cash_bank' || st === 'account_contact') && applied.selectedAccountId
        ? applied.selectedAccountId
        : undefined;
    return {
      viewedAccountId: showViewed,
      paymentLiquidityAccountIdByPaymentId,
    };
  }, [applied.statementType, applied.selectedAccountId, paymentLiquidityAccountIdByPaymentId]);

  useEffect(() => {
    const paymentIds = [...new Set(entries.map((e) => e.payment_id).filter(Boolean))] as string[];
    if (!paymentIds.length || !companyId) {
      setPrimaryCashVoucherByPaymentId({});
      return;
    }
    (async () => {
      const best = new Map<string, { no: string; t: number }>();
      const chunk = 120;
      for (let i = 0; i < paymentIds.length; i += chunk) {
        const slice = paymentIds.slice(i, i + chunk);
        const { data } = await supabase
          .from('journal_entries')
          .select('payment_id, entry_no, created_at')
          .eq('company_id', companyId)
          .in('payment_id', slice)
          .or('is_void.is.null,is_void.eq.false')
          .neq('reference_type', 'payment_adjustment');
        for (const row of data || []) {
          const pid = String((row as { payment_id?: string }).payment_id || '');
          const eno = String((row as { entry_no?: string }).entry_no || '').trim();
          if (!pid || !eno) continue;
          const t = new Date((row as { created_at?: string }).created_at || 0).getTime();
          const prev = best.get(pid);
          if (!prev || t < prev.t) best.set(pid, { no: eno, t });
        }
      }
      const map: Record<string, string> = {};
      for (const [pid, v] of best) map[pid] = v.no;
      setPrimaryCashVoucherByPaymentId(map);
    })();
  }, [entries, companyId]);

  useEffect(() => {
    if (!companyId) {
      setGlCorrectionDisplayByJeId({});
      return;
    }
    const glRows = entries.filter((e) => isGlCorrectionReferenceType(e.je_reference_type) && e.journal_entry_id);
    if (!glRows.length) {
      setGlCorrectionDisplayByJeId({});
      return;
    }
    let cancelled = false;
    void (async () => {
      const sourceJeIds = [
        ...new Set(glRows.map((e) => String(e.je_reference_id || '').trim()).filter(Boolean)),
      ];
      const sourceJournals = new Map<string, { id: string; entry_no: string | null; reference_type: string | null; reference_id: string | null }>();
      if (sourceJeIds.length) {
        const { data: srcJes } = await supabase
          .from('journal_entries')
          .select('id, entry_no, reference_type, reference_id')
          .eq('company_id', companyId)
          .in('id', sourceJeIds);
        for (const row of srcJes || []) {
          sourceJournals.set(String((row as { id: string }).id), {
            id: String((row as { id: string }).id),
            entry_no: (row as { entry_no?: string }).entry_no ?? null,
            reference_type: (row as { reference_type?: string }).reference_type ?? null,
            reference_id: (row as { reference_id?: string }).reference_id ?? null,
          });
        }
      }
      const rentalIds = [
        ...new Set(
          [...sourceJournals.values()]
            .filter((j) => String(j.reference_type || '').toLowerCase() === 'rental' && j.reference_id)
            .map((j) => String(j.reference_id))
        ),
      ];
      const rentals = new Map<string, { booking_no?: string | null }>();
      if (rentalIds.length) {
        const { data: rentalRows } = await supabase.from('rentals').select('id, booking_no').in('id', rentalIds);
        for (const r of rentalRows || []) {
          rentals.set(String((r as { id: string }).id), {
            booking_no: (r as { booking_no?: string }).booking_no ?? null,
          });
        }
      }
      const out: Record<string, string> = {};
      for (const e of glRows) {
        const ui = resolveGlCorrectionDisplayRef(
          {
            id: e.journal_entry_id,
            entry_no: e.entry_no ?? null,
            reference_type: e.je_reference_type ?? null,
            reference_id: e.je_reference_id ?? null,
            action_fingerprint: e.je_action_fingerprint ?? null,
            description: e.description ?? null,
          },
          { sales: new Map(), sourceJournals, rentals }
        );
        out[e.journal_entry_id] = ui.displayRef;
      }
      if (!cancelled) setGlCorrectionDisplayByJeId(out);
    })();
    return () => {
      cancelled = true;
    };
  }, [entries, companyId]);

  useEffect(() => {
    if (applied.statementType === 'supplier' && applied.selectedContactId) {
      setSupplierViewMode('business_history');
    }
  }, [companyId, applied.selectedContactId, applied.statementType]);

  const selectedPartyName =
    applied.statementType === 'worker'
      ? workers.find((w) => w.id === applied.selectedWorkerId)?.name || ''
      : contacts.find((c) => c.id === applied.selectedContactId)?.name || '';

  const previewTarget = useMemo(
    () =>
      resolveAccountStatementPreviewTarget({
        statementType: applied.statementType,
        selectedContactId: applied.selectedContactId,
        selectedWorkerId: applied.selectedWorkerId,
        selectedAccountId: applied.selectedAccountId,
        accounts,
      }),
    [applied, accounts]
  );

  useEffect(() => {
    if (previewTarget.kind !== 'none') {
      setPreviewBasis(defaultUnifiedBasisForAccountStatement(previewTarget, viewMode));
    }
  }, [previewTarget, viewMode]);

  const loadUnifiedPreview = useCallback(async () => {
    if (!companyId || !unifiedPreviewEnabled) {
      setPreviewResult(null);
      setPreviewDiff(null);
      return;
    }
    if (previewTarget.kind === 'none') {
      setPreviewResult(null);
      setPreviewDiff(null);
      setPreviewError(previewTarget.reason);
      return;
    }
    if (engineState.killSwitchActive) {
      setPreviewResult(null);
      setPreviewDiff(null);
      setPreviewError('Unified preview disabled — kill switch active.');
      return;
    }

    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const compareSource = resolveAccountStatementPreviewCompareSource(mainLoaderSource);

      if (compareSource === 'legacy_shadow') {
        const shadow = await loadAccountStatementLegacyShadowPreview({
          companyId,
          statementType: applied.statementType,
          selectedContactId: applied.selectedContactId,
          selectedWorkerId: applied.selectedWorkerId,
          selectedAccountId: applied.selectedAccountId,
          accounts,
          startDate,
          endDate,
        });
        setPreviewResult({
          rows: shadow.rows,
          unifiedRows: [],
          closingBalance: shadow.closingBalance,
          meta: {
            engine: 'legacy_gl',
            basis: previewBasis,
            featureFlagEnabled: true,
            shadowForce: true,
            queryDurationMs: 0,
            rowCount: shadow.rows.length,
            periodOpeningBalance: 0,
            message: 'Legacy shadow compare — main table uses unified loader.',
          },
          basis: previewBasis,
        });
        const { legacyEntries, previewEntries } = buildAccountStatementPreviewCompareRows({
          compareSource,
          mainEntries: entries,
          shadowEntries: shadow.rows,
        });
        const partyId =
          previewTarget.kind === 'party'
            ? previewTarget.partyId
            : applied.statementType === 'customer'
              ? applied.selectedContactId
              : undefined;
        setPreviewDiff(
          compareAccountStatementUnifiedPreview({
            legacyEntries,
            previewEntries,
            statementType: applied.statementType,
            partyId,
          }),
        );
      } else {
        const preview = await loadAccountStatementUnifiedPreview({
          companyId,
          target: previewTarget,
          startDate,
          endDate,
          basis: previewBasis,
        });
        setPreviewResult(preview);
        const { legacyEntries, previewEntries } = buildAccountStatementPreviewCompareRows({
          compareSource,
          mainEntries: entries,
          shadowEntries: preview.rows,
        });
        const partyId =
          previewTarget.kind === 'party'
            ? previewTarget.partyId
            : applied.statementType === 'customer'
              ? applied.selectedContactId
              : undefined;
        setPreviewDiff(
          compareAccountStatementUnifiedPreview({
            legacyEntries,
            previewEntries,
            previewUnifiedRows: preview.unifiedRows,
            statementType: applied.statementType,
            partyId,
          }),
        );
      }
    } catch (err) {
      console.error(err);
      setPreviewResult(null);
      setPreviewDiff(null);
      setPreviewError(
        previewCompareSource === 'legacy_shadow'
          ? 'Legacy shadow compare failed to load'
          : 'Unified preview failed to load',
      );
    } finally {
      setPreviewLoading(false);
    }
  }, [
    companyId,
    unifiedPreviewEnabled,
    entries,
    previewTarget,
    engineState.killSwitchActive,
    startDate,
    endDate,
    previewBasis,
    applied.statementType,
    applied.selectedContactId,
    applied.selectedWorkerId,
    applied.selectedAccountId,
    accounts,
    mainLoaderSource,
    previewCompareSource,
  ]);

  useEffect(() => {
    if (!unifiedPreviewEnabled) {
      setPreviewResult(null);
      setPreviewDiff(null);
      setPreviewError(null);
      return;
    }
    void loadUnifiedPreview();
  }, [unifiedPreviewEnabled, loadUnifiedPreview, mainLoaderSource]);

  const handleLoadMrJalilGolden = useCallback(() => {
    setStatementType('customer');
    setSelectedContactType('customer');
    setSelectedContactId(MR_JALIL_CONTACT_ID);
    setSelectedAccountId('');
    setApplied((prev) => ({
      ...prev,
      statementType: 'customer',
      selectedContactType: 'customer',
      selectedContactId: MR_JALIL_CONTACT_ID,
      selectedAccountId: '',
      selectedWorkerId: '',
    }));
  }, []);

  const isSupplierBusinessActive =
    applied.statementType === 'supplier' &&
    Boolean(applied.selectedContactId);

  /** Default statement order: calendar date, then time-of-day (created_at), then stable id. */
  const entriesWithAttributedExtras = useMemo(() => {
    // Supplier Business History replaces the main table (Official AP stays on toggle).
    if (isSupplierBusinessActive && supplierViewMode === 'business_history' && supplierBusinessHistory?.statementRows) {
      return supplierBusinessHistory.statementRows;
    }
    if (!showAttributedOutsideOfficial || !attributedGl?.attributedRows?.length) return entries;
    const seen = new Set(
      entries
        .map((e) => e.journal_line_id || `${e.journal_entry_id}:${e.gl_account_code}:${e.debit}:${e.credit}`)
        .filter(Boolean),
    );
    const extras = attributedGl.attributedRows.filter((r) => {
      const comp = String(r.notes || '').replace('gl_component:', '');
      // Keep official control streams on the main loader; only append other linked components.
      if (applied.statementType === 'supplier' && comp === 'ap_2000') return false;
      if (
        applied.statementType === 'worker' &&
        (comp === 'worker_2010' || comp === 'worker_1180')
      ) {
        return false;
      }
      const key = r.journal_line_id || `${r.journal_entry_id}:${r.gl_account_code}:${r.debit}:${r.credit}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return extras.length ? [...entries, ...extras] : entries;
  }, [
    entries,
    attributedGl,
    showAttributedOutsideOfficial,
    applied.statementType,
    isSupplierBusinessActive,
    supplierViewMode,
    supplierBusinessHistory,
  ]);

  const sortedEntries = useMemo(() => {
    const base = [...entriesWithAttributedExtras].filter((e) => {
      // Always keep synthetic opening rows so summary cards match the running-balance column (filters could drop them before).
      if (isStatementOpeningRow(e)) return true;

      if (applied.sourceModuleFilter !== 'all' && normalizeLower(e.source_module) !== applied.sourceModuleFilter) return false;
      if (applied.transactionTypeFilter !== 'all' && normalizeLower(e.document_type) !== applied.transactionTypeFilter) return false;
      if (applied.polarity === 'debit' && Number(e.debit || 0) <= 0) return false;
      if (applied.polarity === 'credit' && Number(e.credit || 0) <= 0) return false;
      if (applied.searchTerm.trim()) {
        const q = applied.searchTerm.toLowerCase();
        const party = e.payment_id
          ? resolveStatementPartyDisplay({
              entry: e,
              partyByKey,
              statementType: applied.statementType,
              selectedContactId: applied.selectedContactId,
              selectedWorkerId: applied.selectedWorkerId,
              selectedPartyName,
              workers,
            })
          : '';
        const settle =
          e.payment_id && paymentSettlementById[e.payment_id] ? paymentSettlementById[e.payment_id] : '';
        const cashV = e.payment_id ? primaryCashVoucherByPaymentId[e.payment_id] || '' : '';
        const hay = `${e.reference_number || ''} ${e.description || ''} ${e.source_module || ''} ${party} ${settle} ${cashV} ${e.counter_account || ''} ${e.account_name || ''}`
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      // Customer / supplier / worker statements are already scoped by getCustomerLedger / getSupplierApGlJournalLedger /
      // getWorkerPartyGlJournalLedger — do not second-filter by payments.contact_id (purchase-linked payments can omit or
      // mismatch contact_id while still belonging to the party via purchase graph).
      if (applied.statementType === 'account_contact' && applied.selectedContactId) {
        if (e.payment_id) {
          const linked = partyByKey[e.payment_id]?.contactId || '';
          if (linked && linked !== applied.selectedContactId) return false;
        }
      }
      return true;
    });

    return base.sort((a, b) => {
      const da = sortDayMs(a);
      const db = sortDayMs(b);
      if (da !== db) return da - db;
      const ta = sortTimeMs(a);
      const tb = sortTimeMs(b);
      if (ta !== tb) return ta - tb;
      const ra = String(a.reference_number || '');
      const rb = String(b.reference_number || '');
      if (ra !== rb) return ra.localeCompare(rb);
      return (a.journal_entry_id || '').localeCompare(b.journal_entry_id || '');
    });
  }, [
    entriesWithAttributedExtras,
    applied,
    contacts,
    partyByKey,
    paymentSettlementById,
    primaryCashVoucherByPaymentId,
    selectedPartyName,
    workers,
  ]);

  const accountById = useMemo(() => {
    const m = new Map<string, { id: string; name: string; code?: string; type?: string }>();
    accounts.forEach((a) => m.set(a.id, a));
    return m;
  }, [accounts]);

  const contactNameById = useMemo(() => {
    const m = new Map<string, string>();
    contacts.forEach((c) => m.set(c.id, c.name));
    return m;
  }, [contacts]);

  const accountSelectOptions = useMemo(() => {
    const active = accounts.filter((a) => (a as { is_active?: boolean }).is_active !== false);
    const deduped = filterPreferCanonicalPartySubledgerAccounts(
      active.map((a) => ({
        ...a,
        linked_contact_id: a.linked_contact_id ?? null,
        isActive: true,
      })),
    );
    const filtered = deduped.filter((a) => {
      const cat = classifyAccountCategory(a);
      if (selectedCategory !== 'all' && cat !== selectedCategory) return false;
      if (statementType === 'cash_bank') return cat === 'Cash / Bank / Wallet';
      return true;
    });
    return filtered
      .slice()
      .sort((a, b) => `${a.code || ''}${a.name}`.localeCompare(`${b.code || ''}${b.name}`))
      .map((a) => {
        const code = String(a.code || '').trim();
        const name = String(a.name || '').trim();
        const linkedName = a.linked_contact_id ? contactNameById.get(a.linked_contact_id) : undefined;
        const label = code ? `${code} - ${name}` : name;
        return {
          id: a.id,
          name: label,
          accountName: name,
          accountCode: code,
          linkedContactName: linkedName || '',
        };
      });
  }, [accounts, selectedCategory, statementType, contactNameById]);

  const visibleContacts = useMemo(() => {
    if (statementType === 'customer') return contacts.filter((c) => normalizeLower(c.contact_type).includes('customer') || normalizeLower(c.contact_type).includes('both'));
    if (statementType === 'supplier') return contacts.filter((c) => normalizeLower(c.contact_type).includes('supplier') || normalizeLower(c.contact_type).includes('both'));
    if (selectedContactType === 'all') return contacts;
    return contacts.filter((c) => normalizeLower(c.contact_type).includes(selectedContactType) || normalizeLower(c.contact_type).includes('both'));
  }, [contacts, statementType, selectedContactType]);

  const contactSelectOptions = useMemo(
    () =>
      visibleContacts
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((c) => {
          const code = String(c.code || '').trim();
          const label = code ? `${code} - ${c.name}` : c.name;
          return { id: c.id, name: label, contactName: c.name, contactCode: code };
        }),
    [visibleContacts]
  );

  useEffect(() => {
    if (statementType === 'customer') {
      setSelectedContactType('customer');
      setSelectedAccountId('');
      setSelectedContactId('');
      // Party statements default to effective view (subledger-friendly).
      setIncludeAdjustments(false);
      setIncludeReversals(false);
      setApplied((prev) => ({ ...prev, includeAdjustments: false, includeReversals: false }));
      return;
    }
    if (statementType === 'supplier') {
      setSelectedContactType('supplier');
      setSelectedAccountId('');
      setSelectedContactId('');
      // Party statements default to effective view (subledger-friendly).
      setIncludeAdjustments(false);
      setIncludeReversals(false);
      setApplied((prev) => ({ ...prev, includeAdjustments: false, includeReversals: false }));
      return;
    }
    if (statementType === 'worker') {
      setSelectedAccountId('');
      setSelectedContactId('');
      setIncludeAdjustments(false);
      setIncludeReversals(false);
      setApplied((prev) => ({ ...prev, includeAdjustments: false, includeReversals: false }));
      return;
    }
    if (statementType === 'cash_bank') {
      const firstCash = accounts.find((a) => classifyAccountCategory(a) === 'Cash / Bank / Wallet');
      if (firstCash?.id) setSelectedAccountId(firstCash.id);
      setIncludeAdjustments(false);
      setIncludeReversals(false);
      setApplied((prev) => ({ ...prev, includeAdjustments: false, includeReversals: false }));
    }
  }, [statementType, accounts]);

  // Control 1100 defaults to effective view (hide repaired mobile-rental leakage pairs).
  useEffect(() => {
    if (statementType !== 'gl') return;
    const acct = accounts.find((a) => a.id === selectedAccountId);
    if (String(acct?.code || '').trim() !== '1100') return;
    setIncludeAdjustments(false);
    setIncludeReversals(false);
    setApplied((prev) => ({ ...prev, includeAdjustments: false, includeReversals: false }));
  }, [selectedAccountId, statementType, accounts]);

  // Primary selector auto-fetch: statement/account/contact fields update applied state immediately.
  useEffect(() => {
    setApplied((prev) => ({
      ...prev,
      statementType,
      selectedAccountId,
      selectedContactType,
      selectedContactId,
      selectedWorkerId,
    }));
  }, [statementType, selectedAccountId, selectedContactType, selectedContactId, selectedWorkerId]);

  const selectedAccount = accountById.get(applied.selectedAccountId || selectedAccountId);
  const isArControlSelected =
    applied.statementType === 'gl' &&
    String(selectedAccount?.code || '').trim() === '1100';

  const repairedControl1100LineIds = useMemo(
    () => collectRepairedControl1100SourceLineIds(entries),
    [entries]
  );

  const branchScopeResolved = STATEMENT_BRANCH_SCOPE_LABEL;

  const emptyPeriodMessage = useMemo(() => {
    const acc =
      selectedAccount ||
      (applied.selectedAccountId ? accountById.get(applied.selectedAccountId) : undefined);
    const accLabel = acc
      ? `${acc.code || ''} ${acc.name}`.trim()
      : applied.statementType === 'customer' || applied.statementType === 'supplier'
        ? selectedPartyName || 'selected contact'
        : '';
    const isCashBank =
      acc && classifyAccountCategory(acc) === 'Cash / Bank / Wallet';
    const accountsByIdMap = new Map(accounts.map((a) => [a.id, a]));
    const partyCtrlId = acc ? nearestPartyControlAncestorId(acc, accountsByIdMap as any) : null;
    const partyCtrlCode = partyCtrlId
      ? String(accountsByIdMap.get(partyCtrlId)?.code || '').trim()
      : '';
    const isPartyAr =
      !!acc &&
      partyCtrlCode === '1100' &&
      isPartySubledgerLeaf(
        { parent_id: acc.parent_id, linked_contact_id: acc.linked_contact_id },
        accountsByIdMap as Map<string, { parent_id?: string | null; code?: string }>
      );

    if (isPartyAr) {
      return `No rows for ${accLabel || 'this account'} between ${startDate} and ${endDate}. Try Customer Statement for the same contact, or widen dates. Payments post per document branch (see Branch column when rows exist).`;
    }
    if (isCashBank) {
      return `No journal lines on ${accLabel || 'this cash/bank account'} between ${startDate} and ${endDate}. Widen the statement dates, or open Chart of Accounts → View Ledger. Activity may be on another cash account; when rows appear, each line shows its branch in the Branch column.`;
    }
    if (accLabel) {
      return `No transactions for ${accLabel} between ${startDate} and ${endDate}. Widen the date range above.`;
    }
    return `No transactions in this period (${startDate} → ${endDate}). Widen the date range or change the statement type / account.`;
  }, [
    selectedAccount,
    applied.selectedAccountId,
    applied.statementType,
    selectedPartyName,
    accounts,
    startDate,
    endDate,
    accountById,
  ]);

  const openStatementTransaction = (
    referenceNumber: string,
    autoLaunchUnifiedEdit: boolean,
    journalEntryId?: string
  ) => {
    if (typeof window === 'undefined' || !referenceNumber) return;
    window.dispatchEvent(
      new CustomEvent('openTransactionDetail', {
        detail: { referenceNumber, journalEntryId, autoLaunchUnifiedEdit },
      })
    );
  };

  const presentedEntries = useMemo<PresentedLedgerRow[]>(() => {
    const base = sortedEntries.filter((e) => {
      if (
        isArControlSelected &&
        viewMode === 'effective' &&
        shouldHideRepairedControl1100Row(
          {
            journalLineId: e.journal_line_id,
            jeReferenceType: e.je_reference_type,
            jeActionFingerprint: e.je_action_fingerprint,
            glAccountCode: e.gl_account_code ?? selectedAccount?.code,
          },
          repairedControl1100LineIds
        )
      ) {
        return false;
      }
      if (!applied.includeManualEntries && isManualRow(e)) return false;
      if (viewMode === 'effective' && isPartyRowHiddenInNormalEffective(e)) return false;
      return true;
    });
    if (!base.length) return [];

  const { hasReversalTwin, hasOriginalTwin } = buildReversalTwinMatcher(base);

    if (viewMode === 'audit') {
      const auditBase = base.filter((e) => (applied.includeAdjustments ? true : !isAdjustmentRow(e)));
      const auditFiltered = filterAuditRowsForReversals(auditBase, applied.includeReversals, {
        hasReversalTwin,
        hasOriginalTwin,
      });
      const auditRows = auditFiltered.map((e) => {
          const adjustmentLabel = isAdjustmentRow(e) ? adjustmentSubtypeLabel(e) : '';
          const auditTrailLabel = partyEffectiveRowAuditLabel({
            jeReferenceType: e.je_reference_type,
            jeActionFingerprint: e.je_action_fingerprint,
            linkedSaleStatus: e.linked_sale_status,
            paymentVoidedAt: e.payment_voided_at,
          });
          const glCorrectionAudit = isGlCorrectionReferenceType(e.je_reference_type);
          const auditPrefix = auditTrailLabel || (glCorrectionAudit ? partyStatementGlCorrectionAuditLabel() : adjustmentLabel);
          return {
            ...e,
            description: auditPrefix ? `${auditPrefix}: ${e.description}` : e.description,
            displayDebit: Number(e.debit || 0),
            displayCredit: Number(e.credit || 0),
            displayRunningBalance: Number(e.running_balance || 0),
            displayStatus: hasReversalTwin(e)
              ? 'Reversed'
              : auditTrailLabel ||
                (glCorrectionAudit
                  ? partyStatementGlCorrectionAuditLabel()
                  : (e.document_type || e.ledger_kind || (isReversalRow(e) ? 'Reversal' : '—'))),
            presentationKind: presentationForLedgerEntry(e),
          };
        });
      const preserveRpcRunningBalances = shouldPreserveRpcRunningBalancesForAudit(
        applied.includeReversals,
        applied.includeAdjustments,
      );
      return preserveRpcRunningBalances
        ? auditRows
        : alignLedgerRunningBalances(auditRows, applied.statementType === 'supplier');
    }

    // Effective GL-like mode: hide adjustment/reversal detail, keep line-level movements.
    if (!isPartyStatement) {
      let prevBalance: number | null = null;
      const effectiveGlRows = base
        .filter((e) => !isAdjustmentRow(e) && !isReversalRow(e) && !hasReversalTwin(e))
        .map((e) => {
          const curBal = Number(e.running_balance || 0);
          let delta = 0;
          if (prevBalance == null) {
            delta = Number(e.debit || 0) - Number(e.credit || 0);
          } else {
            delta = curBal - prevBalance;
          }
          prevBalance = curBal;
          return {
            ...e,
            displayDebit: delta > 0 ? delta : 0,
            displayCredit: delta < 0 ? Math.abs(delta) : 0,
            displayRunningBalance: Number(e.running_balance || 0),
            displayStatus: e.document_type || '—',
            presentationKind: presentationForLedgerEntry(e),
          };
        });
      return alignLedgerRunningBalances(effectiveGlRows, false);
    }

    // Effective party mode: supplier/customer statements collapse business documents.
    const rowsWithIndex = base.map((row, index) => ({ row, index }));
    const rollupGroups = new Map<string, { indices: number[]; rows: AccountLedgerEntry[] }>();

    rowsWithIndex.forEach(({ row, index }) => {
      const key = effectiveGroupKey(row);
      if (!key) return;
      if (isPaymentLikeRow(row)) return;
      const g = rollupGroups.get(key) || { indices: [], rows: [] };
      g.indices.push(index);
      g.rows.push(row);
      rollupGroups.set(key, g);
    });

    const hiddenByMode = (e: AccountLedgerEntry): boolean => isAdjustmentRow(e) || isReversalRow(e);

    const rowAtIndex = new Map<number, PresentedLedgerRow>();
    const consumedIndices = new Set<number>();

    rollupGroups.forEach((g) => {
      if (g.rows.length <= 1) return;
      const sorted = [...g.rows].sort((a, b) => {
        const ta = new Date(a.created_at || a.date).getTime();
        const tb = new Date(b.created_at || b.date).getTime();
        if (ta !== tb) return ta - tb;
        return (a.journal_entry_id || '').localeCompare(b.journal_entry_id || '');
      });
      const representative = sorted[sorted.length - 1];
      const repIdx = g.indices[g.indices.length - 1];
      const net = g.rows.reduce((s, r) => s + (Number(r.debit || 0) - Number(r.credit || 0)), 0);
      const totalDebit = net > 0 ? net : 0;
      const totalCredit = net < 0 ? Math.abs(net) : 0;
      const partLabels = g.rows
        .filter((r) => isAdjustmentRow(r) || isReversalRow(r))
        .map((r) => {
          if (isReversalRow(r)) return 'Reversal';
          return adjustmentSubtypeLabel(r);
        });
      const baseLine = sorted.find((r) => !isAdjustmentRow(r) && !isReversalRow(r)) || representative;
      rowAtIndex.set(repIdx, {
        ...representative,
        date: representative.date || baseLine.date,
        created_at: representative.created_at || baseLine.created_at,
        description: compactEffectiveDescription(baseLine.description, partLabels),
        displayDebit: totalDebit,
        displayCredit: totalCredit,
        displayRunningBalance: Number(representative.running_balance || 0),
        displayStatus: representative.document_type || '—',
        presentationKind: presentationForLedgerEntry(representative),
      });
      g.indices.forEach((idx) => consumedIndices.add(idx));
    });

    const out: PresentedLedgerRow[] = [];
    rowsWithIndex.forEach(({ row, index }) => {
      if (rowAtIndex.has(index)) {
        out.push(rowAtIndex.get(index)!);
        return;
      }
      if (consumedIndices.has(index)) return;
      if (hiddenByMode(row)) return;
      if (hasReversalTwin(row)) return;
      out.push({
        ...row,
        displayDebit: Number(row.debit || 0),
        displayCredit: Number(row.credit || 0),
        displayRunningBalance: Number(row.running_balance || 0),
        displayStatus: row.document_type || row.ledger_kind || '—',
        presentationKind: presentationForLedgerEntry(row),
      });
    });
    return alignLedgerRunningBalances(out, applied.statementType === 'supplier');
  }, [
    sortedEntries,
    applied.includeManualEntries,
    applied.includeAdjustments,
    applied.includeReversals,
    applied.statementType,
    viewMode,
    isPartyStatement,
    isArControlSelected,
    repairedControl1100LineIds,
    selectedAccount?.code,
  ]);

  const summary = useMemo(() => {
    // Pure GL: Closing = official posted GL as-of End (same Σ Dr−Cr as Trial Balance). Do not re-chain from filtered rows.
    if (applied.statementType === 'gl' && officialGlSummary) {
      return {
        ...officialGlSummary,
        netMovement: officialGlSummary.closingBalance - officialGlSummary.openingBalance,
      };
    }

    // Supplier Business History: liability totals from opening-safe wrapper (omit startDate on attributed read).
    if (isSupplierBusinessActive && supplierViewMode === 'business_history' && supplierBusinessHistory) {
      const t = supplierBusinessHistory.totals;
      return {
        openingBalance: t.opening,
        totalDebit: t.periodDebit,
        totalCredit: t.periodCredit,
        closingBalance: t.closing,
        netMovement: t.closing - t.opening,
        txCount: supplierBusinessHistory.periodRows.length,
      };
    }

    const apLiabilityStyle = applied.statementType === 'supplier';
    if (!presentedEntries.length) {
      return { openingBalance: 0, totalDebit: 0, totalCredit: 0, closingBalance: 0, netMovement: 0, txCount: 0 };
    }

    const openingIdx = presentedEntries.findIndex(isStatementOpeningRow);
    const rowsNoOpening = presentedEntries.filter((e) => !isStatementOpeningRow(e));

    // Supplier/AP liability: running balance uses credit − debit on each row (see getSupplierApGlJournalLedger).
    const openingBalance =
      openingIdx >= 0
        ? Number(presentedEntries[openingIdx].displayRunningBalance ?? presentedEntries[openingIdx].running_balance ?? 0)
        : Number(presentedEntries[0].displayRunningBalance ?? presentedEntries[0].running_balance ?? 0) -
          (apLiabilityStyle
            ? Number(presentedEntries[0].displayCredit || 0) - Number(presentedEntries[0].displayDebit || 0)
            : Number(presentedEntries[0].displayDebit || 0) - Number(presentedEntries[0].displayCredit || 0));

    const totalDebit = rowsNoOpening.reduce((s, e) => s + Number(e.displayDebit || 0), 0);
    const totalCredit = rowsNoOpening.reduce((s, e) => s + Number(e.displayCredit || 0), 0);

    const last = presentedEntries[presentedEntries.length - 1];
    const closingBalance = Number(last.displayRunningBalance ?? last.running_balance ?? 0);
    const netMovement = closingBalance - openingBalance;

    return { openingBalance, totalDebit, totalCredit, closingBalance, netMovement, txCount: rowsNoOpening.length };
  }, [
    presentedEntries,
    applied.statementType,
    officialGlSummary,
    isSupplierBusinessActive,
    supplierViewMode,
    supplierBusinessHistory,
  ]);

  const openingBalanceAttention = partyBalanceAttention(applied.statementType, summary.openingBalance);
  const closingBalanceAttention = partyBalanceAttention(applied.statementType, summary.closingBalance);

  const displayFiltersActive = useMemo(
    () =>
      Boolean(applied.searchTerm.trim()) ||
      applied.polarity !== 'all' ||
      applied.sourceModuleFilter !== 'all' ||
      applied.transactionTypeFilter !== 'all' ||
      applied.includeReversals ||
      applied.includeAdjustments ||
      !applied.includeManualEntries ||
      (applied.statementType === 'account_contact' && Boolean(applied.selectedContactId)) ||
      sortedEntries.length !== entries.length ||
      presentedEntries.length !== sortedEntries.length,
    [applied, entries.length, sortedEntries.length, presentedEntries.length]
  );

  const previewEntityLabel = useMemo(() => {
    if (applied.statementType === 'worker') return selectedPartyName || applied.selectedWorkerId;
    if (applied.statementType === 'customer' || applied.statementType === 'supplier') {
      return selectedPartyName || applied.selectedContactId;
    }
    const acc = accountById.get(applied.selectedAccountId);
    return acc ? `${acc.code || ''} ${acc.name}`.trim() : applied.selectedAccountId;
  }, [applied, selectedPartyName, accountById]);

  const previewLegacyLabel =
    previewTarget.kind === 'none' ? 'Legacy Account Statement' : previewTarget.legacyLabel;

  const sourceModules = useMemo(
    () => ['all', ...Array.from(new Set(entries.map((e) => normalizeLower(e.source_module)).filter(Boolean)))],
    [entries]
  );
  const transactionTypes = useMemo(
    () => ['all', ...Array.from(new Set(entries.map((e) => normalizeLower(e.document_type)).filter(Boolean)))],
    [entries]
  );

  const toExport = (): ExportData => {
    const slug = accountingStatementExportSlug(applied.statementType);
    return {
      title: `${slug} | ${startDate} to ${endDate} | ${branchScopeResolved}`,
      headers: [
        'Date',
        'Reference',
        'Branch',
        'Module',
        'Presentation',
        'Contact',
        'Description',
        'Counter account (GL)',
        'From account',
        'To account',
        'Economic meaning',
        'Economic event id',
        'JE link type (human + raw code)',
        'Settlement / payment account',
        'Debit',
        'Credit',
        'Balance',
        'Document type',
      ],
      rows: presentedEntries.map((e) => {
        const flow = deriveFromToForLedgerLine(e);
        return [
          e.date,
          referenceExportWithCashVoucher(e, primaryCashVoucherByPaymentId),
          e.branch_name || e.branch_id || '',
          e.source_module || '',
          presentationLabel(e.presentationKind),
          e.payment_id
            ? resolveStatementPartyDisplay({
                entry: e,
                partyByKey,
                statementType: applied.statementType,
                selectedContactId: applied.selectedContactId,
                selectedWorkerId: applied.selectedWorkerId,
                selectedPartyName,
                workers,
              })
            : '',
          e.description,
          e.counter_account || '',
          flow.from,
          flow.to,
          netEconomicMeaning(e, e.presentationKind),
          e.economic_event_id ? String(e.economic_event_id) : '',
          (() => {
            const raw = String(e.je_reference_type || '').trim();
            const human = editTargetTypeLabel(e.je_reference_type);
            if (!raw) return human;
            if (raw === human || human === '—') return raw;
            return `${human} (${raw})`;
          })(),
          settlementAccountExportString(e, paymentSettlementById, settlementColumnOpts),
          e.displayDebit,
          e.displayCredit,
          e.displayRunningBalance,
          e.displayStatus,
        ];
      }),
      scope: dataset.scope,
    };
  };
  const handleExportPDF = () => exportToPDF(toExport(), accountingStatementExportSlug(applied.statementType));
  const handleExportExcel = () => exportToExcel(toExport(), accountingStatementExportSlug(applied.statementType));

  const resetFilters = () => {
    const acct = accounts.find((a) => a.id === selectedAccountId);
    const is1100Gl =
      statementType === 'gl' && String(acct?.code || '').trim() === '1100';
    setSelectedCategory('all');
    setSourceModuleFilter('all');
    setTransactionTypeFilter('all');
    setSearchTerm('');
    setPolarity('all');
    setIncludeReversals(is1100Gl ? false : true);
    setIncludeManualEntries(true);
    setIncludeAdjustments(is1100Gl ? false : true);
    setSelectedContactId('');
    setSelectedWorkerId('');
    setApplied((prev) => ({
      ...prev,
      selectedCategory: 'all',
      sourceModuleFilter: 'all',
      transactionTypeFilter: 'all',
      searchTerm: '',
      polarity: 'all',
      includeReversals: false,
      includeManualEntries: true,
      includeAdjustments: is1100Gl ? false : true,
      selectedContactId: '',
      selectedWorkerId: '',
    }));
  };

  const prevAppliedRef = React.useRef(applied);
  useEffect(() => {
    prevAppliedRef.current = applied;
  }, [applied]);

  const applyFilters = () => {
    if (isDebugErpEnabled()) {
      console.log('[STATEMENT_FILTER_TRACE] apply_click', {
        statementType,
        contactType: selectedContactType,
        selectedContactId,
        selectedWorkerId,
        selectedAccountId,
        selectedCategory,
        sourceModuleFilter,
        transactionTypeFilter,
        polarity,
        includeReversals,
        includeManualEntries,
        includeAdjustments,
      });
    }
    setApplied({
      // Primary selectors are auto-applied; Apply controls only secondary/advanced filters.
      statementType: prevAppliedRef.current.statementType,
      selectedCategory: selectedCategory,
      selectedAccountId: prevAppliedRef.current.selectedAccountId,
      selectedContactType: prevAppliedRef.current.selectedContactType,
      selectedContactId: prevAppliedRef.current.selectedContactId,
      selectedWorkerId: prevAppliedRef.current.selectedWorkerId,
      sourceModuleFilter,
      transactionTypeFilter,
      searchTerm,
      polarity,
      includeReversals,
      includeManualEntries,
      includeAdjustments,
    });
  };

  useEffect(() => {
    const distinctPartyContactIds = Array.from(
      new Set(
        sortedEntries
          .map((e) => (e.payment_id ? (partyByKey[e.payment_id]?.contactId || '') : ''))
          .filter(Boolean)
      )
    );
    if (isDebugErpEnabled()) {
      console.log('[STATEMENT_FILTER_TRACE] render', {
        appliedStatementType: applied.statementType,
        appliedContactType: applied.selectedContactType,
        appliedContactId: applied.selectedContactId,
        appliedWorkerId: applied.selectedWorkerId,
        sortedRows: sortedEntries.length,
        presentedRows: presentedEntries.length,
        distinctPartyContactIds,
        usedSelectedContactFallbackInRows: false,
        viewMode,
      });
    }
  }, [applied, sortedEntries, presentedEntries, partyByKey, contacts, viewMode]);

  if (loadingAccounts) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-12">
        <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
        <p className="text-sm text-muted-foreground">Loading accounts…</p>
      </div>
    );
  }

  if (loading && !statementLoadedOnce) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-16">
        <Loader2 className="h-10 w-10 animate-spin text-blue-400" />
        <p className="text-sm text-muted-foreground">Loading account statement…</p>
      </div>
    );
  }

  return (
    <div className="space-y-4" data-account-statement-main-loader={mainLoaderSource}>
      {loadError ? (
        <div
          role="alert"
          data-account-statement-load-error="1"
          className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100"
        >
          {loadError}
        </div>
      ) : null}
      <div className="rounded-xl border border-border bg-muted/60 p-4 space-y-3">
        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <div>
            <label className="text-xs text-muted-foreground">Statement Type</label>
            <select
              value={statementType}
              onChange={(e) => setStatementType(e.target.value as StatementType)}
              className="mt-1 w-full bg-muted border border-border rounded px-2 py-2 text-sm text-foreground"
            >
              <option value="gl">General Ledger Statement</option>
              <option value="customer">Customer Statement</option>
              <option value="supplier">Supplier Statement</option>
              <option value="cash_bank">Cash / Bank Statement</option>
              <option value="account_contact">Account + Contact Statement</option>
              <option value="worker">Worker Statement (WP / WA GL)</option>
            </select>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Category</label>
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="mt-1 w-full bg-muted border border-border rounded px-2 py-2 text-sm text-foreground"
            >
              <option value="all">All categories</option>
              {ACCOUNT_CATEGORY_ORDER.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
          {(statementType === 'gl' || statementType === 'cash_bank' || statementType === 'account_contact') && (
            <div className="lg:col-span-2">
              <label className="text-xs text-muted-foreground">Account</label>
              <SearchableSelect
                value={selectedAccountId}
                onValueChange={setSelectedAccountId}
                options={accountSelectOptions}
                placeholder="Select account"
                searchPlaceholder="Search accounts by name or code..."
                emptyText={accountSelectOptions.length === 0 ? 'No accounts in this category.' : 'No account found.'}
                className="mt-1 bg-muted border-border"
                filterFn={(option, search) => {
                  const q = search.trim().toLowerCase();
                  if (!q) return true;
                  const name = String(option.accountName || option.name || '').toLowerCase();
                  const code = String(option.accountCode || '').toLowerCase();
                  const label = String(option.name || '').toLowerCase();
                  const party = String(option.linkedContactName || '').toLowerCase();
                  return name.includes(q) || code.includes(q) || label.includes(q) || party.includes(q);
                }}
              />
            </div>
          )}
          {(statementType === 'customer' || statementType === 'supplier' || statementType === 'account_contact') && (
            <>
              <div>
                <label className="text-xs text-muted-foreground">Contact Type</label>
                <select
                  value={selectedContactType}
                  onChange={(e) => setSelectedContactType(e.target.value as ContactType | 'all')}
                  className="mt-1 w-full bg-muted border border-border rounded px-2 py-2 text-sm text-foreground"
                  disabled={statementType === 'customer' || statementType === 'supplier'}
                >
                  <option value="all">All</option>
                  <option value="customer">Customer</option>
                  <option value="supplier">Supplier</option>
                </select>
              </div>
              <div className="lg:col-span-2">
                <label className="text-xs text-muted-foreground">Contact</label>
                <SearchableSelect
                  value={selectedContactId}
                  onValueChange={setSelectedContactId}
                  options={contactSelectOptions}
                  placeholder="Select contact"
                  searchPlaceholder="Search by name or reference (e.g. Haseeb, CUS-)..."
                  emptyText={contactSelectOptions.length === 0 ? 'No contacts loaded.' : 'No contact found.'}
                  className="mt-1 bg-muted border-border"
                  filterFn={(option, search) => {
                    const q = search.trim().toLowerCase();
                    if (!q) return true;
                    const name = String(option.contactName || '').toLowerCase();
                    const code = String(option.contactCode || '').toLowerCase();
                    const label = String(option.name || '').toLowerCase();
                    return name.includes(q) || code.includes(q) || label.includes(q);
                  }}
                />
              </div>
            </>
          )}
          {statementType === 'worker' && (
            <div className="lg:col-span-2">
              <label className="text-xs text-muted-foreground">Worker</label>
              <select
                value={selectedWorkerId}
                onChange={(e) => setSelectedWorkerId(e.target.value)}
                className="mt-1 w-full bg-muted border border-border rounded px-2 py-2 text-sm text-foreground"
              >
                <option value="">Select worker</option>
                {workers
                  .filter((w) => w.id)
                  .map((w) => (
                  <option key={w.id} value={w.id!}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 lg:grid-cols-8 gap-3 items-end">
          <div>
            <label className="text-xs text-muted-foreground">Source module</label>
            <select value={sourceModuleFilter} onChange={(e) => setSourceModuleFilter(e.target.value)} className="mt-1 w-full bg-muted border border-border rounded px-2 py-2 text-sm text-foreground">
              {sourceModules.map((m) => <option key={m} value={m}>{m === 'all' ? 'All' : m}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Transaction type</label>
            <select value={transactionTypeFilter} onChange={(e) => setTransactionTypeFilter(e.target.value)} className="mt-1 w-full bg-muted border border-border rounded px-2 py-2 text-sm text-foreground">
              {transactionTypes.map((m) => <option key={m} value={m}>{m === 'all' ? 'All' : m}</option>)}
            </select>
          </div>
          <div>
            <label className="text-xs text-muted-foreground">Polarity</label>
            <select value={polarity} onChange={(e) => setPolarity(e.target.value as any)} className="mt-1 w-full bg-muted border border-border rounded px-2 py-2 text-sm text-foreground">
              <option value="all">All</option>
              <option value="debit">Only debit</option>
              <option value="credit">Only credit</option>
            </select>
          </div>
          <div className="md:col-span-2">
            <label className="text-xs text-muted-foreground">Search</label>
            <input value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} placeholder="Reference / description / party" className="mt-1 w-full bg-muted border border-border rounded px-2 py-2 text-sm text-foreground" />
          </div>
          <label className="text-xs text-muted-foreground flex items-center gap-2"><input type="checkbox" checked={includeReversals} onChange={(e) => setIncludeReversals(e.target.checked)} /> Include reversals</label>
          <label className="text-xs text-muted-foreground flex items-center gap-2"><input type="checkbox" checked={includeManualEntries} onChange={(e) => setIncludeManualEntries(e.target.checked)} /> Include manual</label>
          <label className="text-xs text-muted-foreground flex items-center gap-2"><input type="checkbox" checked={includeAdjustments} onChange={(e) => setIncludeAdjustments(e.target.checked)} /> Include adjustments</label>
        </div>

        <div className="flex flex-wrap items-center gap-3 py-1 border-t border-border/80 pt-3">
          <div className="flex items-center gap-2">
            <Switch
              id="statement-pres-audit"
              checked={statementPresentationAudit}
              onCheckedChange={setStatementPresentationAudit}
            />
            <Label htmlFor="statement-pres-audit" className="text-xs text-muted-foreground cursor-pointer">
              Row presentation: audit (full weight)
            </Label>
          </div>
          {!statementPresentationAudit && (
            <p className="text-xs text-amber-200/85 max-w-2xl">
              Effective: PF-14 <strong className="text-gray-200">transfer</strong> /{' '}
              <strong className="text-gray-200">amount delta</strong> rows are dimmed — same economic receipt, not duplicate
              business events. Turn audit on to emphasize every voucher equally.
            </p>
          )}
        </div>

        <div className="flex gap-2 justify-end">
          <Button variant="outline" size="sm" onClick={resetFilters} className="gap-1"><RotateCcw size={14} /> Reset</Button>
          <Button variant="outline" size="sm" onClick={applyFilters} className="gap-1"><Filter size={14} /> Apply</Button>
          <Button variant="outline" size="sm" onClick={handleExportPDF} className="gap-1"><FileText size={14} /> PDF</Button>
          <Button variant="outline" size="sm" onClick={handleExportExcel} className="gap-1"><FileSpreadsheet size={14} /> Excel</Button>
        </div>
      </div>

      <StatementScopeBanner
        statementLabel={
          isSupplierBusinessActive && supplierViewMode === 'business_history'
            ? `${(applied.selectedPartyName || 'Supplier')} — Business History`
            : accountingStatementModeLabel(applied.statementType)
        }
        periodLabel={`${startDate} → ${endDate}`}
        branchScopeLabel={branchScopeResolved}
        basisLabel={
          isSupplierBusinessActive && supplierViewMode === 'business_history'
            ? 'Supplier Business History: attributed GL on linked AP/legacy leaves. Opening is liability-style net of rows before Start; Official AP (2000 subtree) is unchanged on the other tab.'
            : applied.statementType === 'supplier'
              ? 'Supplier statement: GL on Accounts Payable (code 2000 and linked AP accounts) for this supplier — purchases, payments, openings, reversals per accountingService; summary uses the same rows as the table.'
              : applied.statementType === 'gl'
                ? 'Closing = official posted GL (Debit − Credit as of End date) — matches Trial Balance for this account. Table filters may hide rows without changing Closing.'
                : viewMode === 'effective'
                  ? 'Effective — rollup rules hide some reversals/adjustments; balance follows posted GL.'
                  : 'Audit — shows reversals/adjustments when the include checkboxes allow.'
        }
      />

      {isSupplierBusinessActive ? (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-foreground">
              {(applied.selectedPartyName || 'Supplier')} —{' '}
              {supplierViewMode === 'business_history' ? 'Business History' : 'Official AP'}
            </p>
            <div className="inline-flex rounded-md border border-border overflow-hidden text-xs">
              <button
                type="button"
                className={cn(
                  'px-3 py-1.5',
                  supplierViewMode === 'business_history'
                    ? 'bg-primary/20 text-foreground font-medium'
                    : 'bg-background text-muted-foreground hover:bg-muted/60',
                )}
                onClick={() => setSupplierViewMode('business_history')}
              >
                Business History
              </button>
              <button
                type="button"
                className={cn(
                  'px-3 py-1.5 border-l border-border',
                  supplierViewMode === 'official_ap'
                    ? 'bg-primary/20 text-foreground font-medium'
                    : 'bg-background text-muted-foreground hover:bg-muted/60',
                )}
                onClick={() => setSupplierViewMode('official_ap')}
              >
                Official AP
              </button>
            </div>
          </div>
          {supplierViewMode === 'business_history' && supplierBusinessHistory ? (
            <p className="text-xs text-muted-foreground">
              Source accounts from linked CoA leaves. Opening {supplierBusinessHistory.totals.opening.toLocaleString()} ·
              period Dr {supplierBusinessHistory.totals.periodDebit.toLocaleString()} / Cr{' '}
              {supplierBusinessHistory.totals.periodCredit.toLocaleString()} · closing{' '}
              {supplierBusinessHistory.totals.closing.toLocaleString()} · {supplierBusinessHistory.periodRows.length} period
              line(s). Official AP tab uses the unchanged 2000-subtree supplier loader.
            </p>
          ) : supplierViewMode === 'official_ap' ? (
            <p className="text-xs text-muted-foreground">
              Official AP remains the existing supplier AP (code 2000) statement — empty until an AP-SUP leaf exists for
              this contact.
            </p>
          ) : null}
        </div>
      ) : null}

      {applied.statementType === 'gl' && officialGlSummary ? (
        <ReportBasisBanner
          basis="official_gl"
          detail={
            displayFiltersActive && presentedEntries.length !== entries.length
              ? `Summary Closing Rs stays official as-of ${endDate} (matches Trial Balance). Displayed rows are filtered.`
              : `Summary Closing is Σ (Debit − Credit) through ${endDate} — same as Trial Balance net for this account.`
          }
        />
      ) : null}
      {(applied.statementType === 'customer' || applied.statementType === 'supplier') && (
        <ReportBasisBanner
          basis={viewMode === 'effective' ? 'effective_party' : 'audit_full'}
          detail={
            viewMode === 'effective'
              ? 'Rollup rules hide cancelled/void/audit-only chains; balance follows posted GL on visible rows.'
              : 'Shows reversals and adjustments when include checkboxes allow.'
          }
        />
      )}

      {attributedGl &&
      (applied.statementType === 'supplier' || applied.statementType === 'worker') &&
      attributedGl.components.length > 0 ? (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm space-y-2">
          <p className="font-medium text-foreground">Party-attributed GL components</p>
          <p className="text-xs text-muted-foreground">
            Official AP control total stays on 2000 only. Worker (2010/1180) and courier (203x) / legacy (210xxx)
            are listed separately so advances and deposits stay visible without mixing into AP. Each journal line
            is counted once; multi-party JEs stay split by line account link.
            {attributedGl.unresolvedLineCount > 0
              ? ` Unresolved attribution lines in scan: ${attributedGl.unresolvedLineCount}.`
              : ''}
          </p>
          <div className="flex flex-wrap gap-2">
            {attributedGl.components.map((c) => (
              <span
                key={c.component}
                className={`inline-flex rounded-md border px-2 py-0.5 text-xs ${
                  c.component === 'ap_2000'
                    ? 'border-primary/40 bg-primary/10 text-foreground'
                    : 'border-border bg-background text-muted-foreground'
                }`}
              >
                {c.label}: {c.lineCount} lines · net {formatCurrency(c.net)}
              </span>
            ))}
          </div>
          {attributedGl.components.some((c) => c.component !== 'ap_2000') ? (
            <label className="flex items-center gap-2 text-xs text-muted-foreground cursor-pointer w-fit">
              <input
                type="checkbox"
                checked={showAttributedOutsideOfficial}
                onChange={(e) => setShowAttributedOutsideOfficial(e.target.checked)}
                className="rounded border-gray-600"
              />
              Show linked history outside official AP/worker control in the table below (does not change Closing)
            </label>
          ) : null}
          <p className="text-[10px] text-muted-foreground">
            Operational open purchases / work / shipments are separate from these GL nets — do not force equality.
          </p>
        </div>
      ) : null}

      {showUnifiedPreviewTools ? (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer w-fit">
            <input
              type="checkbox"
              checked={unifiedPreviewEnabled}
              disabled={engineState.killSwitchActive}
              onChange={(e) => setUnifiedPreviewEnabled(e.target.checked)}
              className="rounded border-gray-600 disabled:opacity-50"
            />
            Unified engine preview (compare only)
          </label>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-xs"
            onClick={handleLoadMrJalilGolden}
          >
            Load MR JALIL
          </Button>
        </div>
      ) : null}

      {unifiedPreviewEnabled && showUnifiedPreviewTools ? (
        <AccountStatementUnifiedPreviewPanel
          statementType={applied.statementType}
          entityLabel={previewEntityLabel}
          previewTarget={previewTarget}
          previewResult={previewResult}
          diff={previewDiff}
          loading={previewLoading}
          error={previewError}
          engineState={engineState}
          previewBasis={previewBasis}
          onPreviewBasisChange={setPreviewBasis}
          displayFiltersActive={displayFiltersActive}
          legacyEngineLabel={previewLegacyLabel}
          viewMode={viewMode}
          previewCompareSource={previewCompareSource}
        />
      ) : null}

      {isArControlSelected && (
        <div className="rounded-lg border border-amber-700/50 bg-amber-950/30 px-4 py-3 text-sm text-amber-100 space-y-1">
          <p>
            Customer receipts belong on each customer&apos;s <strong>AR sub-ledger</strong>, not the parent 1100 control
            account. Use <strong>Customer Statement</strong> or select <strong>Receivable — customer name</strong> for
            party activity (e.g. Hasseb, Inayat).
          </p>
          {viewMode === 'effective' ? (
            <p className="text-xs text-amber-200/80">
              Effective view hides repaired mobile-rental leakage pairs (original + gl_correction offset). Enable{' '}
              <strong>Include adjustments</strong> for the full audit trail on 1100.
            </p>
          ) : (
            <p className="text-xs text-amber-200/80">
              Audit view shows all lines on control 1100 including gl_correction repairs. Party amounts are on AR-CUS*
              sub-ledgers after repair.
            </p>
          )}
        </div>
      )}

      <p className="text-sm text-muted-foreground">
        {selectedAccount && `${selectedAccount.code || ''} ${selectedAccount.name}`.trim()}
        {selectedPartyName
          ? applied.statementType === 'worker'
            ? ` · Worker: ${selectedPartyName}`
            : isSupplierBusinessActive && supplierViewMode === 'business_history'
              ? ` · ${(applied.selectedPartyName || 'Supplier')} — Business History`
              : ` · Party: ${selectedPartyName}`
          : ''}
      </p>

      {loading ? (
        <div className="flex items-center justify-center gap-2 py-2 text-xs text-blue-400">
          <Loader2 className="w-4 h-4 animate-spin" />
          Refreshing statement…
        </div>
      ) : null}

      <div className={cn('grid grid-cols-2 md:grid-cols-5 gap-3', loading && 'opacity-60 pointer-events-none')}>
        <div className="rounded-lg border border-border bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">Opening Balance</p>
          <p
            className={cn(
              'text-lg font-semibold',
              openingBalanceAttention !== 'none' ? 'text-rose-300' : 'text-foreground'
            )}
            title={partyBalanceAttentionTitle(openingBalanceAttention)}
          >
            {formatCurrency(summary.openingBalance)}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Total Debit</p><p className="text-lg font-semibold text-emerald-400">{formatCurrency(summary.totalDebit)}</p></div>
        <div className="rounded-lg border border-border bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Total Credit</p><p className="text-lg font-semibold text-rose-400">{formatCurrency(summary.totalCredit)}</p></div>
        <div className="rounded-lg border border-border bg-muted/40 p-3">
          <p className="text-xs text-muted-foreground">
            {applied.statementType === 'gl' ? 'Closing Balance (official GL)' : 'Closing Balance'}
          </p>
          <p
            className={cn(
              'text-lg font-semibold',
              closingBalanceAttention !== 'none' ? 'text-rose-300' : 'text-foreground'
            )}
            title={
              applied.statementType === 'gl'
                ? `Official posted GL as of ${endDate} (Debit − Credit). Matches Trial Balance for this account.`
                : partyBalanceAttentionTitle(closingBalanceAttention)
            }
          >
            {formatCurrency(summary.closingBalance)}
          </p>
        </div>
        <div className="rounded-lg border border-border bg-muted/40 p-3"><p className="text-xs text-muted-foreground">Transaction Count</p><p className="text-lg font-semibold text-foreground">{summary.txCount}</p></div>
      </div>

      <div className="overflow-auto rounded-xl border border-border bg-muted/40">
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2 py-12">
            <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
            <p className="text-xs text-muted-foreground">Refreshing statement…</p>
          </div>
        ) : (
          <table className="w-full text-base leading-snug">
            <thead className="border-b border-border bg-muted/50">
              <tr>
                <th className="p-3 text-left font-medium text-muted-foreground">Date</th>
                <th className="p-3 text-left font-medium text-muted-foreground">Reference</th>
                {isSupplierBusinessActive && supplierViewMode === 'business_history' ? (
                  <th
                    className="p-3 text-left font-medium text-muted-foreground max-w-[8rem]"
                    title="CoA leaf that carried this journal line (e.g. legacy 210017)."
                  >
                    Source Account
                  </th>
                ) : null}
                <th className="p-3 text-left font-medium text-muted-foreground">Branch</th>
                <th className="p-3 text-left font-medium text-muted-foreground max-w-[7rem]" title="Which product area posted this line (sales, purchases, accounting, …).">
                  Module
                </th>
                <th className="p-3 text-left font-medium text-muted-foreground w-36">Presentation</th>
                <th className="p-3 text-left font-medium text-muted-foreground">Contact / Party</th>
                <th className="p-3 text-left font-medium text-muted-foreground min-w-[20rem] w-[24rem] max-w-[32rem]">
                  Description
                </th>
                <th className="p-3 text-left font-medium text-muted-foreground max-w-[9rem]">Counter (GL)</th>
                <th className="p-3 text-left font-medium text-muted-foreground max-w-[10rem]">From → To</th>
                <th className="p-3 text-left font-medium text-muted-foreground max-w-[10rem]">Economic meaning</th>
                <th className="p-3 text-left font-medium text-muted-foreground">Economic event</th>
                <th
                  className="p-3 text-left font-medium text-muted-foreground max-w-[9rem]"
                  title="What business record this journal line is tied to (same information as the former “Source type” + “Edit target” columns, shown once)."
                >
                  JE link type
                </th>
                <th
                  className="p-3 text-left font-medium text-muted-foreground max-w-[14rem]"
                  title="Cash, bank, or wallet from the linked payment record; if none, the offsetting GL account."
                >
                  Settlement / payment account
                </th>
                <th className="p-3 text-right font-medium text-muted-foreground">Debit</th>
                <th className="p-3 text-right font-medium text-muted-foreground">Credit</th>
                <th
                  className="p-3 text-right font-medium text-muted-foreground"
                  title={
                    applied.statementType === 'customer'
                      ? 'Positive: customer owes you (normal AR). Red row: negative balance — credit in customer’s favour (you may owe them).'
                      : applied.statementType === 'supplier'
                        ? 'Positive: you owe supplier (normal AP). Red row: negative — prepaid or net credit from supplier (recoverable / review).'
                        : undefined
                  }
                >
                  Balance
                </th>
                <th
                  className="p-3 text-left font-medium text-muted-foreground max-w-[10rem]"
                  title="Journal document_type / row state (e.g. Reversed in audit mode). Not the same as Module or JE link type."
                >
                  Document type
                </th>
                <th className="p-3 text-right font-medium text-muted-foreground">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {presentedEntries.length === 0 ? (
                <tr>
                  <td
                    colSpan={isSupplierBusinessActive && supplierViewMode === 'business_history' ? 19 : 18}
                    className="p-6 text-center text-muted-foreground max-w-3xl mx-auto text-sm leading-relaxed"
                  >
                    {loadError || emptyPeriodMessage}
                  </td>
                </tr>
              ) : (
                presentedEntries.map((e, i) => {
                  const rowBalAtt = partyBalanceAttention(applied.statementType, e.displayRunningBalance);
                  return (
                  <tr
                    key={`${e.journal_entry_id}-${i}`}
                    className={cn(
                      'hover:bg-accent/30',
                      !statementPresentationAudit &&
                        (e.presentationKind === 'liquidity_transfer' || e.presentationKind === 'amount_delta') &&
                        'opacity-60'
                    )}
                  >
                    <td className="p-3 text-muted-foreground">
                      <div className="flex flex-col leading-tight">
                        <DateTimeDisplay date={e.date} dateOnly />
                        {e.created_at ? (
                          <span className="text-[10px] text-muted-foreground font-normal italic mt-0.5">
                            {formatTime(e.created_at)}
                          </span>
                        ) : null}
                      </div>
                    </td>
                    <td className="p-3 font-mono text-muted-foreground align-top">
                      <div className="flex flex-col gap-0.5 items-start max-w-[14rem]">
                        {e.journal_entry_id ? (
                          <button
                            type="button"
                            className="text-left text-sky-400 hover:text-sky-300 hover:underline"
                            onClick={() => {
                              const d = ledgerTransactionOpenEventDetail(e, false);
                              openStatementTransaction(d.referenceNumber, false, d.journalEntryId);
                            }}
                          >
                            {e.reference_number}
                          </button>
                        ) : (
                          e.reference_number
                        )}
                        {(() => {
                          const cashJe = e.payment_id ? primaryCashVoucherByPaymentId[e.payment_id] : '';
                          const cur = String(e.entry_no || e.reference_number || '').trim();
                          if (!cashJe || !cur || cashJe === cur) return null;
                          return (
                            <span
                              className="text-[11px] text-sky-300/90 font-sans leading-snug"
                              title="Primary payment journal (bank/cash side). PF-14 adjustment lines show a different voucher for the same payment."
                            >
                              Cash/bank voucher: {cashJe}
                            </span>
                          );
                        })()}
                      </div>
                    </td>
                    {isSupplierBusinessActive && supplierViewMode === 'business_history' ? (
                      <td className="p-3 font-mono text-xs text-muted-foreground align-top whitespace-nowrap">
                        {e.gl_account_code || '—'}
                      </td>
                    ) : null}
                    <td className="p-3 text-muted-foreground text-xs">{e.branch_name || e.branch_id || '—'}</td>
                    <td className="p-3 text-muted-foreground max-w-[7rem] break-words" title={e.source_module || undefined}>
                      {e.source_module || '—'}
                    </td>
                    <td className="p-3 text-[11px]">
                      <span
                        className={cn(
                          'inline-block rounded px-2 py-0.5 border text-muted-foreground',
                          e.presentationKind === 'liquidity_transfer' && 'border-sky-600/50 text-sky-300/95',
                          e.presentationKind === 'amount_delta' && 'border-amber-600/50 text-amber-200/90',
                          e.presentationKind === 'business_primary' && 'border-emerald-700/50 text-emerald-200/90',
                          e.presentationKind === 'reversal' && 'border-rose-700/50 text-rose-200/90',
                          !['liquidity_transfer', 'amount_delta', 'business_primary', 'reversal'].includes(e.presentationKind) &&
                            'border-border text-muted-foreground'
                        )}
                      >
                        {presentationLabel(e.presentationKind)}
                      </span>
                    </td>
                    <td className="p-3 text-foreground">
                      {e.payment_id
                        ? resolveStatementPartyDisplay({
                            entry: e,
                            partyByKey,
                            statementType: applied.statementType,
                            selectedContactId: applied.selectedContactId,
                            selectedWorkerId: applied.selectedWorkerId,
                            selectedPartyName,
                            workers,
                          }) || '—'
                        : '—'}
                    </td>
                    <td className="p-3 text-foreground min-w-[20rem] w-[24rem] max-w-[32rem] whitespace-normal break-words align-top leading-snug">
                      {e.description}
                    </td>
                    <td className="p-3 text-xs text-muted-foreground max-w-[9rem] leading-snug">{e.counter_account || '—'}</td>
                    <td className="p-3 text-xs text-muted-foreground max-w-[10rem] leading-snug">
                      {(() => {
                        const flow = deriveFromToForLedgerLine(e);
                        return (
                          <>
                            <span className="text-muted-foreground">From </span>
                            {flow.from}
                            <span className="text-muted-foreground mx-1">→</span>
                            {flow.to}
                          </>
                        );
                      })()}
                    </td>
                    <td className="p-3 text-[11px] text-muted-foreground max-w-[10rem] leading-snug">
                      {netEconomicMeaning(e, e.presentationKind)}
                    </td>
                    <td className="p-3 text-[10px] font-mono text-muted-foreground" title={e.economic_event_id ? String(e.economic_event_id) : ''}>
                      {e.economic_event_id ? `${String(e.economic_event_id).slice(0, 8)}…` : '—'}
                    </td>
                    <td
                      className="p-3 text-[11px] text-muted-foreground max-w-[9rem] align-top leading-snug"
                      title={
                        e.je_reference_type
                          ? `Raw journal reference type: ${e.je_reference_type}`
                          : 'No journal reference type on this line'
                      }
                    >
                      <span className="text-gray-200">
                        {glCorrectionDisplayByJeId[e.journal_entry_id] ||
                          editTargetTypeLabel(e.je_reference_type)}
                      </span>
                      {e.je_reference_type &&
                      editTargetTypeLabel(e.je_reference_type).replace(/\s/g, '_').toLowerCase() !==
                        e.je_reference_type.toLowerCase() ? (
                        <div className="text-[10px] font-mono text-muted-foreground mt-0.5 break-all">{e.je_reference_type}</div>
                      ) : null}
                    </td>
                    <td className="p-3 max-w-[14rem]">
                      {(() => {
                        const sd = settlementAccountForRow(e, paymentSettlementById, settlementColumnOpts);
                        return (
                          <div title={sd.glLineNote ? `GL line: ${sd.glLineNote}` : undefined}>
                            <div className="text-foreground font-medium leading-snug">{sd.primary}</div>
                            {sd.glLineNote ? (
                              <div className="text-[11px] text-muted-foreground mt-0.5 leading-snug">GL line: {sd.glLineNote}</div>
                            ) : null}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="p-3 text-right text-muted-foreground">{e.displayDebit ? formatCurrency(e.displayDebit) : '—'}</td>
                    <td className="p-3 text-right text-muted-foreground">{e.displayCredit ? formatCurrency(e.displayCredit) : '—'}</td>
                    <td
                      className={cn(
                        'p-3 text-right tabular-nums',
                        rowBalAtt === 'none'
                          ? 'font-medium text-foreground'
                          : 'font-semibold text-rose-300 bg-rose-950/35'
                      )}
                      title={partyBalanceAttentionTitle(rowBalAtt)}
                    >
                      {formatCurrency(e.displayRunningBalance)}
                    </td>
                    <td className="p-3 text-muted-foreground text-xs">{e.displayStatus}</td>
                    <td className="p-3 text-right">
                      {e.journal_entry_id ? (
                        <div className="flex flex-wrap justify-end gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 gap-1 text-muted-foreground hover:text-foreground"
                            onClick={() => {
                              const d = ledgerTransactionOpenEventDetail(e, false);
                              openStatementTransaction(d.referenceNumber, false, d.journalEntryId);
                            }}
                          >
                            <Eye className="h-3.5 w-3.5" />
                            View
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 gap-1 text-sky-400 hover:text-sky-300"
                            onClick={() => openStatementTransaction(e.journal_entry_id, true)}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            {e.payment_id ? 'Edit payment' : 'Edit'}
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                  );
                })
              )}
            </tbody>
          </table>
        )}
      </div>

      <div className="rounded-xl border border-border bg-muted/60 p-4">
        <h4 className="text-sm font-semibold text-foreground mb-2">Grand Totals</h4>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div><p className="text-muted-foreground">Period Debit Total</p><p className="text-emerald-400 font-semibold">{formatCurrency(summary.totalDebit)}</p></div>
          <div><p className="text-muted-foreground">Period Credit Total</p><p className="text-rose-400 font-semibold">{formatCurrency(summary.totalCredit)}</p></div>
          <div><p className="text-muted-foreground">Net Movement</p><p className="text-foreground font-semibold">{formatCurrency(summary.netMovement)}</p></div>
          <div>
            <p className="text-muted-foreground">
              {applied.statementType === 'gl' ? 'Closing (official GL)' : 'Closing Balance'}
            </p>
            <p
              className={cn(
                'font-semibold',
                closingBalanceAttention !== 'none' ? 'text-rose-300' : 'text-foreground'
              )}
              title={
                applied.statementType === 'gl'
                  ? `Official posted GL as of ${endDate} — matches Trial Balance`
                  : partyBalanceAttentionTitle(closingBalanceAttention)
              }
            >
              {formatCurrency(summary.closingBalance)}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
