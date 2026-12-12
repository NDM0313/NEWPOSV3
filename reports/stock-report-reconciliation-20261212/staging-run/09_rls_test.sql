-- Read-only check that the prepared policies name auth_user_id and a parent company.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $$
DECLARE
  v_bad int;
BEGIN
  SELECT COUNT(*) INTO v_bad
  FROM pg_policy pol
  JOIN pg_class c ON c.oid = pol.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'sale_returns'
    AND pg_get_expr(pol.polqual, pol.polrelid) LIKE '%users.id%'
    AND pg_get_expr(pol.polqual, pol.polrelid) NOT LIKE '%auth_user_id%';
  IF v_bad <> 0 THEN
    RAISE EXCEPTION 'sale_returns still compares users.id to auth.uid()';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'sales_items'
      AND policyname = 'sales_items_select_parent_company'
  ) THEN
    RAISE EXCEPTION 'sales_items parent policy missing';
  END IF;
END $$;
ROLLBACK;
