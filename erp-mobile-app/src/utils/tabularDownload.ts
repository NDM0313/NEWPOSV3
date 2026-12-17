import { buildCsvBlob } from '../export/csvEngine';
import { downloadBlob } from '../export/downloadBlob';
import { assertExportScope } from '../export/exportScope';
import { safeExportFilename } from '../export/filename';
import type { ExportData } from '../export/types';
import { buildXlsxBlob } from '../export/xlsxEngine';

/**
 * Mobile/PWA workbook download.
 * The pure engines live in this app because the mobile image does not contain the web src tree.
 * Keep erp-mobile-app/src/export in step with src/app/export.
 */
export async function downloadMobileTable(data: ExportData, filenameBase: string, format: 'xlsx' | 'csv'): Promise<void> {
  assertExportScope(data.scope);
  if (format === 'csv') {
    downloadBlob(buildCsvBlob(data), safeExportFilename(filenameBase, 'csv'));
    return;
  }
  const blob = await buildXlsxBlob(data);
  downloadBlob(blob, safeExportFilename(filenameBase, 'xlsx'));
}
