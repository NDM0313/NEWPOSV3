import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useGlobalFilterOptional } from '@/app/context/GlobalFilterContext';
import { useNavigation } from '@/app/context/NavigationContext';
import { StatementQuickViewDialog } from './StatementQuickViewDialog';
import { useStatementQuickView } from './useStatementQuickView';
import type { StatementTarget } from './statementQuickViewState';

export interface StatementOpenScope {
  branchId?: string | null;
  dateFrom?: string;
  dateTo?: string;
}

const StatementQuickViewContext = createContext<{
  open: (target: StatementTarget, scope?: StatementOpenScope) => void;
} | null>(null);

export function useStatementController() {
  const value = useContext(StatementQuickViewContext);
  if (!value) {
    throw new Error('StatementQuickViewProvider is not mounted');
  }
  return value;
}

export function useStatementControllerOptional() {
  return useContext(StatementQuickViewContext);
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function statementKindForAccount(type?: string | null, name?: string | null): 'gl' | 'cash' | 'bank' | 'wallet' {
  const text = `${type || ''} ${name || ''}`.toLowerCase();
  if (text.includes('wallet')) return 'wallet';
  if (text.includes('bank')) return 'bank';
  if (text.includes('cash')) return 'cash';
  return 'gl';
}

export function StatementLink({
  entityId,
  role,
  label,
  branchId,
  dateFrom,
  dateTo,
}: {
  entityId?: string | null;
  role: 'customer' | 'supplier' | 'worker' | 'gl' | 'cash' | 'bank' | 'wallet';
  label: string;
  branchId?: string | null;
  dateFrom?: string;
  dateTo?: string;
}) {
  const controller = useStatementControllerOptional();
  if (!controller || !entityId || !UUID_RE.test(entityId)) return null;
  return (
    <button
      type="button"
      data-statement-link={role}
      data-statement-entity={entityId}
      className="text-[10px] text-blue-400 underline underline-offset-2 shrink-0"
      onClick={(event) => {
        event.stopPropagation();
        event.preventDefault();
        controller.open(
          { entityId, role, label },
          { branchId, dateFrom, dateTo },
        );
      }}
    >
      Statement
    </button>
  );
}

function iso(value: Date | string | null | undefined, fallback: string): string {
  if (!value) return fallback;
  if (typeof value === 'string') return value.slice(0, 10);
  if (Number.isNaN(value.getTime())) return fallback;
  return value.toISOString().slice(0, 10);
}

export function StatementQuickViewProvider({ children }: { children: React.ReactNode }) {
  const { companyId, branchId, user } = useSupabase();
  const { openPartyLedger } = useNavigation();
  const filter = useGlobalFilterOptional();
  const fallbackFrom = iso(filter?.startDate, '2020-01-01');
  const fallbackTo = iso(filter?.endDate, '2099-12-31');
  const [scope, setScope] = useState<StatementOpenScope | null>(null);
  const dateFrom = scope?.dateFrom ?? fallbackFrom;
  const dateTo = scope?.dateTo ?? fallbackTo;
  const activeBranch = scope && 'branchId' in scope ? scope.branchId : (filter?.branchId ?? branchId);
  const quick = useStatementQuickView({
    companyId,
    branchId: activeBranch,
    dateFrom,
    dateTo,
    userId: user?.id ?? null,
  });
  const focusRef = useRef<HTMLElement | null>(null);
  const pending = useRef<StatementTarget | null>(null);
  const open = useCallback((target: StatementTarget, next?: StatementOpenScope) => {
    focusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const nextBranch = next && 'branchId' in next ? next.branchId : activeBranch;
    const nextFrom = next?.dateFrom ?? dateFrom;
    const nextTo = next?.dateTo ?? dateTo;
    if (nextBranch === activeBranch && nextFrom === dateFrom && nextTo === dateTo) {
      quick.open(target);
      return;
    }
    pending.current = target;
    setScope({ branchId: nextBranch, dateFrom: nextFrom, dateTo: nextTo });
  }, [activeBranch, dateFrom, dateTo, quick]);
  useEffect(() => {
    const target = pending.current;
    if (!target) return;
    pending.current = null;
    quick.open(target);
  }, [scope, quick]);

  return (
    <StatementQuickViewContext.Provider value={{ open }}>
      {children}
      <StatementQuickViewDialog
        open={quick.session.open}
        target={quick.session.target}
        periodLabel={`${dateFrom} — ${dateTo}`}
        loading={quick.loading}
        error={quick.error}
        result={quick.result}
        scope={quick.scope}
        scopeLabel={quick.scopeLabel}
        actionsEnabled={Boolean(quick.scope) && !quick.loading && !quick.error && Boolean(quick.result)}
        restoreFocusRef={focusRef}
        onClose={quick.close}
        onRetry={quick.refresh}
        onOpenFull={() => {
          const target = quick.session.target;
          if (!target || (target.role !== 'customer' && target.role !== 'supplier')) return;
          openPartyLedger?.({ contactId: target.entityId, contactName: target.label, contactType: target.role });
        }}
      />
    </StatementQuickViewContext.Provider>
  );
}
