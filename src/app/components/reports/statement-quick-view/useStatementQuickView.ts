import { useCallback, useEffect, useRef, useState } from 'react';
import { loadPartyLedgerUnifiedMain, type PartyLedgerUnifiedMainResult } from '@/app/services/partyLedgerUnifiedMainService';
import type { EffectiveLedgerSummary } from '@/app/services/effectivePartyLedgerService';
import type { AccountLedgerEntry } from '@/app/services/accountingService';
import {
  assertUnifiedMainLoaderSource,
} from '@/app/lib/r8R2LegacyMainRetired';
import {
  effectivePartyLedgerMainLoaderSource,
  resolvePartyLedgerMainLoaderSource,
} from '@/app/lib/resolvePartyLedgerMainLoaderSource';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import type { ExportScope } from '@/app/export/types';
import {
  acceptStatementResponse,
  clearStatementCache,
  emptySession,
  readStatementCache,
  resetQuickViewForCompany,
  resolveStatementScope,
  rowsMatchRequestedBranch,
  statementCacheKey,
  writeStatementCache,
  type QuickViewSession,
  type StatementCacheEntry,
  type StatementKind,
  type StatementResponseClaim,
  type StatementScope,
  type StatementTarget,
} from './statementQuickViewState';

export interface QuickViewRow {
  id: string;
  date: string;
  referenceNo: string;
  typeLabel: string;
  description: string;
  debit: number;
  credit: number;
  runningBalance: number;
  branchId: string | null;
  detail: { referenceNumber: string; journalEntryIdHint?: string } | null;
}

export interface QuickViewSnapshot {
  rows: QuickViewRow[];
  summary: Pick<EffectiveLedgerSummary, 'openingBalance' | 'totalDebit' | 'totalCredit' | 'closingBalance'> | null;
  scope: StatementScope;
  loaderName: string;
}

const cache = new Map<string, StatementCacheEntry<QuickViewSnapshot>>();

function detailFromEntry(entry: { journal_entry_id?: string | null; payment_id?: string | null }): QuickViewRow['detail'] {
  if (entry.journal_entry_id) {
    return { referenceNumber: entry.journal_entry_id, journalEntryIdHint: entry.journal_entry_id };
  }
  if (entry.payment_id) return { referenceNumber: entry.payment_id };
  return null;
}

function fromParty(loaded: PartyLedgerUnifiedMainResult, scope: StatementScope): QuickViewSnapshot {
  return {
    scope,
    loaderName: 'loadPartyLedgerUnifiedMain',
    summary: {
      openingBalance: loaded.summary.openingBalance,
      totalDebit: loaded.summary.totalDebit,
      totalCredit: loaded.summary.totalCredit,
      closingBalance: loaded.summary.closingBalance,
    },
    rows: loaded.rows.map((row, index) => {
      const unified = loaded.unifiedRows[index];
      const journalId = unified?.journalEntryId && /^[0-9a-f-]{36}$/i.test(unified.journalEntryId)
        ? unified.journalEntryId
        : null;
      return {
      id: row.id,
      date: row.date,
      referenceNo: row.referenceNo,
      typeLabel: row.typeLabel,
      description: row.description,
      debit: row.debit,
      credit: row.credit,
      runningBalance: row.runningBalance,
      branchId: unified?.branchId ?? null,
      detail: journalId
        ? { referenceNumber: journalId, journalEntryIdHint: journalId }
        : row.paymentId
          ? { referenceNumber: row.paymentId }
          : row.sourceDocumentId
            ? { referenceNumber: row.sourceDocumentId }
            : null,
      };
    }),
  };
}

function fromAccountEntries(entries: AccountLedgerEntry[], scope: StatementScope, loaderName: string): QuickViewSnapshot {
  return {
    scope,
    loaderName,
    summary: null,
    rows: entries.map((entry) => ({
      id: entry.journal_entry_id || entry.reference_number,
      date: entry.date,
      referenceNo: entry.reference_number || entry.entry_no || '',
      typeLabel: entry.source_module || '',
      description: entry.description || '',
      debit: entry.debit,
      credit: entry.credit,
      runningBalance: entry.running_balance,
      branchId: entry.branch_id ?? null,
      detail: detailFromEntry(entry),
    })),
  };
}

