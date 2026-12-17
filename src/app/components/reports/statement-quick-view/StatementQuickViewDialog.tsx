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

  useEffect(() => {
    if (!props.open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || detail) return;
      if (previewUrl) {
        setPreviewUrl((url) => {
          if (url) URL.revokeObjectURL(url);
          return null;
        });
        return;
      }
      props.onClose();
    };
    window.addEventListener('keydown', onKey);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
      if (!detail) props.restoreFocusRef.current?.focus();
    };
  }, [props.open, props.onClose, props.restoreFocusRef, detail, previewUrl]);

  if (!props.open || !props.target) return null;

  const [query, setQuery] = useState('');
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
    <div className="fixed inset-0 z-[100] bg-black/70 flex items-center justify-center p-2 sm:p-4" role="presentation">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="bg-card text-foreground w-screen h-[100dvh] sm:w-[95vw] sm:h-[90vh] sm:max-w-[1400px] sm:rounded-xl border border-border flex flex-col shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-border px-4 py-3 bg-card">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold truncate">{props.target.label}</h2>
            <p className="text-xs text-muted-foreground">{props.scopeLabel}. {props.periodLabel}. The grid behind this dialog keeps its own filters.</p>
            {props.result?.summary ? (
              <p className="text-xs text-muted-foreground">
                Opening {props.result.summary.openingBalance} · Debit {props.result.summary.totalDebit} · Credit {props.result.summary.totalCredit} · Closing {props.result.summary.closingBalance}
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">This loader does not return a separate opening or closing summary. Running balance is the loader value on each row.</p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void downloadExcel()}>Excel</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => { if (payload) void exportToCSV(payload, 'Party_Statement').then(() => toast.success('CSV file downloaded')); }}>CSV</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void downloadPdf()}>PDF</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void previewPdf()}>Preview</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void printPdf()}>Print</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void sharePdf('whatsapp')}>WhatsApp</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void sharePdf('email')}>Email</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" disabled={!props.actionsEnabled} onClick={() => void sharePdf('native')}>Share</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" onClick={props.onRetry}>Refresh</button>
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" onClick={props.onOpenFull}>Open full statement</button>
            <button type="button" className="h-9 w-9 rounded-md border border-border" onClick={props.onClose} aria-label="Close statement">
              <X className="w-4 h-4 mx-auto" />
            </button>
          </div>
        </div>
        <div className="flex-1 overflow-auto p-4">
          {props.loading ? (
            <div className="h-full flex items-center justify-center"><Loader2 className="w-8 h-8 animate-spin" /></div>
          ) : props.error ? (
            <div className="space-y-3">
              <p className="text-sm text-red-300">{props.error}</p>
              <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" onClick={props.onRetry}>Retry</button>
            </div>
          ) : !props.result || visibleRows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No statement rows in this period.</p>
          ) : (
            <>
            <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search the loaded rows" className="mb-3 w-full rounded-md border border-border bg-background px-2 py-1 text-sm" />
            <table className="w-full text-sm min-w-[760px]">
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
                          onClick={() => setDetail(detailTarget(row))}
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
