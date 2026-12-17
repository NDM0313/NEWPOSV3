import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import test from 'node:test';
import JSZip from 'jszip';
import { classifyCell, numberToXml, parseIsoDate, parseLooseNumber } from './cellClassify';
import { buildCsvString } from './csvEngine';
import { resetExportGuards, runGuarded } from './exportGuard';
import { escapeHtml } from './htmlEscape';
import { buildUnicodeTableHtml } from './rasterTabularPdf';
import { planTablePages } from './pageSlices';
import { safeExportFilename } from './filename';
import { evaluateAuthorizedLink, isShareCancel, planFileShare } from './sharePlan';
import { assertExportScope, sealDataset } from './exportScope';
import { ExportInProgressError, ExportLimitError, ExportScopeError } from './types';
import { GlyphCoverageError } from './tabularPdf';
import { buildTabularPdfBytes } from './tabularPdf';
import { buildXlsxBlob, buildXlsxBytes } from './xlsxEngine';

function sample(rows: number) {
  return {
    title: 'Roznamcha sample',
    subtitle: 'Branch HQ · 2026-12-01 to 2026-12-17',
    sheetName: 'Roznamcha',
    headers: ['Date', 'Ref', 'Details', 'Phone', 'Cash In', 'Cash Out', 'Balance'],
    columns: [
      { date: true },
      { text: true },
      { text: true },
      { text: true },
      { number: true, decimals: 2 },
      { number: true, decimals: 2 },
      { number: true, decimals: 2 },
    ],
    rows: Array.from({ length: rows }, (_, i) => [
      '2026-12-17',
      i === 0 ? '=1+1' : `RCV-${String(i).padStart(4, '0')}`,
      i === 1 ? 'روزنامچہ 日记 <script>' : `Line ${i}`,
      '03001234567',
      i === 2 ? -12.5 : i === 0 ? 0 : 100.25,
      i === 3 ? '' : 40,
      -1.5,
    ]),
  };
}

async function sheetXml(bytes: Uint8Array): Promise<string> {
  const zip = await JSZip.loadAsync(bytes);
  const file = zip.file('xl/worksheets/sheet1.xml');
  assert.ok(file, 'workbook is missing xl/worksheets/sheet1.xml');
  return file.async('string');
}

test('EX19 guard: excel bytes are an OOXML zip, never CSV text', async () => {
  const bytes = await buildXlsxBytes(sample(2));
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  const asText = Buffer.from(bytes).toString('utf8');
  assert.equal(asText.startsWith('Date'), false);
  assert.equal(asText.includes('text/csv'), false);
  const zip = await JSZip.loadAsync(bytes);
  assert.ok(zip.file('[Content_Types].xml'));
  assert.ok(zip.file('xl/workbook.xml'));
  assert.ok(zip.file('xl/styles.xml'));
  const sheet = await sheetXml(bytes);
  assert.match(sheet, /<worksheet /);
  assert.equal(sheet.includes('<f'), false);
  assert.equal(sheet.includes('text/csv'), false);
  const source = readFileSync(new URL('../utils/exportUtils.ts', import.meta.url), 'utf8');
  assert.match(source, /buildXlsxBlob/);
  assert.match(source, /safeExportFilename\(filename, 'xlsx'\)/);
  assert.equal(source.includes('text/csv'), false);
  const callers = readFileSync(new URL('../lib/customersSuppliersReportExport.ts', import.meta.url), 'utf8');
  assert.equal(callers.includes("import('xlsx')"), false);
  assert.equal(callers.includes('from \'xlsx\''), false);
});

