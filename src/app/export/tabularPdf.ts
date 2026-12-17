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

const ARABIC = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
const CJK = /[\u1100-\u11FF\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF]/;

export type VectorFont = 'helvetica' | 'Naskh' | 'Droid';

/** Font that can draw every character in the string. Null when no single embedded font can. */
export function fontForText(text: string): VectorFont | null {
  let font: VectorFont = 'helvetica';
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (code <= 255) continue;
    const next: VectorFont | null = ARABIC.test(ch) ? 'Naskh' : CJK.test(ch) ? 'Droid' : null;
    if (!next) return null;
    if (font === 'helvetica') font = next;
    else if (font !== next) return null;
  }
  return font;
}

export function findUncoveredGlyph(text: string): string | null {
  return fontForText(text) == null ? [...text].find((ch) => (ch.codePointAt(0) ?? 0) > 255) ?? text[0] ?? '?' : null;
}

const FONT_FILES: Record<Exclude<VectorFont, 'helvetica'>, string> = {
  Naskh: 'NotoNaskhArabic-Regular.ttf',
  Droid: 'DroidSansFallbackFull.ttf',
};

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

async function readBundledFont(file: string): Promise<Uint8Array> {
  if (typeof window !== 'undefined') {
    const res = await fetch(`/fonts/${file}`);
    if (!res.ok) throw new GlyphCoverageError(file);
    return new Uint8Array(await res.arrayBuffer());
  }
  const { readFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  return new Uint8Array(readFileSync(join(process.cwd(), 'public/fonts', file)));
}

async function embedNeededFonts(doc: { addFileToVFS: (file: string, data: string) => void; addFont: (file: string, name: string, style: string) => void }, joined: string) {
  const fonts = new Set<Exclude<VectorFont, 'helvetica'>>();
  for (const part of joined.split('\n')) {
    const font = fontForText(part);
    if (font === 'Naskh' || font === 'Droid') fonts.add(font);
  }
  for (const name of fonts) {
    const file = FONT_FILES[name];
    const bytes = await readBundledFont(file);
    doc.addFileToVFS(file, bytesToBase64(bytes));
    doc.addFont(file, name, 'normal');
  }
}

function pdfSafe(value: unknown): string {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

/**
 * Vector A4 PDF for tabular data. Uses the existing jsPDF + autoTable libraries.
 * Headers repeat on every page. Rows are not sliced mid-cell.
 * Latin stays on Helvetica. Urdu uses the bundled Noto Naskh Arabic font and
 * Chinese uses the bundled Droid Sans Fallback font. A cell that mixes those
 * scripts, or a character outside both fonts, throws instead of dropping glyphs.
 */
export async function buildTabularPdfBytes(data: ExportData, filenameBase = 'report'): Promise<Uint8Array> {
  const { jsPDF } = await import('jspdf');
  const autoTableModule = await import('jspdf-autotable');
  const autoTable = autoTableModule.default;
  const cols = Math.max(data.headers.length, 1);
  const orientation = data.orientation ?? (cols > 6 ? 'landscape' : 'portrait');
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  const parts = [data.title, data.subtitle, ...data.headers, ...data.rows.flat()].map((v) => String(v ?? ''));
  for (const part of parts) {
    if (fontForText(part) == null) throw new GlyphCoverageError(findUncoveredGlyph(part) || part);
  }
  await embedNeededFonts(doc, parts.join('\n'));
  const titleFont = fontForText(data.title || '') || 'helvetica';
  doc.setFont(titleFont);
  const title = pdfSafe(data.title || filenameBase);
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(title, 10, 12);
  if (data.subtitle) {
    doc.setFont(fontForText(data.subtitle) || 'helvetica');
    doc.setFontSize(9);
    doc.setTextColor(71, 85, 105);
    doc.text(pdfSafe(data.subtitle), 10, 18);
  }
  const head = [data.headers.map((h) => pdfSafe(h))];
  const body = data.rows.length
    ? data.rows.map((row) => data.headers.map((_, i) => pdfSafe(row[i] ?? '')))
    : [data.headers.map(() => '')];
  const fontOf = (value: unknown) => fontForText(String(value ?? '')) || 'helvetica';
  autoTable(doc, {
    head,
    body,
    startY: data.subtitle ? 22 : 16,
    showHead: 'everyPage',
    theme: 'grid',
    styles: { font: 'helvetica', fontSize: cols > 8 ? 7 : 8, cellPadding: 1.4, overflow: 'linebreak', textColor: [15, 23, 42] },
    headStyles: { fillColor: [15, 23, 42], textColor: 255, fontStyle: 'bold' },
    margin: { top: 14, bottom: 14, left: 8, right: 8 },
    rowPageBreak: 'avoid',
    didParseCell: (hook) => {
      const font = fontOf(hook.cell.raw);
      hook.cell.styles.font = font;
      hook.cell.styles.fontStyle = font === 'helvetica' ? hook.cell.styles.fontStyle : 'normal';
      if (font === 'Naskh') hook.cell.styles.halign = 'right';
    },
  });
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i += 1) {
    doc.setPage(i);
    const w = doc.internal.pageSize.getWidth();
    const h = doc.internal.pageSize.getHeight();
    doc.setFont('helvetica');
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
