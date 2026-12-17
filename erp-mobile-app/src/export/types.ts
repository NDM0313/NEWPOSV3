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

export interface ExportScope {
  activeCompanyId: string;
  datasetCompanyId: string;
  /** When set, the dataset branch must equal the active branch. */
  activeBranchId?: string | null;
  datasetBranchId?: string | null;
  branchRestricted?: boolean;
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
  constructor(kind: 'company' | 'branch') {
    super(kind === 'company' ? 'Export blocked: company scope does not match the signed-in company.' : 'Export blocked: branch scope does not match the selected branch.');
    this.name = 'ExportScopeError';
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
