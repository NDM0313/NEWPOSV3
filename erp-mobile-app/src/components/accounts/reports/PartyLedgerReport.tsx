import { useEffect, useMemo, useState } from 'react';
import { ChevronRight, Users, Search } from 'lucide-react';
import type { User } from '../../../types';
import { getContactSubAccountId, getAccountLedgerLines, type LedgerLine } from '../../../api/reports';
import {
  getSupplierApGlLedgerLinesForContact,
  getCustomerArGlLedgerLinesForContact,
  isPartyGlLedgerEmptySuccess,
} from '../../../api/partyGlLedger';
import {
  loadSupplierBusinessHistory,
  type SupplierStatementViewMode,
} from '../../../api/supplierBusinessGl';
import { getContacts, getContactWhatsAppPhone, type ContactRole } from '../../../api/contacts';
import { getWorkersWithPayable } from '../../../api/accounts';
import { getWorkerPartyGlLedgerLines } from '../../../api/workerPartyGlLedger';
import { getWorkerOperationalLedgerLines } from '../../../api/workerOperationalLedger';
import {
  balanceRowFromMap,
  fetchContactPartyGlBalancesMap,
  fetchOperationalContactBalancesSummary,
  partyGlSliceFromMap,
  resolveContactListBalance,
} from '../../../api/contactBalancesRpc';
import { ReportHeader } from './_shared/ReportHeader';
import { DateRangeBar, makeInitialRange, type DateRangeValue } from './_shared/DateRangeBar';
import { ReportShell, ReportCard, ReportSectionTitle } from './_shared/ReportShell';
import {
  LedgerPeriodEmptyCard,
  allTimeDateRange,
  isOpeningOnlyPeriod,
  isTrulyEmptyLedger,
} from './_shared/LedgerPeriodEmptyCard';
import { formatAmount, dateRangeLabel } from './_shared/format';
import { PdfPreviewModal } from '../../shared/PdfPreviewModal';
import { LedgerPreviewPdf } from '../../shared/LedgerPreviewPdf';
import { usePdfPreview } from '../../shared/usePdfPreview';
import { useDatasetSeal } from '../../../export/useDatasetSeal';
import { assertExportScope } from '../../../export/exportScope';
import { MobileExcelButton } from './_shared/MobileExcelButton';
import { sortLedgerLinesAndRebuildRunningBalance } from '../../../lib/ledgerChronology';
import { useAttachmentPreview } from '../../../hooks/useAttachmentPreview';
import { LedgerActivityListRow } from './_shared/LedgerActivityListRow';
import { isEasyReportHubMode, useReportHubMode } from './_shared/ReportHubModeContext';
import { loadMergedAttachmentsForJournalEntry } from '../../../lib/loadMergedAttachments';
import { toLedgerPreviewRow } from '../../../lib/ledgerLinePresentation';
import {
  effectiveNetLedgerPresentation,
  formatPartyLedgerLoadError,
} from '../../../lib/ledgerEffectiveNet';

export type PartyLedgerKind = 'customer' | 'supplier' | 'worker';

interface PartyLedgerReportProps {
  onBack: () => void;
  kind: PartyLedgerKind;
  companyId: string | null;
  /** Same branch semantics as other reports (RPC balances); null = company-wide. */
  branchId?: string | null;
  user: User;
  reportRefreshEpoch?: number;
}

interface LocalParty {
  id: string;
  name: string;
  meta?: string;
  balance: number;
  sharePhone?: string;
}

