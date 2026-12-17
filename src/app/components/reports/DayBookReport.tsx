import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { useAccountingReportReload } from '@/app/hooks/useAccountingReportReload';
import { supabase } from '@/lib/supabase';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useFormatDate } from '@/app/hooks/useFormatDate';
import { formatDateTime as formatDateTimeUtil } from '@/app/utils/formatDate';
import { ReportActions } from './ReportActions';
import { PdfPreviewModal, type PdfPreviewOrientation } from '@/app/components/shared/PdfPreviewModal';
import { useReportExport } from './shared/useReportExport';
import { TabularReportPreview } from './shared/TabularReportPreview';
import { DateRangePicker } from '../ui/DateRangePicker';
import { DateTimeDisplay } from '../ui/DateTimeDisplay';
import { Button } from '../ui/button';
import { Loader2, BookOpen, ChevronDown, ChevronUp, ChevronsUpDown, Pencil, Search } from 'lucide-react';
import { cn } from '../ui/utils';
import { exportToExcel } from '@/app/utils/exportUtils';
import { StatementLink } from './statement-quick-view/StatementQuickViewProvider';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import { Input } from '../ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../ui/select';
import { stripJournalEditAuditSuffix } from '@/app/utils/journalDescriptionDisplay';
import { allowsDayBookUnifiedEdit } from '@/app/lib/journalEntryEditPolicy';
import {
  journalEntryPresentationFromHeader,
  presentationLabel,
  type JournalLinePresentationKind,
} from '@/app/lib/journalLinePresentation';
import { netEconomicMeaning } from '@/app/lib/accountFlowPresentation';
import { Switch } from '@/app/components/ui/switch';
import { Label } from '@/app/components/ui/label';
import { isCorrectionReversalReferenceType } from '@/app/lib/reportVisibilityContract';
import { ReportBasisBanner } from '@/app/components/accounting/ReportBasisBanner';
import { formatLocalDateYYYYMMDD } from '@/app/utils/localDate';
import { isStatementTimeoutMessage } from '@/app/lib/wideDateRangeClamp';
import {
  DAY_BOOK_JE_CHUNK,
  DAY_BOOK_MAX_JE_PAGES,
  resolveDayBookFetchRange,
} from '@/app/lib/dayBookFetchRange';

export interface DayBookEntry {
  id: string;
  /** journal_entries.id — use for unified edit / UUID lookup */
  journalEntryId: string;
  /** Raw journal_entries.reference_type (edit policy). */
  referenceTypeRaw: string;
  /** Phase 4: PF-14 / reversal classification for Effective vs Audit copy. */
  presentationKind: JournalLinePresentationKind;
  /** When set, row is settlement — editable from unified payment flow. */
  paymentId: string | null;
  /** Business / entry_date (primary for lists) */
  entryDate: Date;
  /** For audit: journal created_at */
  createdAt: Date;
  /** Display: date + time string (for export) */
  dateTime: string;
  time: string;
  voucher: string;
  account: string;
  description: string;
  debit: number;
  credit: number;
  type: 'Sale' | 'Purchase' | 'Expense' | 'Transfer' | 'Payment' | 'Journal' | 'Rental';
  /** Counterparty side label(s) for this line (other JE lines). */
  fromAccount: string;
  toAccount: string;
  economicMeaning: string;
  /** journal_entry_lines.account_id already loaded with the line. */
  accountId: string | null;
  /** True when a non-void correction_reversal JE references this journal header — same lock as Journal Entries. */
  hasActiveCorrectionReversal?: boolean;
  /** Voided voucher headers are excluded from balance checks (audit mode may still list them). */
  isVoid?: boolean;
}

function refTypeToDisplayType(ref: string): DayBookEntry['type'] {
  const m: Record<string, DayBookEntry['type']> = {
    sale: 'Sale',
    sale_adjustment: 'Sale', // PF-14: delta adjustments for edited sales; show as Sale
    payment_adjustment: 'Payment', // PF-14.1: payment amount edit delta; show as Payment
    purchase: 'Purchase',
    payment: 'Payment',
    expense: 'Expense',
    journal: 'Journal',
    rental: 'Rental',
    transfer: 'Transfer',
  };
  return m[ref?.toLowerCase() ?? ''] ?? 'Journal';
}

export interface DayBookReportProps {
  /** When provided, voucher number is clickable and opens transaction detail (e.g. in Accounting module). */
  onVoucherClick?: (voucher: string) => void;
  /** Opens the same unified transaction detail + editor flow using journal entry UUID. */
  onEditJournalEntry?: (journalEntryId: string) => void;
  /** When provided, use global filter date range instead of local picker (aligns with TopHeader). */
  globalStartDate?: string | null;
  globalEndDate?: string | null;
}

/** Same rule as `accountingService.getAccountLedger`: when a branch is selected, include that branch plus company-wide JEs (`branch_id` null). */
function journalEntriesBranchOrFilter(branchId: string | null | undefined): string | null {
  if (!branchId || branchId === 'all') return null;
  const bid = String(branchId).trim();
  const uuidOk = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(bid);
  if (!uuidOk) return null;
  return `branch_id.is.null,branch_id.eq.${bid}`;
}

