import type { CustomersSuppliersColumnKey, CustomersSuppliersReportRow } from '@/app/services/customersSuppliersReportService';
import {
  CUSTOMERS_SUPPLIERS_COLUMN_LABELS,
  rowsToExportData,
} from '@/app/services/customersSuppliersReportService';
import type { CustomersSuppliersTotals } from '@/app/lib/customersSuppliersReportLogic';
import { buildXlsxBlob } from '@/app/export/xlsxEngine';
import { downloadBlob } from '@/app/export/downloadBlob';
import { safeExportFilename } from '@/app/export/filename';
import { exportToCSV, type ExportData } from '@/app/utils/exportUtils';
import type { ExportScope } from '@/app/export/types';

export type CustomersSuppliersExportMeta = {
  title: string;
  periodLabel: string;
  filenameBase: string;
};

function totalsRow(
  visibleKeys: CustomersSuppliersColumnKey[],
  totals: CustomersSuppliersTotals,
  formatCurrency: (n: number) => string,
  rawNumbers: boolean
): (string | number)[] {
  return visibleKeys.map((k) => {
    if (k === 'contact') return 'Total:';
    const val = totals[k as keyof CustomersSuppliersTotals];
    return rawNumbers ? val : formatCurrency(val);
  });
}

export function exportCustomersSuppliersCsv(
  rows: CustomersSuppliersReportRow[],
  visibleKeys: CustomersSuppliersColumnKey[],
  totals: CustomersSuppliersTotals,
  formatCurrency: (n: number) => string,
  meta: CustomersSuppliersExportMeta,
  scope?: ExportScope,
): Promise<void> {
  const data = rowsToExportData(rows, visibleKeys, formatCurrency, true);
  data.rows.push(totalsRow(visibleKeys, totals, formatCurrency, true));
  data.scope = scope;
  return exportToCSV(data, meta.filenameBase);
}

export async function exportCustomersSuppliersExcel(
  rows: CustomersSuppliersReportRow[],
  visibleKeys: CustomersSuppliersColumnKey[],
  totals: CustomersSuppliersTotals,
  _formatCurrency: (n: number) => string,
  meta: CustomersSuppliersExportMeta,
  scope?: ExportScope,
): Promise<void> {
  const { assertExportScope } = await import('@/app/export/exportScope');
  assertExportScope(scope);
  const headers = visibleKeys.map((k) => CUSTOMERS_SUPPLIERS_COLUMN_LABELS[k]);
  const body = rows.map((r) =>
    visibleKeys.map((k) => {
      if (k === 'contact') return r.contactName;
      return r[k as keyof CustomersSuppliersReportRow] as number;
    })
  );
  body.push(
    visibleKeys.map((k) => {
      if (k === 'contact') return 'Total:';
      return totals[k as keyof CustomersSuppliersTotals];
    })
  );
  const data: ExportData = {
    title: meta.title,
    subtitle: meta.periodLabel,
    sheetName: 'Customers Suppliers',
    headers,
    rows: body,
    scope,
  };
  const blob = await buildXlsxBlob(data);
  downloadBlob(blob, safeExportFilename(meta.filenameBase, 'xlsx'));
}

export async function exportCustomersSuppliersPdf(
  rows: CustomersSuppliersReportRow[],
  visibleKeys: CustomersSuppliersColumnKey[],
  totals: CustomersSuppliersTotals,
  formatCurrency: (n: number) => string,
  meta: CustomersSuppliersExportMeta,
  scope?: ExportScope,
): Promise<void> {
  const { assertExportScope } = await import('@/app/export/exportScope');
  assertExportScope(scope);
  const { jsPDF } = await import('jspdf');
  const autoTable = (await import('jspdf-autotable')).default;

  const pdf = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
  pdf.setFontSize(14);
  pdf.text(meta.title, 14, 14);
  pdf.setFontSize(9);
  pdf.text(meta.periodLabel, 14, 20);

  const head = [visibleKeys.map((k) => CUSTOMERS_SUPPLIERS_COLUMN_LABELS[k])];
  const body = rows.map((r) =>
    visibleKeys.map((k) => {
      if (k === 'contact') return r.contactName;
      return formatCurrency(r[k as keyof CustomersSuppliersReportRow] as number);
    })
  );
  body.push(
    visibleKeys.map((k) => {
      if (k === 'contact') return 'Total:';
      return formatCurrency(totals[k as keyof CustomersSuppliersTotals]);
    })
  );

  autoTable(pdf, {
    head,
    body,
    startY: 24,
    styles: { fontSize: 7, cellPadding: 1.5 },
    headStyles: { fillColor: [30, 41, 59], textColor: 255 },
    footStyles: { fillColor: [241, 245, 249], textColor: 0, fontStyle: 'bold' },
    theme: 'grid',
    margin: { left: 10, right: 10 },
    columnStyles: visibleKeys.reduce(
      (acc, k, i) => {
        if (k !== 'contact') acc[i] = { halign: 'right' };
        return acc;
      },
      {} as Record<number, { halign: 'right' }>
    ),
  });

  pdf.save(`${meta.filenameBase}_${new Date().toISOString().slice(0, 10)}.pdf`);
}

export function printCustomersSuppliersReport(): void {
  window.print();
}
