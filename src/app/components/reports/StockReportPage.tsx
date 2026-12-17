/**
 * Stock Report page. Quantities come from the shared lifecycle contract
 * (server aggregate when installed, otherwise ordered pages of stock_movements).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { BarChart3, Package } from 'lucide-react';
import { Button } from '../ui/button';
import { useSupabase } from '../../context/SupabaseContext';
import { useNavigation } from '../../context/NavigationContext';
import { useFormatCurrency } from '../../hooks/useFormatCurrency';
import { branchService } from '@/app/services/branchService';
import { supabase } from '@/lib/supabase';
import { STOCK_REPORT_CONTACT_SELECT } from '@/app/lib/stockReportReads';
import { loadStockReport, type StockReportLoadResult } from '@/app/services/stockReportService';
import { buildStockReportDrilldown, presentStockReportLoad, type StockReportLine } from '@/app/lib/stockReportLifecycle';
import { FullStockLedgerView } from '../products/FullStockLedgerView';
import { PdfPreviewModal, type PdfPreviewOrientation } from '@/app/components/shared/PdfPreviewModal';
import { TabularReportPreview } from './shared/TabularReportPreview';
import { useReportExport } from './shared/useReportExport';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import { StockReportView } from './StockReportView';

export const StockReportPage = () => {
  const { companyId, branchId: contextBranch } = useSupabase();
  const { setCurrentView } = useNavigation();
  const { formatCurrency } = useFormatCurrency();
  const [printOrientation, setPrintOrientation] = useState<PdfPreviewOrientation>('landscape');
  const [branchId, setBranchId] = useState(contextBranch && contextBranch !== 'all' ? contextBranch : 'all');
  const dataset = useDatasetSeal({
    companyId,
    branchId,
    allBranches: !branchId || branchId === 'all',
  });
  const reportExport = useReportExport({ companyId, documentType: 'ledger', reportKind: 'stock', datasetScope: dataset.scope });
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [suppliers, setSuppliers] = useState<Array<{ id: string; name: string }>>([]);
  const [supplierId, setSupplierId] = useState('all');
  const [fromStart, setFromStart] = useState(true);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<StockReportLoadResult | null>(null);
  const [ledger, setLedger] = useState<StockReportLine | null>(null);
  const [pdf, setPdf] = useState<{ headers: string[]; rows: (string | number)[][]; stats: Array<{ label: string; value: string }> } | null>(null);

  useEffect(() => {
    setPrintOrientation(reportExport.tabularPrintOptions.orientation);
  }, [reportExport.tabularPrintOptions.orientation]);

  useEffect(() => {
    setBranchId(contextBranch && contextBranch !== 'all' ? contextBranch : 'all');
  }, [contextBranch]);

  useEffect(() => {
    if (!companyId) return;
    void branchService.getBranchesCached(companyId).then((rows) => {
      setBranches(rows.filter((b) => b.is_active !== false).map((b) => ({ id: b.id, name: b.name })));
    }).catch(() => setBranches([]));
    void supabase.from('contacts').select(STOCK_REPORT_CONTACT_SELECT).eq('company_id', companyId).eq('type', 'supplier').then(({ data, error: contactError }) => {
      if (contactError || !data) {
        setSuppliers([]);
        return;
      }
      setSuppliers((data as Array<{ id: string; name: string }>).map((c) => ({ id: c.id, name: c.name || 'Supplier' })));
    });
  }, [companyId]);

  const load = useCallback(async () => {
    const ticket = dataset.beginFetch();
    if (!companyId) {
      setLoading(false);
      setError(null);
      setResult(null);
      return;
    }
    setLoading(true);
    setError(null);
    const loaded = await loadStockReport({
      companyId,
      branchId: branchId === 'all' ? null : branchId,
      fromStart,
      startDate: startDate || null,
      endDate: endDate || null,
      supplierId: supplierId === 'all' ? null : supplierId,
    });
    const presentation = presentStockReportLoad({ error: loaded.error, lines: loaded.lines });
    if (!ticket.isCurrent()) return;
    if (presentation.state === 'error') {
      setError(presentation.message);
      setResult(loaded);
      setLoading(false);
      return;
    }
    setResult(loaded);
    setError(null);
    setLoading(false);
    if (ticket.isCurrent()) ticket.commit();
  }, [companyId, branchId, fromStart, startDate, endDate, supplierId, dataset.beginFetch]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    if (companyId) void reportExport.ensureBrand();
  }, [companyId, reportExport.ensureBrand]);

  useEffect(() => {
    const refresh = () => { void load(); };
    window.addEventListener('inventory-updated', refresh);
    window.addEventListener('products-updated', refresh);
    return () => {
      window.removeEventListener('inventory-updated', refresh);
      window.removeEventListener('products-updated', refresh);
    };
  }, [load]);

  const endLabel = endDate || 'latest posted movement';
  const scopeNote = fromStart
    ? `Company view · from the start of the ledger through ${endLabel}. Closing stock is the live ledger when no end date is set.`
    : `Activity ${startDate || '…'} to ${endLabel}. Opening stock is the signed ledger before the start date. Closing stock is the ledger through the end date.`;

  const lines = error ? null : (result?.lines ?? null);

  return (
    <>
      <StockReportView
        lines={loading ? null : lines}
        loading={loading}
        error={error}
        documentsProvided={result?.documentsProvided === true}
        documentWarning={result?.documentWarning || null}
        excludedNullBranchCount={result?.excludedNullBranchCount || 0}
        nullBranchMovementCount={result?.nullBranchMovementCount || 0}
        excludedPreCutoverCount={result?.excludedPreCutoverCount || 0}
        scopeNote={scopeNote}
        exportScope={dataset.scope}
        formatCurrency={formatCurrency}
        branches={branches}
        branchId={branchId}
        onBranchId={setBranchId}
        suppliers={suppliers}
        supplierId={supplierId}
        onSupplierId={setSupplierId}
        fromStart={fromStart}
        onFromStart={setFromStart}
        startDate={startDate}
        endDate={endDate}
        onStartDate={setStartDate}
        onEndDate={setEndDate}
        onRetry={() => { void load(); }}
        headerExtra={(
          <div className="flex items-center gap-2">
            <Button variant="outline" className="gap-2 border-border text-muted-foreground" onClick={() => setCurrentView('inventory')}>
              <Package size={16} /> Inventory
            </Button>
            <Button variant="outline" className="gap-2 border-border text-muted-foreground" onClick={() => setCurrentView('inventory-analytics-test')}>
              <BarChart3 size={16} /> Analytics
            </Button>
          </div>
        )}
        companyId={companyId}
        searchDocuments={result?.drilldownInput?.documents ?? undefined}
        onOpenLedger={setLedger}
        loadDrilldown={async (line) => {
          if (!result?.drilldownInput) {
            throw new Error('Product detail is unavailable until the report loads.');
          }
          return buildStockReportDrilldown(
            { productId: line.productId, variationId: line.variationId },
            result.drilldownInput,
          );
        }}
        onExportPDF={(_title, headers, rows, stats) => {
          setPdf({ headers, rows, stats });
          void reportExport.preparePrint().then(() => reportExport.openPreview());
        }}
      />
      {ledger ? (
        <FullStockLedgerView
          isOpen
          onClose={() => setLedger(null)}
          productId={ledger.productId}
          productName={ledger.productName}
          productSku={ledger.sku}
          variationId={ledger.variationId || undefined}
          variationName={ledger.variationLabel}
          currentStock={ledger.liveClosing}
        />
      ) : null}
      {pdf && reportExport.previewOpen && reportExport.brand ? (
        <PdfPreviewModal
          open={reportExport.previewOpen}
          onClose={reportExport.closePreview}
          title="Stock Report"
          documentType="ledger"
          reference="Stock"
          format={reportExport.printFormat}
          orientation={printOrientation}
          showOrientationToggle
          onOrientationChange={setPrintOrientation}
          fitSinglePage={pdf.rows.length <= 50}
          pageNumbers={reportExport.tabularPrintOptions.showFooter}
        >
          <TabularReportPreview
            brand={reportExport.brand}
            title="Stock Report"
            subtitle={scopeNote}
            generatedAt={new Date().toLocaleString()}
            columns={pdf.headers.map((label) => ({ key: label, label }))}
            rows={pdf.rows}
            fieldVisibility={reportExport.tabularPrintOptions.fieldVisibility}
            showHeader={reportExport.tabularPrintOptions.showHeader}
            showFooter={reportExport.tabularPrintOptions.showFooter}
            compact={pdf.rows.length <= 50}
            fontSize={reportExport.tabularPrintOptions.fontSize}
            dataListFontSize={reportExport.tabularPrintOptions.dataListFontSize}
            tableHeaderFontSize={reportExport.tabularPrintOptions.tableHeaderFontSize}
            summaryFontSize={reportExport.tabularPrintOptions.summaryFontSize}
            columnPaddingPx={reportExport.tabularPrintOptions.columnPaddingPx}
            showCurrencySymbol={reportExport.tabularPrintOptions.showCurrencySymbol}
            fontFamily={reportExport.tabularPrintOptions.fontFamily}
            margins={reportExport.tabularPrintOptions.margins}
            orientation={printOrientation}
            stats={pdf.stats}
          />
        </PdfPreviewModal>
      ) : null}
    </>
  );
};

export default StockReportPage;
