'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, BookOpen } from 'lucide-react';
import { toast } from 'sonner';
import { COA_CODES } from '@/app/config/coaMapping';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useGlobalFilter } from '@/app/context/GlobalFilterContext';
import { useNavigation } from '@/app/context/NavigationContext';
import { useFormatCurrency } from '@/app/hooks/useFormatCurrency';
import { useFormatDate } from '@/app/hooks/useFormatDate';
import { buildLedgerRowSourceDocumentEntry } from '@/app/lib/ledgerStatementV2SourceDocument';
import { openJournalSourceDocumentFromEntry } from '@/app/lib/openJournalSourceDocument';
import {
  applyLedgerV2DisplayFilters,
  deriveLedgerV2Opening,
  getLedgerAttachmentsV2,
  listLedgerEntitiesV2,
  summarizeLedgerV2Rows,
} from '@/app/services/ledgerStatementCenterV2Service';
import { prefetchLedgerRowTransaction } from '@/app/services/ledgerStatementCenterV2TransactionOpen';
import { shareLedgerRowViaWhatsApp } from '@/app/services/ledgerStatementCenterV2WhatsApp';
import { compareGlWithDocumentsV2 } from '@/app/services/ledgerStatementCenterV2Diagnostic';
import { canAccessDeveloperIntegrityLab } from '@/app/lib/developerAccountingAccess';
import { canAccessLedgerV2UnifiedPreview } from '@/app/lib/ledgerV2UnifiedPreviewAccess';
import { assertUnifiedMainLoaderSource } from '@/app/lib/r8R2LegacyMainRetired';
import { shortenLedgerPaymentLabel } from '@/app/lib/ledgerStatementV2Enrichment';
import { useUnifiedLedgerEngineState } from '@/app/hooks/useUnifiedLedgerEngineState';
import { useAccountingReportReload } from '@/app/hooks/useAccountingReportReload';
import { UNIFIED_LEDGER_SCREEN_IDS } from '@/app/lib/unifiedLedgerScreenFlags';
import type { UnifiedLedgerBasis } from '@/app/lib/unifiedLedgerBasisFilter';
import {
  MR_JALIL_CONTACT_ID,
  MR_JALIL_CONTACT_NAME,
} from '@/app/lib/unifiedLedgerGoldenFixtures';
import {
  compareLedgerV2UnifiedPreview,
  defaultUnifiedBasisForV2Type,
  type LedgerV2UnifiedPreviewDiff,
} from '@/app/lib/ledgerStatementV2UnifiedPreviewDiff';
import {
  buildLedgerV2PreviewCompareRows,
  resolveLedgerV2PreviewCompareSource,
  type LedgerV2PreviewCompareSource,
} from '@/app/lib/resolveLedgerV2PreviewCompareSource';
import {
  loadLedgerV2UnifiedPreview,
  type LedgerV2UnifiedPreviewResult,
} from '@/app/services/ledgerStatementCenterV2UnifiedPreviewService';
import { loadLedgerV2LegacyShadowPreview } from '@/app/services/ledgerStatementCenterV2LegacyShadowPreviewService';
import { TransactionDetailModal } from '@/app/components/accounting/TransactionDetailModal';
import { ReportActions } from '@/app/components/reports/ReportActions';
import { ReportBasisBanner } from '@/app/components/accounting/ReportBasisBanner';
import { LedgerStatementReportPreview } from '@/app/components/reports/shared/LedgerStatementReportPreview';
import { buildTabularPrintSnapshot } from '@/app/components/reports/shared/buildTabularPrintSnapshot';
import { LEDGER_EXPORT_COLUMNS } from '@/app/components/reports/shared/ledgerExportColumns';
import { buildLedgerStatementShareMessage } from '@/app/components/reports/shared/buildLedgerStatementShareMessage';
import type { PdfPreviewOrientation } from '@/app/components/shared/PdfPreviewModal';
import { useReportExport } from '@/app/components/reports/shared/useReportExport';
import { PdfPreviewModal } from '@/app/components/shared/PdfPreviewModal';
import { exportToCSV, exportToExcel, type ExportData } from '@/app/utils/exportUtils';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import { Button } from '@/app/components/ui/button';
import { Pagination } from '@/app/components/ui/pagination';
import { LedgerFilterBar } from './LedgerFilterBar';
import { LedgerSummaryCards } from './LedgerSummaryCards';
import { LedgerTable } from './LedgerTable';
import { PartyLedgerDiscountModal } from './PartyLedgerDiscountModal';
import { AttachmentPreviewDialog } from './AttachmentPreviewDialog';
import { LedgerDocumentComparisonPanel } from './LedgerDocumentComparisonPanel';
import { LedgerV2UnifiedPreviewPanel } from './LedgerV2UnifiedPreviewPanel';
import { LedgerRowLoadingOverlay } from './LedgerRowLoadingOverlay';
import {
  loadSupplierBusinessHistory,
  mapSupplierBusinessHistoryToV2Rows,
  type SupplierBusinessHistoryResult,
  type SupplierStatementViewMode,
} from '@/app/lib/supplierBusinessGl';
import type {
  LedgerDocumentComparisonResult,
  LedgerEntityOption,
  LedgerStatementV2Initial,
  LedgerStatementV2Result,
  LedgerStatementV2Row,
  LedgerStatementV2Type,
  LedgerTransactionTypeFilter,
} from './types';

