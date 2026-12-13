-- Checks the prepared policies. Rolls back nothing of its own; it only reads pg_policies.
-- Insert/update/delete of sale_returns must stay company-scoped (FOR ALL or each command).
-- Child tables must use get_user_company_id(), the same session company as sales.
-- payment-attachments/journal-entries/{companyId}/... must stay visible for that company.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
DO $$
DECLARE
  v_bad int;
  v_expr text;
  v_cmds text;
BEGIN
  SELECT COUNT(*) INTO v_bad
  FROM pg_policy pol
  JOIN pg_class c ON c.oid = pol.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relname = 'sale_returns'
    AND COALESCE(pg_get_expr(pol.polqual, pol.polrelid), '') LIKE '%users.id%'
    AND COALESCE(pg_get_expr(pol.polqual, pol.polrelid), '') NOT LIKE '%auth_user_id%';
  IF v_bad <> 0 THEN
    RAISE EXCEPTION 'sale_returns still compares users.id to auth.uid()';
  END IF;

  SELECT string_agg(DISTINCT p.cmd, ',') INTO v_cmds
  FROM pg_policies p
  WHERE p.schemaname = 'public' AND p.tablename = 'sale_returns'
    AND (
      COALESCE(p.qual, '') LIKE '%get_user_company_id%'
      OR COALESCE(p.with_check, '') LIKE '%get_user_company_id%'
    );
  IF v_cmds IS NULL OR (v_cmds NOT LIKE '%ALL%' AND (
       v_cmds NOT LIKE '%INSERT%' OR v_cmds NOT LIKE '%UPDATE%' OR v_cmds NOT LIKE '%DELETE%'
     )) THEN
    RAISE EXCEPTION 'sale_returns insert/update/delete are not company-scoped (cmds=%)', v_cmds;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'sales_items'
      AND policyname = 'sales_items_select_parent_company'
      AND qual LIKE '%get_user_company_id%'
  ) THEN
    RAISE EXCEPTION 'sales_items policy does not use get_user_company_id()';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename IN ('sales_items', 'purchase_items', 'sale_return_items', 'product_variations')
      AND policyname LIKE '%parent_company%'
      AND qual NOT LIKE '%get_user_company_id%'
  ) THEN
    RAISE EXCEPTION 'a child policy does not use the sales company function';
  END IF;

  SELECT pg_get_expr(pol.polqual, pol.polrelid) INTO v_expr
  FROM pg_policy pol
  JOIN pg_class c ON c.oid = pol.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'storage' AND c.relname = 'objects'
    AND pol.polname = 'erp_attachment_buckets_company_restrict';
  IF v_expr IS NULL
     OR v_expr NOT LIKE '%journal-entries%'
     OR v_expr NOT LIKE '%get_user_company_id%' THEN
    RAISE EXCEPTION 'journal-entry attachment path is not company-scoped';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM erp_repair.erp_rls_policy_snapshot WHERE tablename = 'sale_returns'
  ) THEN
    RAISE EXCEPTION 'original sale_returns policy was not captured';
  END IF;
END $$;
ROLLBACK;
