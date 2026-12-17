import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import { toast } from 'sonner';
import { exportToCSV, exportToExcel, exportToPDF, producePdfBlob } from '@/app/utils/exportUtils';
import type { QuickViewRow, QuickViewSnapshot } from './useStatementQuickView';
import { shareProducedFile } from '@/app/services/documentShareService';
import { safeExportFilename } from '@/app/export/filename';
import { PDF_MIME } from '@/app/export/types';
import type { ExportData, ExportScope } from '@/app/export/types';
import { TransactionDetailModal } from '@/app/components/accounting/TransactionDetailModal';
import type { StatementTarget } from './statementQuickViewState';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function detailTarget(row: QuickViewRow): { referenceNumber: string; journalEntryIdHint?: string } | null {
  const detail = row.detail;
  if (!detail) return null;
  if (!UUID_RE.test(detail.referenceNumber)) return null;
  return detail;
}

function statementExport(props: {
  target: StatementTarget | null;
  periodLabel: string;
  result: QuickViewSnapshot | null;
  scope: ExportScope | undefined;
  rows: QuickViewRow[];
}): ExportData | null {
  if (!props.result || !props.target || !props.scope) return null;
  const summary = props.result.summary;
  const summaryRows: (string | number)[][] = summary
    ? [
        ['Opening', '', '', props.result.scope.label, '', '', summary.openingBalance],
        ['Total debit', '', '', props.result.loaderName, summary.totalDebit, '', ''],
        ['Total credit', '', '', '', '', summary.totalCredit, ''],
        ['Closing', '', '', '', '', '', summary.closingBalance],
      ]
    : [['Summary', '', '', 'This loader does not return a separate opening or closing summary.', '', '', '']];
  return {
    title: `${props.target.label} — ${props.result.scope.label} — ${props.periodLabel}`,
    headers: ['Date', 'Reference', 'Type', 'Description', 'Debit', 'Credit', 'Balance'],
    columns: [{ text: true }, { text: true }, { text: true }, { text: true }, { number: true }, { number: true }, { number: true }],
    rows: [
      ...summaryRows,
      ...props.rows.map((row) => [
        row.date,
        row.referenceNo,
        row.typeLabel,
        row.description,
        row.debit,
        row.credit,
        row.runningBalance,
      ]),
    ],
    scope: props.scope,
  };
}

