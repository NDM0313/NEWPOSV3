/**
 * Tabular export for reports.
 * Excel is a real OOXML workbook. CSV is a separate UTF-8 file.
 * PDF download is a real PDF. Print and preview stay on their own actions.
 */

import { downloadBlob } from '@/app/export/downloadBlob';
import { assertExportScope } from '@/app/export/exportScope';
import { runGuarded } from '@/app/export/exportGuard';
import { safeExportFilename } from '@/app/export/filename';
import {
  isExportInProgress,
  isExportScopeError,
  type ColumnHint,
  type ExportScope,
} from '@/app/export/types';

export type { ColumnHint, ExportScope };
export { isExportInProgress, isExportScopeError };

export interface ExportData {
  headers: string[];
  rows: (string | number | boolean | null | undefined)[][];
  title?: string;
  subtitle?: string;
  sheetName?: string;
  columns?: ColumnHint[];
  orientation?: 'portrait' | 'landscape';
  scope?: ExportScope;
}

function checked(data: ExportData): ExportData {
  assertExportScope(data.scope);
  return data;
}

export function exportToCSV(data: ExportData, filename: string = 'report'): Promise<void> {
  return runGuarded(`csv:${filename}`, async () => {
    const { buildCsvBlob } = await import('@/app/export/csvEngine');
    const blob = buildCsvBlob(checked(data));
    downloadBlob(blob, safeExportFilename(filename, 'csv'));
  });
}

export function exportToExcel(data: ExportData, filename: string = 'report'): Promise<void> {
  return runGuarded(`xlsx:${filename}`, async () => {
    const { buildXlsxBlob } = await import('@/app/export/xlsxEngine');
    const blob = await buildXlsxBlob(checked(data));
    if (!blob.type.includes('spreadsheetml')) {
      throw new Error('Excel export did not produce a workbook.');
    }
    downloadBlob(blob, safeExportFilename(filename, 'xlsx'));
  });
}

export async function producePdfBlob(data: ExportData, filename = 'report'): Promise<Blob> {
  const payload = checked(data);
  try {
    const { buildTabularPdfBlob } = await import('@/app/export/tabularPdf');
    return await buildTabularPdfBlob(payload, filename);
  } catch (err) {
    if ((err as { code?: string }).code !== 'GLYPH_COVERAGE' || typeof document === 'undefined') throw err;
    const { rasterTabularPdfBlob } = await import('@/app/export/rasterTabularPdf');
    return rasterTabularPdfBlob(payload, filename);
  }
}

export function exportToPDF(data: ExportData, filename: string = 'report'): Promise<void> {
  return runGuarded(`pdf:${filename}`, async () => {
    const blob = await producePdfBlob(data, filename);
    if (blob.size < 5) throw new Error('PDF export was empty.');
    downloadBlob(blob, safeExportFilename(filename, 'pdf'));
  });
}

export const exportToJSON = (data: unknown, filename: string = 'export'): void => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  downloadBlob(blob, safeExportFilename(filename, 'json'));
};

export const prepareExportData = (
  data: any[],
  columns: { key: string; label: string }[],
  title?: string
): ExportData => {
  const headers = columns.map((col) => col.label);
  const rows = data.map((item) =>
    columns.map((col) => {
      const value = item[col.key];
      if (value && typeof value === 'object') {
        return JSON.stringify(value);
      }
      return value ?? '';
    })
  );
  return { headers, rows, title };
};
