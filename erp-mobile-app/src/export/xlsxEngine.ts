import JSZip from 'jszip';
import { classifyCell, numberToXml, type ClassifiedCell } from './cellClassify';
import { ExportLimitError } from './types';

const MAX_DATA_ROWS = 1_048_575;
const MAX_CELL_CHARS = 32_767;
import { safeSheetName } from './filename';
import { xmlText } from './htmlEscape';
import type { ExportData } from './types';
import { XLSX_MIME } from './types';

function colName(index: number): string {
  let n = index + 1;
  let s = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    s = String.fromCharCode(65 + rem) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

function styleFor(cell: ClassifiedCell, header: boolean): number {
  if (header) return 6;
  switch (cell.format) {
    case 'text':
      return 1;
    case 'decimal':
      return 2;
    case 'integer':
      return 3;
    case 'date':
      return 4;
    case 'datetime':
      return 5;
    default:
      return cell.kind === 'text' ? 1 : 0;
  }
}

function inlineString(ref: string, text: string, style: number): string {
  const preserve = /^\s|\s$|\n/.test(text) ? ' xml:space="preserve"' : '';
  return `<c r="${ref}" t="inlineStr" s="${style}"><is><t${preserve}>${xmlText(text)}</t></is></c>`;
}

function cellXml(ref: string, cell: ClassifiedCell): string {
  const style = styleFor(cell, false);
  if (cell.kind === 'empty') return '';
  if (cell.kind === 'number') {
    return `<c r="${ref}" s="${style}"><v>${numberToXml(cell.number ?? 0)}</v></c>`;
  }
  if (cell.kind === 'date' && cell.serial != null) {
    return `<c r="${ref}" s="${style}"><v>${numberToXml(cell.serial)}</v></c>`;
  }
  return inlineString(ref, cell.text, style);
}

function columnWidths(data: ExportData): number[] {
  return data.headers.map((header, i) => {
    const hint = data.columns?.[i]?.width;
    if (hint && hint > 0) return Math.min(80, hint);
    let max = Math.min(60, header.length);
    const sample = Math.min(data.rows.length, 40);
    for (let r = 0; r < sample; r += 1) {
      const v = data.rows[r]?.[i];
      const len = v == null ? 0 : Math.min(60, String(v).split('\n')[0].length);
      if (len > max) max = len;
    }
    return Math.min(60, Math.max(10, max + 2));
  });
}

function stylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="4">
    <numFmt numFmtId="164" formatCode="#,##0.00;(#,##0.00)"/>
    <numFmt numFmtId="165" formatCode="#,##0;(#,##0)"/>
    <numFmt numFmtId="166" formatCode="yyyy-mm-dd"/>
    <numFmt numFmtId="167" formatCode="yyyy-mm-dd hh:mm"/>
  </numFmts>
  <fonts count="2">
    <font><sz val="11"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font>
  </fonts>
  <fills count="2">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="7">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="167" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
    <xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
  </cellXfs>
  <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;
}

function worksheetXml(data: ExportData): string {
  if (data.rows.length > MAX_DATA_ROWS) {
    throw new ExportLimitError(`Export has ${data.rows.length} rows. Excel allows ${MAX_DATA_ROWS} data rows.`);
  }
  const widths = columnWidths(data);
  const cols = widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('');
  const headerCells = data.headers.map((header, i) => inlineString(`${colName(i)}1`, header, 6)).join('');
  const body: string[] = [`<row r="1">${headerCells}</row>`];
  data.rows.forEach((row, rIndex) => {
    const r = rIndex + 2;
    const cells = data.headers.map((_, c) => {
      const classified = classifyCell(row[c], data.headers[c], data.columns?.[c], false);
      if (classified.text.length > MAX_CELL_CHARS) {
        throw new ExportLimitError(`Cell ${colName(c)}${r} has ${classified.text.length} characters. Excel allows ${MAX_CELL_CHARS}.`);
      }
      return cellXml(`${colName(c)}${r}`, classified);
    }).join('');
    body.push(`<row r="${r}">${cells}</row>`);
  });
  const lastCol = colName(Math.max(data.headers.length, 1) - 1);
  const lastRow = Math.max(data.rows.length + 1, 1);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="A1:${lastCol}${lastRow}"/>
  <sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
  <cols>${cols}</cols>
  <sheetData>${body.join('')}</sheetData>
</worksheet>`;
}

function coreXml(data: ExportData): string {
  const title = xmlText(data.title || data.sheetName || 'Report');
  const subject = xmlText(data.subtitle || '');
  const now = new Date().toISOString();
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <dc:title>${title}</dc:title>
  <dc:subject>${subject}</dc:subject>
  <dc:creator>ERP export</dc:creator>
  <cp:lastModifiedBy>ERP export</cp:lastModifiedBy>
  <dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created>
  <dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>
</cp:coreProperties>`;
}

/**
 * Real OOXML workbook. Cells are typed. There is no formula element.
 * Text is inline strings, so values such as =CMD() are not evaluated.
 */
export async function buildXlsxBytes(data: ExportData): Promise<Uint8Array> {
  const sheet = safeSheetName(data.sheetName || data.title || 'Report');
  const zip = new JSZip();
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
</Types>`);
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
</Relationships>`);
  zip.file('docProps/core.xml', coreXml(data));
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets><sheet name="${xmlText(sheet)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`);
  zip.file('xl/styles.xml', stylesXml());
  zip.file('xl/worksheets/sheet1.xml', worksheetXml(data));
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

export async function buildXlsxBlob(data: ExportData): Promise<Blob> {
  const bytes = await buildXlsxBytes(data);
  return new Blob([bytes], { type: XLSX_MIME });
}
