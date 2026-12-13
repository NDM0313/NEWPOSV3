-- Drops the policies added by 08 and recreates the captured sale_returns definitions.
-- Does not disable RLS. Refuses to drop sale_returns policies when the snapshot is empty.
\set ON_ERROR_STOP on
\if :{?ALLOW_RLS_ROLLBACK}
\else
\echo Refusing. Re-run with -v ALLOW_RLS_ROLLBACK=yes
DO $$ BEGIN RAISE EXCEPTION 'REFUSED: set -v ALLOW_RLS_ROLLBACK=yes'; END $$;
\endif
SELECT CASE WHEN :'ALLOW_RLS_ROLLBACK' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;
DO $$
DECLARE
  r record;
  v_roles text;
  v_sql text;
  v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n FROM erp_repair.erp_rls_policy_snapshot WHERE tablename = 'sale_returns';
  IF v_n = 0 THEN
    RAISE EXCEPTION 'STOP: no captured sale_returns policy; refusing to leave the table without its original policy';
  END IF;

  DROP POLICY IF EXISTS sale_returns_company_all ON public.sale_returns;
  DROP POLICY IF EXISTS sale_returns_select_auth_user ON public.sale_returns;

  FOR r IN
    SELECT * FROM erp_repair.erp_rls_policy_snapshot WHERE tablename = 'sale_returns'
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.sale_returns', r.policyname);
    SELECT string_agg(quote_ident(x::text), ', ') INTO v_roles FROM unnest(r.roles) AS x;
    v_sql := format(
      'CREATE POLICY %I ON public.sale_returns AS %s FOR %s TO %s',
      r.policyname,
      CASE WHEN r.permissive = 'RESTRICTIVE' THEN 'RESTRICTIVE' ELSE 'PERMISSIVE' END,
      r.cmd,
      COALESCE(NULLIF(v_roles, ''), 'PUBLIC')
    );
    IF r.qual IS NOT NULL THEN
      v_sql := v_sql || format(' USING (%s)', r.qual);
    END IF;
    IF r.with_check IS NOT NULL THEN
      v_sql := v_sql || format(' WITH CHECK (%s)', r.with_check);
    END IF;
    EXECUTE v_sql;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'sale_returns'
  ) THEN
    RAISE EXCEPTION 'STOP: sale_returns has no policy after rollback';
  END IF;
END $$;

DROP POLICY IF EXISTS sales_items_select_parent_company ON public.sales_items;
DROP POLICY IF EXISTS sales_items_select_parent_company_allow ON public.sales_items;
DROP POLICY IF EXISTS purchase_items_select_parent_company ON public.purchase_items;
DROP POLICY IF EXISTS purchase_items_select_parent_company_allow ON public.purchase_items;
DROP POLICY IF EXISTS sale_return_items_select_parent_company ON public.sale_return_items;
DROP POLICY IF EXISTS sale_return_items_select_parent_company_allow ON public.sale_return_items;
DROP POLICY IF EXISTS product_variations_select_parent_company ON public.product_variations;
DROP POLICY IF EXISTS product_variations_select_parent_company_allow ON public.product_variations;
DROP POLICY IF EXISTS erp_attachment_buckets_company_restrict ON storage.objects;
DROP FUNCTION IF EXISTS public._erp_rls_company_ok(uuid);
COMMIT;
