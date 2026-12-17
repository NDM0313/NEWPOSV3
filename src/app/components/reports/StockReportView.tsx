/**
 * Existing Stock Report layout: dark theme, toolbar, exports, and the lifecycle columns.
 * Data is supplied by StockReportPage (live) or the staging demo route.
 */
import React, { useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, FileBarChart, Loader2, Package } from 'lucide-react';
import { Button } from '../ui/button';
import { cn } from '../ui/utils';
import { ListToolbar } from '../ui/list-toolbar';
import { Pagination } from '../ui/pagination';
import { exportToCSV, exportToExcel, type ExportData } from '../../utils/exportUtils';
import { formatQty } from '@/app/utils/quantity';
import { buildTabularPrintSnapshot } from './shared/buildTabularPrintSnapshot';
import {
  summarizeQuantitiesByUnit,
  summarizeStockReportMoney,
  type StockReportDrilldown,
  type StockReportLine,
} from '@/app/lib/stockReportLifecycle';
import { toast } from 'sonner';
import { TransactionAttachmentIconButton } from '@/app/components/shared/TransactionAttachmentIconButton';
import type { TransactionAttachment } from '@/app/utils/transactionAttachments';

type Column = {
  key: string;
  label: string;
  align: 'left' | 'right' | 'center';
  defaultVisible: boolean;
};

const COLUMNS: Column[] = [
  { key: 'sku', label: 'SKU', align: 'left', defaultVisible: true },
  { key: 'product', label: 'Product', align: 'left', defaultVisible: true },
  { key: 'variation', label: 'Variation', align: 'left', defaultVisible: true },
  { key: 'unit', label: 'Unit', align: 'center', defaultVisible: true },
  { key: 'openingStock', label: 'Opening Stock', align: 'right', defaultVisible: true },
  { key: 'totalPurchased', label: 'Total Purchased', align: 'right', defaultVisible: true },
  { key: 'totalSold', label: 'Total Sold', align: 'right', defaultVisible: true },
  { key: 'netReturns', label: 'Net Returns', align: 'right', defaultVisible: true },
  { key: 'closingStock', label: 'Closing Stock', align: 'right', defaultVisible: true },
  { key: 'unitCost', label: 'Average/Approved Unit Cost', align: 'right', defaultVisible: true },
  { key: 'closingValue', label: 'Closing Stock Value', align: 'right', defaultVisible: true },
  { key: 'supplier', label: 'Supplier', align: 'left', defaultVisible: false },
  { key: 'purchaseReturns', label: 'Purchase Returns', align: 'right', defaultVisible: false },
  { key: 'saleReturns', label: 'Sale Returns', align: 'right', defaultVisible: false },
  { key: 'netPurchased', label: 'Net Purchased', align: 'right', defaultVisible: false },
  { key: 'netSold', label: 'Net Sold', align: 'right', defaultVisible: false },
  { key: 'transfersIn', label: 'Transfers In', align: 'right', defaultVisible: false },
  { key: 'transfersOut', label: 'Transfers Out', align: 'right', defaultVisible: false },
  { key: 'adjustmentIn', label: 'Adjustments In', align: 'right', defaultVisible: false },
  { key: 'adjustmentOut', label: 'Adjustments Out', align: 'right', defaultVisible: false },
  { key: 'productionIn', label: 'Production In', align: 'right', defaultVisible: false },
  { key: 'productionOut', label: 'Production Out', align: 'right', defaultVisible: false },
  { key: 'rentalOut', label: 'Rental Out', align: 'right', defaultVisible: false },
  { key: 'rentalIn', label: 'Rental Returned', align: 'right', defaultVisible: false },
  { key: 'purchaseValue', label: 'Purchase Value', align: 'right', defaultVisible: false },
  { key: 'actualSalesRevenue', label: 'Actual Sales Revenue', align: 'right', defaultVisible: false },
  { key: 'actualCogs', label: 'Estimated COGS', align: 'right', defaultVisible: false },
  { key: 'grossProfit', label: 'Gross Profit', align: 'right', defaultVisible: false },
  { key: 'sellingPrice', label: 'Selling Price', align: 'right', defaultVisible: false },
  { key: 'potentialRetail', label: 'Potential Retail Value', align: 'right', defaultVisible: false },
  { key: 'integrityStatus', label: 'Integrity Status', align: 'left', defaultVisible: false },
  { key: 'category', label: 'Category', align: 'left', defaultVisible: false },
];

