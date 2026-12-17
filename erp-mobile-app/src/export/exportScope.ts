import { ExportScopeError, type ExportScope } from './types';

/**
 * Fail closed when the caller declares a scope.
 * Omitting scope keeps older screens working; they still export only the rows
 * already loaded under RLS for the signed-in session.
 */
export function assertExportScope(scope: ExportScope | undefined): void {
  if (!scope) return;
  const active = String(scope.activeCompanyId || '').trim();
  const dataset = String(scope.datasetCompanyId || '').trim();
  if (!active || active !== dataset) {
    throw new ExportScopeError('company');
  }
  if (scope.branchRestricted) {
    const activeBranch = String(scope.activeBranchId || '').trim();
    const datasetBranch = String(scope.datasetBranchId || '').trim();
    if (!activeBranch || activeBranch !== datasetBranch) {
      throw new ExportScopeError('branch');
    }
  }
}
