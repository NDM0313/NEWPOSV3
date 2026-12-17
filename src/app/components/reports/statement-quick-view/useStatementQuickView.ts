import { useCallback, useEffect, useRef, useState } from 'react';
import { loadPartyLedgerUnifiedMain } from '@/app/services/partyLedgerUnifiedMainService';
import type { EffectiveLedgerResult } from '@/app/services/effectivePartyLedgerService';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import type { ExportScope } from '@/app/export/types';
import {
  acceptStatementResponse,
  openQuickView,
  resetQuickViewForCompany,
  statementCacheKey,
  type QuickViewSession,
  type StatementTarget,
} from './statementQuickViewState';

const cache = new Map<string, EffectiveLedgerResult>();

export function useStatementQuickView(input: {
  companyId: string | null;
  branchId?: string | null;
  dateFrom: string;
  dateTo: string;
}) {
  const [session, setSession] = useState<QuickViewSession>({ open: false, target: null, requestId: null, companyId: null });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<EffectiveLedgerResult | null>(null);
  const seq = useRef(0);
  const dataset = useDatasetSeal({
    companyId: input.companyId,
    branchId: input.branchId ?? null,
    allBranches: !input.branchId,
  });

  useEffect(() => {
    setSession((current) => resetQuickViewForCompany(current, input.companyId));
    setResult(null);
    setError(null);
  }, [input.companyId]);

  const load = useCallback(async (target: StatementTarget) => {
    if (!input.companyId) return;
    const requestId = `stmt-${++seq.current}`;
    const ticket = dataset.beginFetch();
    setSession({ open: true, target, requestId, companyId: input.companyId });
    setError(null);
    const key = statementCacheKey({
      companyId: input.companyId,
      branchId: input.branchId ?? null,
      entityId: target.entityId,
      role: target.role,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      basis: 'effective',
    });
    const cached = cache.get(key);
    if (cached) {
      setResult(cached);
      setLoading(false);
      ticket.commit();
      return;
    }
    setLoading(true);
    setResult(null);
    try {
      const loaded = await loadPartyLedgerUnifiedMain({
        companyId: input.companyId,
        contactId: target.entityId,
        partyType: target.role,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        mode: 'effective',
        showReversals: false,
        partyName: target.label,
      });
      if (!acceptStatementResponse({ open: true, target, requestId, companyId: input.companyId }, requestId, input.companyId)) return;
      if (seq.current !== Number(requestId.replace('stmt-', ''))) return;
      cache.set(key, loaded);
      if (cache.size > 20) {
        const oldest = cache.keys().next().value;
        if (oldest) cache.delete(oldest);
      }
      setResult(loaded);
      ticket.commit();
    } catch (err) {
      if (seq.current !== Number(requestId.replace('stmt-', ''))) return;
      setError(err instanceof Error ? err.message : 'Could not load the statement');
    } finally {
      if (seq.current === Number(requestId.replace('stmt-', ''))) setLoading(false);
    }
  }, [input.companyId, input.branchId, input.dateFrom, input.dateTo, dataset.beginFetch]);

  const open = useCallback((target: StatementTarget) => {
    if (!input.companyId) return;
    setSession(openQuickView(target, input.companyId));
    void load(target);
  }, [input.companyId, load]);

  const close = useCallback(() => {
    setSession((current) => ({ ...current, open: false, requestId: null }));
  }, []);

  const scope: ExportScope | undefined = dataset.scope;

  return { session, loading, error, result, scope, open, close, retry: () => { if (session.target) void load(session.target); } };
}
