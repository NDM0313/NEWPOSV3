import React, { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, X } from 'lucide-react';
import type { EffectiveLedgerResult } from '@/app/services/effectivePartyLedgerService';
import { exportToExcel } from '@/app/utils/exportUtils';
import type { ExportScope } from '@/app/export/types';
import type { StatementTarget } from './statementQuickViewState';

export function StatementQuickViewDialog(props: {
  open: boolean;
  target: StatementTarget | null;
  periodLabel: string;
  loading: boolean;
  error: string | null;
  result: EffectiveLedgerResult | null;
  scope: ExportScope | undefined;
  restoreFocusRef: React.RefObject<HTMLElement | null>;
  onClose: () => void;
  onRetry: () => void;
  onOpenFull: () => void;
}) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!props.open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') props.onClose();
    };
    window.addEventListener('keydown', onKey);
    panelRef.current?.focus();
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
      props.restoreFocusRef.current?.focus();
    };
  }, [props.open, props.onClose, props.restoreFocusRef]);

  if (!props.open || !props.target) return null;

  const download = () => {
    if (!props.result) return;
    return exportToExcel({
      title: `${props.target?.label ?? 'Statement'} ${props.periodLabel}`,
      headers: ['Date', 'Reference', 'Type', 'Description', 'Debit', 'Credit', 'Balance'],
      columns: [{ date: true }, { text: true }, { text: true }, { text: true }, { number: true }, { number: true }, { number: true }],
      rows: props.result.rows.map((row) => [
        row.date,
        row.referenceNo,
        row.typeLabel,
        row.description,
        row.debit,
        row.credit,
        row.runningBalance,
      ]),
      scope: props.scope,
    }, 'Party_Statement');
  };

  return createPortal(
    <div className="fixed inset-0 z-[130] bg-black/70 flex items-center justify-center p-2 sm:p-4" role="presentation">
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="bg-card text-foreground w-[95vw] h-[90vh] max-w-[1400px] rounded-xl border border-border flex flex-col shadow-2xl"
      >
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 border-b border-border px-4 py-3 bg-card">
          <div className="min-w-0">
            <h2 id={titleId} className="text-lg font-semibold truncate">{props.target.label}</h2>
            <p className="text-xs text-muted-foreground">{props.periodLabel}. Activity in the period plus the statement rows from the party ledger. The Customers & Suppliers grid stays on its own activity and period-end due columns.</p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            <button type="button" className="h-9 px-3 rounded-md border border-border text-sm" onClick={() => void download()}>Excel (.xlsx)</button>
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
          ) : !props.result || props.result.rows.length === 0 ? (
            <p className="text-sm text-muted-foreground">No statement rows in this period.</p>
          ) : (
            <table className="w-full text-sm min-w-[760px]">
              <thead className="sticky top-0 bg-card">
                <tr>
                  {['Date', 'Reference', 'Type', 'Description', 'Debit', 'Credit', 'Balance'].map((h) => (
                    <th key={h} className="text-left px-2 py-2 border-b border-border">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {props.result.rows.map((row) => (
                  <tr key={row.id} className="border-b border-border/60">
                    <td className="px-2 py-1.5">{row.date}</td>
                    <td className="px-2 py-1.5">{row.referenceNo}</td>
                    <td className="px-2 py-1.5">{row.typeLabel}</td>
                    <td className="px-2 py-1.5">{row.description}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{row.debit}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{row.credit}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums">{row.runningBalance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
