/**
 * Shared tabular export model.
 * Callers pass the rows already shown for the active company, branch, and filters.
 * The engines do not query the database and do not change ledger math.
 */

export interface ColumnHint {
  /** Force a text cell (invoice numbers, SKUs, phones, leading zeros). */
  text?: boolean;
  /** Calendar date. ISO values become Excel date serials; other strings stay as shown. */
  date?: boolean;
  /** Force a numeric cell. */
  number?: boolean;
  /** Display decimals. The stored number is not rounded. */
  decimals?: number;
  /** Excel column width in character units. */
  width?: number;
}

/**
 * Identity of one fetch. Created when that response is committed, not from the
 * company id currently on screen.
 */
export interface DatasetStamp {
  companyId: string;
  /** Null when the fetch was company-wide. */
  branchId: string | null;
  allBranches: boolean;
  requestId: string;
}

/** Authenticated selection at the moment Export / Preview / Print / Share runs. */
export interface ExportLiveContext {
  companyId: string | null;
  branchId: string | null;
  allBranches: boolean;
  currentRequestId: string | null;
}

export interface ExportScope {
  stamp: DatasetStamp;
  live: ExportLiveContext;
}

export interface ExportData {
  headers: string[];
  rows: ReadonlyArray<ReadonlyArray<unknown>>;
  title?: string;
  /** Second line stored in workbook properties (period, branch, currency). */
  subtitle?: string;
  sheetName?: string;
  columns?: ColumnHint[];
  /** portrait | landscape. PDF only. Defaults to landscape when there are more than 6 columns. */
  orientation?: 'portrait' | 'landscape';
  scope?: ExportScope;
}

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const CSV_MIME = 'text/csv;charset=utf-8';
export const PDF_MIME = 'application/pdf';

export class ExportScopeError extends Error {
  readonly code = 'EXPORT_SCOPE_MISMATCH';
  constructor(kind: 'missing' | 'company' | 'branch' | 'stale' | 'unauthorized') {
    const message = {
      missing: 'Export blocked: this dataset has no fetch stamp.',
      company: 'Export blocked: the signed-in company does not match the company this data was loaded for.',
      branch: 'Export blocked: the selected branch does not match the branch this data was loaded for.',
      stale: 'Export blocked: this data is from an older request.',
      unauthorized: 'Export blocked: this branch is not the authorized selection.',
    }[kind];
    super(message);
    this.name = 'ExportScopeError';
  }
}

export class ExportLimitError extends Error {
  readonly code = 'EXPORT_LIMIT';
  constructor(message: string) {
    super(message);
    this.name = 'ExportLimitError';
  }
}

export class ExportInProgressError extends Error {
  readonly code = 'EXPORT_IN_PROGRESS';
  constructor() {
    super('An export is already running.');
    this.name = 'ExportInProgressError';
  }
}

export function isExportInProgress(err: unknown): boolean {
  return err instanceof ExportInProgressError || (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'EXPORT_IN_PROGRESS');
}

export function isExportScopeError(err: unknown): boolean {
  return err instanceof ExportScopeError || (typeof err === 'object' && err !== null && (err as { code?: string }).code === 'EXPORT_SCOPE_MISMATCH');
}
