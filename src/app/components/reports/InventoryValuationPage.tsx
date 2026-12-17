import React, { useState, useEffect, useMemo } from 'react';
import { Loader2 } from 'lucide-react';
import { FinancialReportPrintShell } from './shared/FinancialReportPrintShell';
import { shareViaWhatsApp } from '@/app/services/documentShareService';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useFormatCurrency } from '@/app/hooks/useFormatCurrency';
import { accountingReportsService, InventoryValuationResult } from '@/app/services/accountingReportsService';
import { exportToExcel, ExportData } from '@/app/utils/exportUtils';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import { Button } from '@/app/components/ui/button';
import { toast } from 'sonner';
import { formatQty } from '@/app/utils/quantity';

const toExport = (r: InventoryValuationResult): ExportData => ({
  title: `Inventory Valuation as at ${r.asOfDate}`,
  headers: ['Product', 'SKU', 'Category', 'Unit', 'Quantity', 'Unit Cost', 'Total Value'],
  columns: [
    { text: true }, { text: true }, { text: true }, { text: true },
    { number: true }, { number: true }, { number: true },
  ],
  rows: [
    ...r.rows.map((row) => [
      row.product_name,
      row.sku,
      row.category,
      row.unit,
      row.quantity,
      row.unit_cost,
      row.total_value,
    ]),
    ['Total Value', '', '', '', '', '', r.totalValue],
  ],
});

export const InventoryValuationPage: React.FC<{
  asOfDate: string;
  branchId?: string;
}> = ({ asOfDate, branchId }) => {
  const { companyId } = useSupabase();
  const { formatCurrency } = useFormatCurrency();
  const dataset = useDatasetSeal({
    companyId,
    branchId: branchId ?? null,
    allBranches: !branchId || branchId === 'all',
  });
  const [data, setData] = useState<InventoryValuationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fetchRetryKey, setFetchRetryKey] = useState(0);

  useEffect(() => {
    if (!companyId) {
      setLoading(true);
      return;
    }
    const ticket = dataset.beginFetch();
    setLoading(true);
    setFetchError(null);
    accountingReportsService
      .getInventoryValuation(companyId, asOfDate, branchId)
      .then((result) => {
        if (!ticket.isCurrent()) return;
        setData(result);
        ticket.commit();
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : 'Failed to load inventory valuation';
        setFetchError(msg);
        toast.error(msg);
        setData(null);
      })
      .finally(() => setLoading(false));
  }, [companyId, asOfDate, branchId, fetchRetryKey, dataset.beginFetch]);

  const branchLabel = branchId && branchId !== 'all' ? 'Branch scope' : 'All branches';
  const exportPayload = useMemo(() => (data ? { ...toExport(data), scope: dataset.scope } : null), [data, dataset.scope]);

  const handleExportExcel = () => {
    if (!exportPayload) return;
    return exportToExcel(exportPayload, 'Inventory_Valuation');
  };
  const handleWhatsApp = () => {
    if (!data) return;
    void shareViaWhatsApp(
      `Inventory Valuation\nAs at ${data.asOfDate}\nTotal value: ${formatCurrency(data.totalValue)}`
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-12">
        <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="rounded-xl border border-border bg-muted/40 p-6 text-center text-muted-foreground">
        <p className="font-medium">{fetchError || 'No inventory valuation data'}</p>
        {fetchError ? (
          <Button variant="outline" className="mt-4 border-border" onClick={() => { setFetchError(null); setFetchRetryKey((k) => k + 1); }}>
            Retry
          </Button>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <FinancialReportPrintShell
        companyId={companyId}
        actionsTitle="Inventory Valuation"
        reportTitle="Inventory Valuation"
        periodLabel={`As at ${data.asOfDate}`}
        branchLabel={branchLabel}
        previewReference={`inventory-valuation-${data.asOfDate}`}
        exportPayload={exportPayload}
        onExcel={handleExportExcel}
        onWhatsapp={handleWhatsApp}
      />
      <p className="no-print text-sm text-muted-foreground">
        As at: {data.asOfDate} • {branchLabel} • {data.rows.length} SKU row(s) • Total value: {formatCurrency(data.totalValue)}
      </p>
      <div className="overflow-auto rounded-xl border border-border bg-muted/40 no-print max-h-[calc(100dvh-16rem)]">
        <table className="w-full text-base leading-snug">
          <thead className="border-b border-border bg-muted/50 sticky top-0 z-10">
            <tr>
              <th className="p-3 text-left font-medium text-muted-foreground">Product</th>
              <th className="p-3 text-left font-medium text-muted-foreground">SKU</th>
              <th className="p-3 text-left font-medium text-muted-foreground">Category</th>
              <th className="p-3 text-left font-medium text-muted-foreground">Unit</th>
              <th className="p-3 text-right font-medium text-muted-foreground">Qty</th>
              <th className="p-3 text-right font-medium text-muted-foreground">Unit cost</th>
              <th className="p-3 text-right font-medium text-muted-foreground">Total value</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {data.rows.map((row) => (
              <tr key={row.product_id} className="hover:bg-accent/30">
                <td className="p-3 text-foreground">{row.product_name}</td>
                <td className="p-3 text-muted-foreground font-mono text-sm">{row.sku}</td>
                <td className="p-3 text-muted-foreground">{row.category}</td>
                <td className="p-3 text-muted-foreground">{row.unit}</td>
                <td className="p-3 text-right text-muted-foreground tabular-nums">{formatQty(row.quantity)}</td>
                <td className="p-3 text-right text-muted-foreground">{formatCurrency(row.unit_cost)}</td>
                <td className="p-3 text-right text-foreground font-medium">{formatCurrency(row.total_value)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-border bg-accent/30">
            <tr>
              <td colSpan={6} className="p-3 text-right font-semibold text-muted-foreground">
                Total value
              </td>
              <td className="p-3 text-right font-bold text-foreground">{formatCurrency(data.totalValue)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};
