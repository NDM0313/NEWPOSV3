import type { ExportData } from './types';
import { escapeHtml } from './htmlEscape';

/** HTML the browser raster PDF captures. Every character is escaped and kept. */
export function buildUnicodeTableHtml(data: ExportData): string {
  const rtl = [...(data.title ?? ''), ...(data.rows.flat().map((c) => String(c ?? '')))].join('').match(/[\u0600-\u06FF\u0750-\u077F]/);
  const head = data.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join('');
  const body = data.rows.map((row) => {
    const cells = data.headers.map((_, i) => `<td>${escapeHtml(row[i] ?? '')}</td>`).join('');
    return `<tr>${cells}</tr>`;
  }).join('');
  return `<div dir="${rtl ? 'rtl' : 'ltr'}" lang="${rtl ? 'ur' : 'en'}">
    <h1>${escapeHtml(data.title ?? '')}</h1>
    <p>${escapeHtml(data.subtitle ?? '')}</p>
    <table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
  </div>`;
}

/**
 * Raster fallback when the vector font cannot draw Urdu, Chinese, or mixed script.
 * Uses the existing html2canvas PDF engine so glyphs come from the installed fonts.
 */
export async function rasterTabularPdfBlob(data: ExportData): Promise<Blob> {
  const host = document.createElement('div');
  host.setAttribute('data-print-sheet', '');
  host.style.cssText = 'position:fixed;left:0;top:0;width:1100px;background:#ffffff;color:#111111;padding:16px;font-family:"Noto Naskh Arabic","Noto Sans SC","Noto Sans",sans-serif;';
  host.innerHTML = buildUnicodeTableHtml(data);
  document.body.appendChild(host);
  try {
    const { exportElementToPdfBlob } = await import('@/app/services/pdfExportService');
    return await exportElementToPdfBlob(host, {
      orientation: data.orientation ?? (data.headers.length > 6 ? 'landscape' : 'portrait'),
      pageNumbers: true,
    });
  } finally {
    host.remove();
  }
}
