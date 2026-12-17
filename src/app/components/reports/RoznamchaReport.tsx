/**
 * Roznamcha – Daily Cash Book (Pakistan/India style).
 * Cash In / Cash Out only (not Journal Debit/Credit).
 * Structure: Filters → Summary Cards → Cash Split → Roznamcha Table.
 */

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useAccountingReportReload } from '@/app/hooks/useAccountingReportReload';
import { useSupabase } from '@/app/context/SupabaseContext';
import { ReportActions } from './ReportActions';
import { PdfPreviewModal, type PdfPreviewOrientation } from '@/app/components/shared/PdfPreviewModal';
import { useReportExport } from './shared/useReportExport';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import { StatementLink } from './statement-quick-view/StatementQuickViewProvider';
import { CashBookReportPreview } from './shared/CashBookReportPreview';
import {
  buildRoznamchaPrintRows,
  buildRoznamchaSummaryStats,
  ROZNAMCHA_PRINT_COLUMNS,
  roznamchaDetailsForDisplay,
} from './shared/buildRoznamchaPrintPreview';
import { DateRangePicker } from '../ui/DateRangePicker';
import { Button } from '../ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover';
import { Checkbox } from '../ui/checkbox';
import { BranchSelector } from '@/app/components/layout/BranchSelector';
import { Switch } from '../ui/switch';
import { Label } from '../ui/label';
import { supabase } from '@/lib/supabase';
import {
  safeLocalStorageGetItem,
  safeLocalStorageSetItem,
  safeLocalStorageRemoveItem,
} from '@/app/lib/safeBrowserStorage';
import { formatRoznamchaRowDateTimeDisplay } from '@/app/utils/transactionEventDateTime';
import { useGlobalFilter } from '@/app/context/GlobalFilterContext';
import {
  WEEK_START_DAY_OPTIONS,
  getWeekRangeContaining,
  loadRoznamchaWeekStartsOn,
  saveRoznamchaWeekStartsOn,
  shiftWeek,
  type WeekStartsOn,
} from '@/app/utils/roznamchaWeekRange';
import {
  roznamchaJournalSubtitle,
  roznamchaRefDisplay,
  type AccountFilter,
  type RoznamchaResult,
  type RoznamchaRowWithBalance,
} from '@/app/services/roznamchaService';
import { paymentAccountFilterIds } from '@/app/lib/paymentAccountFilter';

type PaymentLeafOption = { id: string; label: string; parentId: string | null };
type PaymentParentGroup = { id: string; label: string; childIds: string[] };

function defaultPaymentAccountsStorageKey(companyId: string) {
  return `roznamcha-default-payment-accounts:${companyId}`;
}

