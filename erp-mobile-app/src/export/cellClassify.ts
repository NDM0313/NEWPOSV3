import type { ColumnHint } from './types';

export type CellFormat = 'general' | 'text' | 'decimal' | 'integer' | 'date' | 'datetime';

export interface ClassifiedCell {
  kind: 'empty' | 'number' | 'text' | 'date';
  text: string;
  number?: number;
  /** Excel serial (1899-12-30 epoch), local calendar date. */
  serial?: number;
  format: CellFormat;
  /** CSV/text formula-injection prefix already applied to `text` when kind is text. */
  guarded: boolean;
}

const FORCE_TEXT = /(invoice|sku|phone|mobile|whatsapp|contact|reference|\bref\b|barcode|cnic|ntn|voucher|\bcode\b|\bid\b)/i;
const MONEY = /(amount|balance|total|debit|credit|cash|paid|due|price|cost|qty|quantity|\bdr\b|\bcr\b|value|profit|loss|in\b|out\b)/i;
const TEXTISH = /(account|details|description|name|party|customer|supplier|notes|narration|type|status|method|location|presentation|meaning)/i;
const DATEISH = /(date|time)/i;

export function headerBias(header: string | undefined, hint?: ColumnHint): 'text' | 'date' | 'number' | 'auto' {
  if (hint?.text) return 'text';
  if (hint?.date) return 'date';
  if (hint?.number) return 'number';
  const h = header || '';
  if (FORCE_TEXT.test(h)) return 'text';
  if (MONEY.test(h) && !FORCE_TEXT.test(h)) return 'number';
  if (TEXTISH.test(h)) return 'text';
  if (DATEISH.test(h)) return 'date';
  return 'auto';
}

/** Spreadsheet formula triggers. Applied to text only, never to numeric cells. */
export function needsFormulaGuard(text: string): boolean {
  return /^[=+\-@\t\r]/.test(text);
}

export function guardFormulaText(text: string): { text: string; guarded: boolean } {
  if (!needsFormulaGuard(text)) return { text, guarded: false };
  return { text: `'${text}`, guarded: true };
}

function decimalPlaces(n: number): number {
  if (!Number.isFinite(n) || Number.isInteger(n)) return 0;
  const s = String(n);
  const i = s.indexOf('.');
  return i === -1 ? 0 : Math.min(6, s.length - i - 1);
}

/** Parse a money-like string. Rejects leading zeros so IDs stay text. */
export function parseLooseNumber(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const negative = /^\(.*\)$/.test(t);
  let body = t.replace(/^\((.*)\)$/, '$1').trim();
  body = body.replace(/^(Rs\.?|PKR|USD|CNY|RMB|EUR)\s*/i, '').replace(/[₨$€¥]/g, '').replace(/,/g, '').trim();
  if (!/^[+-]?\d+(\.\d+)?$/.test(body)) return null;
  const digits = body.replace(/^[+-]/, '');
  if (/^0\d/.test(digits)) return null;
  const intDigits = digits.split('.')[0];
  if (intDigits.length > 15) return null;
  const n = Number(body);
  if (!Number.isFinite(n)) return null;
  return negative ? -Math.abs(n) : n;
}

/**
 * Excel numeric literal. Expands JS scientific notation without calling toFixed,
 * so the digits String(n) already has are kept and nothing extra is rounded.
 */
export function numberToXml(n: number): string {
  if (!Number.isFinite(n) || Object.is(n, -0)) return '0';
  const raw = String(n);
  if (!/[eE]/.test(raw)) return raw;
  const neg = raw.startsWith('-');
  const body = raw.replace(/^[+-]/, '').toLowerCase();
  const [coef, expRaw] = body.split('e');
  const exp = Number(expRaw);
  const [whole, frac = ''] = coef.split('.');
  const digits = `${whole}${frac}`;
  const point = whole.length + exp;
  const sign = neg ? '-' : '';
  if (point <= 0) return `${sign}0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return `${sign}${digits}${'0'.repeat(point - digits.length)}`;
  return `${sign}${digits.slice(0, point)}.${digits.slice(point)}`;
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function parseIsoDate(raw: string): { serial: number; format: 'date' | 'datetime' } | null {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hour = m[4] != null ? Number(m[4]) : 0;
  const minute = m[5] != null ? Number(m[5]) : 0;
  const second = m[6] != null ? Number(m[6]) : 0;
  if (month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) return null;
  if (hour > 23 || minute > 59 || second > 59) return null;
  const utc = Date.UTC(year, month - 1, day);
  const epoch = Date.UTC(1899, 11, 30);
  const serial = (utc - epoch) / 86400000 + (hour * 3600 + minute * 60 + second) / 86400;
  if (!Number.isFinite(serial)) return null;
  return { serial, format: m[4] != null ? 'datetime' : 'date' };
}

function asText(raw: string, guardFormula: boolean): ClassifiedCell {
  if (!guardFormula) return { kind: 'text', text: raw, format: 'text', guarded: false };
  const guarded = guardFormulaText(raw);
  return { kind: 'text', text: guarded.text, format: 'text', guarded: guarded.guarded };
}

export function classifyCell(
  value: unknown,
  header?: string,
  hint?: ColumnHint,
  guardFormula = false,
): ClassifiedCell {
  if (value == null) return { kind: 'empty', text: '', format: 'general', guarded: false };
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { kind: 'empty', text: '', format: 'general', guarded: false };
    const bias = headerBias(header, hint);
    if (bias === 'text') return asText(String(value), guardFormula);
    const places = hint?.decimals ?? decimalPlaces(value);
    return {
      kind: 'number',
      text: numberToXml(value),
      number: value,
      format: places > 0 || bias === 'number' ? 'decimal' : 'integer',
      guarded: false,
    };
  }
  if (typeof value === 'boolean') return asText(value ? 'TRUE' : 'FALSE', guardFormula);
  const raw = String(value);
  if (raw.trim() === '') return { kind: 'empty', text: '', format: 'general', guarded: false };
  const bias = headerBias(header, hint);
  if (bias !== 'text') {
    const iso = bias === 'number' ? null : parseIsoDate(raw.trim());
    if (iso && (bias === 'date' || bias === 'auto')) {
      return { kind: 'date', text: raw.trim(), serial: iso.serial, format: iso.format, guarded: false };
    }
    if (bias === 'number' || bias === 'auto') {
      const n = parseLooseNumber(raw);
      if (n != null && bias !== 'date') {
        const places = hint?.decimals ?? decimalPlaces(n);
        return {
          kind: 'number',
          text: numberToXml(n),
          number: n,
          format: places > 0 || bias === 'number' ? 'decimal' : 'integer',
          guarded: false,
        };
      }
    }
  }
  return asText(raw, guardFormula);
}