test('xlsx keeps numbers, dates, leading zeros, and blocks formulas', async () => {
  const xml = await sheetXml(await buildXlsxBytes(sample(4)));
  assert.match(xml, /<v>-12\.5<\/v>/);
  assert.match(xml, /<v>0<\/v>/);
  assert.match(xml, /t="inlineStr"/);
  assert.match(xml, /03001234567/);
  assert.match(xml, />=1\+1</);
  assert.equal(xml.includes("'=1+1"), false);
  assert.match(xml, /&lt;script&gt;/);
  assert.match(xml, /روزنامچہ/);
  assert.match(xml, /日记/);
  assert.doesNotMatch(xml, /<v>03001234567<\/v>/);
  assert.doesNotMatch(xml, /<v>123<\/v>/);
  const dateCell = classifyCell('2026-12-17', 'Date', { date: true });
  assert.equal(dateCell.kind, 'date');
  assert.ok(dateCell.serial && dateCell.serial > 40000);
  assert.match(xml, new RegExp(`<v>${dateCell.serial}</v>`));
});

test('xlsx blob uses the spreadsheet MIME type', async () => {
  const blob = await buildXlsxBlob(sample(1));
  assert.equal(blob.type, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.ok(blob.size > 500);
});

test('csv is UTF-8 BOM, escaped, and not a workbook', () => {
  const csv = buildCsvString(sample(4));
  assert.equal(csv.charCodeAt(0), 0xfeff);
  assert.match(csv, /'=1\+1/);
  assert.match(csv, /03001234567/);
  assert.match(csv, /-12\.5/);
  assert.match(csv, /Line 2/);
  assert.match(csv, /روزنامچہ/);
  assert.match(csv, /日记/);
  const quoted = buildCsvString({
    headers: ['Note'],
    rows: [['He said "hello"\nnext']],
  });
  assert.match(quoted, /"He said ""hello""\nnext"/);
  assert.equal(csv.includes('[Content_Types]'), false);
});

test('csv formula guard can be disabled for import templates', () => {
  const csv = buildCsvString({
    headers: ['sku'],
    rows: [['=KEEP']],
  }, { bom: false, formulaGuard: false });
  assert.equal(csv.startsWith('sku'), true);
  assert.match(csv, /=KEEP/);
  assert.equal(csv.includes("'=KEEP"), false);
});

test('empty, one-row, and negative balances stay valid', async () => {
  const empty = await sheetXml(await buildXlsxBytes({ headers: ['Balance'], rows: [] }));
  assert.match(empty, /<row r="1">/);
  assert.equal(empty.includes('<row r="2">'), false);
  const one = await sheetXml(await buildXlsxBytes({
    headers: ['Balance'],
    rows: [[-0]],
  }));
  assert.match(one, /<v>0<\/v>/);
});

test('company and branch scope fails closed', () => {
  assert.throws(() => assertExportScope(undefined), ExportScopeError);
  const stamp = sealDataset({ companyId: 'co-a', branchId: 'br-a', allBranches: false, requestId: 'r1' });
  const live = { companyId: 'co-a', branchId: 'br-a', allBranches: false, currentRequestId: 'r1' };
  assert.doesNotThrow(() => assertExportScope({ stamp, live }));
  assert.throws(() => assertExportScope({ stamp, live: { ...live, companyId: 'co-b' } }), (err: unknown) => err instanceof ExportScopeError);
  assert.throws(() => assertExportScope({ stamp, live: { ...live, currentRequestId: 'r2' } }), ExportScopeError);
  assert.throws(() => assertExportScope({ stamp, live: { ...live, branchId: 'br-b' } }), ExportScopeError);
  const all = sealDataset({ companyId: 'co-a', branchId: null, allBranches: true, requestId: 'r9' });
  assert.doesNotThrow(() => assertExportScope({
    stamp: all,
    live: { companyId: 'co-a', branchId: null, allBranches: true, currentRequestId: 'r9' },
  }));
  assert.throws(() => assertExportScope({
    stamp: all,
    live: { companyId: 'co-a', branchId: 'br-a', allBranches: false, currentRequestId: 'r9' },
  }), ExportScopeError);
});

test('dates, ids, and tiny numbers are not silently rewritten', () => {
  assert.equal(parseIsoDate('2026-02-31'), null);
  assert.equal(parseLooseNumber('00123'), null);
  assert.equal(parseLooseNumber('12345678901234567890'), null);
  const tiny = numberToXml(1e-7);
  assert.equal(/e/i.test(tiny), false);
  assert.match(tiny, /^0\.0000001/);
  const date = classifyCell('2026-12-17T14:30:00', 'Date & Time', { date: true }, false);
  assert.equal(date.kind, 'date');
  assert.equal(date.format, 'datetime');
  const label = classifyCell('Opening', 'Date & Time', { date: true }, false);
  assert.equal(label.kind, 'text');
  assert.equal(label.text, 'Opening');
});

test('sheet limits refuse instead of truncating', async () => {
  await assert.rejects(
    () => buildXlsxBytes({ headers: ['A'], rows: Array.from({ length: 1_048_576 }, () => ['x']) }),
    ExportLimitError,
  );
});

test('vector PDF refuses characters the font cannot draw', async () => {
  await assert.rejects(
    () => buildTabularPdfBytes({ headers: ['Note'], rows: [['روزنامچہ 日记']] }),
    GlyphCoverageError,
  );
  const html = buildUnicodeTableHtml({
    title: 'روزنامچہ',
    headers: ['Note'],
    rows: [['日记 <script>']],
  });
  assert.match(html, /روزنامچہ/);
  assert.match(html, /日记/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /dir="rtl"/);
});

test('duplicate export clicks are rejected', async () => {
  resetExportGuards();
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const first = runGuarded('xlsx:demo', async () => {
    await gate;
    return 'ok';
  });
  await assert.rejects(runGuarded('xlsx:demo', async () => 'again'), ExportInProgressError);
  release();
  assert.equal(await first, 'ok');
  resetExportGuards();
});

test('share plan never claims delivery and honours cancel', () => {
  const manual = planFileShare({ channel: 'whatsapp', canShareFiles: false, userActivated: true });
  assert.equal(manual.action, 'download-and-manual');
  if (manual.action === 'download-and-manual') {
    assert.match(manual.notice, /not attached|not sent|Nothing was sent/i);
  }
  const native = planFileShare({ channel: 'native', canShareFiles: true, userActivated: true });
  assert.equal(native.action, 'native');
  const blocked = planFileShare({ channel: 'native', canShareFiles: true, userActivated: false });
  assert.equal(blocked.action, 'download-only');
  assert.equal(isShareCancel({ name: 'AbortError' }), true);
  assert.equal(isShareCancel(new Error('boom')), false);
  const link = evaluateAuthorizedLink('https://erp.ndmcore.com/doc?expires=4102444800', Date.UTC(2026, 0, 1));
  assert.equal(link.ok, true);
  assert.equal(evaluateAuthorizedLink('https://evil.example/doc?expires=4102444800', Date.now()).ok, false);
  assert.equal(evaluateAuthorizedLink('https://erp.ndmcore.com/doc', Date.now()).ok, false);
  assert.equal(evaluateAuthorizedLink('http://erp.ndmcore.com/doc?expires=4102444800', Date.now()).ok, false);
});

test('html interpolation is escaped', () => {
  assert.equal(escapeHtml('<img src=x onerror=alert(1)>'), '&lt;img src=x onerror=alert(1)&gt;');
});

test('filenames drop path and control characters', () => {
  const name = safeExportFilename('../Roznamcha:2026', 'xlsx', new Date('2026-12-17T00:00:00Z'));
  assert.equal(name.includes('/'), false);
  assert.equal(name.includes(':'), false);
  assert.match(name, /^Roznamcha_2026_2026-12-17\.xlsx$/);
});

test('pdf pages do not cut a table row and repeat the header', () => {
  const bodyRows = Array.from({ length: 12 }, (_, i) => ({ top: 80 + i * 40, bottom: 120 + i * 40 }));
  const plans = planTablePages({
    canvasHeight: 80 + 12 * 40 + 30,
    pageSlicePx: 300,
    theadTop: 40,
    theadBottom: 80,
    bodyRows,
  });
  assert.ok(plans && plans.length > 1);
  const firstBottom = plans![0].pieces[0].srcY + plans![0].pieces[0].srcH;
  assert.equal(bodyRows.some((row) => row.top < firstBottom && row.bottom > firstBottom), false);
  const next = plans![1];
  assert.equal(next.pieces[0].srcY, 40);
  assert.equal(next.pieces[0].srcH, 40);
  const tall = planTablePages({
    canvasHeight: 700,
    pageSlicePx: 300,
    theadTop: 0,
    theadBottom: 40,
    bodyRows: [{ top: 40, bottom: 540 }],
  });
  assert.ok(tall);
  const coversWholeRow = tall!.some((page) => page.pieces.some((piece) => piece.srcY <= 40 && piece.srcY + piece.srcH >= 540));
  assert.equal(coversWholeRow, true);
  const cutsRow = tall!.some((page) => page.pieces.some((piece) => {
    const end = piece.srcY + piece.srcH;
    return (piece.srcY > 40 && piece.srcY < 540) || (end > 40 && end < 540);
  }));
  assert.equal(cutsRow, false);
});

test('pdf download is a real multi-page PDF', async () => {
  const rows = Array.from({ length: 80 }, (_, i) => [`Row ${i}`, i, `Note ${i} with enough text to wrap a cell`]);
  const bytes = await buildTabularPdfBytes({
    title: 'Sales',
    headers: ['Ref', 'Amount', 'Note'],
    rows,
    orientation: 'portrait',
  }, 'Sales');
  const text = Buffer.from(bytes).toString('latin1');
  assert.equal(text.startsWith('%PDF-'), true);
  const pages = text.match(/\/Type\s*\/Page(?!s)/g) || [];
  assert.ok(pages.length >= 2, `expected multiple pages, got ${pages.length}`);
});

test('openpyxl reads numeric, text, and date cells independently', async () => {
  const bytes = await buildXlsxBytes({
    headers: ['Phone', 'Amount', 'When'],
    columns: [{ text: true }, { number: true, decimals: 2 }, { date: true }],
    rows: [
      ['03001234567', -12.5, '2026-12-17T14:30:00'],
      ['=1+1', 0.0000001, 'Opening'],
      ['12345678901234567890', 1, '2026-02-31'],
    ],
  });
  const dir = mkdtempSync(join(tmpdir(), 'xlsx-'));
  const file = join(dir, 'book.xlsx');
  writeFileSync(file, bytes);
  const py = spawnSync('python3', ['tests/export/openpyxl_read.py', file], { encoding: 'utf8' });
  assert.equal(py.status, 0, py.stderr || py.stdout);
  assert.match(py.stdout, /openpyxl-ok/);
});

test('mobile export engines match the web source files', () => {
  const names = ['types.ts', 'cellClassify.ts', 'csvEngine.ts', 'xlsxEngine.ts', 'htmlEscape.ts', 'exportScope.ts', 'filename.ts', 'downloadBlob.ts', 'sharePlan.ts'];
  for (const name of names) {
    const web = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8');
    const mobile = readFileSync(new URL(`../../../erp-mobile-app/src/export/${name}`, import.meta.url), 'utf8');
    assert.equal(mobile, web, name);
  }
});

test('scale 0, 1, 500, 1000 and 10000 rows', async () => {
  const sizes = [0, 1, 500, 1000, 10000];
  const results: { rows: number; ms: number; bytes: number; heap: number }[] = [];
  for (const count of sizes) {
    const data = {
      headers: ['N', 'Name', 'Amount'],
      rows: Array.from({ length: count }, (_, i) => [i, `Item ${i} 日`, i % 2 === 0 ? -1.25 : 10]),
    };
    const before = process.memoryUsage().heapUsed;
    const started = performance.now();
    const bytes = await buildXlsxBytes(data);
    const ms = performance.now() - started;
    results.push({ rows: count, ms: Math.round(ms), bytes: bytes.byteLength, heap: process.memoryUsage().heapUsed - before });
    assert.equal(bytes[0], 0x50);
    assert.ok(bytes.byteLength > 200);
    if (count === 10000) {
      const xml = await sheetXml(bytes);
      assert.match(xml, /Item 9999/);
      assert.ok(ms < 20000, `10000 rows took ${ms}ms`);
    }
  }
  console.log(`EXPORT_PERF ${JSON.stringify(results)}`);
});