function loadDefaultPaymentAccountIds(companyId: string): string[] {
  const raw = safeLocalStorageGetItem(defaultPaymentAccountsStorageKey(companyId));
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((x) => String(x || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function saveDefaultPaymentAccountIds(companyId: string, ids: string[]) {
  if (ids.length === 0) {
    safeLocalStorageRemoveItem(defaultPaymentAccountsStorageKey(companyId));
    return;
  }
  safeLocalStorageSetItem(defaultPaymentAccountsStorageKey(companyId), JSON.stringify(ids));
}
import { assertUnifiedMainLoaderSource } from '@/app/lib/r8R2LegacyMainRetired';
import { loadRoznamchaUnifiedMain } from '@/app/services/roznamchaUnifiedMainService';
import { loadRoznamchaLegacyShadowPreview } from '@/app/services/roznamchaLegacyShadowPreviewService';
import {
  resolveRoznamchaMainLoaderSource,
  effectiveRoznamchaMainLoaderSource,
} from '@/app/lib/resolveRoznamchaMainLoaderSource';
import {
  resolveRoznamchaPreviewCompareSource,
  buildRoznamchaPreviewCompareArgs,
} from '@/app/lib/resolveRoznamchaPreviewCompareSource';
import type { UnifiedLedgerRow } from '@/app/services/unifiedLedgerService';
import { accountService } from '@/app/services/accountService';
import { ReportBasisBanner } from '@/app/components/accounting/ReportBasisBanner';
import { canAccessRoznamchaUnifiedPreview } from '@/app/lib/roznamchaUnifiedPreviewAccess';
import {
  compareRoznamchaUnifiedPreview,
  defaultUnifiedBasisForRoznamcha,
  type RoznamchaUnifiedPreviewDiff,
} from '@/app/lib/roznamchaUnifiedPreviewDiff';
import { loadRoznamchaUnifiedPreview } from '@/app/services/roznamchaUnifiedPreviewService';
import { buildRoznamchaPreviewRpcScope } from '@/app/lib/roznamchaUnifiedPreviewScope';
import { useUnifiedLedgerEngineState } from '@/app/hooks/useUnifiedLedgerEngineState';
import { UNIFIED_LEDGER_SCREEN_IDS } from '@/app/lib/unifiedLedgerScreenFlags';
import type { UnifiedLedgerBasis } from '@/app/lib/unifiedLedgerBasisFilter';
import { RoznamchaUnifiedPreviewPanel } from '@/app/components/reports/RoznamchaUnifiedPreviewPanel';
import { DIN_CHINA_COMPANY_ID } from '@/app/lib/unifiedLedgerGoldenFixtures';
import { toast } from 'sonner';
import { useCheckPermission } from '@/app/hooks/useCheckPermission';
import { isTransactionActionPanelEnabled } from '@/app/lib/transactionActionRules';
import {
  buildSyntheticAccountingEntryFromRoznamchaRow,
  roznamchaAllowsUnifiedEdit,
  roznamchaRowHasActionTarget,
} from '@/app/lib/roznamchaTransactionActions';
import { useJournalTransactionActionHandlers } from '@/app/hooks/useJournalTransactionActionHandlers';
import { RoznamchaRowTransactionActions } from '@/app/components/reports/RoznamchaRowTransactionActions';
import { TransactionDetailModal } from '@/app/components/accounting/TransactionDetailModal';
import { TransactionConfirmDialog } from '@/app/components/accounting/TransactionConfirmDialog';
import { AttachmentViewer } from '@/app/components/shared/AttachmentViewer';
import { TransactionAttachmentIconButton } from '@/app/components/shared/TransactionAttachmentIconButton';
import { roznamchaRowHasAttachments } from '@/app/lib/roznamchaAttachments';
import type { TransactionAttachment } from '@/app/utils/transactionAttachments';
import { exportToExcel } from '@/app/utils/exportUtils';
import { useFormatCurrency } from '@/app/hooks/useFormatCurrency';
import { useFormatDate } from '@/app/hooks/useFormatDate';
import { DateTimeDisplay } from '../ui/DateTimeDisplay';
import { Loader2, BookOpen, Wallet, Building2, CreditCard, Smartphone, Search, ChevronLeft, ChevronRight, Calendar } from 'lucide-react';
import { Input } from '../ui/input';
import { cn } from '../ui/utils';
import { format, parseISO } from 'date-fns';
import { journalDescriptionForDisplay } from '@/app/utils/journalDescriptionDisplay';

function rowSortTimeKey(r: { time?: string | null }): string {
  const t = String(r.time || '').trim();
  if (t.length === 5) return `${t}:00`;
  if (t.length >= 8) return t.slice(0, 8);
  return '00:00:00';
}

/** Expense cash/bank/wallet movements (Shop Expense, EXP-*, extra_expense). */
function isRoznamchaExpenseRow(r: { referenceType?: string | null; type?: string }): boolean {
  const rt = String(r.referenceType || '').toLowerCase();
  if (rt === 'expense' || rt === 'extra_expense') return true;
  return String(r.type || '').toLowerCase().includes('expense');
}

/** Cash-book order: business date → time → ref → id (stable). */
function compareRoznamchaRowsChronological(
  a: RoznamchaRowWithBalance,
  b: RoznamchaRowWithBalance,
): number {
  const dateA = String(a.date || '');
  const dateB = String(b.date || '');
  if (dateA < dateB) return -1;
  if (dateA > dateB) return 1;
  const timeA = rowSortTimeKey(a);
  const timeB = rowSortTimeKey(b);
  if (timeA < timeB) return -1;
  if (timeA > timeB) return 1;
  const refA = String(a.journalEntryNo || a.ref || '');
  const refB = String(b.journalEntryNo || b.ref || '');
  if (refA < refB) return -1;
  if (refA > refB) return 1;
  const idA = String(a.id || '');
  const idB = String(b.id || '');
  if (idA < idB) return -1;
  if (idA > idB) return 1;
  return 0;
}

function AccountBadge({
  accountLabel,
  liquidity,
}: {
  accountLabel: string;
  liquidity?: 'cash' | 'bank' | 'wallet' | null;
}) {
  const label = accountLabel || '—';
  const icon =
    liquidity === 'cash' || label === 'Cash' ? (
      <Wallet className="w-3.5 h-3.5" />
    ) : liquidity === 'bank' || label === 'Bank' ? (
      <Building2 className="w-3.5 h-3.5" />
    ) : liquidity === 'wallet' || label === 'Wallet' || label === 'JazzCash' ? (
      <Smartphone className="w-3.5 h-3.5" />
    ) : (
      <CreditCard className="w-3.5 h-3.5" />
    );
  return (
    <span className={cn(
      'inline-flex items-center gap-1 bg-muted px-2 py-1 rounded-md text-sm',
      label === '—' ? 'text-muted-foreground' : 'text-gray-200'
    )}>
      {icon} {label}
    </span>
  );
}

export interface RoznamchaReportProps {
  /** When provided, use global filter date range instead of local picker (aligns with TopHeader). */
  globalStartDate?: string | null;
  globalEndDate?: string | null;
}

export const RoznamchaReport = ({ globalStartDate, globalEndDate }: RoznamchaReportProps = {}) => {
  const { companyId, branchId: contextBranchId, userRole } = useSupabase();
  const { setCustomDateRange, getDateRangeLabel } = useGlobalFilter();
  const reloadEpoch = useAccountingReportReload({ companyId, branchId: contextBranchId });
  const { canPostAccounting } = useCheckPermission();
  const useTransactionActionPanel = isTransactionActionPanelEnabled();
  const showRoznamchaActions = canPostAccounting && useTransactionActionPanel;
  const {
    busy: actionBusy,
    transactionReference,
    transactionJournalEntryIdHint,
    transactionDetailAutoEdit,
    transactionDetailAutoOpenTrace,
    transactionDetailScrollToAudit,
    clearTransactionDetail,
    setTransactionDetailAutoEdit,
    setTransactionDetailAutoOpenTrace,
    setTransactionDetailScrollToAudit,
    handleOpenJournalSourceDocument,
    openFromRoznamchaRow,
    handleJournalUndoLastChange,
    handleJournalCancelPayment,
    handleJournalCancelEntry,
    handleJournalCancelOrphan,
    pendingConfirm,
    dismissPendingConfirm,
    confirmPendingJournalAction,
  } = useJournalTransactionActionHandlers();
  const dataset = useDatasetSeal({
    companyId,
    branchId: contextBranchId,
    allBranches: contextBranchId === 'all' || !contextBranchId,
  });
  const reportExport = useReportExport({
    companyId,
    documentType: 'ledger',
    reportKind: 'roznamcha',
    datasetScope: dataset.scope,
  });
  const { formatCurrency } = useFormatCurrency();
  const [printOrientation, setPrintOrientation] = useState<PdfPreviewOrientation>('landscape');
  const { formatDate, formatDateTime } = useFormatDate();
  const today = new Date();
  const [dateRange, setDateRange] = useState<{ from?: Date; to?: Date }>({ from: today, to: today });
  const [accountFilter, setAccountFilter] = useState<AccountFilter>('all');
  /** Selected leaf payment account ids (empty = all). Parent toggle expands to child leaves. */
  const [paymentLedgerAccountIds, setPaymentLedgerAccountIds] = useState<string[]>([]);
  const [paymentAccountOptions, setPaymentAccountOptions] = useState<PaymentLeafOption[]>([]);
  const [paymentParentGroups, setPaymentParentGroups] = useState<PaymentParentGroup[]>([]);
  const [ledgerPickerOpen, setLedgerPickerOpen] = useState(false);
  const [datePopoverOpen, setDatePopoverOpen] = useState(false);
  /** When false, hide expense rows so sale receipts/balances are easier to scan. Default on = current behavior. */
  const [showExpenses, setShowExpenses] = useState(true);
  const paymentAccountOptionsRef = useRef(paymentAccountOptions);
  paymentAccountOptionsRef.current = paymentAccountOptions;
  const paymentLedgerFilter = useMemo(
    () => (paymentLedgerAccountIds.length > 0 ? paymentLedgerAccountIds : null),
    [paymentLedgerAccountIds],
  );
  const loadGenRef = useRef(0);
  const loadDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Default off: voided payments (e.g. reversed receipts) are excluded from cash book totals. */
  const [includeVoidedReversed, setIncludeVoidedReversed] = useState(false);
  const [dateSort, setDateSort] = useState<'asc' | 'desc'>('asc');
  const [pageSize, setPageSize] = useState(50);
  const [data, setData] = useState<RoznamchaResult | null>(null);
  const [mainLoaderSource, setMainLoaderSource] = useState<'legacy' | 'unified'>('legacy');
  const [mainUnifiedRows, setMainUnifiedRows] = useState<UnifiedLedgerRow[]>([]);
  const previewCompareSource = useMemo(
    () => resolveRoznamchaPreviewCompareSource(mainLoaderSource),
    [mainLoaderSource],
  );
  const [loading, setLoading] = useState(!!companyId);
  const [currentPage, setCurrentPage] = useState(1);
  /** When Accounting uses global header dates, still allow a local start/end (or single day) here */
  const [overrideGlobalDates, setOverrideGlobalDates] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [attachmentsDialogList, setAttachmentsDialogList] = useState<TransactionAttachment[] | null>(null);
  const [weekStartsOn, setWeekStartsOn] = useState<WeekStartsOn>(() => loadRoznamchaWeekStartsOn());
  const [weekAnchor, setWeekAnchor] = useState<Date>(() => {
    const t = new Date();
    t.setHours(0, 0, 0, 0);
    return t;
  });

  const showUnifiedPreviewTools = canAccessRoznamchaUnifiedPreview(userRole);
  const [unifiedPreviewEnabled, setUnifiedPreviewEnabled] = useState(false);
  const [previewBasis, setPreviewBasis] = useState<UnifiedLedgerBasis>('effective_party');
  const [previewResult, setPreviewResult] = useState<Awaited<ReturnType<typeof loadRoznamchaUnifiedPreview>> | null>(null);
  const [previewDiff, setPreviewDiff] = useState<RoznamchaUnifiedPreviewDiff | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const { state: engineState } = useUnifiedLedgerEngineState(companyId, {
    screenId: UNIFIED_LEDGER_SCREEN_IDS.ROZNAMCHA,
    screenPreview: unifiedPreviewEnabled,
  });

  useEffect(() => {
    if (!companyId) {
      setPaymentAccountOptions([]);
      setPaymentParentGroups([]);
      setPaymentLedgerAccountIds([]);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const list = await accountService.getPaymentAccountsOnly(companyId);
        if (cancelled) return;
        const leaves: PaymentLeafOption[] = (list || []).map(
          (a: { id: string; name?: string; code?: string; parent_id?: string | null }) => ({
            id: String(a.id),
            label: [a.code, a.name].filter(Boolean).join(' — ') || a.name || String(a.id),
            parentId: a.parent_id != null ? String(a.parent_id) : null,
          }),
        );
        setPaymentAccountOptions(leaves);

        const parentIds = [
          ...new Set(leaves.map((l) => l.parentId).filter((id): id is string => Boolean(id))),
        ];
        const groups: PaymentParentGroup[] = [];
        if (parentIds.length > 0) {
          const { data: parents } = await supabase
            .from('accounts')
            .select('id, name, code')
            .in('id', parentIds);
          if (cancelled) return;
          for (const p of parents || []) {
            const pid = String((p as { id?: string }).id || '');
            if (!pid) continue;
            const childIds = leaves.filter((l) => l.parentId === pid).map((l) => l.id);
            if (childIds.length === 0) continue;
            const code = (p as { code?: string }).code;
            const name = (p as { name?: string }).name;
            groups.push({
              id: pid,
              label: [code, name].filter(Boolean).join(' — ') || name || pid,
              childIds,
            });
          }
        }
        setPaymentParentGroups(groups);

        const saved = loadDefaultPaymentAccountIds(companyId).filter((id) =>
          leaves.some((l) => l.id === id),
        );
        setPaymentLedgerAccountIds(saved);
      } catch {
        if (!cancelled) {
          setPaymentAccountOptions([]);
          setPaymentParentGroups([]);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const orderedRows = useMemo(() => {
    if (!data?.rows?.length) return [];
    const copy = [...data.rows];
    copy.sort(compareRoznamchaRowsChronological);
    if (dateSort === 'desc') copy.reverse();
    return copy;
  }, [data?.rows, dateSort]);

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    let rows = orderedRows;
    if (!showExpenses) {
      rows = rows.filter((r) => !isRoznamchaExpenseRow(r));
    }
    if (!q) return rows;
    return rows.filter((r) => {
      const textHay = [
        r.ref,
        r.journalEntryNo,
        roznamchaRefDisplay(r),
        roznamchaJournalSubtitle(r),
        roznamchaDetailsForDisplay(r),
        r.referenceDisplay,
        r.partyLine,
        r.type,
        r.accountLabel,
        r.accountName,
        r.createdBy,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      if (textHay.includes(q)) return true;
      const amtHay = [
        r.amount,
        r.cashIn,
        r.cashOut,
        r.runningBalance,
      ]
        .map((n) => String(n ?? ''))
        .join(' ');
      return amtHay.includes(q.replace(/,/g, ''));
    });
  }, [orderedRows, searchTerm, showExpenses]);

  /** When expenses are hidden, totals match the visible list; otherwise use loaded period summary. */
  const displaySummary = useMemo(() => {
    if (!data?.summary) return null;
    if (showExpenses) return data.summary;
    const openingBalance = data.summary.openingBalance;
    let cashIn = 0;
    let cashOut = 0;
    for (const r of filteredRows) {
      cashIn += Number(r.cashIn) || 0;
      cashOut += Number(r.cashOut) || 0;
    }
    return {
      openingBalance,
      cashIn,
      cashOut,
      closingBalance: openingBalance + cashIn - cashOut,
    };
  }, [data?.summary, showExpenses, filteredRows]);

  const displayCashSplit = useMemo(() => {
    if (!data?.cashSplit) return null;
    if (showExpenses) return data.cashSplit;
    let cash = 0;
    let bank = 0;
    let wallet = 0;
    for (const r of filteredRows) {
      const net = (Number(r.cashIn) || 0) - (Number(r.cashOut) || 0);
      if (r.accountType === 'bank') bank += net;
      else if (r.accountType === 'wallet') wallet += net;
      else cash += net;
    }
    return { cash, bank, wallet, total: cash + bank + wallet };
  }, [data?.cashSplit, showExpenses, filteredRows]);

  const totalRows = filteredRows.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const paginatedRows = useMemo(() => {
    if (!filteredRows.length) return [];
    const start = (currentPage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, currentPage, pageSize]);

  const useGlobalRange = Boolean(globalStartDate && globalEndDate);
  const dateFrom = useMemo(() => {
    if (useGlobalRange && !overrideGlobalDates) {
      return (globalStartDate ?? '').slice(0, 10);
    }
    if (dateRange.from) return format(dateRange.from, 'yyyy-MM-dd');
    return '';
  }, [useGlobalRange, overrideGlobalDates, globalStartDate, dateRange.from]);

  const dateTo = useMemo(() => {
    if (useGlobalRange && !overrideGlobalDates) {
      return (globalEndDate ?? '').slice(0, 10);
    }
    if (dateRange.to) return format(dateRange.to, 'yyyy-MM-dd');
    if (dateRange.from) return format(dateRange.from, 'yyyy-MM-dd');
    return dateFrom;
  }, [useGlobalRange, overrideGlobalDates, globalEndDate, dateRange.to, dateRange.from, dateFrom]);

  useEffect(() => {
    if (!useGlobalRange || !overrideGlobalDates) return;
    if (dateRange.from && dateRange.to) return;
    try {
      const gs = globalStartDate?.slice(0, 10);
      const ge = globalEndDate?.slice(0, 10);
      if (gs && ge) {
        setDateRange({ from: parseISO(gs), to: parseISO(ge) });
      }
    } catch {
      /* keep existing range */
    }
  }, [useGlobalRange, overrideGlobalDates, globalStartDate, globalEndDate, dateRange.from, dateRange.to]);

  const activeWeekRange = useMemo(
    () => getWeekRangeContaining(weekAnchor, weekStartsOn),
    [weekAnchor, weekStartsOn],
  );

  const weekRangeLabel = useMemo(() => {
    const { startDate, endDate } = activeWeekRange;
    return `${format(startDate, 'EEE d MMM')} – ${format(endDate, 'EEE d MMM')}`;
  }, [activeWeekRange]);

  const applyWeekRange = useCallback(
    (range: { startDate: Date; endDate: Date }) => {
      setWeekAnchor(range.startDate);
      if (useGlobalRange) {
        setOverrideGlobalDates(false);
        setCustomDateRange(range.startDate, range.endDate);
        return;
      }
      setDateRange({ from: range.startDate, to: range.endDate });
    },
    [useGlobalRange, setCustomDateRange],
  );

  const goPrevWeek = useCallback(() => {
    applyWeekRange(shiftWeek(activeWeekRange, -1));
  }, [applyWeekRange, activeWeekRange]);

  const goNextWeek = useCallback(() => {
    applyWeekRange(shiftWeek(activeWeekRange, 1));
  }, [applyWeekRange, activeWeekRange]);

  const goThisWeek = useCallback(() => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    applyWeekRange(getWeekRangeContaining(today, weekStartsOn));
  }, [applyWeekRange, weekStartsOn]);

  const onWeekStartsOnChange = useCallback(
    (value: string) => {
      const next = Number(value) as WeekStartsOn;
      if (!Number.isInteger(next) || next < 0 || next > 6) return;
      setWeekStartsOn(next);
      saveRoznamchaWeekStartsOn(next);
      applyWeekRange(getWeekRangeContaining(weekAnchor, next));
    },
    [applyWeekRange, weekAnchor],
  );

  const weekNavigator = (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1 px-2.5 border-border text-muted-foreground"
          onClick={goPrevWeek}
          aria-label="Previous week"
        >
          <ChevronLeft className="h-4 w-4" />
          Prev
        </Button>
        <span className="text-sm font-medium text-foreground tabular-nums min-w-[11.5rem] text-center">
          {weekRangeLabel}
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 gap-1 px-2.5 border-border text-muted-foreground"
          onClick={goNextWeek}
          aria-label="Next week"
        >
          Next
          <ChevronRight className="h-4 w-4" />
        </Button>
        <button
          type="button"
          className="text-xs text-primary hover:underline underline-offset-2 px-1"
          onClick={goThisWeek}
        >
          This week
        </button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor="roznamcha-week-starts" className="text-xs text-muted-foreground shrink-0">
          Week starts
        </Label>
        <Select value={String(weekStartsOn)} onValueChange={onWeekStartsOnChange}>
          <SelectTrigger
            id="roznamcha-week-starts"
            className="h-8 w-[140px] bg-input-background border-border text-foreground text-xs"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {WEEK_START_DAY_OPTIONS.map(({ value, label }) => (
              <SelectItem key={value} value={String(value)}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </div>
  );

  const rowDateTime = (r: RoznamchaRowWithBalance) => {
    if (!r.date) return r.time || '—';
    return formatRoznamchaRowDateTimeDisplay(r.date, r.time || '');
  };

  const effectiveBranchId = contextBranchId === 'all' ? null : (contextBranchId || null);

  useEffect(() => {
    if (!includeVoidedReversed) {
      setPreviewBasis(defaultUnifiedBasisForRoznamcha(false));
    } else {
      setPreviewBasis(defaultUnifiedBasisForRoznamcha(true));
    }
  }, [includeVoidedReversed]);

  const loadUnifiedPreview = useCallback(async () => {
    if (!companyId || !unifiedPreviewEnabled || !data || !dateFrom || !dateTo) {
      setPreviewResult(null);
      setPreviewDiff(null);
      return;
    }
    if (engineState.killSwitchActive) {
      setPreviewResult(null);
      setPreviewDiff(null);
      setPreviewError('Unified preview disabled — kill switch active.');
      return;
    }

    const ledgerId = paymentLedgerFilter;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const compareSource = resolveRoznamchaPreviewCompareSource(mainLoaderSource);

      if (compareSource === 'legacy_shadow') {
        const shadow = await loadRoznamchaLegacyShadowPreview({
          companyId,
          branchId: effectiveBranchId,
          dateFrom,
          dateTo,
          accountFilter,
          includeVoidedReversed,
          paymentLedgerAccountId: ledgerId,
        });
        setPreviewResult({
          rows: [],
          unifiedRows: [],
          closingBalance: shadow.closingBalance,
          openingBalance: shadow.openingBalance,
          meta: {
            engine: 'legacy_gl',
            basis: previewBasis,
            featureFlagEnabled: true,
            shadowForce: true,
            queryDurationMs: 0,
            rowCount: shadow.legacy.rows.length,
            periodOpeningBalance: shadow.openingBalance,
            message: 'Legacy shadow compare — main table uses unified loader.',
          },
          basis: previewBasis,
          rpcScope: buildRoznamchaPreviewRpcScope({
            branchId: effectiveBranchId,
            dateFrom,
            dateTo,
            accountFilter,
            includeVoidedReversed,
          }),
          paymentAccountFilterApplied: paymentAccountFilterIds(ledgerId).length > 0,
        });
        const compareArgs = buildRoznamchaPreviewCompareArgs({
          compareSource,
          mainResult: data,
          mainUnifiedRows,
          shadowLegacy: shadow.legacy,
          shadowUnifiedRows: [],
          shadowClosingBalance: shadow.closingBalance,
          shadowOpeningBalance: shadow.openingBalance,
        });
        setPreviewDiff(
          compareRoznamchaUnifiedPreview({
            legacy: compareArgs.legacy,
            unifiedRows: compareArgs.unifiedRows,
            unifiedClosingBalance: compareArgs.unifiedClosingBalance,
            unifiedOpeningBalance: compareArgs.unifiedOpeningBalance,
          }),
        );
      } else {
        const preview = await loadRoznamchaUnifiedPreview({
          companyId,
          branchId: effectiveBranchId,
          dateFrom,
          dateTo,
          accountFilter,
          includeVoidedReversed,
          paymentLedgerAccountId: ledgerId,
          paymentAccountOptions,
          basis: previewBasis,
        });
        setPreviewResult(preview);
        if (preview.blockedByKillSwitch) {
          setPreviewDiff(null);
          setPreviewError(preview.blockReason ?? 'Unified preview blocked.');
          return;
        }
        const compareArgs = buildRoznamchaPreviewCompareArgs({
          compareSource,
          mainResult: data,
          mainUnifiedRows,
          shadowLegacy: data,
          shadowUnifiedRows: preview.unifiedRows,
          shadowClosingBalance: preview.closingBalance,
          shadowOpeningBalance: preview.openingBalance,
        });
        setPreviewDiff(
          compareRoznamchaUnifiedPreview({
            legacy: compareArgs.legacy,
            unifiedRows: compareArgs.unifiedRows,
            unifiedClosingBalance: compareArgs.unifiedClosingBalance,
            unifiedOpeningBalance: compareArgs.unifiedOpeningBalance,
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
    data,
    dateFrom,
    dateTo,
    effectiveBranchId,
    accountFilter,
    includeVoidedReversed,
    paymentLedgerFilter,
    paymentAccountOptions,
    previewBasis,
    engineState.killSwitchActive,
    mainLoaderSource,
    mainUnifiedRows,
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

  const handleLoadDinChinaPeriodHint = useCallback(() => {
    if (companyId !== DIN_CHINA_COMPANY_ID) {
      toast.message('DIN CHINA preset applies when logged into DIN CHINA tenant.');
      return;
    }
    toast.message('Use Roznamcha date range for DIN CHINA validation period. Preview compares legacy vs unified cash/bank ledger.');
  }, [companyId]);

  const displayFiltersActive = searchTerm.trim().length > 0 || dateSort !== 'asc' || pageSize !== 50;
  const paymentAccountFilterActive = paymentAccountFilterIds(paymentLedgerFilter).length > 0;

  const load = useCallback(async () => {
    const ticket = dataset.beginFetch();
    if (!companyId || !dateFrom || !dateTo) {
      setData(null);
      setLoading(false);
      return;
    }
    const gen = ++loadGenRef.current;
    const ledgerId = paymentLedgerFilter;
    setLoading(true);
    try {
      const resolved = await resolveRoznamchaMainLoaderSource(companyId);
      if (gen !== loadGenRef.current) return;
      const mainSource = effectiveRoznamchaMainLoaderSource(resolved);
      setMainLoaderSource(mainSource);

      assertUnifiedMainLoaderSource(mainSource);
      setMainUnifiedRows([]);
      const unified = await loadRoznamchaUnifiedMain({
        companyId,
        branchId: effectiveBranchId,
        dateFrom,
        dateTo,
        accountFilter,
        includeVoidedReversed,
        paymentLedgerAccountId: ledgerId,
        paymentAccountOptions: paymentAccountOptionsRef.current,
        basis: previewBasis,
        parityCompare: unifiedPreviewEnabled,
      });
      if (gen !== loadGenRef.current || !ticket.isCurrent()) return;
      setMainUnifiedRows(unified.unifiedRows);
      setData(unified);
      ticket.commit();
    } catch (err) {
      if (gen !== loadGenRef.current) return;
      console.error('[RoznamchaReport] load failed:', err);
      toast.error('Could not load Roznamcha. Try refreshing or widening the date range.');
      setData(null);
      setMainUnifiedRows([]);
    } finally {
      if (gen === loadGenRef.current) setLoading(false);
    }
  }, [
    companyId,
    effectiveBranchId,
    dateFrom,
    dateTo,
    accountFilter,
    includeVoidedReversed,
    paymentLedgerFilter,
    previewBasis,
    reloadEpoch,
    unifiedPreviewEnabled,
    dataset.beginFetch,
  ]);

  useEffect(() => {
    if (loadDebounceRef.current) clearTimeout(loadDebounceRef.current);
    loadDebounceRef.current = setTimeout(() => {
      void load();
    }, 180);
    return () => {
      if (loadDebounceRef.current) clearTimeout(loadDebounceRef.current);
    };
  }, [load]);
  useEffect(() => {
    if (currentPage > totalPages && totalPages >= 1) setCurrentPage(1);
  }, [currentPage, totalPages]);
  useEffect(() => {
    setCurrentPage(1);
  }, [dateFrom, dateTo, accountFilter, includeVoidedReversed, paymentLedgerFilter, dateSort, pageSize, overrideGlobalDates, searchTerm, showExpenses]);

  const selectedBranchLabel = contextBranchId === 'all' || !contextBranchId ? 'All Branches' : 'Selected branch';

  const dateTriggerLabel = useMemo(() => {
    if (!dateFrom && !dateTo) return 'Select dates';
    if (useGlobalRange && !overrideGlobalDates) {
      return `${getDateRangeLabel()} · ${dateFrom} → ${dateTo}`;
    }
    return `${dateFrom} → ${dateTo}`;
  }, [useGlobalRange, overrideGlobalDates, getDateRangeLabel, dateFrom, dateTo]);

  useEffect(() => {
    setPrintOrientation(reportExport.accountingPrintOptions.orientation);
  }, [reportExport.accountingPrintOptions.orientation]);

  const handleOpenPdfPreview = useCallback(async () => {
    await reportExport.openPreview();
  }, [reportExport]);

  const printOpts = reportExport.accountingPrintOptions;
  const periodLabel = dateFrom && dateTo ? `${dateFrom} → ${dateTo}` : '—';
  const generatedAt = useMemo(() => new Date().toLocaleString(), [reportExport.previewOpen]);

  const rozPrintPreview = useMemo(() => {
    if (!displaySummary) return null;
    return {
      summaryStats: buildRoznamchaSummaryStats(displaySummary, formatCurrency),
      rows: buildRoznamchaPrintRows(filteredRows, roznamchaDetailsForDisplay),
      openingBalance: formatCurrency(displaySummary.openingBalance),
      closingBalance: formatCurrency(displaySummary.closingBalance),
    };
  }, [displaySummary, filteredRows, formatCurrency]);

  const exportData = {
    title: `Roznamcha ${dateFrom} to ${dateTo} – ${selectedBranchLabel}`,
    subtitle: `Branch: ${selectedBranchLabel}. Payments and rental payments only. Same rows and totals as this screen.`,
    sheetName: 'Roznamcha',
    orientation: 'landscape' as const,
    scope: dataset.scope,
    columns: [
      { date: true, width: 22 },
      { text: true, width: 28 },
      { text: true, width: 42 },
      { text: true, width: 28 },
      { number: true, decimals: 2, width: 14 },
      { number: true, decimals: 2, width: 14 },
      { number: true, decimals: 2, width: 16 },
    ],
    headers: ['Date & Time', 'Ref / Journal', 'Details', 'Account', 'Cash In', 'Cash Out', 'Balance'],
    rows: data && displaySummary
      ? [
          ['Opening', '—', 'Opening Balance', '—', '', '', displaySummary.openingBalance],
          ...filteredRows.map((r: RoznamchaRowWithBalance) => {
            const meta = [r.referenceDisplay, r.partyLine, r.createdBy ? `by ${r.createdBy}` : ''].filter(Boolean).join(' • ');
            const jeSub = roznamchaJournalSubtitle(r);
            const refCol = jeSub ? `${roznamchaRefDisplay(r)}\n${jeSub}` : roznamchaRefDisplay(r);
            const clock = r.time && r.time.length >= 5 ? (r.time.length === 5 ? `${r.time}:00` : r.time.slice(0, 8)) : '00:00:00';
            return [
            r.date ? `${r.date.slice(0, 10)}T${clock}` : (r.time || ''),
            refCol,
            meta ? `${roznamchaDetailsForDisplay(r)}\n${meta}` : roznamchaDetailsForDisplay(r),
            (r.accountName ?? r.accountLabel) || '—',
            r.cashIn ?? '',
            r.cashOut ?? '',
            r.runningBalance ?? '',
          ];
          }),
          ['Closing', '—', 'Closing Balance', '—', displaySummary.cashIn, displaySummary.cashOut, displaySummary.closingBalance],
        ]
      : [],
  };

  return (
    <div
      className="space-y-6 animate-in slide-in-from-bottom-2 duration-300"
      data-roznamcha-main-loader={mainLoaderSource}
      data-roznamcha-preview-compare-source={unifiedPreviewEnabled ? previewCompareSource : undefined}
    >
      <ReportBasisBanner
        basis={includeVoidedReversed ? 'audit_full' : 'effective_party'}
        detail="Operational cash book — payments and rental_payments only (not full GL). Toggle voided rows for audit view."
      />

      {showUnifiedPreviewTools ? (
        <div className="flex flex-wrap items-center gap-3 no-print">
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
            onClick={handleLoadDinChinaPeriodHint}
          >
            Load DIN CHINA period
          </Button>
        </div>
      ) : null}

      {unifiedPreviewEnabled && showUnifiedPreviewTools ? (
        <RoznamchaUnifiedPreviewPanel
          dateFrom={dateFrom}
          dateTo={dateTo}
          branchLabel={selectedBranchLabel}
          accountFilter={accountFilter}
          includeVoidedReversed={includeVoidedReversed}
          paymentAccountFilterActive={paymentAccountFilterActive}
          previewResult={previewResult}
          diff={previewDiff}
          loading={previewLoading}
          error={previewError}
          engineState={engineState}
          previewBasis={previewBasis}
          onPreviewBasisChange={setPreviewBasis}
          displayFiltersActive={displayFiltersActive}
          previewCompareSource={previewCompareSource}
        />
      ) : null}

      <p className="text-xs text-muted-foreground border border-border/80 rounded-lg px-3 py-2 bg-input-background/40 max-w-3xl">
        Cash / bank / wallet receive &amp; pay only — from <strong className="text-muted-foreground">payments</strong> and{' '}
        <strong className="text-muted-foreground">rental_payments</strong> (not rental journal vouchers). One row per actual
        movement. Incoming receipts (sale, rental, manual) show as <strong className="text-muted-foreground">RCV-*</strong>;{' '}
        <strong className="text-muted-foreground">JE-*</strong> appears as a subtitle when linked.{' '}
        <span className="text-muted-foreground">
          Match header date range to payment_date; use All Branches and All accounts if a line is missing.
        </span>
      </p>
      <div className="no-print">
        <ReportActions
          title="Roznamcha"
          onPrint={() => void handleOpenPdfPreview()}
          onOpenPdfPreview={() => void handleOpenPdfPreview()}
          onExcel={() => exportToExcel(exportData, 'Roznamcha')}
          pdfLoading={reportExport.loadingBrand}
          onWhatsapp={() => {
            const s = data?.summary;
            reportExport.shareViaWhatsApp({
              title: 'Roznamcha (Daily Cash Book)',
              period: `${dateFrom} to ${dateTo}`,
              message: [
                'Roznamcha (Daily Cash Book)',
                `Period: ${dateFrom} to ${dateTo}`,
                s
                  ? `Opening: ${s.openingBalance.toLocaleString()} · In: ${s.cashIn.toLocaleString()} · Out: ${s.cashOut.toLocaleString()} · Closing: ${s.closingBalance.toLocaleString()}`
                  : '',
                `Rows shown: ${filteredRows.length}`,
              ]
                .filter(Boolean)
                .join('\n'),
            });
          }}
          previewContentRef={reportExport.printRef}
          previewDocumentType="ledger"
          previewReference={dateFrom && dateTo ? `Roznamcha-${dateFrom}-${dateTo}` : 'Roznamcha'}
        />
      </div>

      {reportExport.previewOpen && reportExport.brand && rozPrintPreview ? (
        <PdfPreviewModal
          open={reportExport.previewOpen}
          onClose={reportExport.closePreview}
          title="Roznamcha (Daily Cash Book)"
          documentType="ledger"
          reference={dateFrom && dateTo ? `Roznamcha-${dateFrom}-${dateTo}` : 'Roznamcha'}
          format={reportExport.printFormat}
          orientation={printOrientation}
          showOrientationToggle
          onOrientationChange={setPrintOrientation}
          pageNumbers={printOpts.showFooter}
        >
          <CashBookReportPreview
            brand={reportExport.brand}
            title="Roznamcha (Daily Cash Book)"
            periodLabel={periodLabel}
            branchScopeLabel={selectedBranchLabel}
            generatedAt={generatedAt}
            columns={ROZNAMCHA_PRINT_COLUMNS}
            rows={rozPrintPreview.rows}
            summaryStats={rozPrintPreview.summaryStats}
            openingBalance={rozPrintPreview.openingBalance}
            closingBalance={rozPrintPreview.closingBalance}
            fieldVisibility={printOpts.fieldVisibility}
            showHeader={printOpts.showHeader}
            showFooter={printOpts.showFooter}
            orientation={printOrientation}
            fontSize={printOpts.fontSize}
            dataListFontSize={printOpts.dataListFontSize}
            tableHeaderFontSize={printOpts.tableHeaderFontSize}
            summaryFontSize={printOpts.summaryFontSize}
            columnPaddingPx={printOpts.columnPaddingPx}
            showCurrencySymbol={printOpts.showCurrencySymbol}
            fontFamily={printOpts.fontFamily}
            margins={printOpts.margins}
          />
        </PdfPreviewModal>
      ) : null}

      <div ref={reportExport.printRef} className="sr-only">
        {reportExport.brand && rozPrintPreview ? (
          <CashBookReportPreview
            brand={reportExport.brand}
            title="Roznamcha (Daily Cash Book)"
            periodLabel={periodLabel}
            branchScopeLabel={selectedBranchLabel}
            generatedAt={generatedAt}
            columns={ROZNAMCHA_PRINT_COLUMNS}
            rows={rozPrintPreview.rows}
            summaryStats={rozPrintPreview.summaryStats}
            openingBalance={rozPrintPreview.openingBalance}
            closingBalance={rozPrintPreview.closingBalance}
            fieldVisibility={printOpts.fieldVisibility}
            showHeader={printOpts.showHeader}
            showFooter={printOpts.showFooter}
            orientation={printOrientation}
            fontSize={printOpts.fontSize}
            dataListFontSize={printOpts.dataListFontSize}
            tableHeaderFontSize={printOpts.tableHeaderFontSize}
            summaryFontSize={printOpts.summaryFontSize}
            columnPaddingPx={printOpts.columnPaddingPx}
            showCurrencySymbol={printOpts.showCurrencySymbol}
            fontFamily={printOpts.fontFamily}
            margins={printOpts.margins}
          />
        ) : null}
      </div>

      <div className="space-y-6">

      {/* 1. FILTERS — compact toolbar */}
      <div className="no-print rounded-xl border border-border bg-muted/40 p-3 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <Popover open={datePopoverOpen} onOpenChange={setDatePopoverOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="h-9 max-w-[min(100%,22rem)] justify-start gap-2 bg-input-background border-border text-foreground font-normal"
              >
                <Calendar className="h-4 w-4 shrink-0 text-muted-foreground" />
                <span className="truncate text-sm">{dateTriggerLabel}</span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-[22rem] p-3 space-y-3" align="start">
              <p className="text-sm font-medium text-foreground">Date range</p>
              {useGlobalRange ? (
                <>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {getDateRangeLabel()} · {globalStartDate?.slice(0, 10)} → {globalEndDate?.slice(0, 10)}
                    {!overrideGlobalDates ? ' (active)' : ' (overridden locally)'}
                  </p>
                  {weekNavigator}
                  <div className="flex items-center gap-2">
                    <Switch
                      id="roznamcha-override-global-dates"
                      checked={overrideGlobalDates}
                      onCheckedChange={setOverrideGlobalDates}
                    />
                    <Label htmlFor="roznamcha-override-global-dates" className="text-sm text-muted-foreground cursor-pointer">
                      Custom start / end (override)
                    </Label>
                  </div>
                  {overrideGlobalDates ? (
                    <DateRangePicker value={dateRange} onChange={setDateRange} placeholder="Start & end (or one day)" />
                  ) : null}
                </>
              ) : (
                <>
                  {weekNavigator}
                  <DateRangePicker
                    value={dateRange}
                    onChange={setDateRange}
                    placeholder="Start & end (same day = single date)"
                  />
                </>
              )}
            </PopoverContent>
          </Popover>

          <div className="min-w-[10rem] max-w-[14rem]">
            <BranchSelector variant="inline" showAllBranchesOption />
          </div>

          <Select value={accountFilter} onValueChange={(v: AccountFilter) => setAccountFilter(v)}>
            <SelectTrigger className="h-9 w-[8.5rem] bg-input-background border-border text-foreground">
              <SelectValue placeholder="Liquidity" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All liquidity</SelectItem>
              <SelectItem value="cash">Cash</SelectItem>
              <SelectItem value="bank">Bank</SelectItem>
              <SelectItem value="wallet">Wallet</SelectItem>
            </SelectContent>
          </Select>

          <Popover open={ledgerPickerOpen} onOpenChange={setLedgerPickerOpen}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                className="h-9 min-w-[9rem] max-w-[14rem] justify-between bg-input-background border-border text-foreground font-normal"
              >
                <span className="truncate text-sm">
                  {paymentLedgerAccountIds.length === 0
                    ? 'All accounts'
                    : paymentLedgerAccountIds.length === 1
                      ? paymentAccountOptions.find((o) => o.id === paymentLedgerAccountIds[0])?.label ||
                        '1 account'
                      : `${paymentLedgerAccountIds.length} accounts`}
                </span>
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-80 p-3 space-y-3" align="start">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-foreground">Payment accounts</p>
                <button
                  type="button"
                  className="text-xs text-blue-400 hover:text-blue-300"
                  onClick={() => setPaymentLedgerAccountIds([])}
                >
                  Clear
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-2 pr-1">
                {paymentParentGroups.map((group) => {
                  const selectedCount = group.childIds.filter((id) =>
                    paymentLedgerAccountIds.includes(id),
                  ).length;
                  const allSelected = selectedCount === group.childIds.length && group.childIds.length > 0;
                  const someSelected = selectedCount > 0 && !allSelected;
                  return (
                    <div key={group.id} className="space-y-1">
                      <label className="flex items-center gap-2 text-sm text-foreground cursor-pointer">
                        <Checkbox
                          checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                          onCheckedChange={(checked) => {
                            setPaymentLedgerAccountIds((prev) => {
                              const without = prev.filter((id) => !group.childIds.includes(id));
                              if (checked === true) return [...without, ...group.childIds];
                              return without;
                            });
                          }}
                        />
                        <span className="font-medium truncate">{group.label}</span>
                        <span className="text-[10px] text-muted-foreground">(parent)</span>
                      </label>
                      <div className="pl-6 space-y-1">
                        {group.childIds.map((childId) => {
                          const leaf = paymentAccountOptions.find((o) => o.id === childId);
                          if (!leaf) return null;
                          return (
                            <label
                              key={childId}
                              className="flex items-center gap-2 text-sm text-muted-foreground cursor-pointer"
                            >
                              <Checkbox
                                checked={paymentLedgerAccountIds.includes(childId)}
                                onCheckedChange={(checked) => {
                                  setPaymentLedgerAccountIds((prev) => {
                                    if (checked === true) {
                                      return prev.includes(childId) ? prev : [...prev, childId];
                                    }
                                    return prev.filter((id) => id !== childId);
                                  });
                                }}
                              />
                              <span className="truncate">{leaf.label}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                {paymentAccountOptions
                  .filter((l) => !l.parentId || !paymentParentGroups.some((g) => g.id === l.parentId))
                  .map((leaf) => (
                    <label
                      key={leaf.id}
                      className="flex items-center gap-2 text-sm text-foreground cursor-pointer"
                    >
                      <Checkbox
                        checked={paymentLedgerAccountIds.includes(leaf.id)}
                        onCheckedChange={(checked) => {
                          setPaymentLedgerAccountIds((prev) => {
                            if (checked === true) {
                              return prev.includes(leaf.id) ? prev : [...prev, leaf.id];
                            }
                            return prev.filter((id) => id !== leaf.id);
                          });
                        }}
                      />
                      <span className="truncate">{leaf.label}</span>
                    </label>
                  ))}
                {paymentAccountOptions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No payment accounts found.</p>
                ) : null}
              </div>
              <div className="flex gap-2 pt-1 border-t border-border">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className="flex-1"
                  disabled={!companyId}
                  onClick={() => {
                    if (!companyId) return;
                    saveDefaultPaymentAccountIds(companyId, paymentLedgerAccountIds);
                    toast.success(
                      paymentLedgerAccountIds.length === 0
                        ? 'Default cleared (all accounts)'
                        : 'Default payment accounts saved',
                    );
                  }}
                >
                  Save as default
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="flex-1"
                  disabled={!companyId}
                  onClick={() => {
                    if (!companyId) return;
                    saveDefaultPaymentAccountIds(companyId, []);
                    setPaymentLedgerAccountIds([]);
                    toast.message('Defaults reset');
                  }}
                >
                  Reset
                </Button>
              </div>
            </PopoverContent>
          </Popover>

          <label className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-input-background px-2.5 cursor-pointer shrink-0">
            <Checkbox
              id="roznamcha-show-expenses"
              checked={showExpenses}
              onCheckedChange={(v) => setShowExpenses(v === true)}
            />
            <span className="text-sm text-foreground whitespace-nowrap">Show expenses</span>
          </label>

          <Select value={dateSort} onValueChange={(v: 'asc' | 'desc') => setDateSort(v)}>
            <SelectTrigger className="h-9 w-[8.5rem] bg-input-background border-border text-foreground">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="asc">Oldest first</SelectItem>
              <SelectItem value="desc">Newest first</SelectItem>
            </SelectContent>
          </Select>

          <Select value={String(pageSize)} onValueChange={(v) => setPageSize(Number(v))}>
            <SelectTrigger className="h-9 w-[5.5rem] bg-input-background border-border text-foreground">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="25">25</SelectItem>
              <SelectItem value="50">50</SelectItem>
              <SelectItem value="100">100</SelectItem>
            </SelectContent>
          </Select>

          <div className="relative flex-1 min-w-[12rem] max-w-md">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground pointer-events-none" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Ref, party, amount…"
              className="pl-8 h-9 bg-input-background border-border text-foreground"
            />
          </div>

          <label className="inline-flex h-9 items-center gap-2 rounded-md border border-border bg-input-background px-2.5 cursor-pointer shrink-0">
            <Switch
              id="roznamcha-include-voided"
              checked={includeVoidedReversed}
              onCheckedChange={setIncludeVoidedReversed}
            />
            <span className="text-xs text-muted-foreground whitespace-nowrap">Voided</span>
          </label>
        </div>
        <p className="text-xs text-muted-foreground">
          Showing: {dateFrom} → {dateTo}
          {useGlobalRange && !overrideGlobalDates ? ' (top bar)' : ''}
          {useGlobalRange && overrideGlobalDates ? ' (custom)' : ''}
          {' · '}
          {selectedBranchLabel}
          {' · '}
          {accountFilter === 'all' ? 'All liquidity' : accountFilter}
          {paymentLedgerAccountIds.length > 0
            ? ` · ${
                paymentLedgerAccountIds.length === 1
                  ? paymentAccountOptions.find((o) => o.id === paymentLedgerAccountIds[0])?.label ||
                    '1 account'
                  : `${paymentLedgerAccountIds.length} accounts`
              }`
            : ''}
          {' · '}
          {totalRows} row{totalRows === 1 ? '' : 's'}
          {!showExpenses ? ' · Expenses hidden' : ''}
          {includeVoidedReversed ? ' · Voided shown' : ''}
        </p>
      </div>

      {loading && !data ? (
        <div className="flex justify-center py-16">
          <Loader2 className="w-10 h-10 text-blue-500 animate-spin" />
        </div>
      ) : data && displaySummary && displayCashSplit ? (
        <>
          {/* 2. SUMMARY CARDS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <SummaryCard
              title="Opening Balance"
              value={displaySummary.openingBalance}
              subtitle="yesterday closing"
            />
            <SummaryCard
              title="Cash In Today"
              value={displaySummary.cashIn}
              subtitle={!showExpenses ? 'visible rows (expenses hidden)' : 'total incoming'}
              variant="in"
            />
            <SummaryCard
              title="Cash Out Today"
              value={displaySummary.cashOut}
              subtitle={!showExpenses ? 'visible rows (expenses hidden)' : 'total outgoing'}
              variant="out"
            />
            <SummaryCard
              title="Closing Balance"
              value={displaySummary.closingBalance}
              subtitle="opening + in − out"
            />
          </div>

          {/* 3. CASH SPLIT */}
          <div className="rounded-xl border border-border bg-muted/40 p-4">
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Cash Split</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="flex items-center justify-between rounded-lg bg-input-background border border-border px-4 py-3">
                <span className="text-muted-foreground flex items-center gap-2">
                  <Wallet size={18} /> Cash
                </span>
                <span className="font-mono font-semibold text-foreground">
                  {displayCashSplit.cash.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-input-background border border-border px-4 py-3">
                <span className="text-muted-foreground flex items-center gap-2">
                  <Building2 size={18} /> Bank
                </span>
                <span className="font-mono font-semibold text-foreground">
                  {displayCashSplit.bank.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-input-background border border-border px-4 py-3">
                <span className="text-muted-foreground flex items-center gap-2">
                  <Smartphone size={18} /> Wallet
                </span>
                <span className="font-mono font-semibold text-foreground">
                  {displayCashSplit.wallet.toLocaleString()}
                </span>
              </div>
              <div className="flex items-center justify-between rounded-lg bg-muted border border-border px-4 py-3">
                <span className="text-muted-foreground flex items-center gap-2">
                  <CreditCard size={18} /> Total
                </span>
                <span className="font-mono font-bold text-foreground">
                  {displayCashSplit.total.toLocaleString()}
                </span>
              </div>
            </div>
          </div>

          {/* 4. ROZNAMCHA TABLE */}
          <div className="relative rounded-xl border border-border overflow-hidden bg-muted/40">
            {loading ? (
              <div
                className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-input-background/70 backdrop-blur-sm pointer-events-none"
                aria-live="polite"
                aria-busy="true"
              >
                <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
                <p className="text-sm text-muted-foreground">Loading roznamcha…</p>
              </div>
            ) : null}
            <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider p-4 border-b border-border">
              Roznamcha Table
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-base leading-snug">
                <thead className="bg-card text-muted-foreground border-b border-border">
                  <tr>
                    <th className="px-4 py-3 text-left font-medium w-40">Date & Time</th>
                    <th className="px-4 py-3 text-left font-medium w-36">Ref / Journal</th>
                    <th className="px-4 py-3 text-left font-medium">Details</th>
                    <th className="px-4 py-3 text-left font-medium w-24">Account</th>
                    <th className="px-4 py-3 text-right font-medium w-28">Cash In</th>
                    <th className="px-4 py-3 text-right font-medium w-28">Cash Out</th>
                    <th className="px-4 py-3 text-right font-medium w-32">Balance</th>
                    {showRoznamchaActions ? (
                      <th className="px-2 py-3 text-left font-medium w-12">Actions</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  <tr className="bg-muted/40">
                    <td className="px-4 py-3 text-muted-foreground">Opening</td>
                    <td className="px-4 py-3">—</td>
                    <td className="px-4 py-3 text-muted-foreground">Opening Balance</td>
                    <td className="px-4 py-3">—</td>
                    <td className="px-4 py-3 text-right">—</td>
                    <td className="px-4 py-3 text-right">—</td>
                    <td className="px-4 py-3 text-right font-mono text-foreground">
                      {displaySummary.openingBalance.toLocaleString()}
                    </td>
                    {showRoznamchaActions ? <td className="px-2 py-3 w-12" /> : null}
                  </tr>
                  {paginatedRows.map((r: RoznamchaRowWithBalance, i: number) => (
                    <tr
                      key={r.id}
                      className={cn(
                        'hover:bg-accent/30 transition-colors',
                        roznamchaRowHasActionTarget(r) ? 'cursor-pointer' : '',
                        i % 2 === 0 ? 'bg-muted/30' : 'bg-card/20'
                      )}
                      onClick={() => {
                        if (!roznamchaRowHasActionTarget(r) || actionBusy) return;
                        openFromRoznamchaRow(r);
                      }}
                    >
                      <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                        {r.date && r.time ? (
                          <DateTimeDisplay
                            date={new Date(r.date + 'T' + (r.time.length === 5 ? r.time + ':00' : r.time))}
                          />
                        ) : (
                          rowDateTime(r)
                        )}
                      </td>
                      <td className="px-4 py-3 align-top min-w-[7rem]">
                        <div className="font-mono text-muted-foreground">{roznamchaRefDisplay(r)}</div>
                        {roznamchaJournalSubtitle(r) ? (
                          <div className="text-xs text-muted-foreground mt-0.5 font-sans">{roznamchaJournalSubtitle(r)}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 max-w-xs">
                        <div className="inline-flex items-start gap-1 max-w-full">
                          <div className="font-medium text-foreground min-w-0">{roznamchaDetailsForDisplay(r)}</div>
                          {roznamchaRowHasAttachments(r) ? (
                            <TransactionAttachmentIconButton
                              onClick={() => setAttachmentsDialogList(r.attachments ?? [])}
                            />
                          ) : null}
                        </div>
                        {(r.referenceDisplay || r.partyLine || r.createdBy) && (
                          <div className="text-xs text-muted-foreground mt-0.5 leading-snug">
                            {[
                              journalDescriptionForDisplay(r.referenceDisplay, ''),
                              r.partyLine,
                              r.createdBy ? `by ${r.createdBy}` : '',
                            ]
                              .filter(Boolean)
                              .join(' • ')}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <AccountBadge accountLabel={r.accountName ?? r.accountLabel} liquidity={r.accountType} />
                        <StatementLink
                          entityId={r.paymentAccountId}
                          role={r.accountType === 'bank' ? 'bank' : r.accountType === 'wallet' ? 'wallet' : r.accountType === 'cash' ? 'cash' : 'gl'}
                          label={r.accountName ?? r.accountLabel}
                          branchId={effectiveBranchId}
                          dateFrom={dateFrom}
                          dateTo={dateTo}
                        />
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-[var(--erp-money-positive)]">
                        {r.cashIn > 0 ? r.cashIn.toLocaleString() : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-red-400">
                        {r.cashOut > 0 ? r.cashOut.toLocaleString() : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-foreground">
                        {r.runningBalance.toLocaleString()}
                      </td>
                      {showRoznamchaActions ? (
                        <td className="px-2 py-3 align-top w-12" onClick={(e) => e.stopPropagation()}>
                          {roznamchaRowHasActionTarget(r) ? (
                            <RoznamchaRowTransactionActions
                              row={r}
                              busy={actionBusy}
                              allowUnifiedEdit={roznamchaAllowsUnifiedEdit(r)}
                              onView={() => openFromRoznamchaRow(r)}
                              onEdit={() => openFromRoznamchaRow(r, { autoEdit: true })}
                              onOpenSourceDocument={() =>
                                void handleOpenJournalSourceDocument(buildSyntheticAccountingEntryFromRoznamchaRow(r))
                              }
                              onUndoLastChange={handleJournalUndoLastChange}
                              onCancelPayment={(id) => handleJournalCancelPayment(id, false)}
                              onCancelOrphan={(id, paymentId) =>
                                handleJournalCancelOrphan(id, paymentId ?? r.sourcePaymentId)
                              }
                              onCancelEntry={handleJournalCancelEntry}
                              onViewTrace={() => openFromRoznamchaRow(r, { autoTrace: true })}
                              onViewAudit={() => openFromRoznamchaRow(r, { scrollAudit: true })}
                            />
                          ) : null}
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-card border-t-2 border-border">
                  <tr>
                    <td colSpan={4} className="px-4 py-3 font-bold text-foreground">
                      Closing
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-[var(--erp-money-positive)]">
                      {displaySummary.cashIn.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-red-400">
                      {displaySummary.cashOut.toLocaleString()}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-foreground">
                      {displaySummary.closingBalance.toLocaleString()}
                    </td>
                    {showRoznamchaActions ? <td className="px-2 py-3 w-12" /> : null}
                  </tr>
                </tfoot>
              </table>
            </div>
            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-border bg-card">
                <p className="text-xs text-muted-foreground">
                  Showing {(currentPage - 1) * pageSize + 1}–{Math.min(currentPage * pageSize, totalRows)} of {totalRows}
                </p>
                <div className="flex items-center gap-1">
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 border-border text-muted-foreground"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  >
                    Previous
                  </Button>
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter((p) => p === 1 || p === totalPages || Math.abs(p - currentPage) <= 2)
                    .map((p, idx, arr) => (
                      <React.Fragment key={p}>
                        {idx > 0 && arr[idx - 1] !== p - 1 && <span className="px-1 text-muted-foreground">…</span>}
                        <button
                          type="button"
                          className={cn(
                            'h-8 min-w-[2rem] rounded px-2 text-sm font-medium',
                            p === currentPage ? 'bg-blue-600 text-white' : 'bg-muted text-muted-foreground hover:bg-muted'
                          )}
                          onClick={() => setCurrentPage(p)}
                        >
                          {p}
                        </button>
                      </React.Fragment>
                    ))}
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-8 border-border text-muted-foreground"
                    disabled={currentPage >= totalPages}
                    onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        </>
      ) : null}

      {!loading && (!data || orderedRows.length === 0) && (
        <div className="text-center py-16 rounded-xl border border-border bg-muted/30">
          <BookOpen className="w-16 h-16 mx-auto mb-4 text-muted-foreground" />
          <p className="text-muted-foreground">No cash transactions in this period</p>
          <p className="text-sm text-muted-foreground mt-1">Cash / Bank / Wallet receive &amp; pay only — one row per actual payment (not invoice totals).</p>
        </div>
      )}
      </div>

      {transactionReference ? (
        <TransactionDetailModal
          isOpen={!!transactionReference}
          onClose={clearTransactionDetail}
          referenceNumber={transactionReference}
          journalEntryIdHint={transactionJournalEntryIdHint ?? undefined}
          autoLaunchUnifiedEdit={transactionDetailAutoEdit}
          onAutoLaunchUnifiedEditConsumed={() => setTransactionDetailAutoEdit(false)}
          autoOpenPaymentTrace={transactionDetailAutoOpenTrace}
          onAutoOpenPaymentTraceConsumed={() => setTransactionDetailAutoOpenTrace(false)}
          autoScrollToAudit={transactionDetailScrollToAudit}
          onAutoScrollToAuditConsumed={() => setTransactionDetailScrollToAudit(false)}
        />
      ) : null}

      {pendingConfirm ? (
        <TransactionConfirmDialog
          open
          title={pendingConfirm.title}
          description={pendingConfirm.message}
          confirmLabel="Yes"
          cancelLabel="No"
          onConfirm={confirmPendingJournalAction}
          onCancel={dismissPendingConfirm}
        />
      ) : null}

      {attachmentsDialogList ? (
        <AttachmentViewer
          attachments={attachmentsDialogList}
          isOpen={!!attachmentsDialogList}
          onClose={() => setAttachmentsDialogList(null)}
        />
      ) : null}
    </div>
  );
};

function SummaryCard({
  title,
  value,
  subtitle,
  variant,
}: {
  title: string;
  value: number;
  subtitle: string;
  variant?: 'in' | 'out';
}) {
  return (
    <div
      className={cn(
        'rounded-xl border p-4',
        variant === 'in' && 'border-green-800/50 bg-green-950/20',
        variant === 'out' && 'border-red-800/50 bg-red-950/20',
        !variant && 'border-border bg-muted/40'
      )}
    >
      <p className="text-muted-foreground text-xs font-medium uppercase tracking-wider">{title}</p>
      <p
        className={cn(
          'text-xl font-bold mt-1 font-mono',
          variant === 'in' && 'text-[var(--erp-money-positive)]',
          variant === 'out' && 'text-red-400',
          !variant && 'text-foreground'
        )}
      >
        {value.toLocaleString()}
      </p>
      <p className="text-xs text-muted-foreground mt-0.5">{subtitle}</p>
    </div>
  );
}
