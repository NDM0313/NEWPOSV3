import { classifyCell } from './cellClassify';
import type { ExportData } from './types';
import { CSV_MIME } from './types';

export interface CsvBuildOptions {
  /** UTF-8 BOM so Excel detects Urdu, Chinese, and other non-Latin text. Default true. */
  bom?: boolean;
  /** Prefix formula-like text. Default true. Import templates must pass false. */
  formulaGuard?: boolean;
}

function csvField(text: string): string {
  if (/[",\r\n]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/**
 * RFC 4180 CSV with CRLF. Numeric cells are unquoted canonical numbers.
 * Text cells are escaped. This is never used for .xlsx downloads.
 */
export function buildCsvString(data: ExportData, options: CsvBuildOptions = {}): string {
  const bom = options.bom !== false;
  const formulaGuard = options.formulaGuard !== false;
  const width = data.headers.length;
  const lines: string[] = [];
  const push = (values: ReadonlyArray<unknown>, headerRow: boolean) => {
    const cells: string[] = [];
    for (let i = 0; i < width; i += 1) {
      const header = data.headers[i] ?? '';
      const hint = data.columns?.[i];
      if (headerRow) {
        cells.push(csvField(header));
        continue;
      }
      const classified = classifyCell(values[i], header, hint, true);
      if (!formulaGuard && classified.guarded && classified.text.startsWith("'")) {
        cells.push(csvField(classified.text.slice(1)));
        continue;
      }
      if (classified.kind === 'number') {
        cells.push(classified.text);
        continue;
      }
      if (classified.kind === 'date') {
        cells.push(csvField(classified.text));
        continue;
      }
      cells.push(csvField(classified.text));
    }
    lines.push(cells.join(','));
  };
  push(data.headers, true);
  for (const row of data.rows) push(row, false);
  const body = lines.join('\r\n') + '\r\n';
  return bom ? `\uFEFF${body}` : body;
}

export function buildCsvBlob(data: ExportData, options?: CsvBuildOptions): Blob {
  return new Blob([buildCsvString(data, options)], { type: CSV_MIME });
}
