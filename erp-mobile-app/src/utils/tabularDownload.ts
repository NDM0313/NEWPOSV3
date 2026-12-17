import { buildCsvBlob } from '../../../src/app/export/csvEngine';
import { downloadBlob } from '../../../src/app/export/downloadBlob';
import { assertExportScope } from '../../../src/app/export/exportScope';
import { safeExportFilename } from '../../../src/app/export/filename';
import type { ExportData } from '../../../src/app/export/types';
import { buildXlsxBlob } from '../../../src/app/export/xlsxEngine';

/** Mobile/PWA download of a real workbook or CSV. Uses the same engines as the web ERP. */
export async function downloadMobileTable(data: ExportData, filenameBase: string, format: 'xlsx' | 'csv'): Promise<void> {
  assertExportScope(data.scope);
  if (format === 'csv') {
    downloadBlob(buildCsvBlob(data), safeExportFilename(filenameBase, 'csv'));
    return;
  }
  const blob = await buildXlsxBlob(data);
  downloadBlob(blob, safeExportFilename(filenameBase, 'xlsx'));
}