const DEFAULT_VISIBILITY = Object.fromEntries(COLUMNS.map((c) => [c.key, c.defaultVisible]));

function moneyText(value: number | null, formatCurrency: (n: number) => string, missingPrice = false): string {
  if (missingPrice) return 'Price not set';
  if (value == null || !Number.isFinite(value)) return 'N/A';
  return formatCurrency(value);
}

function cellText(row: StockReportLine, key: string, formatCurrency: (n: number) => string, forExport = false): string | number {
  switch (key) {
    case 'sku': return row.sku;
    case 'product': return row.productName;
    case 'variation': return row.variationLabel;
    case 'unit': return row.unit;
    case 'category': return row.category;
    case 'supplier': return row.supplierLabel;
    case 'openingStock': return row.openingStock;
    case 'totalPurchased': return row.totalPurchased;
    case 'totalSold': return row.grossSold;
    case 'netReturns': return row.netReturns;
    case 'closingStock': return row.closingStock;
    case 'unitCost': return forExport ? (row.approvedUnitCost ?? '') : moneyText(row.approvedUnitCost, formatCurrency);
    case 'closingValue': return forExport ? (row.closingValue ?? '') : moneyText(row.closingValue, formatCurrency);
    case 'purchaseReturns': return row.purchaseReturns;
    case 'saleReturns': return row.saleReturns;
    case 'netPurchased': return row.netPurchased;
    case 'netSold': return row.netSold;
    case 'transfersIn': return row.transfersIn;
    case 'transfersOut': return row.transfersOut;
    case 'adjustmentIn': return row.adjustmentIn;
    case 'adjustmentOut': return row.adjustmentOut;
    case 'productionIn': return row.productionIn;
    case 'productionOut': return row.productionOut;
    case 'rentalOut': return row.rentalOut;
    case 'rentalIn': return row.rentalIn;
    case 'purchaseValue': return forExport ? (row.purchaseValue ?? '') : moneyText(row.purchaseValue, formatCurrency);
    case 'actualSalesRevenue': return forExport ? (row.actualSalesRevenue ?? '') : moneyText(row.actualSalesRevenue, formatCurrency);
    case 'actualCogs': return forExport ? (row.actualCogs ?? '') : moneyText(row.actualCogs, formatCurrency);
    case 'grossProfit': return forExport ? (row.grossProfit ?? '') : moneyText(row.grossProfit, formatCurrency);
    case 'sellingPrice': return row.priceSet ? (forExport ? row.sellingPrice ?? '' : moneyText(row.sellingPrice, formatCurrency)) : 'Price not set';
    case 'potentialRetail': return row.priceSet ? (forExport ? row.potentialRetail ?? '' : moneyText(row.potentialRetail, formatCurrency)) : 'Price not set';
    case 'integrityStatus': return row.integrityStatus;
    default: return '';
  }
}

export type StockReportViewProps = {
  lines: StockReportLine[] | null;
  loading: boolean;
  error: string | null;
  documentsProvided: boolean;
  documentWarning: string | null;
  excludedNullBranchCount: number;
  nullBranchMovementCount: number;
  excludedPreCutoverCount: number;
  scopeNote: string;
  exportScope?: import('@/app/export/types').ExportScope;
  formatCurrency: (n: number) => string;
  branches: Array<{ id: string; name: string }>;
  branchId: string;
  onBranchId: (id: string) => void;
  suppliers: Array<{ id: string; name: string }>;
  supplierId: string;
  onSupplierId: (id: string) => void;
  fromStart: boolean;
  onFromStart: (value: boolean) => void;
  startDate: string;
  endDate: string;
  onStartDate: (value: string) => void;
  onEndDate: (value: string) => void;
  onRetry: () => void;
  onOpenLedger: (line: StockReportLine) => void;
  loadDrilldown: (line: StockReportLine) => Promise<StockReportDrilldown>;
  companyId?: string | null;
  searchDocuments?: Array<{ productId: string; documentNo?: string | null; customerBillRef?: string | null }>;
  onExportPDF: (title: string, headers: string[], rows: (string | number)[][], stats: Array<{ label: string; value: string }>) => void;
  stagingBanner?: string | null;
  headerExtra?: React.ReactNode;
};