const KIND_LABELS: Record<PartyLedgerKind, { title: string; plural: string; gradient: 'indigo' | 'rose' | 'emerald' | 'amber' }> = {
  customer: { title: 'Customer Ledger', plural: 'customers', gradient: 'indigo' },
  supplier: { title: 'Supplier Ledger', plural: 'suppliers', gradient: 'amber' },
  worker: { title: 'Worker Ledger', plural: 'workers', gradient: 'emerald' },
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const displayEntryNo = (value: string, fallbackType?: string) => {
  const v = (value || '').trim();
  if (!v || UUID_RE.test(v)) return (fallbackType || 'entry').replace('_', ' ').toUpperCase();
  return v;
};

export function PartyLedgerReport({ onBack, kind, companyId, branchId, user, reportRefreshEpoch = 0 }: PartyLedgerReportProps) {
  const cfg = KIND_LABELS[kind];
  const hubMode = useReportHubMode();
  const easyMode = isEasyReportHubMode(hubMode);
  const [parties, setParties] = useState<LocalParty[]>([]);
  const [loading, setLoading] = useState(!!companyId);
  const [listError, setListError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<LocalParty | null>(null);
  const [range, setRange] = useState<DateRangeValue>(() => makeInitialRange());

  const [lines, setLines] = useState<LedgerLine[]>([]);
  const [opening, setOpening] = useState(0);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [listRefreshNonce, setListRefreshNonce] = useState(0);
  const [ledgerRefreshNonce, setLedgerRefreshNonce] = useState(0);
  const [manualLedgerRefresh, setManualLedgerRefresh] = useState(false);
  /** Display order only — balances stay chronological. Default newest-first. */
  const [dateSort, setDateSort] = useState<'asc' | 'desc'>('desc');
  const [ledgerSourceHint, setLedgerSourceHint] = useState<string | null>(null);
  /** Supplier detail only — default Business History (web parity). */
  const [supplierViewMode, setSupplierViewMode] = useState<SupplierStatementViewMode>('business_history');
  const preview = usePdfPreview(companyId);
  const dataset = useDatasetSeal({
    companyId,
    branchId: branchId ?? null,
    allBranches: branchId == null || branchId === 'all',
  });
  const { openAttachmentPreview, AttachmentPreviewPortal } = useAttachmentPreview();

  const handleLineAttachmentPreview = async (l: LedgerLine) => {
    if (!companyId) return;
    const items = await loadMergedAttachmentsForJournalEntry(companyId, {
      journalEntryId: l.journalEntryId,
      referenceType: l.referenceType,
      referenceId: l.sourceReferenceId,
      paymentId: l.paymentId,
    });
    if (items.length) openAttachmentPreview(items, 0);
  };

  useEffect(() => {
    if (!companyId) {
      setLoading(false);
      setListError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setListError(null);

    (async () => {
      try {
        if (kind === 'worker') {
          const [{ data }, partyGl, opSummary] = await Promise.all([
            getWorkersWithPayable(companyId),
            fetchContactPartyGlBalancesMap(companyId, branchId ?? null),
            fetchOperationalContactBalancesSummary(companyId, branchId ?? null),
          ]);
          if (cancelled) return;
          const glOk = partyGl.error == null;
          setParties(
            (data || []).map((w) => {
              const balance = resolveContactListBalance({
                opening: Number(w.totalPayable || 0),
                contactType: 'worker',
                listRole: 'worker',
                glOk,
                glSlice: partyGlSliceFromMap(partyGl.map, w.id),
                opRow: balanceRowFromMap(opSummary.map, w.id),
              });
              return {
                id: w.id,
                name: w.name,
                meta: w.type || w.phone || undefined,
                balance,
                sharePhone: (w.phone ?? '').trim() || undefined,
              };
            }),
          );
        } else if (kind === 'supplier') {
          // Single Business GL source: getContacts already overlays Business balances once.
          // Do NOT re-run Official AP resolve or a second batch map (silent-zero risk).
          const { data, error } = await getContacts(companyId, 'supplier', branchId ?? null);
          if (cancelled) return;
          if (error && !(data || []).length) {
            setParties([]);
            setListError(error);
            return;
          }
          if (error) setListError(error);
          else setListError(null);
          setParties(
            (data || []).map((c) => ({
              id: c.id,
              name: c.name,
              meta: [c.phone, c.email].filter(Boolean).join(' · ') || undefined,
              balance: Number(c.balance || 0),
              sharePhone: getContactWhatsAppPhone(c) || undefined,
            })),
          );
        } else {
          const role = kind as ContactRole;
          const [{ data, error }, partyGl, opSummary] = await Promise.all([
            getContacts(companyId, role, branchId ?? null),
            fetchContactPartyGlBalancesMap(companyId, branchId ?? null),
            fetchOperationalContactBalancesSummary(companyId, branchId ?? null),
          ]);
          if (cancelled) return;
          if (error) {
            setParties([]);
            setListError(error);
            return;
          }
          const glOk = partyGl.error == null;
          setParties(
            (data || []).map((c) => {
              const balance = resolveContactListBalance({
                opening: Number(c.balance || 0),
                contactType: role,
                listRole: role,
                glOk,
                glSlice: partyGlSliceFromMap(partyGl.map, c.id),
                opRow: balanceRowFromMap(opSummary.map, c.id),
              });
              return {
                id: c.id,
                name: c.name,
                meta: [c.phone, c.email].filter(Boolean).join(' · ') || undefined,
                balance,
                sharePhone: getContactWhatsAppPhone(c) || undefined,
              };
            }),
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, kind, branchId, listRefreshNonce, reportRefreshEpoch]);

  useEffect(() => {
    if (reportRefreshEpoch === 0) return;
    setLedgerRefreshNonce((n) => n + 1);
  }, [reportRefreshEpoch]);

  useEffect(() => {
    const ticket = dataset.beginFetch();
    if (!companyId || !selected) {
      setLines([]);
      setOpening(0);
      setManualLedgerRefresh(false);
      return;
    }
    let cancelled = false;
    let loaded = false;
    setDetailLoading(true);
    setDetailError(null);

    (async () => {
      try {
        if (kind === 'worker') {
          const opRes = await getWorkerOperationalLedgerLines(
            companyId,
            selected.id,
            range.from || undefined,
            range.to || undefined,
          );
          if (cancelled) return;
          if (opRes.lines.length > 0) {
            setOpening(opRes.openingBalance);
            loaded = true;
            setLines(opRes.lines);
            setDetailError(opRes.error);
            setLedgerSourceHint('Studio jobs & worker payments (operational ledger)');
            return;
          }
          const glRes = await getWorkerPartyGlLedgerLines(
            companyId,
            selected.id,
            branchId ?? null,
            range.from || undefined,
            range.to || undefined,
          );
          if (cancelled) return;
          if (glRes.error && opRes.error) {
            setDetailError(`${opRes.error} · ${glRes.error}`);
            setOpening(0);
            setLines([]);
            setLedgerSourceHint(null);
            return;
          }
          setOpening(glRes.openingBalance);
          loaded = true;
          setLines(sortLedgerLinesAndRebuildRunningBalance(glRes.lines, glRes.openingBalance));
          setDetailError(glRes.error ?? opRes.error);
          setLedgerSourceHint(glRes.lines.length > 0 ? 'GL journal (2010 / 1180)' : null);
        } else if (kind === 'supplier') {
          const start = range.from || '2016-01-01';
          const end = range.to || new Date().toISOString().slice(0, 10);
          if (supplierViewMode === 'business_history') {
            const biz = await loadSupplierBusinessHistory({
              companyId,
              contactId: selected.id,
              contactType: 'supplier',
              branchId: branchId ?? null,
              startDate: start,
              endDate: end,
            });
            if (cancelled) return;
            if (!biz) {
              setOpening(0);
              setLines([]);
              setDetailError('Supplier Business History unavailable for this contact role.');
              setLedgerSourceHint(null);
              return;
            }
            setOpening(biz.openingBalance);
            loaded = true;
            setLines(sortLedgerLinesAndRebuildRunningBalance(biz.lines, biz.openingBalance));
            setDetailError(null);
            setLedgerSourceHint(
              `Business History (AP + legacy) · closing ${biz.totals.closing.toLocaleString('en-PK')} · ${biz.periodRows.length} line(s)`,
            );
          } else {
            const rpcRes = await getSupplierApGlLedgerLinesForContact(
              companyId,
              selected.id,
              branchId ?? null,
              range.from || undefined,
              range.to || undefined,
            );
            if (cancelled) return;
            setOpening(rpcRes.openingBalance);
            loaded = true;
            setLines(sortLedgerLinesAndRebuildRunningBalance(rpcRes.lines, rpcRes.openingBalance));
            setDetailError(rpcRes.error);
            setLedgerSourceHint('Official AP (control 2000 / AP-SUP only)');
          }
        } else {
          const rpcRes = await getCustomerArGlLedgerLinesForContact(
            companyId,
            selected.id,
            branchId ?? null,
            range.from || undefined,
            range.to || undefined,
          );
          if (cancelled) return;

          const needFallback = !!rpcRes.error || isPartyGlLedgerEmptySuccess(rpcRes);
          if (!needFallback) {
            setOpening(rpcRes.openingBalance);
            loaded = true;
            setLines(sortLedgerLinesAndRebuildRunningBalance(rpcRes.lines, rpcRes.openingBalance));
            setDetailError(null);
            setLedgerSourceHint(null);
          } else {
            const subId = await getContactSubAccountId(companyId, selected.id);
            if (cancelled) return;
            if (!subId) {
              setOpening(0);
              setLines([]);
              setDetailError(formatPartyLedgerLoadError(rpcRes.error));
              return;
            }
            const { openingBalance, lines: rows, error } = await getAccountLedgerLines(
              companyId,
              subId,
              range.from || undefined,
              range.to || undefined,
              branchId ?? null,
            );
            if (cancelled) return;
            const fbHasData = rows.length > 0 || Math.abs(openingBalance) >= 0.005;
            if (fbHasData) {
              setOpening(openingBalance);
              loaded = true;
              setLines(sortLedgerLinesAndRebuildRunningBalance(rows, openingBalance));
              setDetailError(
                error
                  ? `${rpcRes.error ?? 'Party GL empty'} · Fallback: ${error}`
                  : rpcRes.error
                    ? `Showing sub-account only (${rpcRes.error}). Totals may not match web AP/AR statement.`
                    : 'Party GL empty for this contact — showing lines posted to linked sub-account.',
              );
            } else {
              setOpening(rpcRes.error ? 0 : rpcRes.openingBalance);
              setLines([]);
              setDetailError(rpcRes.error);
            }
          }
        }
      } catch (err) {
        if (!cancelled) {
          setDetailError(err instanceof Error ? err.message : 'Failed to load ledger');
          setLines([]);
          setOpening(0);
        }
      } finally {
        if (!cancelled && loaded && ticket.isCurrent()) ticket.commit();
        if (!cancelled) {
          setDetailLoading(false);
          setManualLedgerRefresh(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, selected, kind, range.from, range.to, branchId, ledgerRefreshNonce, supplierViewMode, dataset.beginFetch]);

  useEffect(() => {
    if (!selected) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') setLedgerRefreshNonce((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [selected?.id]);

  useEffect(() => {
    if (selected) return;
    const onVis = () => {
      if (document.visibilityState === 'visible') setListRefreshNonce((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [selected]);

  const presentedLedger = useMemo(
    () => effectiveNetLedgerPresentation(lines, opening, kind === 'supplier'),
    [lines, opening, kind],
  );

  const orderedLedgerLines = useMemo(() => {
    const chronologic = presentedLedger.lines;
    return dateSort === 'desc' ? [...chronologic].reverse() : chronologic;
  }, [presentedLedger.lines, dateSort]);

  const totals = useMemo(() => {
    const displayLines = presentedLedger.lines;
    const debit = displayLines.reduce((s, l) => s + l.debit, 0);
    const credit = displayLines.reduce((s, l) => s + l.credit, 0);
    const closing = presentedLedger.closingBalance;
    return { debit, credit, closing };
  }, [presentedLedger]);

  const filteredParties = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return parties;
    return parties.filter(
      (p) => p.name.toLowerCase().includes(q) || (p.meta ?? '').toLowerCase().includes(q),
    );
  }, [parties, search]);

  // List view
  if (!selected) {
    return (
      <div className="min-h-screen bg-[#111827] pb-24">
        <ReportHeader
          onBack={onBack}
          title={cfg.title}
          subtitle={`Select ${cfg.plural === 'customers' ? 'a customer' : cfg.plural === 'suppliers' ? 'a supplier' : 'a worker'}`}
          gradient={cfg.gradient}
          onRefresh={() => setListRefreshNonce((n) => n + 1)}
          refreshing={loading}
        >
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-white/60" size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${cfg.plural}...`}
              className="w-full pl-9 pr-3 py-2 bg-white/10 border border-white/20 rounded-lg text-white text-sm placeholder-white/60"
            />
          </div>
        </ReportHeader>

        <ReportShell
          loading={loading}
          error={listError}
          empty={!loading && !listError && filteredParties.length === 0}
          emptyLabel={`No ${cfg.plural} found.`}
        >
          <ul className="space-y-2">
            {filteredParties.map((p) => (
              <li key={p.id}>
                <button
                  onClick={() => setSelected(p)}
                  className="w-full bg-[#1F2937] border border-[#374151] hover:border-[#6366F1] rounded-xl p-3.5 text-left transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-[#111827] border border-[#374151] flex items-center justify-center">
                      <Users className="w-4 h-4 text-[#9CA3AF]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-white truncate">{p.name}</p>
                      {p.meta && <p className="text-[11px] text-[#9CA3AF] truncate">{p.meta}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-sm font-bold ${
                          Math.abs(p.balance) < 0.01
                            ? 'text-[#9CA3AF]'
                            : p.balance > 0
                            ? kind === 'supplier' || kind === 'worker'
                              ? 'text-[#F59E0B]'
                              : 'text-[#10B981]'
                            : 'text-[#EF4444]'
                        }`}
                      >
                        Rs. {formatAmount(Math.abs(p.balance), 0)}
                      </p>
                      <p className="text-[10px] text-[#6B7280]">
                        {Math.abs(p.balance) < 0.01
                          ? 'Settled'
                          : kind === 'customer'
                          ? p.balance > 0
                            ? 'Receivable'
                            : 'Advance'
                          : p.balance > 0
                          ? 'Payable'
                          : 'Advance'}
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-[#6B7280] shrink-0" />
                  </div>
                </button>
              </li>
            ))}
          </ul>
        </ReportShell>
      </div>
    );
  }

  // Detail view
  const stats = [
    { label: 'Opening', value: `Rs. ${formatAmount(opening, 0)}` },
    { label: 'Debit', value: `Rs. ${formatAmount(totals.debit, 0)}`, color: 'text-[#FDE68A]' },
    { label: 'Credit', value: `Rs. ${formatAmount(totals.credit, 0)}`, color: 'text-[#BBF7D0]' },
    { label: 'Closing', value: `Rs. ${formatAmount(totals.closing, 0)}` },
  ];

  const detailPartySubtitle = [
    branchId && branchId !== 'all' && branchId !== 'default'
      ? `${selected.meta || cfg.title} · GL: this branch + company-wide`
      : selected.meta || cfg.title,
    (kind === 'worker' || kind === 'supplier') && ledgerSourceHint ? ledgerSourceHint : null,
  ]
    .filter(Boolean)
    .join(' · ');

  return (
    <div className="min-h-screen bg-[#111827] pb-24">
      <ReportHeader
        onBack={() => {
          setSelected(null);
          setLedgerSourceHint(null);
          setSupplierViewMode('business_history');
        }}
        title={selected.name}
        subtitle={detailPartySubtitle}
        stats={stats}
        onShare={easyMode ? undefined : () => { assertExportScope(dataset.scope); preview.openPreview(); }}
        rightExtras={(
          <MobileExcelButton
            scope={dataset.scope}
            title="Party ledger"
            filename="party-ledger"
            headers={['Date', 'Entry', 'Description', 'Debit', 'Credit', 'Balance']}
            rows={lines.map((l) => [l.date, l.entryNo, l.description, l.debit, l.credit, l.runningBalance])}
          />
        )}
        sharing={preview.loading}
        gradient={cfg.gradient}
        onRefresh={() => {
          setManualLedgerRefresh(true);
          setLedgerRefreshNonce((n) => n + 1);
        }}
        refreshing={manualLedgerRefresh && detailLoading}
      >
        <DateRangeBar
          value={range}
          onChange={setRange}
          companyId={companyId}
          branchId={branchId}
          pinPresets={['all']}
        />
        {kind === 'supplier' ? (
          <div className="mt-2 flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSupplierViewMode('business_history')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                supplierViewMode === 'business_history'
                  ? 'bg-[#F59E0B] text-black'
                  : 'bg-white/10 text-white/80'
              }`}
            >
              Business History
            </button>
            <button
              type="button"
              onClick={() => setSupplierViewMode('official_ap')}
              className={`px-2.5 py-1 rounded text-[11px] font-medium ${
                supplierViewMode === 'official_ap'
                  ? 'bg-[#F59E0B] text-black'
                  : 'bg-white/10 text-white/80'
              }`}
            >
              Official AP
            </button>
          </div>
        ) : null}
        <div className="mt-2 flex items-center gap-2 text-[11px] text-white/80">
          <span>Date order</span>
          <button
            type="button"
            onClick={() => setDateSort('desc')}
            className={`px-2 py-0.5 rounded ${dateSort === 'desc' ? 'bg-[#3B82F6] text-white' : 'bg-white/10'}`}
          >
            Newest
          </button>
          <button
            type="button"
            onClick={() => setDateSort('asc')}
            className={`px-2 py-0.5 rounded ${dateSort === 'asc' ? 'bg-[#3B82F6] text-white' : 'bg-white/10'}`}
          >
            Oldest
          </button>
        </div>
        {range.preset !== 'all' ? (
          <button
            type="button"
            onClick={() => setRange(allTimeDateRange())}
            className="mt-1.5 text-[11px] font-medium text-white/80 underline underline-offset-2 hover:text-white"
          >
            Show full history (All time)
          </button>
        ) : null}
      </ReportHeader>

      {detailError && (lines.length > 0 || isOpeningOnlyPeriod(lines.length, opening)) && (
        <div className="px-4 pt-2">
          <div className="p-3 bg-amber-500/15 border border-amber-500/40 rounded-lg text-sm text-amber-100">
            {detailError}
          </div>
        </div>
      )}

      <ReportShell
        loading={detailLoading}
        error={
          lines.length > 0 || isOpeningOnlyPeriod(lines.length, opening) ? null : detailError
        }
        empty={!detailLoading && isTrulyEmptyLedger(lines.length, opening) && !detailError}
        emptyLabel="No ledger activity for this period."
      >
        {isOpeningOnlyPeriod(lines.length, opening) ? (
          <LedgerPeriodEmptyCard
            opening={opening}
            periodLabel={dateRangeLabel(range.from, range.to)}
            onShowAllTime={() => setRange(allTimeDateRange())}
          />
        ) : (
        <ReportCard>
          <ReportSectionTitle
            title="Ledger activity"
            subtitle={dateRangeLabel(range.from, range.to)}
            right={`${presentedLedger.lines.length} entries`}
          />
          <ul className="divide-y divide-[#374151]">
            {orderedLedgerLines.map((l) => (
              <LedgerActivityListRow
                key={l.id}
                line={l}
                displayReference={displayEntryNo}
                presentationOpts={{ viewedPartyName: selected.name }}
                onAttachmentClick={() => void handleLineAttachmentPreview(l)}
              />
            ))}
          </ul>
        </ReportCard>
        )}
      </ReportShell>

      {preview.brand && (
        <PdfPreviewModal
          open={preview.open}
          title={cfg.title}
          filename={`${cfg.title.replace(/\s+/g, '_')}_${selected.name.replace(/\s+/g, '_')}_${range.from || 'all'}_${range.to || 'now'}.pdf`}
          onClose={preview.close}
          sharePhone={selected.sharePhone}
          whatsAppFallbackText={`${cfg.title} — ${selected.name} · ${dateRangeLabel(range.from, range.to)}`}
        >
          <LedgerPreviewPdf
            brand={preview.brand}
            title={cfg.title}
            subtitle={dateRangeLabel(range.from, range.to)}
            partyName={selected.name}
            partyMeta={selected.meta}
            openingBalance={opening}
            closingBalance={totals.closing}
            totals={{ debit: totals.debit, credit: totals.credit }}
            rows={presentedLedger.lines.map((l) =>
              toLedgerPreviewRow(l, displayEntryNo(l.entryNo, l.referenceType), {
                viewedPartyName: selected.name,
              }),
            )}
            generatedBy={user.name || user.email || 'User'}
            generatedAt={new Date().toLocaleString('en-PK')}
          />
        </PdfPreviewModal>
      )}
      {AttachmentPreviewPortal}
    </div>
  );
}
