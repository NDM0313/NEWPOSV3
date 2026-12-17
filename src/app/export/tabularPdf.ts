import type { ExportData } from './types';

export class GlyphCoverageError extends Error {
  readonly code = 'GLYPH_COVERAGE';
  readonly sample: string;
  constructor(sample: string) {
    super('This PDF font cannot draw every character. A vector file was not written with missing glyphs.');
    this.name = 'GlyphCoverageError';
    this.sample = sample;
  }
}

export function findUncoveredGlyph(text: string): string | null {
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code > 255) return ch;
  }
  return null;
}

function pdfSafe(value: unknown): string {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/**
 * Vector A4 PDF for tabular data. Uses the existing jsPDF + autoTable libraries.
 * Headers repeat on every page. Rows are not sliced mid-cell.
 * Standard fonts cover Latin. Urdu and Chinese in this vector file are MANUAL QA;
 * the preview PDF path rasterizes the browser fonts and keeps those glyphs.
 */
export async function buildTabularPdfBytes(data: ExportData, filenameBase = 'report'): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const autoTableModule = await import('jspdf-autotable');
  const autoTable = autoTableModule.default;
  const cols = Math.max(data.headers.length, 1);
  const orientation = data.orientation ?? (cols > 6 ? 'landscape' : 'portrait');
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const joined = [data.title, data.subtitle, ...data.headers, ...data.rows.flat()].map((v) => String(v ?? '')).join('\n');
  const missing = findUncoveredGlyph(joined);
  if (missing) throw new GlyphCoverageError(missing);
  const title = pdfSafe(data.title || filenameBase);
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 10, 12);
  if (data.subtitle) {
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(pdfSafe(data.subtitle), 10, 18);
  }
  const head = [data.headers.map((h) => pdfSafe(h))];
  const body = data.rows.length
    ? data.rows.map((row) => data.headers.map((_, i) => pdfSafe(row[i] ?? '')))
    : [data.headers.map(() => '')];
  autoTable(doc, {
    head,
    body,
    startY: data.subtitle ? 22 : 16,
    showHead: 'everyPage',
    theme: 'grid',
    styles: { fontSize: cols > 8 ? 7 : 8, cellPadding: 1.4, overflow: 'linebreak', textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
    margin: { top: 14, bottom: 14, left: 8, right: 8 },
    rowPageBreak: 'avoid',
  });
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i += 1) {
    doc.setPage(i);
    const w = doc.internal.pageSize.getWidth();
    const h = doc.internal.pageSize.getHeight();
    doc.setFontSize(8);
    doc.setTextColor(85, 85, 85);
    doc.text(`Page ${i} of ${total}`, w / 2, h - 6, { align: 'center' });
  }
  return new Uint8Array(doc.output('arraybuffer'));
}

export async function buildTabularPdfBlob(data: ExportData, filenameBase?: string): Promise<Blob> {
  const bytes = await buildTabularPdfBytes(data, filenameBase);
  return new Blob([bytes], { type: 'application/pdf' });
}