export function StockReportView(props: StockReportViewProps) {
  const {
    lines, loading, error, documentsProvided, documentWarning, formatCurrency,
    excludedNullBranchCount, nullBranchMovementCount, excludedPreCutoverCount, scopeNote,
  } = props;
  const [searchTerm, setSearchTerm] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [filterOpen, setFilterOpen] = useState(false);
  const [visibleColumns, setVisibleColumns] = useState<Record<string, boolean>>(DEFAULT_VISIBILITY);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [drill, setDrill] = useState<StockReportDrilldown | null>(null);
  const [attachments, setAttachments] = useState<TransactionAttachment[] | null>(null);
  const [drillError, setDrillError] = useState<string | null>(null);
  const [drillLoading, setDrillLoading] = useState(false);

  const ready = !loading && !error && lines != null;
  const categories = useMemo(() => {
    const set = new Set((lines || []).map((r) => r.category).filter(Boolean));
    return [...set].sort();
  }, [lines]);

  const filtered = useMemo(() => {
    let list = lines || [];
    if (searchTerm) {
      const q = searchTerm.toLowerCase();
      const docs = props.searchDocuments || [];
      list = list.filter((r) =>
        r.productName.toLowerCase().includes(q) ||
        r.sku.toLowerCase().includes(q) ||
        r.variationLabel.toLowerCase().includes(q) ||
        docs.some((d) => d.productId === r.productId && (
          String(d.documentNo || '').toLowerCase().includes(q) ||
          String(d.customerBillRef || '').toLowerCase().includes(q)
        )),
      );
    }
    if (categoryFilter !== 'all') list = list.filter((r) => r.category === categoryFilter);
    if (statusFilter !== 'all') {
      list = list.filter((r) => {
        if (statusFilter === 'Out') return r.closingStock <= 0;
        if (statusFilter === 'Low') return r.closingStock > 0 && r.closingStock <= 5;
        return r.closingStock > 5;
      });
    }
    return list;
  }, [lines, searchTerm, categoryFilter, statusFilter, props.searchDocuments]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize) || 1);
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);
  const units = useMemo(() => summarizeQuantitiesByUnit(filtered), [filtered]);
  const money = useMemo(() => summarizeStockReportMoney(filtered, documentsProvided), [filtered, documentsProvided]);
  const visible = COLUMNS.filter((c) => visibleColumns[c.key] !== false);
  const mixedUnits = units.length > 1;
  const integrityCount = filtered.filter((r) => r.integrityStatus !== 'ok').length;

  const unitBlock = (pick: (u: (typeof units)[number]) => number) => {
    if (!ready) return '—';
    if (!units.length) return '0';
    return units.map((u) => `${formatQty(pick(u))} ${u.unit}`).join(' · ');
  };

  const exportRows = () => {
    const snap = buildTabularPrintSnapshot({
      allColumns: COLUMNS,
      visibleColumns,
      rows: filtered,
      cellValue: (row, key) => cellText(row, key, formatCurrency, true),
    });
    const data: ExportData = {
      title: `Stock Report — ${scopeNote}`,
      headers: snap.columns.map((c) => c.label),
      rows: snap.rows,
      scope: props.exportScope,
    };
    return { data, snap };
  };

  const stats = [
    { label: 'Opening stock', value: unitBlock((u) => u.opening) },
    { label: 'Purchased quantity', value: unitBlock((u) => u.purchased) },
    { label: 'Sold quantity (gross)', value: unitBlock((u) => u.sold) },
    { label: 'Remaining stock', value: unitBlock((u) => u.closing) },
    { label: 'Closing inventory cost', value: moneyText(money.closingInventoryCost, formatCurrency) },
    { label: 'Actual sales revenue', value: moneyText(money.actualSalesRevenue, formatCurrency) },
    { label: 'Gross profit (estimated COGS)', value: moneyText(money.grossProfit, formatCurrency) },
    { label: 'Priced products', value: `${money.pricedCount} of ${money.productCount}` },
  ];

  const toggleRow = async (row: StockReportLine) => {
    const key = `${row.productId}:${row.variationId || ''}`;
    if (openKey === key) {
      setOpenKey(null);
      return;
    }
    setOpenKey(key);
    setDrill(null);
    setDrillError(null);
    setDrillLoading(true);
    try {
      setDrill(await props.loadDrilldown(row));
    } catch (err) {
      setDrillError(err instanceof Error ? err.message : 'Product detail could not be loaded.');
    } finally {
      setDrillLoading(false);
    }
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-secondary">
      <div className="shrink-0 px-3 sm:px-6 py-4 border-b border-border flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-start">
        <div>
          <h1 className="text-2xl font-bold text-foreground flex items-center gap-2">
            <FileBarChart className="text-blue-400" size={24} />
            Stock Report
          </h1>
          <p className="text-sm text-muted-foreground mt-0.5">Opening stock, purchases, sales, returns, and remaining stock from the movement ledger.</p>
          <p className="text-xs text-muted-foreground mt-1">{scopeNote}</p>
        </div>
        {props.headerExtra}
      </div>

      {props.stagingBanner ? (
        <div className="mx-3 sm:mx-6 mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">{props.stagingBanner}</div>
      ) : null}
      {error ? (
        <div className="mx-3 sm:mx-6 mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-3 text-sm text-red-200 flex items-start justify-between gap-3">
          <div>
            <p className="font-medium">Stock report unavailable</p>
            <p className="mt-1">{error}</p>
            <p className="mt-1 text-red-200/80">Balances are not shown as zero.</p>
          </div>
          <Button variant="outline" onClick={props.onRetry}>Retry</Button>
        </div>
      ) : null}
      {documentWarning ? (
        <div className="mx-3 sm:mx-6 mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100">
          Quantities are from the stock ledger. Sales revenue is N/A because documents did not load: {documentWarning}
        </div>
      ) : null}
      {ready && excludedNullBranchCount > 0 ? (
        <div className="mx-3 sm:mx-6 mt-3 rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
          {excludedNullBranchCount} movement(s) have no branch and are excluded from this branch view so they are not copied onto every branch. They are included once in the company-wide report.
        </div>
      ) : null}
      {ready && !props.branchId && nullBranchMovementCount > 0 ? (
        <div className="mx-3 sm:mx-6 mt-3 rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
          {nullBranchMovementCount} movement(s) have no branch. This company-wide view counts each of them once.
        </div>
      ) : null}
      {ready && excludedPreCutoverCount > 0 ? (
        <div className="mx-3 sm:mx-6 mt-3 rounded-lg border border-border bg-card px-3 py-2 text-sm text-muted-foreground">
          {excludedPreCutoverCount} movement(s) dated before an opening-stock cutover were left out of the totals so historical purchases and sales are not added on top of opening stock.
        </div>
      ) : null}
      {ready && integrityCount > 0 ? (
        <div className="mx-3 sm:mx-6 mt-3 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-100 flex gap-2">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <span>{integrityCount} row(s) need a stock integrity check. Turn on the Integrity Status column for the reason. Unknown movement types are not treated as purchases.</span>
        </div>
      ) : null}

      <div className="shrink-0 px-3 sm:px-6 py-4 grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Card title="Opening stock" value={unitBlock((u) => u.opening)} />
        <Card title="Purchased quantity" value={unitBlock((u) => u.purchased)} />
        <Card title="Sold quantity (gross)" value={unitBlock((u) => u.sold)} />
        <Card title="Remaining stock" value={unitBlock((u) => u.closing)} />
        <Card title="Closing inventory cost" value={ready ? moneyText(money.closingInventoryCost, formatCurrency) : '—'} />
        <Card title="Actual sales revenue" value={ready ? moneyText(money.actualSalesRevenue, formatCurrency) : '—'} />
        <Card title="Gross profit (estimated COGS)" value={ready ? moneyText(money.grossProfit, formatCurrency) : '—'} />
        <Card title="Priced products" value={ready ? `${money.pricedCount} of ${money.productCount}` : '—'} />
      </div>
      {ready && mixedUnits ? (
        <p className="px-3 sm:px-6 -mt-2 text-xs text-muted-foreground">Quantity cards stay split by unit. Meters, pieces, and kilograms are not added together.</p>
      ) : null}

      <div className="shrink-0 border-b border-border">
        <ListToolbar
          search={{ value: searchTerm, onChange: (v) => { setSearchTerm(v); setPage(1); }, placeholder: 'Search by product, SKU, invoice, or bill no...' }}
          rowsSelector={{ value: pageSize, onChange: (n) => { setPageSize(n); setPage(1); }, totalItems: filtered.length, options: [25, 50, 100], showAllOption: false }}
          columnsManager={{
            columns: COLUMNS.map((c) => ({ key: c.key, label: c.label })),
            visibleColumns,
            onToggle: (key) => setVisibleColumns((prev) => ({ ...prev, [key]: !prev[key] })),
            onShowAll: () => setVisibleColumns(Object.fromEntries(COLUMNS.map((c) => [c.key, true]))),
          }}
          filter={{
            isOpen: filterOpen,
            onToggle: () => setFilterOpen((o) => !o),
            activeCount: [categoryFilter !== 'all', statusFilter !== 'all', props.supplierId !== 'all', !props.fromStart, props.branchId !== 'all'].filter(Boolean).length,
            renderPanel: () => (
              <div className="absolute right-0 top-12 w-80 bg-card border border-border rounded-lg shadow-2xl p-4 z-50 space-y-3">
                <FilterSelect label="Branch" value={props.branchId} onChange={props.onBranchId}>
                  <option value="all">All branches (company-wide)</option>
                  {props.branches.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
                </FilterSelect>
                <FilterSelect label="Supplier" value={props.supplierId} onChange={props.onSupplierId}>
                  <option value="all">All suppliers</option>
                  {props.suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </FilterSelect>
                <FilterSelect label="Category" value={categoryFilter} onChange={(v) => { setCategoryFilter(v); setPage(1); }}>
                  <option value="all">All categories</option>
                  {categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </FilterSelect>
                <FilterSelect label="Stock status" value={statusFilter} onChange={(v) => { setStatusFilter(v); setPage(1); }}>
                  <option value="all">All</option>
                  <option value="OK">In stock</option>
                  <option value="Low">Low stock</option>
                  <option value="Out">Out of stock</option>
                </FilterSelect>
                <label className="flex items-center gap-2 text-sm text-foreground">
                  <input type="checkbox" checked={props.fromStart} onChange={(e) => props.onFromStart(e.target.checked)} />
                  From start of the ledger
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-muted-foreground">Start
                    <input type="date" disabled={props.fromStart} value={props.startDate} onChange={(e) => props.onStartDate(e.target.value)} className="mt-1 w-full rounded-md bg-muted border border-border text-foreground text-sm px-2 py-1.5" />
                  </label>
                  <label className="text-xs text-muted-foreground">End
                    <input type="date" value={props.endDate} onChange={(e) => props.onEndDate(e.target.value)} className="mt-1 w-full rounded-md bg-muted border border-border text-foreground text-sm px-2 py-1.5" />
                  </label>
                </div>
                <p className="text-xs text-muted-foreground">Closing stock is the ledger as of the end date. With no end date, closing stock is the current live ledger. Activity columns count the selected range only.</p>
              </div>
            ),
          }}
          exportConfig={{
            onExportCSV: () => {
              if (!ready) return;
              return exportToCSV(exportRows().data, 'Stock_Report').then(() => {
                toast.success('CSV exported');
              });
            },
            onExportExcel: () => {
              if (!ready) return;
              return exportToExcel(exportRows().data, 'Stock_Report').then(() => {
                toast.success('Excel exported');
              });
            },
            onExportPDF: () => {
              if (!ready) return;
              const snap = exportRows().snap;
              props.onExportPDF('Stock Report', snap.columns.map((c) => c.label), snap.rows, stats);
            },
          }}
        />
      </div>

      <div className="flex-1 min-h-0 flex flex-col px-3 sm:px-6 py-4">
        <div className="flex-1 min-h-0 bg-card border border-border rounded-xl overflow-hidden flex flex-col">
          <div className="flex-1 min-h-0 overflow-auto">
            <table className="w-full min-w-[1100px] text-sm sm:text-base">
              <thead className="bg-muted border-b border-border sticky top-0 z-10">
                <tr>
                  <th className="w-8" />
                  {visible.map((c) => (
                    <th key={c.key} className={cn('px-3 py-3 font-medium text-muted-foreground uppercase', c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left')} title={c.key === 'totalSold' ? 'Gross quantity sold, before returns and cancellations' : undefined}>
                      {c.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {loading ? (
                  <tr><td colSpan={visible.length + 1} className="px-6 py-12 text-center text-muted-foreground"><Loader2 className="mx-auto mb-2 animate-spin text-blue-500" />Loading stock report...</td></tr>
                ) : error ? (
                  <tr><td colSpan={visible.length + 1} className="px-6 py-12 text-center text-muted-foreground">No balances are displayed while the report is unavailable.</td></tr>
                ) : pageRows.length === 0 ? (
                  <tr><td colSpan={visible.length + 1} className="px-6 py-12 text-center text-muted-foreground"><Package className="mx-auto mb-2" />No products in this filter.</td></tr>
                ) : pageRows.map((row) => {
                  const key = `${row.productId}:${row.variationId || ''}`;
                  const open = openKey === key;
                  return (
                    <React.Fragment key={key}>
                      <tr className="hover:bg-accent/30">
                        <td className="px-2">
                          <button type="button" className="text-muted-foreground" onClick={() => void toggleRow(row)} aria-label="Expand product">
                            {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                          </button>
                        </td>
                        {visible.map((c) => (
                          <td key={c.key} className={cn('px-3 py-3 tabular-nums', c.align === 'right' ? 'text-right' : c.align === 'center' ? 'text-center' : 'text-left', c.key === 'closingStock' && row.closingStock < 0 ? 'text-red-400 font-semibold' : 'text-foreground')}>
                            {qtyLike(c.key) ? formatQty(Number(cellText(row, c.key, formatCurrency))) : cellText(row, c.key, formatCurrency)}
                          </td>
                        ))}
                      </tr>
                      {open ? (
                        <tr>
                          <td colSpan={visible.length + 1} className="bg-muted/20 px-4 py-3 text-sm">
                            {drillLoading ? <p className="text-muted-foreground">Loading product detail...</p> : null}
                            {drillError ? <p className="text-red-300">{drillError}</p> : null}
                            {drill ? (
                              <DrilldownPanel
                                drill={drill}
                                formatCurrency={formatCurrency}
                                onOpenAttachments={props.companyId ? (kind, documentId) => {
                                  void import('@/app/lib/roznamchaAttachments').then(({ loadRowAttachmentsLazy }) =>
                                    loadRowAttachmentsLazy(props.companyId || '', {
                                      referenceType: kind,
                                      referenceId: documentId,
                                    }),
                                  ).then((loaded) => {
                                    if (loaded.length) setAttachments(loaded);
                                    else toast.message('No attachment on this document');
                                  }).catch((err: unknown) => {
                                    toast.error(err instanceof Error ? err.message : 'Attachments could not be loaded');
                                  });
                                } : undefined}
                              />
                            ) : null}
                            <Button variant="outline" className="mt-3" onClick={() => props.onOpenLedger(row)}>Open full stock ledger</Button>
                            {row.integrityDetail ? <p className="mt-2 text-muted-foreground">{row.integrityDetail}</p> : null}
                          </td>
                        </tr>
                      ) : null}
                    </React.Fragment>
                  );
                })}
              </tbody>
              {ready && filtered.length > 0 ? (
                <tfoot className="border-t border-border bg-input-background/70">
                  <tr>
                    <td />
                    {visible.map((c) => (
                      <td key={c.key} className={cn('px-3 py-3 font-semibold tabular-nums', c.align === 'right' ? 'text-right' : '')}>
                        {c.key === 'sku' ? 'Totals' : c.key === 'product' ? `${filtered.length} rows` : qtyLike(c.key) ? (mixedUnits ? '—' : formatQty(filtered.reduce((s, r) => s + Number(cellText(r, c.key, formatCurrency)), 0))) : ''}
                      </td>
                    ))}
                  </tr>
                </tfoot>
              ) : null}
            </table>
          </div>
        </div>
      </div>
      <Pagination currentPage={page} totalPages={totalPages} pageSize={pageSize} totalItems={filtered.length} onPageChange={setPage} onPageSizeChange={(n) => { setPageSize(n); setPage(1); }} />
      {attachments ? <StockReportAttachmentViewer attachments={attachments} onClose={() => setAttachments(null)} /> : null}
    </div>
  );
}

function StockReportAttachmentViewer({ attachments, onClose }: { attachments: TransactionAttachment[]; onClose: () => void }) {
  const [Viewer, setViewer] = useState<React.ComponentType<{ attachments: TransactionAttachment[]; isOpen: boolean; onClose: () => void }> | null>(null);
  React.useEffect(() => {
    void import('@/app/components/shared/AttachmentViewer').then((mod) => setViewer(() => mod.AttachmentViewer));
  }, []);
  if (!Viewer) return null;
  return <Viewer attachments={attachments} isOpen onClose={onClose} />;
}

function qtyLike(key: string): boolean {
  return [
    'openingStock', 'totalPurchased', 'totalSold', 'netReturns', 'closingStock', 'purchaseReturns', 'saleReturns',
    'netPurchased', 'netSold', 'transfersIn', 'transfersOut', 'adjustmentIn', 'adjustmentOut', 'productionIn',
    'productionOut', 'rentalOut', 'rentalIn',
  ].includes(key);
}

function Card({ title, value }: { title: string; value: string }) {
  return (
    <div className="bg-card border border-border rounded-xl p-3 min-w-0">
      <p className="text-xs text-muted-foreground truncate">{title}</p>
      <p className="text-base sm:text-lg font-bold text-foreground mt-1 break-words">{value}</p>
    </div>
  );
}

function FilterSelect({ label, value, onChange, children }: { label: string; value: string; onChange: (v: string) => void; children: React.ReactNode }) {
  return (
    <label className="block text-xs text-muted-foreground">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full rounded-md bg-muted border border-border text-foreground text-sm px-2 py-1.5">
        {children}
      </select>
    </label>
  );
}

function TraceBits({
  reference,
  billLine,
  dateLabel,
  packingLabel,
  attachmentCount,
  onOpen,
}: {
  reference: string;
  billLine?: string;
  dateLabel: string;
  packingLabel: string;
  attachmentCount: number;
  onOpen?: () => void;
}) {
  return (
    <span className="inline-flex items-start gap-2 flex-wrap">
      <span className="inline-flex flex-col">
        <span>{reference || 'Document'} · {dateLabel}</span>
        {billLine ? <span className="text-xs">{billLine}</span> : null}
      </span>
      {packingLabel ? <span>· {packingLabel}</span> : null}
      {attachmentCount > 0 && onOpen ? <TransactionAttachmentIconButton onClick={onOpen} /> : null}
      {attachmentCount > 0 && !onOpen ? <span>· {attachmentCount} attachment{attachmentCount === 1 ? '' : 's'}</span> : null}
    </span>
  );
}

function DrilldownPanel({
  drill,
  formatCurrency,
  onOpenAttachments,
}: {
  drill: StockReportDrilldown;
  formatCurrency: (n: number) => string;
  onOpenAttachments?: (kind: 'sale' | 'purchase', documentId: string) => void;
}) {
  return (
    <div className="space-y-3">
      <p className="text-muted-foreground">{drill.runningNote}</p>
      {drill.suppliers.length ? (
        <div>
          <p className="font-medium text-foreground mb-1">Purchases by supplier</p>
          {drill.suppliers.map((s) => (
            <div key={`${s.supplierId || s.supplierName}`} className="mb-2">
              <p>{s.supplierName}: {formatQty(s.quantity)} · {formatCurrency(s.value)}</p>
              <ul className="ml-4 text-muted-foreground">
                {s.invoices.map((inv) => (
                  <li key={`${inv.documentId}-${inv.documentDate}`}>
                    <TraceBits
                      reference={inv.reference || inv.documentNo}
                      billLine={inv.billLine}
                      dateLabel={inv.dateLabel || inv.documentDate.slice(0, 10)}
                      packingLabel={inv.packingLabel}
                      attachmentCount={inv.attachmentCount}
                      onOpen={onOpenAttachments && inv.attachmentCount > 0 ? () => onOpenAttachments('purchase', inv.documentId) : undefined}
                    />
                    {' · '}{formatQty(inv.quantity)} · {formatCurrency(inv.value)}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : <p className="text-muted-foreground">No finalized purchase invoices in this scope.</p>}
      {drill.purchaseReturns.length ? (
        <ul className="text-muted-foreground">
          {drill.purchaseReturns.map((r) => (
            <li key={r.documentId}>
              Purchase return · <TraceBits reference={r.reference} billLine={r.billLine} dateLabel={r.dateLabel} packingLabel={r.packingLabel} attachmentCount={r.attachmentCount} /> · {formatQty(r.quantity)}
            </li>
          ))}
        </ul>
      ) : null}
      {drill.sales.length ? (
        <div>
          <p className="font-medium text-foreground">Sales invoices</p>
          <ul className="text-muted-foreground">
            {drill.sales.map((s) => (
              <li key={s.documentId}>
                <TraceBits
                  reference={s.reference || s.documentNo}
                  billLine={s.billLine}
                  dateLabel={s.dateLabel || s.documentDate.slice(0, 10)}
                  packingLabel={s.packingLabel}
                  attachmentCount={s.attachmentCount}
                  onOpen={onOpenAttachments && s.attachmentCount > 0 ? () => onOpenAttachments('sale', s.documentId) : undefined}
                />
                {' · '}{s.status} · {formatQty(s.quantity)} · {s.revenue ? formatCurrency(s.revenue) : '—'}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {drill.saleReturns.length ? (
        <ul className="text-muted-foreground">
          {drill.saleReturns.map((r) => (
            <li key={r.documentId}>
              Sale return · <TraceBits reference={r.reference} billLine={r.billLine} dateLabel={r.dateLabel} packingLabel={r.packingLabel} attachmentCount={r.attachmentCount} /> · {formatQty(r.quantity)}
            </li>
          ))}
        </ul>
      ) : null}
      {drill.otherMovements.length ? (
        <div>
          <p className="font-medium text-foreground">Other stock movements</p>
          <ul className="text-muted-foreground">
            {drill.otherMovements.slice(0, 30).map((m, i) => <li key={`${m.createdAt}-${i}`}>posted {m.createdAt.slice(0, 10)} · {m.movementType || 'movement'} · {formatQty(m.quantity)}{m.notes ? ` · ${m.notes}` : ''}</li>)}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