export const DayBookReport = ({ onVoucherClick, onEditJournalEntry, globalStartDate, globalEndDate }: DayBookReportProps) => {
  const { companyId, branchId: contextBranchId } = useSupabase();
  const reloadEpoch = useAccountingReportReload({ companyId, branchId: contextBranchId });
  const dataset = useDatasetSeal({
    companyId,
    branchId: contextBranchId,
    allBranches: !contextBranchId || contextBranchId === 'all',
  });
  const reportExport = useReportExport({
    companyId,
    documentType: 'ledger',
    reportKind: 'day_book',
    datasetScope: dataset.scope,
  });
  const [printOrientation, setPrintOrientation] = useState<PdfPreviewOrientation>('landscape');
  const { dateFormat, timeFormat, timezone } = useFormatDate();
  const today = new Date();
  const [dateRange, setDateRange] = useState<{ from?: Date; to?: Date }>({
    from: today,
    to: today,
  });
  const [entries, setEntries] = useState<DayBookEntry[]>([]);
  const [loading, setLoading] = useState(!!companyId);
  const [journalHeaderCount, setJournalHeaderCount] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [truncationWarning, setTruncationWarning] = useState<string | null>(null);
  /** Phase 4: Audit = every line; Effective = same lines, transfer/delta rows visually de-emphasized + badges. */
  const [auditMode, setAuditMode] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | DayBookEntry['type']>('all');

  // Table sort: default by date+time descending (newest first)
  type DayBookSortKey =
    | 'date'
    | 'voucher'
    | 'presentation'
    | 'flow'
    | 'economic'
    | 'account'
    | 'description'
    | 'debit'
    | 'credit'
    | 'type';
  const [sortKey, setSortKey] = useState<DayBookSortKey>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const branchOrFilter = useMemo(
    () => journalEntriesBranchOrFilter(contextBranchId),
    [contextBranchId]
  );
  const branchScopeLabel =
    !contextBranchId || contextBranchId === 'all' ? 'All branches' : 'Selected branch + company-wide JEs';

  const useGlobalRange = Boolean(globalStartDate && globalEndDate);
  const rawDateFrom = useGlobalRange
    ? (globalStartDate ?? '').slice(0, 10)
    : dateRange.from
      ? formatLocalDateYYYYMMDD(dateRange.from)
      : '';
  const rawDateTo = useGlobalRange
    ? (globalEndDate ?? '').slice(0, 10)
    : dateRange.to
      ? formatLocalDateYYYYMMDD(dateRange.to)
      : rawDateFrom;
  const { dateFrom, dateTo } =
    rawDateFrom && rawDateTo
      ? resolveDayBookFetchRange(rawDateFrom, rawDateTo)
      : { dateFrom: rawDateFrom, dateTo: rawDateTo };

  useEffect(() => {
    if (!companyId || !dateFrom || !dateTo) {
      setEntries([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const ticket = dataset.beginFetch();
    setLoading(true);
    setLoadError(null);
    setTruncationWarning(null);
    (async () => {
      // Chunked fetch over the full selected range (no year clamp). Soft page ceiling only.
      const JE_CHUNK = DAY_BOOK_JE_CHUNK;
      const MAX_JE_PAGES = DAY_BOOK_MAX_JE_PAGES;
      const allHeaders: Array<Record<string, unknown>> = [];
      let offset = 0;
      let page = 0;
      let fetchError: { message: string } | null = null;
      let hitTruncationCap = false;
      try {
        // Newest-first pages (same as Journal list), then chronological for display.
        // Headers only, then lines without accounts embed, then account name lookup.
        while (page < MAX_JE_PAGES) {
          let q = supabase
            .from('journal_entries')
            .select(
              'id, entry_no, entry_date, description, reference_type, created_at, payment_id, action_fingerprint, economic_event_id, is_void, total_debit, total_credit'
            )
            .eq('company_id', companyId)
            .gte('entry_date', dateFrom)
            .lte('entry_date', dateTo);
          if (branchOrFilter) {
            q = q.or(branchOrFilter);
          }
          if (!auditMode) {
            q = q.or('is_void.is.null,is_void.eq.false');
          }
          const { data: chunk, error } = await q
            .order('entry_date', { ascending: false })
            .order('created_at', { ascending: false })
            .range(offset, offset + JE_CHUNK - 1);
          if (error) {
            fetchError = error;
            break;
          }
          const rows = (chunk || []) as Array<Record<string, unknown>>;
          if (rows.length === 0) break;

          const pageIds = rows
            .map((r) => String(r.id || '').trim())
            .filter(Boolean);
          const rawLines: Array<Record<string, unknown>> = [];
          for (let i = 0; i < pageIds.length; i += 80) {
            const idChunk = pageIds.slice(i, i + 80);
            const { data: lineRows, error: lineErr } = await supabase
              .from('journal_entry_lines')
              .select('id, journal_entry_id, account_id, debit, credit, description')
              .in('journal_entry_id', idChunk);
            if (lineErr) {
              fetchError = lineErr;
              break;
            }
            rawLines.push(...((lineRows || []) as Array<Record<string, unknown>>));
          }
          if (fetchError) break;

          const accountIds = [
            ...new Set(
              rawLines
                .map((l) => String(l.account_id || '').trim())
                .filter(Boolean)
            ),
          ];
          const accountById = new Map<string, { name?: string; code?: string }>();
          for (let i = 0; i < accountIds.length; i += 150) {
            const accChunk = accountIds.slice(i, i + 150);
            const { data: accRows, error: accErr } = await supabase
              .from('accounts')
              .select('id, name, code')
              .in('id', accChunk);
            if (accErr) {
              fetchError = accErr;
              break;
            }
            for (const a of accRows || []) {
              const id = String((a as { id?: string }).id || '');
              if (id) {
                accountById.set(id, {
                  name: (a as { name?: string }).name,
                  code: (a as { code?: string }).code,
                });
              }
            }
          }
          if (fetchError) break;

          const linesByJe = new Map<string, Array<Record<string, unknown>>>();
          for (const lr of rawLines) {
            const jid = String(lr.journal_entry_id || '');
            if (!jid) continue;
            const aid = String(lr.account_id || '');
            const acc = aid ? accountById.get(aid) : undefined;
            const arr = linesByJe.get(jid) || [];
            arr.push({ ...lr, account: acc || null });
            linesByJe.set(jid, arr);
          }

          for (const row of rows) {
            const jid = String(row.id || '');
            allHeaders.push({ ...row, lines: linesByJe.get(jid) || [] });
          }
          page += 1;
          if (rows.length < JE_CHUNK) break;
          if (page >= MAX_JE_PAGES) {
            hitTruncationCap = true;
            break;
          }
          offset += JE_CHUNK;
        }

        if (cancelled) return;
        if (fetchError) {
          setEntries([]);
          setJournalHeaderCount(0);
          const msg = fetchError.message || 'Failed to load Day Book';
          setLoadError(
            isStatementTimeoutMessage(msg)
              ? `${msg} — Day Book timed out on this wide range. Narrow the header date filter and retry.`
              : msg,
          );
          return;
        }

        // Chronological for Day Book table / print after newest-first fetch pages.
        const data = [...allHeaders].sort((a, b) => {
          const da = String(a.entry_date || '');
          const db = String(b.entry_date || '');
          if (da !== db) return da.localeCompare(db);
          return String(a.created_at || '').localeCompare(String(b.created_at || ''));
        });
        setJournalHeaderCount(data.length);
        if (hitTruncationCap) {
          setTruncationWarning(
            `Showing the ${MAX_JE_PAGES * JE_CHUNK} most recent journal vouchers in this range. Narrow the date range to see more.`
          );
        }

      const jeIds = data.map((j: { id?: string }) => String(j.id || '').trim()).filter(Boolean);
      const reversedOriginalIds = new Set<string>();
      for (let i = 0; i < jeIds.length; i += 150) {
        const chunk = jeIds.slice(i, i + 150);
        const { data: revParents } = await supabase
          .from('journal_entries')
          .select('reference_id')
          .eq('company_id', companyId)
          .eq('reference_type', 'correction_reversal')
          .in('reference_id', chunk)
          .or('is_void.is.null,is_void.eq.false');
        for (const r of revParents || []) {
          const rid = (r as { reference_id?: string }).reference_id;
          if (rid) reversedOriginalIds.add(String(rid));
        }
      }

      if (cancelled) return;

      const list: DayBookEntry[] = [];
      for (const je of data || []) {
        const refTypeHeader = String(je.reference_type ?? '');
        if (!auditMode && isCorrectionReversalReferenceType(refTypeHeader)) continue;
        const lines =
          (je.lines as Array<{
            id?: string;
            account_id?: string;
            debit?: number;
            credit?: number;
            description?: string;
            account?: { name?: string; code?: string } | { name?: string; code?: string }[] | null;
          }>) ?? [];
        const createdAt = je.created_at ? new Date(je.created_at as string) : new Date();
        const entryDate = je.entry_date
          ? new Date(String(je.entry_date).slice(0, 10) + 'T12:00:00')
          : createdAt;
        const dateTimeStr = formatDateTimeUtil(createdAt, dateFormat, timeFormat, timezone);
        const timeStr = createdAt.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
        const voucher = String(je.entry_no ?? `JE-${String(je.id ?? '').slice(0, 8)}`);
        const isVoid = (je as { is_void?: boolean | null }).is_void === true;
        // PF-14.3B: Make clear in Day Book that these are edit adjustments for the same document, not new sales
        const refType = String(je.reference_type ?? '');
        const fp = String((je as { action_fingerprint?: string }).action_fingerprint || '');
        const presentationKind = journalEntryPresentationFromHeader(refType, fp);
        const payId = je.payment_id != null && String(je.payment_id).trim() ? String(je.payment_id) : null;
        const descSuffix =
          refType === 'sale_adjustment'
            ? ' (sale edit)'
            : refType === 'payment_adjustment'
              ? ' (payment edit)'
              : refType === 'correction_reversal'
                ? ' (Reversal — audit)'
                : '';
        const desc = stripJournalEditAuditSuffix(String(je.description ?? '')) + descSuffix;
        const type = refTypeToDisplayType(refType);

        type Fmt = { lineId: string; debit: number; credit: number; accountStr: string; lineDesc: string; accountId: string | null };
        const formatted: Fmt[] = [];
        let lineIdx = 0;
        for (const line of lines) {
          const debit = Number(line.debit ?? 0);
          const credit = Number(line.credit ?? 0);
          if (debit === 0 && credit === 0) continue;
          const acc = line.account;
          const accObj = Array.isArray(acc) ? (acc[0] as { name?: string; code?: string }) : (acc as { name?: string; code?: string } | null);
          const accountName = accObj?.name;
          const code = accObj?.code != null && String(accObj.code).trim() !== '' ? String(accObj.code).trim() : '';
          const accountNameStr = accountName
            ? code
              ? `${accountName} (${code})`
              : accountName
            : 'Unknown Account';
          const lineId = line.id != null ? String(line.id) : `i${lineIdx}`;
          lineIdx += 1;
          formatted.push({
            accountId: line.account_id != null && String(line.account_id).trim() ? String(line.account_id) : null,
            lineId,
            debit,
            credit,
            accountStr: accountNameStr,
            lineDesc: String(line.description ?? desc),
          });
        }

        for (const row of formatted) {
          const others = formatted.filter((x) => x.lineId !== row.lineId);
          const counterLabel = others.map((o) => o.accountStr).join(' · ') || '—';
          let fromAccount = '—';
          let toAccount = '—';
          if (row.debit > 0) {
            fromAccount = counterLabel;
            toAccount = row.accountStr;
          } else if (row.credit > 0) {
            fromAccount = row.accountStr;
            toAccount = counterLabel;
          }
          const meaning = netEconomicMeaning(
            {
              debit: row.debit,
              credit: row.credit,
              account_name: row.accountStr,
              counter_account: counterLabel,
              description: row.lineDesc,
              je_reference_type: refType,
              je_action_fingerprint: fp,
              source_module: type === 'Payment' ? 'Payment' : undefined,
            },
            presentationKind
          );
          list.push({
            id: `${je.id}-${row.lineId}`,
            journalEntryId: String(je.id),
            referenceTypeRaw: refType,
            presentationKind,
            paymentId: payId,
            entryDate,
            createdAt,
            dateTime: dateTimeStr,
            time: timeStr,
            voucher,
            account: row.accountStr,
            description: row.lineDesc,
            debit: row.debit,
            credit: row.credit,
            type,
            fromAccount,
            toAccount,
            economicMeaning: meaning,
            accountId: row.accountId,
            hasActiveCorrectionReversal: Boolean(je.id && reversedOriginalIds.has(String(je.id))),
            isVoid,
          });
        }
      }
        setEntries(list);
        if (!cancelled) ticket.commit();
      } catch (err) {
        if (!cancelled) {
          setEntries([]);
          setJournalHeaderCount(0);
          setLoadError(err instanceof Error ? err.message : 'Failed to load Day Book');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [companyId, dateFrom, dateTo, branchOrFilter, auditMode, dateFormat, timeFormat, timezone, reloadEpoch, dataset.beginFetch]);

  const getSortValue = (e: DayBookEntry, key: DayBookSortKey): string | number => {
    switch (key) {
      case 'date':
        return e.entryDate.getTime();
      case 'voucher':
        return (e.voucher ?? '').toLowerCase();
      case 'presentation':
        return presentationLabel(e.presentationKind).toLowerCase();
      case 'flow':
        return `${e.fromAccount} ${e.toAccount}`.toLowerCase();
      case 'economic':
        return (e.economicMeaning ?? '').toLowerCase();
      case 'account':
        return (e.account ?? '').toLowerCase();
      case 'description':
        return (e.description ?? '').toLowerCase();
      case 'debit':
        return e.debit;
      case 'credit':
        return e.credit;
      case 'type':
        return (e.type ?? '').toLowerCase();
      default:
        return '';
    }
  };

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return entries.filter((e) => {
      if (typeFilter !== 'all' && e.type !== typeFilter) return false;
      if (!q) return true;
      const amountStr = String(e.debit > 0 ? e.debit : e.credit);
      const hay = [
        e.voucher,
        e.account,
        e.description,
        e.fromAccount,
        e.toAccount,
        e.economicMeaning,
        e.type,
        amountStr,
      ]
        .join(' ')
        .toLowerCase();
      return hay.includes(q);
    });
  }, [entries, searchTerm, typeFilter]);

  const sortedEntries = useMemo(() => {
    const dir = sortDir === 'asc' ? 1 : -1;
    return [...filteredEntries].sort((a, b) => {
      const va = getSortValue(a, sortKey);
      const vb = getSortValue(b, sortKey);
      const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb));
      return cmp * dir;
    });
  }, [filteredEntries, sortKey, sortDir]);

  const balanceEntries = useMemo(
    () => filteredEntries.filter((e) => !e.isVoid),
    [filteredEntries]
  );
  const voidRowCount = entries.length - balanceEntries.length;
  const totalDebit = balanceEntries.reduce((s, e) => s + e.debit, 0);
  const totalCredit = balanceEntries.reduce((s, e) => s + e.credit, 0);
  const difference = totalDebit - totalCredit;
  const ROUNDING_TOLERANCE = 0.02;
  const isBalanced = Math.abs(difference) < ROUNDING_TOLERANCE;

  const PAGE_SIZE = 50;
  const [currentPage, setCurrentPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(sortedEntries.length / PAGE_SIZE));
  const paginatedEntries = useMemo(() => {
    const start = (currentPage - 1) * PAGE_SIZE;
    return sortedEntries.slice(start, start + PAGE_SIZE);
  }, [sortedEntries, currentPage, PAGE_SIZE]);
  useEffect(() => {
    if (currentPage > totalPages && totalPages >= 1) setCurrentPage(1);
  }, [currentPage, totalPages]);
  useEffect(() => {
    setCurrentPage(1);
  }, [dateFrom, dateTo, sortKey, sortDir, branchOrFilter, searchTerm, typeFilter]);

  // Analyse: which vouchers are unbalanced (sum of debit - sum of credit per voucher)
  const unbalancedVoucherDetails = useMemo(() => {
    const byVoucherMap = new Map<string, { debit: number; credit: number }>();
    for (const e of balanceEntries) {
      const cur = byVoucherMap.get(e.voucher) ?? { debit: 0, credit: 0 };
      cur.debit += e.debit;
      cur.credit += e.credit;
      byVoucherMap.set(e.voucher, cur);
    }
    return [...byVoucherMap.entries()]
      .map(([voucher, v]) => ({
        voucher,
        debit: v.debit,
        credit: v.credit,
        diff: v.debit - v.credit,
      }))
      .filter((row) => Math.abs(row.diff) >= ROUNDING_TOLERANCE)
      .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff));
  }, [balanceEntries]);
  const unbalancedVouchers = unbalancedVoucherDetails.map((r) => r.voucher);

  const exportData = {
    headers: [
      'Txn date',
      'Posted',
      'Voucher #',
      'Presentation',
      'From account',
      'To account',
      'Economic meaning',
      'Account (line)',
      'Description',
      'Debit (₨)',
      'Credit (₨)',
      'Type',
    ],
    rows: sortedEntries.map((e) => [
      e.entryDate.toISOString().slice(0, 10),
      e.dateTime,
      e.voucher,
      presentationLabel(e.presentationKind),
      e.fromAccount,
      e.toAccount,
      e.economicMeaning,
      e.account,
      e.description,
      e.debit,
      e.credit,
      e.type,
    ]),
    // Day Book = journal lines (canonical GL), not Roznamcha (payments cash book). Title must not imply Roznamcha.
    title: `Journal Day Book ${dateFrom} to ${dateTo} – ${branchScopeLabel}`,
    subtitle: `Branch: ${branchScopeLabel}. Journal lines for the selected range. Same rows as this screen.`,
    sheetName: 'Day Book',
    orientation: 'landscape' as const,
    scope: dataset.scope,
  };

  useEffect(() => {
    setPrintOrientation(reportExport.accountingPrintOptions.orientation);
  }, [reportExport.accountingPrintOptions.orientation]);

  const handleOpenPdfPreview = useCallback(async () => {
    await reportExport.openPreview();
  }, [reportExport]);

  const printOpts = reportExport.accountingPrintOptions;
  const periodLabel = dateFrom && dateTo ? `${dateFrom} → ${dateTo}` : '—';
  const generatedAt = useMemo(() => new Date().toLocaleString(), [reportExport.previewOpen]);

  const dayBookPrintColumns = useMemo(
    () => exportData.headers.map((label, i) => ({
      key: `col${i}`,
      label,
      align: (label.includes('Debit') || label.includes('Credit') ? 'right' : 'left') as 'left' | 'right',
    })),
    [exportData.headers],
  );

  const dayBookPrintStats = useMemo(
    () => [
      { label: 'Lines', value: String(sortedEntries.length) },
      { label: 'Total debit', value: totalDebit.toLocaleString() },
      { label: 'Total credit', value: totalCredit.toLocaleString() },
    ],
    [sortedEntries.length, totalDebit, totalCredit],
  );

  const whatsappSummary = `Journal Day Book\nPeriod: ${dateFrom} to ${dateTo}\nLines: ${sortedEntries.length}\nDebit total: ${totalDebit.toLocaleString()}\nCredit total: ${totalCredit.toLocaleString()}`;

  const renderDayBookPrintPreview = () =>
    reportExport.brand ? (
      <TabularReportPreview
        brand={reportExport.brand}
        title="Journal Day Book"
        subtitle={branchScopeLabel}
        periodLabel={periodLabel}
        generatedAt={generatedAt}
        columns={dayBookPrintColumns}
        rows={exportData.rows}
        stats={dayBookPrintStats}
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
        compact={sortedEntries.length > 80}
      />
    ) : null;

  return (
    <div className="space-y-6 animate-in slide-in-from-bottom-2 duration-300">
      <ReportBasisBanner
        basis={auditMode ? 'audit_full' : 'effective_party'}
        detail={
          auditMode
            ? 'Audit basis — full posted history including correction reversals and voided rows.'
            : 'Effective operational basis — hides correction_reversal and voided payment trails (same rules as Account Statements effective mode).'
        }
      />
      <div className="no-print">
        <ReportActions
          title="Journal Day Book"
          onPrint={() => void handleOpenPdfPreview()}
          onOpenPdfPreview={() => void handleOpenPdfPreview()}
          onExcel={() => exportToExcel(exportData, 'DayBook')}
          pdfLoading={reportExport.loadingBrand}
          onWhatsapp={() =>
            reportExport.shareViaWhatsApp({ title: 'Journal Day Book', message: whatsappSummary })
          }
          previewContentRef={reportExport.printRef}
          previewDocumentType="ledger"
          previewReference={`daybook-${dateFrom}-${dateTo}`}
        />
      </div>

      {reportExport.previewOpen ? (
        <PdfPreviewModal
          open={reportExport.previewOpen}
          onClose={reportExport.closePreview}
          title="Journal Day Book"
          documentType="ledger"
          reference={`daybook-${dateFrom}-${dateTo}`}
          format={reportExport.printFormat}
          orientation={printOrientation}
          showOrientationToggle
          onOrientationChange={setPrintOrientation}
          pageNumbers={printOpts.showFooter}
          fitSinglePage={sortedEntries.length <= 40}
        >
          {renderDayBookPrintPreview()}
        </PdfPreviewModal>
      ) : null}

      <div ref={reportExport.printRef} className="sr-only">
        {renderDayBookPrintPreview()}
      </div>

      <div className="space-y-6">

      <div className="no-print flex flex-wrap items-end gap-3 rounded-xl border border-border bg-muted/40 p-4">
        <div className="flex flex-col gap-1.5 min-w-[12rem] flex-1">
          <Label className="text-xs text-muted-foreground uppercase tracking-wide">Search</Label>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Voucher, account, description, amount…"
              className="pl-9 bg-input-background border-border text-gray-200"
            />
          </div>
        </div>
        <div className="flex flex-col gap-1.5 min-w-[10rem]">
          <Label className="text-xs text-muted-foreground uppercase tracking-wide">Type</Label>
          <Select value={typeFilter} onValueChange={(v) => setTypeFilter(v as typeof typeFilter)}>
            <SelectTrigger className="bg-input-background border-border text-gray-200">
              <SelectValue placeholder="All types" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All types</SelectItem>
              {(['Sale', 'Purchase', 'Expense', 'Payment', 'Transfer', 'Journal', 'Rental'] as const).map((t) => (
                <SelectItem key={t} value={t}>
                  {t}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {(searchTerm || typeFilter !== 'all') && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-border text-muted-foreground"
            onClick={() => {
              setSearchTerm('');
              setTypeFilter('all');
            }}
          >
            Clear filters
          </Button>
        )}
      </div>

      {!useGlobalRange && (
        <div className="no-print flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground">Date Range:</span>
            <DateRangePicker
              value={dateRange}
              onChange={setDateRange}
              placeholder="Select range"
            />
          </div>
        </div>
      )}
      {useGlobalRange && (
        <p className="text-sm text-muted-foreground">
          Using global date range from top bar: {dateFrom || '—'} → {dateTo || '—'}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3 py-2">
        <div className="flex items-center gap-2">
          <Switch id="daybook-audit-mode" checked={auditMode} onCheckedChange={setAuditMode} />
          <Label htmlFor="daybook-audit-mode" className="text-sm text-muted-foreground cursor-pointer">
            Audit mode (all rows equal weight)
          </Label>
        </div>
        {!auditMode && (
          <p className="text-xs text-amber-200/85 max-w-xl">
            Effective view: PF-14 <strong className="text-gray-200">transfer</strong> /{' '}
            <strong className="text-gray-200">amount delta</strong> rows are dimmed — same economic receipt/payment, not a second
            business event. Turn Audit on to see every voucher with equal emphasis.
          </p>
        )}
      </div>
      <p
        className="text-xs text-muted-foreground border border-border/80 rounded-lg px-3 py-2 bg-input-background/40"
        role="status"
      >
        <span className="text-muted-foreground">Branch scope:</span>{' '}
        {!contextBranchId || contextBranchId === 'all' ? (
          <>All branches — every journal line for this company in the date range.</>
        ) : (
          <>
            Selected branch plus company-wide journal entries (null <code className="text-muted-foreground">branch_id</code>),
            consistent with GL account ledger filtering.
          </>
        )}
      </p>

      {loadError && !loading && (
        <div className="p-4 bg-red-900/20 border border-red-500/30 rounded-xl text-red-300 text-sm">
          Day Book failed to load: {loadError}
        </div>
      )}
      {truncationWarning && !loading && (
        <div className="p-3 bg-amber-900/20 border border-amber-500/30 rounded-xl text-amber-200 text-sm">
          {truncationWarning}
        </div>
      )}
      {loading ? (
        <div className="flex flex-col items-center justify-center gap-3 py-16">
          <Loader2 className="w-10 h-10 text-blue-500 animate-spin" />
          <p className="text-sm text-muted-foreground">Loading day book…</p>
        </div>
      ) : (
        <>
          <div className="bg-card border border-border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-base leading-snug">
                <thead className="bg-card text-muted-foreground border-b border-border">
                  <tr>
                    {([
                      { key: 'date' as const, label: 'Txn date / posted', className: 'w-44', align: 'left' },
                      { key: 'voucher' as const, label: 'Voucher #', className: 'w-24', align: 'left' },
                      { key: 'presentation' as const, label: 'Presentation', className: 'w-36', align: 'left' },
                      { key: 'flow' as const, label: 'Account flow', className: 'min-w-[12rem]', align: 'left' },
                      { key: 'economic' as const, label: 'Economic meaning', className: 'min-w-[10rem]', align: 'left' },
                      { key: 'account' as const, label: 'Account (line)', className: '', align: 'left' },
                      { key: 'description' as const, label: 'Description', className: '', align: 'left' },
                      { key: 'debit' as const, label: 'Debit (₨)', className: 'w-28', align: 'right' },
                      { key: 'credit' as const, label: 'Credit (₨)', className: 'w-28', align: 'right' },
                      { key: 'type' as const, label: 'Type', className: 'w-24', align: 'center' },
                    ] as const).map(({ key, label, className, align }) => {
                      const isActive = sortKey === key;
                      return (
                        <th key={key} className={cn('px-4 py-3 font-medium', align === 'right' && 'text-right', align === 'center' && 'text-center', className)}>
                          <button
                            type="button"
                            onClick={() => {
                              if (sortKey === key) {
                                setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
                              } else {
                                setSortKey(key);
                                setSortDir('desc');
                              }
                            }}
                            className={cn(
                              'flex items-center gap-1 w-full group hover:text-muted-foreground transition-colors focus:outline-none focus:ring-0',
                              align === 'right' && 'justify-end',
                              align === 'center' && 'justify-center'
                            )}
                          >
                            {label}
                            {isActive ? (
                              sortDir === 'desc' ? <ChevronDown size={14} className="shrink-0 opacity-80" /> : <ChevronUp size={14} className="shrink-0 opacity-80" />
                            ) : (
                              <ChevronsUpDown size={14} className="shrink-0 opacity-50 group-hover:opacity-70" />
                            )}
                          </button>
                        </th>
                      );
                    })}
                    {onEditJournalEntry && (
                      <th className="px-4 py-3 text-right font-medium text-muted-foreground w-24">Edit</th>
                    )}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {paginatedEntries.map((e, i) => (
                  <tr
                    key={e.id}
                    className={cn(
                      'hover:bg-accent/30',
                      i % 2 === 0 ? 'bg-muted/30' : 'bg-card/20',
                      !auditMode &&
                        (e.presentationKind === 'liquidity_transfer' || e.presentationKind === 'amount_delta') &&
                        'opacity-60'
                    )}
                  >
                    <td className="px-4 py-3 text-muted-foreground whitespace-nowrap">
                      <div className="flex flex-col gap-0.5">
                        <DateTimeDisplay date={e.entryDate} dateOnly className="text-muted-foreground" />
                        <DateTimeDisplay date={e.createdAt} className="opacity-80 scale-95 origin-top-left" />
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-muted-foreground">
                      {onVoucherClick ? (
                        <button
                          type="button"
                          onClick={() => onVoucherClick(e.voucher)}
                          className="text-blue-400 hover:text-blue-300 hover:underline text-left"
                        >
                          {e.voucher}
                        </button>
                      ) : (
                        e.voucher
                      )}
                    </td>
                    <td className="px-4 py-3 text-[11px]">
                      <span
                        className={cn(
                          'inline-block rounded px-2 py-0.5 border text-muted-foreground',
                          e.presentationKind === 'liquidity_transfer' && 'border-sky-600/50 text-sky-300/95',
                          e.presentationKind === 'amount_delta' && 'border-amber-600/50 text-amber-200/90',
                          e.presentationKind === 'business_primary' && 'border-emerald-700/50 text-emerald-200/90',
                          !['liquidity_transfer', 'amount_delta', 'business_primary'].includes(e.presentationKind) &&
                            'border-border text-muted-foreground'
                        )}
                      >
                        {presentationLabel(e.presentationKind)}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground max-w-[14rem] leading-snug">
                      <span className="text-muted-foreground">From </span>
                      <span className="text-gray-200">{e.fromAccount}</span>
                      <span className="text-muted-foreground mx-1">→</span>
                      <span className="text-sky-300/90">{e.toAccount}</span>
                    </td>
                    <td className="px-4 py-3 text-[11px] text-muted-foreground max-w-[12rem] leading-snug" title={e.economicMeaning}>
                      {e.economicMeaning}
                    </td>
                    <td className="px-4 py-3 text-foreground">
                      <span className="inline-flex items-center gap-2">
                        {e.account}
                        <StatementLink entityId={e.accountId} role="gl" label={e.account} branchId={contextBranchId} dateFrom={dateFrom} dateTo={dateTo} />
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground max-w-xs truncate" title={e.description}>{e.description}</td>
                    <td className="px-4 py-3 text-right font-mono text-[var(--erp-money-positive)]">
                      {e.debit > 0 ? e.debit.toLocaleString() : '—'}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-red-400">
                      {e.credit > 0 ? e.credit.toLocaleString() : '—'}
                    </td>
                    <td className="px-4 py-3 text-center">
                      <span
                        className={cn(
                          'px-2 py-0.5 rounded text-xs font-medium',
                          e.type === 'Sale' && 'bg-blue-500/20 text-blue-400',
                          e.type === 'Purchase' && 'bg-green-500/20 text-[var(--erp-money-positive)]',
                          e.type === 'Payment' && 'bg-purple-500/20 text-purple-400',
                          e.type === 'Expense' && 'bg-red-500/20 text-red-400',
                          e.type === 'Rental' && 'bg-amber-500/20 text-amber-400',
                          !['Sale', 'Purchase', 'Payment', 'Expense', 'Rental'].includes(e.type) && 'bg-gray-500/20 text-muted-foreground'
                        )}
                      >
                        {e.type}
                      </span>
                    </td>
                    {onEditJournalEntry && (
                      <td className="px-4 py-3 text-right">
                        {allowsDayBookUnifiedEdit(e.referenceTypeRaw, e.paymentId, e.hasActiveCorrectionReversal) ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            className="h-8 text-sky-400 hover:text-sky-300"
                            onClick={() => onEditJournalEntry(e.journalEntryId)}
                          >
                            <Pencil size={14} className="mr-1 inline" />
                            {e.paymentId ? 'Edit payment' : 'Edit'}
                          </Button>
                        ) : (
                          <span className="text-muted-foreground text-sm tabular-nums">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
              <tfoot className="bg-card border-t-2 border-border">
                <tr>
                  <td colSpan={5} className="px-4 py-3 font-bold text-foreground">
                    Totals (raw journal lines)
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-[var(--erp-money-positive)]">
                    ₨ {totalDebit.toLocaleString()}
                  </td>
                  <td className="px-4 py-3 text-right font-bold text-red-400">
                    ₨ {totalCredit.toLocaleString()}
                  </td>
                  <td />
                  {onEditJournalEntry && <td />}
                </tr>
              </tfoot>
            </table>
            </div>
            {totalPages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-t border-border bg-card">
                <p className="text-xs text-muted-foreground">
                  Showing {(currentPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPage * PAGE_SIZE, sortedEntries.length)} of {sortedEntries.length}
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

          {isBalanced ? (
            <div className="p-4 bg-green-900/20 border border-green-500/30 rounded-xl space-y-1">
              <p className="text-[var(--erp-money-positive)] text-center font-medium">✓ Debit = Credit – Balanced Day Book</p>
              {voidRowCount > 0 && auditMode && (
                <p className="text-muted-foreground text-center text-xs">
                  Balance excludes {voidRowCount} voided line(s). Turn off Audit mode to hide void vouchers from the list.
                </p>
              )}
            </div>
          ) : (
            <div className="p-4 bg-red-900/20 border border-red-500/30 rounded-xl space-y-2">
              <p className="text-red-400 text-center font-medium">
                ⚠ Unbalanced! Difference: ₨ {Math.abs(difference).toLocaleString()}
                {unbalancedVouchers.length > 0 && (
                  <span className="block text-amber-300/90 text-sm mt-1">
                    Unbalanced voucher(s): {unbalancedVouchers.slice(0, 10).join(', ')}
                    {unbalancedVouchers.length > 10 ? ` +${unbalancedVouchers.length - 10} more` : ''}
                  </span>
                )}
              </p>
              <p className="text-muted-foreground text-center text-xs">
                Balance uses active (non-void) journal lines only.
                {voidRowCount > 0 && auditMode
                  ? ` ${voidRowCount} voided line(s) in the table are excluded from this check.`
                  : ''}{' '}
                Correct unbalanced voucher(s) in Journal Entries or Accounting Integrity Lab.
              </p>
              {unbalancedVoucherDetails.length > 0 && (
                <div className="mt-3 overflow-x-auto rounded-lg border border-amber-700/40">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-amber-950/40 text-amber-200">
                      <tr>
                        <th className="px-3 py-2">Voucher</th>
                        <th className="px-3 py-2 text-right">Debit</th>
                        <th className="px-3 py-2 text-right">Credit</th>
                        <th className="px-3 py-2 text-right">Diff</th>
                      </tr>
                    </thead>
                    <tbody>
                      {unbalancedVoucherDetails.slice(0, 20).map((row) => (
                        <tr key={row.voucher} className="border-t border-amber-900/30">
                          <td className="px-3 py-2 font-mono text-amber-100">{row.voucher}</td>
                          <td className="px-3 py-2 text-right font-mono text-[var(--erp-money-positive)]">₨ {row.debit.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-mono text-red-400">₨ {row.credit.toLocaleString()}</td>
                          <td className="px-3 py-2 text-right font-mono text-amber-300">₨ {row.diff.toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {!loading && entries.length === 0 && (
        <div className="text-center py-16">
          <BookOpen className="w-16 h-16 mx-auto mb-4 text-muted-foreground" />
          <p className="text-muted-foreground">No transactions in this period</p>
        </div>
      )}
      </div>
    </div>
  );
};
