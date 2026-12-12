/**
 * Staging-only view of the stock report using synthetic rows.
 * Not connected to production and not a second inventory system.
 */
import React, { useMemo, useState } from 'react';
import { ThemeProvider } from 'next-themes';
import { Toaster } from 'sonner';
import {
  buildStockReport,
  buildStockReportDrilldown,
  type StockReportDocumentInput,
  type StockReportMovementInput,
  type StockReportProductInput,
} from '@/app/lib/stockReportLifecycle';
import { StockReportView } from './StockReportView';

const COMPANY = 'staging-company';

const products: StockReportProductInput[] = [
  { companyId: COMPANY, productId: 'p-m', sku: 'SKU 0008', productName: 'Silk georgette', variationId: null, unit: 'm', category: 'Fabric', sellingPrice: 0, productCostPrice: 420 },
  { companyId: COMPANY, productId: 'p-pcs', sku: 'PRD-0001', productName: 'Blouse lining', variationId: null, unit: 'pcs', category: 'Trims', sellingPrice: 850, productCostPrice: 300 },
  { companyId: COMPANY, productId: 'p-var', sku: 'SKU 0004', productName: 'Net embroidered', variationId: 'v-red', variationLabel: 'Red', unit: 'm', category: 'Fabric', sellingPrice: 1500, productCostPrice: 600 },
  { companyId: COMPANY, productId: 'p-var', sku: 'SKU 0007', productName: 'Net embroidered', variationId: 'v-gold', variationLabel: 'Gold', unit: 'm', category: 'Fabric', sellingPrice: 1500, productCostPrice: 600 },
];

const movements: StockReportMovementInput[] = [
  { companyId: COMPANY, productId: 'p-m', movementType: 'opening_stock', referenceType: 'opening_balance', quantity: 1000, unitCost: 400, createdAt: '2026-01-01T00:00:00.000Z' },
  { companyId: COMPANY, productId: 'p-m', movementType: 'purchase', referenceType: 'purchase', referenceId: 'po-1', supplierId: 'sup-a', quantity: 500, unitCost: 420, createdAt: '2026-02-01T00:00:00.000Z' },
  { companyId: COMPANY, productId: 'p-m', movementType: 'sale', referenceType: 'sale', quantity: -300, createdAt: '2026-02-10T00:00:00.000Z' },
  { companyId: COMPANY, productId: 'p-m', movementType: 'sale_return', quantity: 20, createdAt: '2026-02-12T00:00:00.000Z' },
  { companyId: COMPANY, productId: 'p-pcs', movementType: 'purchase', referenceType: 'purchase', referenceId: 'po-2', supplierId: 'sup-b', quantity: 40, unitCost: 300, createdAt: '2026-02-02T00:00:00.000Z' },
  { companyId: COMPANY, productId: 'p-pcs', movementType: 'sale', referenceType: 'sale', quantity: -6, createdAt: '2026-02-11T00:00:00.000Z' },
  { companyId: COMPANY, productId: 'p-var', variationId: 'v-red', movementType: 'purchase', quantity: 80, unitCost: 600, createdAt: '2026-02-03T00:00:00.000Z', supplierId: 'sup-a', referenceId: 'po-3' },
  { companyId: COMPANY, productId: 'p-var', variationId: 'v-red', movementType: 'sale', quantity: -15, createdAt: '2026-02-15T00:00:00.000Z' },
  { companyId: COMPANY, productId: 'p-var', variationId: 'v-gold', movementType: 'purchase', quantity: 25, unitCost: 610, createdAt: '2026-02-04T00:00:00.000Z' },
  { companyId: COMPANY, productId: 'p-var', variationId: 'v-gold', movementType: 'weird_xyz', quantity: 1.5, createdAt: '2026-02-16T00:00:00.000Z', notes: 'Unclassified workshop move' },
];