export function useStatementQuickView(input: {
  companyId: string | null;
  branchId?: string | null;
  branchLabel?: string | null;
  dateFrom: string;
  dateTo: string;
  userId?: string | null;
  loadParty?: (params: Parameters<typeof loadPartyLedgerUnifiedMain>[0]) => Promise<PartyLedgerUnifiedMainResult>;
  resolveFlags?: typeof resolvePartyLedgerMainLoaderSource;
  now?: () => number;
}) {
  const [session, setSession] = useState<QuickViewSession>(emptySession());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [snapshot, setSnapshot] = useState<QuickViewSnapshot | null>(null);
  const seq = useRef(0);
  const sessionRef = useRef(session);
  sessionRef.current = session;
  const scopeChoice = resolveStatementScope(input.branchId, input.branchLabel);
  const dataset = useDatasetSeal({
    companyId: input.companyId,
    branchId: scopeChoice.branchId,
    allBranches: scopeChoice.allBranches,
  });
  const now = input.now ?? (() => Date.now());

  const invalidate = useCallback((companyId: string | null, userId: string | null) => {
    clearStatementCache(cache);
    setSnapshot(null);
    setError(null);
    setSession((current) => {
      const next = current.companyId !== companyId
        ? { ...resetQuickViewForCompany(current, companyId), userId }
        : { ...current, open: false, requestId: null, userId, generation: current.generation + 1 };
      sessionRef.current = next;
      return next;
    });
  }, []);

  useEffect(() => {
    invalidate(input.companyId, input.userId ?? null);
  }, [input.companyId, input.userId, invalidate]);

  useEffect(() => {
    seq.current += 1;
    setSnapshot(null);
    setError(null);
    setSession((current) => {
      const next = { ...current, open: false, requestId: null, generation: current.generation + 1 };
      sessionRef.current = next;
      return next;
    });
  }, [input.branchId, input.dateFrom, input.dateTo]);

  const load = useCallback(async (target: StatementTarget, force: boolean) => {
    if (!input.companyId) return;
    const requestId = `stmt-${++seq.current}`;
    const generation = sessionRef.current.generation;
    const ticket = dataset.beginFetch();
    const next: QuickViewSession = {
      open: true,
      target,
      requestId,
      companyId: input.companyId,
      branchId: scopeChoice.branchId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      userId: input.userId ?? null,
      generation,
    };
    sessionRef.current = next;
    setSession(next);
    setError(null);
    const key = statementCacheKey({
      companyId: input.companyId,
      userId: input.userId ?? null,
      branchId: scopeChoice.branchId,
      entityId: target.entityId,
      role: target.role,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      basis: 'effective',
    });
    if (!force) {
      const cached = readStatementCache(cache, key, now(), input.companyId, input.userId ?? null);
      if (cached && ticket.isCurrent()) {
        const check = rowsMatchRequestedBranch(cached.rows, scopeChoice);
        if (check.ok) {
          setSnapshot(cached);
          setLoading(false);
          ticket.commit();
          return;
        }
      }
    }
    setLoading(true);
    setSnapshot(null);
    const claim: StatementResponseClaim = {
      requestId,
      companyId: input.companyId,
      branchId: scopeChoice.branchId,
      dateFrom: input.dateFrom,
      dateTo: input.dateTo,
      entityId: target.entityId,
      userId: input.userId ?? null,
      generation,
    };
    const stillCurrent = () => acceptStatementResponse(sessionRef.current, claim) && ticket.isCurrent();
    try {
      let built: QuickViewSnapshot;
      if (target.role === 'customer' || target.role === 'supplier') {
        const flags = await (input.resolveFlags ?? resolvePartyLedgerMainLoaderSource)(input.companyId);
        assertUnifiedMainLoaderSource(effectivePartyLedgerMainLoaderSource(flags));
        const loaded = await (input.loadParty ?? loadPartyLedgerUnifiedMain)({
          companyId: input.companyId,
          contactId: target.entityId,
          partyType: target.role,
          dateFrom: input.dateFrom,
          dateTo: input.dateTo,
          mode: 'effective',
          showReversals: false,
          partyName: target.label,
          branchScope: scopeChoice.branchId,
        });
        built = fromParty(loaded, scopeChoice);
      } else if (target.role === 'worker') {
        const { accountingService } = await import('@/app/services/accountingService');
        const entries = await accountingService.getWorkerPartyGlJournalLedger(
          target.entityId,
          input.companyId,
          scopeChoice.branchId ?? undefined,
          input.dateFrom,
          input.dateTo,
        );
        built = fromAccountEntries(entries, scopeChoice, 'getWorkerPartyGlJournalLedger');
      } else {
        const { accountingService } = await import('@/app/services/accountingService');
        const entries = await accountingService.getAccountLedger(
          target.entityId,
          input.companyId,
          input.dateFrom,
          input.dateTo,
          scopeChoice.branchId ?? undefined,
        );
        built = fromAccountEntries(entries, scopeChoice, `getAccountLedger:${target.role}`);
      }
      if (!stillCurrent()) return;
      const check = rowsMatchRequestedBranch(built.rows, scopeChoice);
      if (!check.ok) {
        setError(`Statement included another branch (${check.foreign.join(', ')}). Nothing was shown or exported.`);
        return;
      }
      writeStatementCache(cache, key, built, now(), input.companyId, input.userId ?? null);
      if (!ticket.commit()) return;
      setSnapshot(built);
    } catch (err) {
      if (!stillCurrent()) return;
      setError(err instanceof Error ? err.message : 'Could not load the statement');
    } finally {
      if (sessionRef.current.requestId === requestId || !sessionRef.current.open) setLoading(false);
    }
  }, [input, scopeChoice.branchId, scopeChoice.allBranches, scopeChoice.label, dataset.beginFetch, now]);

  const open = useCallback((target: StatementTarget) => {
    if (!input.companyId) return;
    void load(target, false);
  }, [input.companyId, load]);

  const close = useCallback(() => {
    seq.current += 1;
    setSession((current) => {
      const next = { ...current, open: false, requestId: null, generation: current.generation + 1 };
      sessionRef.current = next;
      return next;
    });
  }, []);

  const scope: ExportScope | undefined = snapshot && dataset.scope ? dataset.scope : undefined;

  return {
    session,
    loading,
    error,
    result: snapshot,
    scope,
    scopeLabel: snapshot?.scope.label ?? scopeChoice.label,
    open,
    close,
    retry: () => { if (session.target) void load(session.target, true); },
    refresh: () => { if (session.target) void load(session.target, true); },
  };
}

export type { StatementKind, StatementTarget };
