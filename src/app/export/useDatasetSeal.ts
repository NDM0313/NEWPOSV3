import { useCallback, useRef, useState } from 'react';
import { scopeFromStamp, sealDataset } from './exportScope';
import type { DatasetStamp, ExportLiveContext, ExportScope } from './types';

export interface DatasetTicket {
  requestId: string;
  companyId: string | null;
  branchId: string | null;
  allBranches: boolean;
  isCurrent: () => boolean;
  /** Commit only after this request's rows are stored. Returns false if a newer request won. */
  commit: () => boolean;
}

/**
 * One stamp per committed fetch.
 * beginFetch() drops the previous stamp immediately, so a company or branch
 * switch cannot export the previous snapshot.
 */
export function useDatasetSeal(live: {
  companyId: string | null;
  branchId?: string | null;
  allBranches?: boolean;
}) {
  const seq = useRef(0);
  const currentId = useRef<string | null>(null);
  const [stamp, setStamp] = useState<DatasetStamp | null>(null);
  const allBranches = live.allBranches ?? (live.branchId == null || live.branchId === 'all');
  const branchId = allBranches ? null : String(live.branchId);

  const beginFetch = useCallback((): DatasetTicket => {
    const requestId = `r${++seq.current}`;
    currentId.current = requestId;
    setStamp(null);
    const companyId = live.companyId;
    return {
      requestId,
      companyId,
      branchId,
      allBranches,
      isCurrent: () => currentId.current === requestId,
      commit: () => {
        if (currentId.current !== requestId || !companyId) return false;
        setStamp(sealDataset({ companyId, branchId, allBranches, requestId }));
        return true;
      },
    };
  }, [live.companyId, branchId, allBranches]);

  const liveContext: ExportLiveContext = {
    companyId: live.companyId,
    branchId,
    allBranches,
    currentRequestId: currentId.current,
  };

  const scope: ExportScope | undefined = scopeFromStamp(stamp, liveContext);

  return { beginFetch, stamp, scope, currentRequestId: currentId.current };
}
