#!/usr/bin/env bash
# Proves a restored database is more than a successful pg_dump.
set -euo pipefail
TARGET="${1:-}"
case "$TARGET" in
  *_rehearsal) ;;
  *) echo "REFUSED: verify only a *_rehearsal database" >&2; exit 2 ;;
esac
sudo -u postgres psql -d "$TARGET" -v ON_ERROR_STOP=1 <<'SQL'
SELECT nspname FROM pg_namespace WHERE nspname = 'public';
SELECT count(*) AS tables FROM information_schema.tables WHERE table_schema = 'public';
SELECT count(*) AS functions FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public';
DO $$
BEGIN
  IF to_regclass('public.journal_entry_lines') IS NOT NULL THEN
    IF (
      SELECT COALESCE(SUM(debit), 0) - COALESCE(SUM(credit), 0)
      FROM public.journal_entry_lines
    ) <> 0 THEN
      RAISE EXCEPTION 'TRIAL_BALANCE_UNBALANCED';
    END IF;
  END IF;
  IF to_regclass('public.companies') IS NOT NULL AND to_regclass('public.stock_movements') IS NOT NULL THEN
    PERFORM 1 FROM public.stock_movements sm
    WHERE NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = sm.company_id);
    IF FOUND THEN
      RAISE EXCEPTION 'STOCK_MOVEMENT_WITHOUT_COMPANY';
    END IF;
  END IF;
END $$;
SQL
echo "RESTORE_CHECKS_PASSED for $TARGET"