const documents: StockReportDocumentInput[] = [
  { companyId: COMPANY, documentId: 'po-1', documentNo: 'PO-1042', productId: 'p-m', kind: 'purchase', status: 'final', quantity: 500, lineValue: 210000, documentDate: '2026-02-01T00:00:00.000Z', supplierId: 'sup-a', supplierName: 'Alpha Textiles' },
  { companyId: COMPANY, documentId: 'po-2', documentNo: 'PO-1044', productId: 'p-pcs', kind: 'purchase', status: 'final', quantity: 40, lineValue: 12000, documentDate: '2026-02-02T00:00:00.000Z', supplierId: 'sup-b', supplierName: 'Beta Trims' },
  { companyId: COMPANY, documentId: 'po-3', documentNo: 'PO-1048', productId: 'p-var', variationId: 'v-red', kind: 'purchase', status: 'final', quantity: 80, lineValue: 48000, documentDate: '2026-02-03T00:00:00.000Z', supplierId: 'sup-a', supplierName: 'Alpha Textiles' },
  { companyId: COMPANY, documentId: 'sale-1', documentNo: 'INV-220', productId: 'p-pcs', kind: 'sale', status: 'final', quantity: 6, lineValue: 5100, headerDiscount: 0, documentDate: '2026-02-11T00:00:00.000Z', customerBillRef: '3926', postedAt: '2026-02-12T09:00:00.000Z', packingLabel: '1 box · 11 pcs', attachmentCount: 1 },
  { companyId: COMPANY, documentId: 'draft', documentNo: 'DRAFT-9', productId: 'p-pcs', kind: 'purchase', status: 'draft', quantity: 999, lineValue: 1, documentDate: '2026-02-01T00:00:00.000Z', supplierId: 'sup-b', supplierName: 'Beta Trims' },
];

function pkr(n: number): string {
  return `Rs ${n.toLocaleString('en-PK', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function StockReportDemoPage() {
  const [fromStart, setFromStart] = useState(true);
  const [startDate, setStartDate] = useState('2026-02-01');
  const [endDate, setEndDate] = useState('2026-02-28');
  const [supplierId, setSupplierId] = useState('all');
  const built = useMemo(() => buildStockReport({
    companyId: COMPANY,
    fromStart,
    startDate,
    endDate,
    supplierId: supplierId === 'all' ? null : supplierId,
    movements,
    products,
    documents,
  }), [fromStart, startDate, endDate, supplierId]);

  return (
    <ThemeProvider attribute="class" defaultTheme="dark" forcedTheme="dark" enableSystem={false}>
    <div className="h-screen bg-secondary text-foreground">
      <StockReportView
        lines={built.lines}
        loading={false}
        error={null}
        documentsProvided
        documentWarning={null}
        excludedNullBranchCount={built.excludedNullBranchCount}
        nullBranchMovementCount={built.nullBranchMovementCount}
        excludedPreCutoverCount={built.excludedPreCutoverCount}
        scopeNote="Staging fixture · synthetic catalog · not production DIN CHINA"
        formatCurrency={pkr}
        branches={[{ id: 'b1', name: 'Main' }]}
        branchId="all"
        onBranchId={() => undefined}
        suppliers={[{ id: 'sup-a', name: 'Alpha Textiles' }, { id: 'sup-b', name: 'Beta Trims' }]}
        supplierId={supplierId}
        onSupplierId={setSupplierId}
        fromStart={fromStart}
        onFromStart={setFromStart}
        startDate={startDate}
        endDate={endDate}
        onStartDate={setStartDate}
        onEndDate={setEndDate}
        onRetry={() => undefined}
        stagingBanner="Staging fixture with synthetic quantities. This screen is not connected to production stock, sales, or journals."
        searchDocuments={documents}
        onOpenLedger={() => undefined}
        loadDrilldown={async (line) => buildStockReportDrilldown(line, {
          companyId: COMPANY,
          fromStart,
          startDate,
          endDate,
          supplierId: supplierId === 'all' ? null : supplierId,
          movements,
          products,
          documents,
        })}
        onExportPDF={() => undefined}
      />
      <Toaster position="bottom-right" theme="dark" />
    </div>
    </ThemeProvider>
  );
}