export function StatementQuickViewDialog(props: {
  open: boolean;
  target: StatementTarget | null;
  periodLabel: string;
  loading: boolean;
  error: string | null;
  result: QuickViewSnapshot | null;
  scope: ExportScope | undefined;
  scopeLabel: string;
  actionsEnabled: boolean;
  restoreFocusRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onRetry: () => void;
  onOpenFull: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [detail, setDetail] = useState<{ referenceNumber: string; journalEntryIdHint?: string } | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const previewFrame = useRef<HTMLIFrameElement | null>(null);

  useEffect(() => {
    if (!props.open) {
      setDetail(null);
      setPreviewUrl((url) => {
        if (url) URL.revokeObjectURL(url);
        return null;
      });
    }
  }, [props.open]);

  const referenceButtonRef = useRef<HTMLButtonElement | null>(null);
  const historyToken = useRef(false);
  const openRef = useRef(props.open);
  openRef.current = props.open;
  const detailRef = useRef(detail);
  const previewRef = useRef(previewUrl);
  detailRef.current = detail;
  previewRef.current = previewUrl;

  useEffect(() => {
    if (props.open) return;
    props.restoreFocusRef.current?.focus();
  }, [props.open, props.restoreFocusRef]);

  useEffect(() => {
    if (detail || !referenceButtonRef.current) return;
    referenceButtonRef.current.focus();
    referenceButtonRef.current = null;
  }, [detail]);

  useEffect(() => {
    if (!props.open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    historyToken.current = true;
    window.history.pushState({ statementQuickView: true }, '');
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && panelRef.current && !detailRef.current && !previewRef.current) {
        const nodes = [...panelRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        )].filter((node) => node.offsetParent !== null || node === document.activeElement);
        if (nodes.length > 0) {
          const first = nodes[0];
          const last = nodes[nodes.length - 1];
          const active = document.activeElement;
          if (event.shiftKey && (active === first || !panelRef.current.contains(active))) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && active === last) {
            event.preventDefault();
            first.focus();
          }
        }
      }
      if (event.key !== 'Escape' || detailRef.current) return;
      event.preventDefault();
      if (previewRef.current) {
        setPreviewUrl((url) => {
          if (url) URL.revokeObjectURL(url);
          return null;
        });
        return;
      }
      props.onClose();
    };
    const onPop = () => {
      if (!historyToken.current) return;
      historyToken.current = false;
      props.onClose();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('popstate', onPop);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('popstate', onPop);
      if (!openRef.current && historyToken.current && window.history.state?.statementQuickView) {
        historyToken.current = false;
        // Firefox applies history.back() after a statement opened later, and that pop closes the new one.
        const state = { ...(window.history.state as Record<string, unknown>), statementQuickView: false };
        window.history.replaceState(state, '');
      }
    };
  }, [props.open, props.onClose]);

  if (!props.open || !props.target) return null;

  const visibleRows = (props.result?.rows ?? []).filter((row) => {
    const haystack = `${row.date} ${row.referenceNo} ${row.typeLabel} ${row.description}`.toLowerCase();
    return haystack.includes(query.trim().toLowerCase());
  });
  const payload = props.actionsEnabled ? statementExport({ ...props, rows: visibleRows }) : null;
  const downloadExcel = () => {
    if (!payload) return;
    return exportToExcel(payload, 'Party_Statement').then(() => toast.success('Excel file downloaded (.xlsx)'));
  };
  const pdfBlob = async () => {
    if (!payload) throw new Error('No statement rows');
    return producePdfBlob(payload, 'Party_Statement');
  };
  const downloadPdf = () => {
    if (!payload) return;
    return exportToPDF(payload, 'Party_Statement').then(() => toast.success('PDF file downloaded'));
  };
  const previewPdf = async () => {
    const blob = await pdfBlob();
    setPreviewUrl((url) => {
      if (url) URL.revokeObjectURL(url);
      return URL.createObjectURL(blob);
    });
  };
  const printPdf = async () => {
    const blob = await pdfBlob();
    const url = URL.createObjectURL(blob);
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return url;
    });
    window.setTimeout(() => previewFrame.current?.contentWindow?.print(), 300);
  };
  const sharePdf = async (channel: 'whatsapp' | 'email' | 'native') => {
    const blob = await pdfBlob();
    const filename = safeExportFilename('Party_Statement', 'pdf');
    const result = await shareProducedFile({
      blob,
      filename,
      mime: PDF_MIME,
      channel,
      title: props.target?.label ?? 'Statement',
      text: `${props.target?.label ?? 'Statement'} ${props.periodLabel}. The file is not attached and nothing was sent.`,
    });
    toast.success(result.plan.action === 'native' ? 'Share sheet opened' : 'File downloaded. Nothing was sent.');
  };

  return createPortal(
    <div className="fixed inset-0 z-[100] bg-black/70 flex items-stretch sm:items-center justify-center overflow-hidden" role="presentation">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        data-statement-dialog="true"
        className="bg-card text-foreground w-full max-w-[100vw] h-[100dvh] max-h-[100dvh] overflow-hidden sm:w-[95vw] sm:h-[90vh] sm:max-w-[1400px] sm:rounded-xl border border-border flex flex-col shadow-2xl"
      >
        <div className="z-10 shrink-0 border-b border-border bg-card px-3 py-2 sm:px-4 sm:py-3">
          <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h2 id={titleId} className="text-base sm:text-lg font-semibold truncate">{props.target.label}</h2>
            <p className="text-xs text-muted-foreground line-clamp-2">{props.scopeLabel}. {props.periodLabel}. The grid behind this dialog keeps its own filters.</p>
            {props.result?.summary ? (
              <p className="text-xs text-muted-foreground">
                Opening {props.result.summary.openingBalance} · Debit {props.result.summary.totalDebit} · Credit {props.result.summary.totalCredit} · Closing {props.result.summary.closingBalance}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">This loader does not return a separate opening or closing summary. Running balance is the loader value on each row.</p>
            )}
          </div>
            <button type="button" className="h-9 w-9 shrink-0 rounded-md border border-border" onClick={props.onClose} aria-label="Close statement">
              <X className="w-4 h-4 mx-auto" />
            </button>
          </div>
          <div className="mt-2 flex gap-2 overflow-x-auto max-w-full pb-1" data-statement-toolbar="true">
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void downloadExcel()}>Excel</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => { if (payload) void exportToCSV(payload, 'Party_Statement').then(() => toast.success('CSV file downloaded')); }}>CSV</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void downloadPdf()}>PDF</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void previewPdf()}>Preview</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void printPdf()}>Print</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void sharePdf('whatsapp')}>WhatsApp</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void sharePdf('email')}>Email</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void sharePdf('native')}>Share</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" onClick={props.onRetry}>Refresh</button>
            <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" onClick={props.onOpenFull}>Open full statement</button>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col p-3 sm:p-4">
          {props.loading ? (
            <div className="h-full flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin" /></div>
          ) : props.error ? (
            <div className="space-y-3">
              <p className="text-sm text-red-300">{props.error}</p>
              <button type="button" className="h-9 shrink-0 whitespace-nowrap px-3 rounded-md border border-border text-sm" onClick={props.onRetry}>Retry</button>
            </div>
          ) : !props.result || visibleRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No statement rows in this period.</p>
          ) : (
            <>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search the loaded rows" className="mb-3 w-full shrink-0 rounded-md border border-border bg-background px-2 py-1 text-sm" />
            <div className="min-h-0 flex-1 overflow-auto" data-statement-table-scroll="true">
            <table className="w-full text-sm min-w-[640px]">
              <thead className="sticky top-0 bg-card">
                <tr>
                  {['Date', 'Reference', 'Type', 'Description', 'Debit', 'Credit', 'Balance'].map((h) => (
                    <th key={h} className="text-left px-2 py-2 border-b border-border">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => (
                  <tr key={row.id} className="border-b border-border/60">
                    <td className="px-2 py-1.5">{row.date}</td>
                    <td className="px-2 py-1.5">
                      {detailTarget(row) ? (
                        <button
                          type="button"
                          className="text-blue-400 underline-offset-2 hover:underline"
                          onClick={(event) => {
                            referenceButtonRef.current = event.currentTarget;
                            setDetail(detailTarget(row));
                          }}
                        >
                          {row.referenceNo}
                        </button>
                      ) : (
                        row.referenceNo
                      )}
                    </td>
                    <td className="px-2 py-1.5">{row.typeLabel}</td>
                    <td className="px-2 py-1.5">{row.description}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{row.debit}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{row.credit}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{row.runningBalance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
            </>
          )}
        </div>
      </div>
      {previewUrl ? (
        <div className="fixed inset-0 z-[105] bg-black/80 flex flex-col p-4">
          <div className="flex justify-end gap-2 mb-2">
            <button type="button" className="h-9 px-3 rounded-md bg-card text-sm" onClick={() => previewFrame.current?.contentWindow?.print()}>Print</button>
            <button type="button" className="h-9 px-3 rounded-md bg-card text-sm" onClick={() => setPreviewUrl((url) => { if (url) URL.revokeObjectURL(url); return null; })}>Close preview</button>
          </div>
          <iframe ref={previewFrame} title="Statement PDF preview" src={previewUrl} className="flex-1 bg-white rounded-md" />
        </div>
      ) : null}
      <TransactionDetailModal
        isOpen={detail != null}
        onClose={() => setDetail(null)}
        referenceNumber={detail?.referenceNumber ?? ''}
        journalEntryIdHint={detail?.journalEntryIdHint}
        readOnly
      />
    </div>,
    document.body,
  );
}
