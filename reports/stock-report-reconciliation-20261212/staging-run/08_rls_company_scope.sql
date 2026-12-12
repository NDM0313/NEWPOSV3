-- Prepared RLS. Not applied to production.
-- Replaces sale_returns policies that compare users.id to auth.uid().
-- Adds parent-company checks for item tables. Does not drop a policy that already
-- names company_id. Does not disable RLS and does not add a USING (true) policy.
\set ON_ERROR_STOP on
\if :{?ALLOW_RLS_PREPARE}
\else
\echo Refusing. Re-run with -v ALLOW_RLS_PREPARE=yes
\quit 2
\endif
SELECT CASE WHEN :'ALLOW_RLS_PREPARE' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;

CREATE OR REPLACE FUNCTION public._erp_rls_company_ok(p_company uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.auth_user_id = auth.uid()
      AND u.company_id = p_company
  );
$$;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT pol.polname AS name
    FROM pg_policy pol
    JOIN pg_class c ON c.oid = pol.polrelid
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relname = 'sale_returns'
      AND pg_get_expr(pol.polqual, pol.polrelid) LIKE '%users.id%'
      AND pg_get_expr(pol.polqual, pol.polrelid) LIKE '%auth.uid()%'
      AND pg_get_expr(pol.polqual, pol.polrelid) NOT LIKE '%auth_user_id%'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.sale_returns', r.name);
  END LOOP;
END $$;

ALTER TABLE public.sale_returns ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sale_returns_select_auth_user ON public.sale_returns;
CREATE POLICY sale_returns_select_auth_user
  ON public.sale_returns
  FOR SELECT
  TO authenticated
  USING (public._erp_rls_company_ok(company_id));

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
        AND public._erp_rls_company_ok(s.company_id)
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
        AND public._erp_rls_company_ok(s.company_id)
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
        AND public._erp_rls_company_ok(p.company_id)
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
        AND public._erp_rls_company_ok(r.company_id)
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
        AND public._erp_rls_company_ok(p.company_id)
    )
  );

DROP POLICY IF EXISTS purchase_items_select_parent_company_allow ON public.purchase_items;
CREATE POLICY purchase_items_select_parent_company_allow
  ON public.purchase_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.purchases p WHERE p.id = purchase_items.purchase_id AND public._erp_rls_company_ok(p.company_id)));
DROP POLICY IF EXISTS sale_return_items_select_parent_company_allow ON public.sale_return_items;
CREATE POLICY sale_return_items_select_parent_company_allow
  ON public.sale_return_items FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.sale_returns r WHERE r.id = sale_return_items.sale_return_id AND public._erp_rls_company_ok(r.company_id)));
DROP POLICY IF EXISTS product_variations_select_parent_company_allow ON public.product_variations;
CREATE POLICY product_variations_select_parent_company_allow
  ON public.product_variations FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.products p WHERE p.id = product_variations.product_id AND public._erp_rls_company_ok(p.company_id)));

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
  );

COMMIT;