const LEDGER_PDF_TITLES: Record<LedgerStatementV2Type, string> = {
  customer: 'Customer Ledger',
  supplier: 'Supplier Ledger',
  worker: 'Worker Ledger',
  account: 'Account Ledger',
};

const ROW_LOAD_ERROR = 'Unable to load transaction details. Please try again.';

function formatLedgerPeriodLabel(from: string, to: string, formatDate: (d: string) => string): string {
  return `${formatDate(from)} → ${formatDate(to)}`;
}

export function LedgerStatementCenterV2Page({
  embedded = false,
  initialLedgerEntity = null,
  onInitialLedgerConsumed,
  moduleContext = 'reports',
  /** When embedded in Accounting → Account Statements, use the tab period (same as Advanced). */
  periodStart,
  periodEnd,
  periodLabel,
}: {
  embedded?: boolean;
  initialLedgerEntity?: LedgerStatementV2Initial | null;
  onInitialLedgerConsumed?: () => void;
  /** Global filter module label when embedded in Accounting vs Reports. */
  moduleContext?: 'accounting' | 'reports';
  periodStart?: string;
  periodEnd?: string;
  /** Human-readable period when tab dates override the global header filter. */
  periodLabel?: string;
}) {
  const { companyId, userRole, branchId, user } = useSupabase();
  const dataset = useDatasetSeal({ companyId, branchId: null, allBranches: true });
  const { openDrawer, setCurrentView } = useNavigation();
  const reloadEpoch = useAccountingReportReload({ companyId, branchId });
  const globalFilter = useGlobalFilter();
  const {
    startDate: globalFromDate,
    endDate: globalToDate,
    getDateRangeLabel,
    setCurrentModule,
  } = globalFilter;
  const fromDate = periodStart?.trim() || globalFromDate;
  const toDate = periodEnd?.trim() || globalToDate;
  const usesLocalPeriod = Boolean(periodStart?.trim() && periodEnd?.trim());
  const showDiagnosticTools = canAccessDeveloperIntegrityLab(userRole);
  const showUnifiedPreviewTools = canAccessLedgerV2UnifiedPreview(userRole);
  const { formatCurrency } = useFormatCurrency();
  const { formatDate } = useFormatDate();
  const reportExport = useReportExport({ companyId, documentType: 'ledger', reportKind: 'ledger', datasetScope: dataset.scope });

  const [statementType, setStatementType] = useState<LedgerStatementV2Type>('customer');
  const [entities, setEntities] = useState<LedgerEntityOption[]>([]);
  const [entitiesLoading, setEntitiesLoading] = useState(false);
  const [entityId, setEntityId] = useState('');
  const [transactionType, setTransactionType] = useState<LedgerTransactionTypeFilter>('all');
  const [search, setSearch] = useState('');
  const [visibleColumns, setVisibleColumns] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(LEDGER_EXPORT_COLUMNS.map((c) => [c.key, true])),
  );
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<LedgerStatementV2Result | null>(null);
  const [pdfOrientation, setPdfOrientation] = useState<PdfPreviewOrientation>('portrait');
  /** Supplier Business History (default) vs Official AP — all suppliers. */
  const [supplierViewMode, setSupplierViewMode] = useState<SupplierStatementViewMode>('business_history');
  const [supplierBusinessHistory, setSupplierBusinessHistory] =
    useState<SupplierBusinessHistoryResult | null>(null);

  const [rowActionBusy, setRowActionBusy] = useState(false);

  const rowActionLockRef = useRef(false);
  const hasStatementDataRef = useRef(false);
  const pendingInitialEntityRef = useRef<typeof initialLedgerEntity>(null);
  const onInitialLedgerConsumedRef = useRef(onInitialLedgerConsumed);
  onInitialLedgerConsumedRef.current = onInitialLedgerConsumed;
  const entityIdRef = useRef(entityId);
  entityIdRef.current = entityId;
  const entitiesScopeRef = useRef<{ companyId: string; statementType: LedgerStatementV2Type } | null>(null);

  useEffect(() => {
    if (initialLedgerEntity?.entityId) {
      pendingInitialEntityRef.current = initialLedgerEntity;
      setStatementType(initialLedgerEntity.statementType);
    }
  }, [initialLedgerEntity]);

  const [transactionReference, setTransactionReference] = useState<string | null>(null);
  const [journalEntryIdHint, setJournalEntryIdHint] = useState<string | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState<{ url: string; name: string }[]>([]);
  const [attachmentOpen, setAttachmentOpen] = useState(false);
  const [showDocComparison, setShowDocComparison] = useState(false);
  const [docComparison, setDocComparison] = useState<LedgerDocumentComparisonResult | null>(null);
  const [docComparisonLoading, setDocComparisonLoading] = useState(false);
  const [unifiedPreviewEnabled, setUnifiedPreviewEnabled] = useState(false);
  const [previewBasis, setPreviewBasis] = useState<UnifiedLedgerBasis>('effective_party');
  const [previewResult, setPreviewResult] = useState<LedgerV2UnifiedPreviewResult | null>(null);
  const [previewDiff, setPreviewDiff] = useState<LedgerV2UnifiedPreviewDiff | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [mainLoaderSource, setMainLoaderSource] = useState<'legacy' | 'unified'>('legacy');
  const [discountModalOpen, setDiscountModalOpen] = useState(false);
  const [pageSize, setPageSize] = useState(50);
  const [currentPage, setCurrentPage] = useState(1);

  const previewCompareSource: LedgerV2PreviewCompareSource = useMemo(
    () => resolveLedgerV2PreviewCompareSource(mainLoaderSource),
    [mainLoaderSource],
  );

  const { state: engineState } = useUnifiedLedgerEngineState(companyId, {
    screenId: UNIFIED_LEDGER_SCREEN_IDS.LEDGER_V2,
    screenPreview: unifiedPreviewEnabled,
  });

  useEffect(() => {
    setPreviewBasis(defaultUnifiedBasisForV2Type(statementType));
  }, [statementType]);

  const loadPreviewCompare = useCallback(async () => {
    if (!companyId || !entityId || !result || !unifiedPreviewEnabled) {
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

    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const compareSource = resolveLedgerV2PreviewCompareSource(mainLoaderSource);

      if (compareSource === 'legacy_shadow') {
        const shadow = await loadLedgerV2LegacyShadowPreview({
          companyId,
          statementType,
          entityId,
          fromDate,
          toDate,
          entityLabel: result.entityLabel || entityId,
        });
        setPreviewResult({
          rows: shadow.rows,
          closingBalance: shadow.closingBalance,
          basis: previewBasis,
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
        });
        const { legacyRows, previewRows } = buildLedgerV2PreviewCompareRows({
          compareSource,
          mainRows: result.rows,
          shadowRows: shadow.rows,
        });
        setPreviewDiff(
          compareLedgerV2UnifiedPreview({
            legacyRows,
            previewRows,
            statementType,
            entityId,
          }),
        );
      } else {
        const preview = await loadLedgerV2UnifiedPreview({
          companyId,
          statementType,
          entityId,
          fromDate,
          toDate,
          basis: previewBasis,
        });
        setPreviewResult(preview);
        const { legacyRows, previewRows } = buildLedgerV2PreviewCompareRows({
          compareSource,
          mainRows: result.rows,
          shadowRows: preview.rows,
        });
        setPreviewDiff(
          compareLedgerV2UnifiedPreview({
            legacyRows,
            previewRows,
            statementType,
            entityId,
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
    entityId,
    result,
    unifiedPreviewEnabled,
    engineState.killSwitchActive,
    mainLoaderSource,
    previewCompareSource,
    statementType,
    fromDate,
    toDate,
    previewBasis,
  ]);

  useEffect(() => {
    if (!unifiedPreviewEnabled) {
      setPreviewResult(null);
      setPreviewDiff(null);
      setPreviewError(null);
      return;
    }
    void loadPreviewCompare();
  }, [unifiedPreviewEnabled, loadPreviewCompare, mainLoaderSource]);

  const handleLoadMrJalilGolden = useCallback(() => {
    setStatementType('customer');
    setEntityId(MR_JALIL_CONTACT_ID);
    pendingInitialEntityRef.current = {
      entityId: MR_JALIL_CONTACT_ID,
      statementType: 'customer',
      entityLabel: MR_JALIL_CONTACT_NAME,
    };
  }, []);
  const printRef = useRef<HTMLDivElement>(null);
  const mergedPrintRef = reportExport.printRef;

  useEffect(() => {
    setCurrentModule(moduleContext);
  }, [setCurrentModule, moduleContext]);

  useEffect(() => {
    if (!companyId) return;
    void reportExport.ensureBrand();
  }, [companyId, reportExport.ensureBrand]);

  useEffect(() => {
    setPdfOrientation(reportExport.ledgerPrintOptions.orientation);
  }, [reportExport.ledgerPrintOptions.orientation]);

  const handleOpenPdfPreview = useCallback(async () => {
    await reportExport.preparePrint();
    await reportExport.openPreview();
  }, [reportExport]);

  const handlePrint = useCallback(async () => {
    await handleOpenPdfPreview();
  }, [handleOpenPdfPreview]);

  useEffect(() => {
    if (!companyId) return;

    const prevScope = entitiesScopeRef.current;
    const scopeChanged =
      !prevScope || prevScope.companyId !== companyId || prevScope.statementType !== statementType;
    entitiesScopeRef.current = { companyId, statementType };

    setEntitiesLoading(true);
    const pending = pendingInitialEntityRef.current;

    if (scopeChanged) {
      // Clear selection only when company or statement type actually changes — not on parent re-renders.
      if (!pending || pending.statementType !== statementType) {
        setEntityId('');
      }
      setResult(null);
    }

    listLedgerEntitiesV2(companyId, statementType)
      .then((list) => {
        setEntities(list);
        if (pending && pending.statementType === statementType && pending.entityId) {
          const found = list.some((e) => e.id === pending.entityId);
          if (found) {
            setEntityId(pending.entityId);
          } else if (scopeChanged) {
            setEntityId('');
          }
          pendingInitialEntityRef.current = null;
          onInitialLedgerConsumedRef.current?.();
          return;
        }
        const current = entityIdRef.current;
        if (current && !list.some((e) => e.id === current)) {
          setEntityId('');
          setResult(null);
        }
      })
      .catch((err) => {
        console.error(err);
        toast.error('Failed to load parties / accounts');
        setEntities([]);
      })
      .finally(() => setEntitiesLoading(false));
  }, [companyId, statementType]);

  const entityLabel = useMemo(
    () => entities.find((e) => e.id === entityId)?.label || result?.entityLabel || '',
    [entities, entityId, result?.entityLabel],
  );

  const loadStatement = useCallback(async (opts?: { silent?: boolean }) => {
    const ticket = dataset.beginFetch();
    if (!companyId || !entityId) return;

    const silent = Boolean(opts?.silent && hasStatementDataRef.current);
    if (!silent) setLoading(true);
    try {
      const statementFilters = {
        statementType,
        entityId,
        fromDate,
        toDate,
        branchId: 'all' as const,
        transactionType: 'all' as const,
        search: '',
      };
      const { resolveLedgerV2MainLoaderSource, effectiveLedgerV2MainLoaderSource } = await import(
        '@/app/lib/resolveLedgerV2MainLoaderSource'
      );
      const resolved = await resolveLedgerV2MainLoaderSource(companyId);
      const mainSource = effectiveLedgerV2MainLoaderSource(resolved);
      setMainLoaderSource(mainSource);
      assertUnifiedMainLoaderSource(mainSource);

      const data = await (
        await import('@/app/services/ledgerStatementCenterV2UnifiedMainService')
      ).getLedgerStatementV2UnifiedMain(
        companyId,
        statementFilters,
        entityLabel || entityId,
      );
      setResult(data);
      if (ticket.isCurrent()) ticket.commit();
      hasStatementDataRef.current = true;
      setDocComparison(null);

      // Supplier Business History: opening-safe attributed read (Standard V2 path).
      if (statementType === 'supplier' && companyId && entityId) {
        try {
          const bh = await loadSupplierBusinessHistory({
            companyId,
            contactId: entityId,
            branchId: null,
            startDate: fromDate,
            endDate: toDate,
          });
          setSupplierBusinessHistory(bh);
        } catch (bhErr) {
          if (import.meta.env?.DEV) console.warn('[LedgerV2] supplier business history', bhErr);
          setSupplierBusinessHistory(null);
        }
      } else {
        setSupplierBusinessHistory(null);
      }

      if (showDocComparison && showDiagnosticTools) {
        setDocComparisonLoading(true);
        compareGlWithDocumentsV2(
          companyId,
          {
            statementType,
            entityId,
            fromDate,
            toDate,
            branchId: 'all',
            transactionType: 'all',
            search: '',
          },
          entityLabel || entityId,
          data.rows,
          data.summary,
        )
          .then(setDocComparison)
          .catch((err) => {
            console.error(err);
            toast.error('Document comparison failed');
          })
          .finally(() => setDocComparisonLoading(false));
      }
    } catch (err: unknown) {
      console.error(err);
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Legacy main loader retired') || msg.includes('R8-R2')) {
        toast.error(
          'Ledger V2 needs unified ledger flags ON (engine + loader + screen). Enable them in Feature Flags / Developer Tools.',
        );
      } else {
        toast.error('Failed to load statement');
      }
      setResult(null);
      setSupplierBusinessHistory(null);
      hasStatementDataRef.current = false;
    } finally {
      if (!silent) setLoading(false);
    }
  }, [companyId, entityId, entityLabel, statementType, fromDate, toDate, showDocComparison, showDiagnosticTools, dataset.beginFetch]);

  useEffect(() => {
    if (statementType === 'supplier') {
      setSupplierViewMode('business_history');
    }
  }, [companyId, entityId, statementType]);

  const handleEntityChange = useCallback((id: string) => {
    setEntityId(id);
    if (!id) {
      setResult(null);
      hasStatementDataRef.current = false;
    }
  }, []);

  const statementFilterKey = `${companyId ?? ''}|${entityId}|${statementType}|${fromDate}|${toDate}`;
  const statementFilterKeyRef = useRef(statementFilterKey);
  const reloadEpochRef = useRef(reloadEpoch);

  useEffect(() => {
    if (!companyId || !entityId) return;
    const filterChanged = statementFilterKeyRef.current !== statementFilterKey;
    const epochChanged = reloadEpochRef.current !== reloadEpoch;
    statementFilterKeyRef.current = statementFilterKey;
    reloadEpochRef.current = reloadEpoch;
    const silent = !filterChanged && epochChanged;
    void loadStatement({ silent });
  }, [companyId, entityId, statementType, fromDate, toDate, loadStatement, reloadEpoch, statementFilterKey]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ ledgerType?: string; entityId?: string }>).detail;
      if (!detail?.entityId || detail.entityId !== entityId) return;
      const type = detail.ledgerType;
      if (
        (statementType === 'customer' && type === 'customer') ||
        (statementType === 'supplier' && type === 'supplier')
      ) {
        void loadStatement({ silent: true });
      }
    };
    window.addEventListener('ledgerUpdated', handler);
    return () => window.removeEventListener('ledgerUpdated', handler);
  }, [entityId, statementType, loadStatement]);

  const beginRowAction = useCallback((rowId: string): boolean => {
    if (rowActionLockRef.current) return false;
    rowActionLockRef.current = true;
    setRowActionBusy(true);
    return true;
  }, []);

  const endRowAction = useCallback(() => {
    rowActionLockRef.current = false;
    setRowActionBusy(false);
  }, []);

  const handleOpenRowDetail = useCallback(
    async (row: LedgerStatementV2Row) => {
      if (!companyId) return;
      if (!beginRowAction(row.id)) return;
      try {
        const pref = await prefetchLedgerRowTransaction(companyId, row);
        if (!pref.ok) {
          toast.error(ROW_LOAD_ERROR);
          return;
        }
        setTransactionReference(pref.referenceNumber);
        setJournalEntryIdHint(pref.journalEntryIdHint ?? null);
      } catch (err) {
        console.error(err);
        toast.error(ROW_LOAD_ERROR);
      } finally {
        endRowAction();
      }
    },
    [companyId, beginRowAction, endRowAction],
  );

  const handlePreviewAttachments = useCallback(
    async (row: LedgerStatementV2Row) => {
      if (!beginRowAction(row.id)) return;
      try {
        const att = await getLedgerAttachmentsV2(row);
        if (!att.length) {
          toast.info('No attachments on this row');
          return;
        }
        setAttachmentPreview(att);
        setAttachmentOpen(true);
      } catch {
        toast.error('Could not load attachments');
      } finally {
        endRowAction();
      }
    },
    [beginRowAction, endRowAction],
  );

  const handleOpenSourceDocument = useCallback(
    async (row: LedgerStatementV2Row) => {
      if (!beginRowAction(row.id)) return;
      try {
        const entry = buildLedgerRowSourceDocumentEntry(row);
        await openJournalSourceDocumentFromEntry(entry, {
          openDrawer: openDrawer as (type: string, id?: string, data?: Record<string, unknown>) => void,
          setCurrentView: setCurrentView as (view: string) => void,
        });
      } catch (err) {
        console.error(err);
        toast.error('Could not open source document');
      } finally {
        endRowAction();
      }
    },
    [beginRowAction, endRowAction, openDrawer, setCurrentView],
  );

  const handleWhatsAppRow = useCallback(
    async (row: LedgerStatementV2Row) => {
      if (!beginRowAction(row.id)) return;
      try {
        const brand = reportExport.brand ?? (await reportExport.ensureBrand());
        await shareLedgerRowViaWhatsApp(row, {
          businessName: brand?.name || 'Company',
          partyLabel: entityLabel || entityId,
          formatCurrency,
          formatDate,
        });
      } catch (err) {
        console.error(err);
        toast.error('Could not share on WhatsApp');
      } finally {
        endRowAction();
      }
    },
    [beginRowAction, endRowAction, reportExport, entityLabel, entityId, formatCurrency, formatDate],
  );

  const isSupplierBusinessActive = statementType === 'supplier' && Boolean(entityId);
  const useSupplierBusinessHistory =
    isSupplierBusinessActive &&
    supplierViewMode === 'business_history' &&
    Boolean(supplierBusinessHistory);

  const supplierV2Rows = useMemo(() => {
    if (!supplierBusinessHistory?.statementRows?.length) return [] as LedgerStatementV2Row[];
    return mapSupplierBusinessHistoryToV2Rows(
      supplierBusinessHistory.statementRows,
    ) as LedgerStatementV2Row[];
  }, [supplierBusinessHistory]);

  const allRows = useSupplierBusinessHistory ? supplierV2Rows : (result?.rows ?? []);
  const openingAll = useMemo(() => {
    if (useSupplierBusinessHistory && supplierBusinessHistory) {
      return supplierBusinessHistory.totals.opening;
    }
    return deriveLedgerV2Opening(allRows);
  }, [allRows, useSupplierBusinessHistory, supplierBusinessHistory]);
  const rows = useMemo(
    () => applyLedgerV2DisplayFilters(allRows, transactionType, search),
    [allRows, transactionType, search],
  );

  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize) || 1);
  const paginatedRows = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [rows, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [entityId, statementType, transactionType, search, fromDate, toDate, pageSize, supplierViewMode]);

  useEffect(() => {
    if (currentPage > totalPages) setCurrentPage(1);
  }, [currentPage, totalPages]);

  /** Party type + only opening / no period rows → imported generic JEs often live on Account COA. */
  const showPartyImportGapHint = useMemo(() => {
    if (useSupplierBusinessHistory) return false;
    if (loading || !entityId) return false;
    if (statementType !== 'customer' && statementType !== 'supplier') return false;
    const periodRows = rows.filter((r) => {
      const isOpening =
        r.id === 'opening-balance' ||
        r.referenceNo === 'Opening Balance' ||
        r.description === 'Opening Balance' ||
        String(r.transactionType || '')
          .toLowerCase()
          .includes('opening');
      return !isOpening;
    });
    return periodRows.length === 0;
  }, [loading, entityId, statementType, rows, useSupplierBusinessHistory]);

  const summary = useMemo(() => {
    if (useSupplierBusinessHistory && supplierBusinessHistory) {
      const t = supplierBusinessHistory.totals;
      return {
        openingBalance: t.opening,
        closingBalance: t.closing,
        totalDebit: t.periodDebit,
        totalCredit: t.periodCredit,
      };
    }
    return allRows.length ? summarizeLedgerV2Rows(rows, openingAll, statementType) : null;
  }, [
    rows,
    openingAll,
    statementType,
    allRows.length,
    useSupplierBusinessHistory,
    supplierBusinessHistory,
  ]);

  const dateRangeLabel = periodLabel?.trim() || getDateRangeLabel();
  const periodDisplayLabel = formatLedgerPeriodLabel(fromDate, toDate, formatDate);
  const reportPdfTitle = useSupplierBusinessHistory
    ? `${entityLabel || 'Supplier'} — Business History`
    : LEDGER_PDF_TITLES[statementType];
  const generatedAt = new Date().toLocaleString('en-GB');
  const ledgerPrint = reportExport.ledgerPrintOptions;
  const printOpening = summary?.openingBalance ?? openingAll;

  const cellValue = useCallback(
    (row: LedgerStatementV2Row, key: string): string | number => {
      switch (key) {
        case 'date':
          return row.date ? formatDate(row.date) : '';
        case 'reference':
          return row.referenceNo;
        case 'type':
          return row.transactionType;
        case 'description':
          return row.description;
        case 'branch':
          return row.branch;
        case 'debit':
          return row.debit || '';
        case 'credit':
          return row.credit || '';
        case 'balance':
          return row.runningBalance;
        case 'payment':
          return shortenLedgerPaymentLabel(row.paymentMethod);
        case 'createdBy':
          return row.createdBy;
        default:
          return '';
      }
    },
    [formatDate],
  );

  const buildExportData = useCallback((): ExportData => {
    const snap = buildTabularPrintSnapshot({
      allColumns: LEDGER_EXPORT_COLUMNS,
      visibleColumns,
      rows,
      cellValue,
    });
    const summaryLines: (string | number)[][] = summary
      ? [
          ['Opening balance', summary.openingBalance],
          ['Closing balance', summary.closingBalance],
          ['Total debit', summary.totalDebit],
          ['Total credit', summary.totalCredit],
          [],
        ]
      : [];
    return {
      title: `${reportPdfTitle} — ${entityLabel}`,
      headers: snap.columns.map((c) => c.label),
      rows: [...summaryLines, ...snap.rows],
      scope: dataset.scope,
    };
  }, [rows, cellValue, summary, reportPdfTitle, entityLabel, visibleColumns, dataset.scope]);

  const pdfPreviewNode = useMemo(() => {
    if (!reportExport.brand || !summary) return null;
    return (
      <LedgerStatementReportPreview
        brand={reportExport.brand}
        title={reportPdfTitle}
        partyName={entityLabel}
        periodLabel={periodDisplayLabel}
        branchScopeLabel="All branches (GL scope)"
        generatedAt={generatedAt}
        openingBalance={printOpening}
        closingBalance={summary.closingBalance}
        totalDebit={summary.totalDebit}
        totalCredit={summary.totalCredit}
        rows={rows.map((r) => ({
          date: r.date,
          referenceNo: r.referenceNo,
          transactionType: r.transactionType,
          description: r.description,
          branch: r.branch,
          debit: r.debit,
          credit: r.credit,
          runningBalance: r.runningBalance,
          paymentMethod: shortenLedgerPaymentLabel(r.paymentMethod),
          createdBy: r.createdBy,
        }))}
        formatCurrency={formatCurrency}
        formatDate={formatDate}
        fieldVisibility={ledgerPrint.fieldVisibility}
        showHeader={ledgerPrint.showHeader}
        showFooter={ledgerPrint.showFooter}
        orientation={pdfOrientation}
        fontSize={ledgerPrint.fontSize}
        dataListFontSize={ledgerPrint.dataListFontSize}
        tableHeaderFontSize={ledgerPrint.tableHeaderFontSize}
        summaryFontSize={ledgerPrint.summaryFontSize}
        columnPaddingPx={ledgerPrint.columnPaddingPx}
        showCurrencySymbol={ledgerPrint.showCurrencySymbol}
        columnWidths={ledgerPrint.columnWidths}
        fontFamily={ledgerPrint.fontFamily}
        margins={ledgerPrint.margins}
        visibleColumns={visibleColumns}
      />
    );
  }, [
    reportExport.brand,
    ledgerPrint,
    summary,
    reportPdfTitle,
    entityLabel,
    periodDisplayLabel,
    generatedAt,
    printOpening,
    rows,
    formatCurrency,
    formatDate,
    pdfOrientation,
    visibleColumns,
  ]);

  const handleBack = () => {
    window.history.back();
  };

  const runDocComparison = useCallback(async () => {
    if (!companyId || !entityId || !result) return;
    setDocComparisonLoading(true);
    try {
      const cmp = await compareGlWithDocumentsV2(
        companyId,
        {
          statementType,
          entityId,
          fromDate,
          toDate,
          branchId: 'all',
          transactionType: 'all',
          search: '',
        },
        entityLabel || entityId,
        result.rows,
        result.summary,
      );
      setDocComparison(cmp);
    } catch (err) {
      console.error(err);
      toast.error('Document comparison failed');
    } finally {
      setDocComparisonLoading(false);
    }
  }, [companyId, entityId, result, statementType, fromDate, toDate, entityLabel]);

  useEffect(() => {
    if (!showDocComparison) setDocComparison(null);
  }, [showDocComparison]);

  return (
    <div
      data-ledger-v2-main-loader={mainLoaderSource}
      className={
        embedded
          ? 'text-white space-y-5'
          : 'min-h-full bg-[#0A0E14] text-white p-4 md:p-6 space-y-5'
      }
    >
      <LedgerRowLoadingOverlay open={rowActionBusy} />

      {!(embedded && moduleContext === 'accounting') && (
      <div className="flex items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          {!embedded && (
            <Button variant="ghost" size="icon" onClick={handleBack} className="text-gray-400 hover:text-white mt-0.5">
              <ArrowLeft size={20} />
            </Button>
          )}
          <div>
            <h1 className={`font-bold flex items-center gap-2 ${embedded ? 'text-lg' : 'text-xl'}`}>
              <BookOpen className="text-blue-500" size={embedded ? 20 : 22} />
              Ledger & Statement Center
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              Posted GL statements — print, PDF, and share.
            </p>
          </div>
        </div>
      </div>
      )}

      <ReportBasisBanner
        basis="official_gl"
        detail={
          moduleContext === 'accounting'
            ? 'Official posted GL — customer, supplier, worker, and account statements.'
            : 'Posted GL statements — official journal basis.'
        }
      />

      {showDiagnosticTools ? (
        <label className="flex items-center gap-2 text-sm text-gray-400 cursor-pointer w-fit">
          <input
            type="checkbox"
            checked={showDocComparison}
            onChange={(e) => {
              const on = e.target.checked;
              setShowDocComparison(on);
              if (!on) {
                setDocComparison(null);
                return;
              }
              if (result && companyId && entityId) {
                void runDocComparison();
              }
            }}
            className="rounded border-gray-600"
          />
          Show document comparison (diagnostic)
        </label>
      ) : null}

      {showUnifiedPreviewTools ? (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2 text-sm text-gray-400 cursor-pointer w-fit">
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

      <LedgerFilterBar
        statementType={statementType}
        onStatementTypeChange={setStatementType}
        entities={entities}
        entityId={entityId}
        onEntityChange={handleEntityChange}
        entitiesLoading={entitiesLoading}
        dateRangeLabel={dateRangeLabel}
        periodSource={usesLocalPeriod ? 'tab' : 'header'}
        transactionType={transactionType}
        onTransactionTypeChange={setTransactionType}
        search={search}
        onSearchChange={setSearch}
        loading={loading}
        showPartyDiscount={statementType === 'customer' || statementType === 'supplier'}
        partyDiscountDisabled={!entityId || loading}
        onApplyPartyDiscount={() => setDiscountModalOpen(true)}
      />

      {isSupplierBusinessActive ? (
        <div className="rounded-lg border border-border bg-muted/30 px-4 py-3 text-sm space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-foreground">
              {entityLabel || 'Supplier'} —{' '}
              {supplierViewMode === 'business_history' ? 'Business History' : 'Official AP'}
            </p>
            <div className="inline-flex rounded-md border border-border overflow-hidden text-xs">
              <button
                type="button"
                className={
                  supplierViewMode === 'business_history'
                    ? 'px-3 py-1.5 bg-primary/20 text-foreground font-medium'
                    : 'px-3 py-1.5 bg-background text-muted-foreground hover:bg-muted/60'
                }
                onClick={() => setSupplierViewMode('business_history')}
              >
                Business History
              </button>
              <button
                type="button"
                className={
                  supplierViewMode === 'official_ap'
                    ? 'px-3 py-1.5 border-l border-border bg-primary/20 text-foreground font-medium'
                    : 'px-3 py-1.5 border-l border-border bg-background text-muted-foreground hover:bg-muted/60'
                }
                onClick={() => setSupplierViewMode('official_ap')}
              >
                Official AP
              </button>
            </div>
          </div>
          {supplierViewMode === 'business_history' && supplierBusinessHistory ? (
            <p className="text-xs text-muted-foreground">
              Attributed supplier GL (AP-2000 + linked legacy leaves). Opening{' '}
              {supplierBusinessHistory.totals.opening.toLocaleString()} · period Dr{' '}
              {supplierBusinessHistory.totals.periodDebit.toLocaleString()} / Cr{' '}
              {supplierBusinessHistory.totals.periodCredit.toLocaleString()} · closing{' '}
              {supplierBusinessHistory.totals.closing.toLocaleString()} ·{' '}
              {supplierBusinessHistory.periodRows.length} period line(s). Official AP tab uses the
              unchanged 2000-subtree supplier loader.
            </p>
          ) : supplierViewMode === 'official_ap' ? (
            <p className="text-xs text-muted-foreground">
              Official AP remains the existing supplier AP (code 2000) statement — empty until an AP-SUP
              leaf exists for this contact.
            </p>
          ) : null}
        </div>
      ) : null}

      {companyId && entityId && (statementType === 'customer' || statementType === 'supplier') ? (
        <PartyLedgerDiscountModal
          open={discountModalOpen}
          onClose={() => setDiscountModalOpen(false)}
          onSuccess={() => {
            toast.success(
              statementType === 'customer'
                ? `Customer discount posted (Dr ${COA_CODES.DISCOUNT_ALLOWED} Discount Allowed · Cr party AR)`
                : `Supplier discount posted (Dr party AP · Cr ${COA_CODES.DISCOUNT_RECEIVED} Discount Received)`,
            );
            void loadStatement();
          }}
          companyId={companyId}
          branchId={branchId}
          createdBy={user?.id ?? null}
          partyType={statementType}
          contactId={entityId}
          partyName={entityLabel || entityId}
        />
      ) : null}

      {result && (
        <>
          <ReportActions
            title={`${reportPdfTitle} — ${entityLabel}`}
            onPrint={() => void handlePrint()}
            onOpenPdfPreview={() => void handleOpenPdfPreview()}
            onExcel={() => exportToExcel(buildExportData(), 'Ledger_Statement_V2')}
            onCsv={() => exportToCSV(buildExportData(), 'Ledger_Statement_V2')}
            onWhatsapp={() => {
              if (!summary || !reportExport.brand) return;
              const message = buildLedgerStatementShareMessage({
                businessName: reportExport.brand.name,
                reportTitle: reportPdfTitle,
                partyLabel: entityLabel,
                periodLabel: periodDisplayLabel,
                branchScopeLabel: 'All branches (GL scope)',
                openingBalance: summary.openingBalance,
                totalDebit: summary.totalDebit,
                totalCredit: summary.totalCredit,
                closingBalance: summary.closingBalance,
                formatCurrency,
                generatedAt,
              });
              reportExport.shareViaWhatsApp({
                title: reportPdfTitle,
                reference: entityLabel,
                period: periodDisplayLabel,
                message,
              });
            }}
            pdfLoading={reportExport.loadingBrand}
            columnsManager={{
              columns: LEDGER_EXPORT_COLUMNS.map((c) => ({ key: c.key, label: c.label })),
              visibleColumns,
              onToggle: (key) =>
                setVisibleColumns((prev) => ({ ...prev, [key]: !(prev[key] !== false) })),
              onShowAll: () =>
                setVisibleColumns(Object.fromEntries(LEDGER_EXPORT_COLUMNS.map((c) => [c.key, true]))),
            }}
          />

          <LedgerSummaryCards statementType={statementType} summary={summary} />

          {showPartyImportGapHint ? (
            <div
              role="status"
              className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-100/90"
            >
              <p className="font-medium text-amber-50">
                No party-linked transactions in this range
              </p>
              <p className="mt-1 text-amber-100/80">
                Type = {statementType === 'customer' ? 'Customer' : 'Supplier'} only shows sales,
                purchases, payments, rentals, and party opening entries for this contact. Imported
                bank/journal lines without those links appear under{' '}
                <span className="font-medium text-amber-50">Type = Account</span> on the matching
                COA. New sales and payments posted from the app will show here automatically.
              </p>
            </div>
          ) : null}

          {showDocComparison && showDiagnosticTools ? (
            <LedgerDocumentComparisonPanel comparison={docComparison} loading={docComparisonLoading} />
          ) : null}

          {unifiedPreviewEnabled && showUnifiedPreviewTools ? (
            <LedgerV2UnifiedPreviewPanel
              statementType={statementType}
              entityLabel={entityLabel || entityId}
              previewResult={previewResult}
              diff={previewDiff}
              loading={previewLoading}
              error={previewError}
              engineState={engineState}
              previewBasis={previewBasis}
              onPreviewBasisChange={setPreviewBasis}
              displayFiltersActive={transactionType !== 'all' || Boolean(search.trim())}
              compareSource={previewCompareSource}
              legacyEngineLabel={
                statementType === 'customer'
                  ? 'Legacy V2 (hybrid customer loader)'
                  : 'Legacy V2 (posted GL)'
              }
            />
          ) : null}

          <div ref={printRef} className="space-y-0">
            <LedgerTable
              rows={paginatedRows}
              loading={loading}
              rowActionsDisabled={rowActionBusy}
              visibleColumns={visibleColumns}
              showSourceAccount={useSupplierBusinessHistory}
              onOpenRow={handleOpenRowDetail}
              onWhatsAppRow={handleWhatsAppRow}
              onPreviewAttachments={handlePreviewAttachments}
              onOpenSourceDocument={handleOpenSourceDocument}
            />
            {!loading && rows.length > 0 ? (
              <div className="-mt-px rounded-b-xl border border-t-0 border-border bg-card overflow-hidden">
                <Pagination
                  currentPage={currentPage}
                  totalPages={totalPages}
                  pageSize={pageSize}
                  totalItems={rows.length}
                  onPageChange={setCurrentPage}
                  onPageSizeChange={setPageSize}
                  pageSizeOptions={[50, 100, 200]}
                />
              </div>
            ) : null}
          </div>

          <div ref={mergedPrintRef} className="sr-only">
            {pdfPreviewNode}
          </div>

          {reportExport.previewOpen && pdfPreviewNode ? (
            <PdfPreviewModal
              open={reportExport.previewOpen}
              onClose={reportExport.closePreview}
              title={reportPdfTitle}
              documentType="ledger"
              reference={entityLabel}
              format={reportExport.printFormat}
              orientation={pdfOrientation}
              showOrientationToggle
              onOrientationChange={setPdfOrientation}
              fitSinglePage={rows.length <= 40}
              pageNumbers={ledgerPrint.showFooter}
            >
              {pdfPreviewNode}
            </PdfPreviewModal>
          ) : null}
        </>
      )}

      {transactionReference && (
        <TransactionDetailModal
          isOpen={!!transactionReference}
          onClose={() => {
            setTransactionReference(null);
            setJournalEntryIdHint(null);
          }}
          referenceNumber={transactionReference}
          journalEntryIdHint={journalEntryIdHint ?? undefined}
          autoLaunchUnifiedEdit={false}
        />
      )}

      <AttachmentPreviewDialog
        attachments={attachmentPreview}
        isOpen={attachmentOpen}
        onClose={() => setAttachmentOpen(false)}
      />
    </div>
  );
}

export default LedgerStatementCenterV2Page;
