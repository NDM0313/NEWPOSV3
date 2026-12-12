-- Prepared RLS. Not applied to production.
-- Replaces sale_returns policies that compare users.id to auth.uid().
-- Adds parent-company checks for item tables. Does not drop a policy that already
-- names company_id. Does not disable RLS and does not add a USING (true) policy.
\set ON_ERROR_STOP on
\if :{?ALLOW_RLS_PREPARE}
\else
\echo Refusing. Re-run with -v ALLOW_RLS_PREPARE=yes
DO $$ BEGIN RAISE EXCEPTION 'REFUSED: set -v ALLOW_RLS_PREPARE=yes'; END $$;
\endif
SELECT CASE WHEN :'ALLOW_RLS_PREPARE' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;

-- Same company the sales policy uses, including a platform operator's active session.
CREATE OR REPLACE FUNCTION public._erp_rls_company_ok(p_company uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT p_company IS NOT DISTINCT FROM public.get_user_company_id();
$$;

CREATE SCHEMA IF NOT EXISTS erp_repair;
REVOKE ALL ON SCHEMA erp_repair FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA erp_repair FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON SCHEMA erp_repair FROM authenticated';
  END IF;
END $$;
CREATE TABLE IF NOT EXISTS erp_repair.erp_rls_policy_snapshot (
  schemaname text NOT NULL,
  tablename text NOT NULL,
  policyname text NOT NULL,
  permissive text,
  roles name[],
  cmd text,
  qual text,
  with_check text,
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (schemaname, tablename, policyname)
);
REVOKE ALL ON TABLE erp_repair.erp_rls_policy_snapshot FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE erp_repair.erp_rls_policy_snapshot FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE erp_repair.erp_rls_policy_snapshot FROM authenticated';
  END IF;
END $$;
DELETE FROM erp_repair.erp_rls_policy_snapshot
WHERE schemaname = 'public' AND tablename = 'sale_returns';
INSERT INTO erp_repair.erp_rls_policy_snapshot (schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check)
SELECT schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'sale_returns';

DO $$
DECLARE
  r record;
  v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n FROM erp_repair.erp_rls_policy_snapshot WHERE tablename = 'sale_returns';
  IF v_n = 0 THEN
    RAISE EXCEPTION 'STOP: sale_returns has no policy to snapshot; refusing to replace an empty policy set';
  END IF;
  FOR r IN
    SELECT policyname AS name
    FROM erp_repair.erp_rls_policy_snapshot
    WHERE tablename = 'sale_returns'
      AND (COALESCE(qual, '') || COALESCE(with_check, '')) LIKE '%users.id%'
      AND (COALESCE(qual, '') || COALESCE(with_check, '')) LIKE '%auth.uid()%'
      AND (COALESCE(qual, '') || COALESCE(with_check, '')) NOT LIKE '%auth_user_id%'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.sale_returns', r.name);
  END LOOP;
END $$;

ALTER TABLE public.sale_returns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sale_returns_select_auth_user ON public.sale_returns;
DROP POLICY IF EXISTS sale_returns_company_all ON public.sale_returns;
CREATE POLICY sale_returns_company_all
  ON public.sale_returns
  FOR ALL
  TO authenticated
  USING (company_id = public.get_user_company_id())
  WITH CHECK (company_id = public.get_user_company_id());

ALTER TABLE public.sales_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sales_items_select_parent_company ON public.sales_items;
CREATE POLICY sales_items_select_parent_company
  ON public.sales_items
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sales s
      WHERE s.id = sales_items.sale_id
        AND s.company_id = public.get_user_company_id()
    )
  );
DROP POLICY IF EXISTS sales_items_select_parent_company_allow ON public.sales_items;
CREATE POLICY sales_items_select_parent_company_allow
  ON public.sales_items
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sales s
      WHERE s.id = sales_items.sale_id
        AND s.company_id = public.get_user_company_id()
    )
  );

ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS purchase_items_select_parent_company ON public.purchase_items;
CREATE POLICY purchase_items_select_parent_company
  ON public.purchase_items
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.purchases p
      WHERE p.id = purchase_items.purchase_id
        AND p.company_id = public.get_user_company_id()
    )
  );

ALTER TABLE public.sale_return_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sale_return_items_select_parent_company ON public.sale_return_items;
CREATE POLICY sale_return_items_select_parent_company
  ON public.sale_return_items
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.sale_returns r
      WHERE r.id = sale_return_items.sale_return_id
        AND r.company_id = public.get_user_company_id()
    )
  );

ALTER TABLE public.product_variations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS product_variations_select_parent_company ON public.product_variations;
CREATE POLICY product_variations_select_parent_company
  ON public.product_variations
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.products p
      WHERE p.id = product_variations.product_id
        AND p.company_id = public.get_user_company_id()
    )
  );

DROP POLICY IF EXISTS purchase_items_select_parent_company_allow ON public.purchase_items;
CREATE POLICY purchase_items_select_parent_company_allow
  ON public.purchase_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.purchases p WHERE p.id = purchase_items.purchase_id AND p.company_id = public.get_user_company_id()));
DROP POLICY IF EXISTS sale_return_items_select_parent_company_allow ON public.sale_return_items;
CREATE POLICY sale_return_items_select_parent_company_allow
  ON public.sale_return_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sale_returns r WHERE r.id = sale_return_items.sale_return_id AND r.company_id = public.get_user_company_id()));
DROP POLICY IF EXISTS product_variations_select_parent_company_allow ON public.product_variations;
CREATE POLICY product_variations_select_parent_company_allow
  ON public.product_variations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_variations.product_id AND p.company_id = public.get_user_company_id()));

-- Attachment paths are {companyId}/... . This restrictive policy leaves other
-- buckets alone and does not drop existing policies.
DROP POLICY IF EXISTS erp_attachment_buckets_company_restrict ON storage.objects;
CREATE POLICY erp_attachment_buckets_company_restrict
  ON storage.objects
  AS RESTRICTIVE
  FOR SELECT
  TO authenticated
  USING (
    bucket_id NOT IN ('sale-attachments', 'purchase-attachments', 'payment-attachments', 'rental-attachments')
    OR (storage.foldername(name))[1] = public.get_user_company_id()::text
    OR (
      bucket_id = 'payment-attachments'
      AND (storage.foldername(name))[1] = 'journal-entries'
      AND (storage.foldername(name))[2] = public.get_user_company_id()::text
    )
  );

COMMIT;
