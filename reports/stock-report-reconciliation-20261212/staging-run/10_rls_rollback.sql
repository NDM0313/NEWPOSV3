-- Removes only the policies and helper added by 08_rls_company_scope.sql.
-- Does not disable RLS. A dropped wide policy is not recreated here; restore
-- that from the checkpoint if this migration was applied.
\set ON_ERROR_STOP on
\if :{?ALLOW_RLS_ROLLBACK}
\else
\echo Refusing. Re-run with -v ALLOW_RLS_ROLLBACK=yes
\quit 2
\endif
SELECT CASE WHEN :'ALLOW_RLS_ROLLBACK' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;
DROP POLICY IF EXISTS sale_returns_select_auth_user ON public.sale_returns;
DROP POLICY IF EXISTS sales_items_select_parent_company ON public.sales_items;
DROP POLICY IF EXISTS sales_items_select_parent_company_allow ON public.sales_items;
DROP POLICY IF EXISTS purchase_items_select_parent_company ON public.purchase_items;
DROP POLICY IF EXISTS purchase_items_select_parent_company_allow ON public.purchase_items;
DROP POLICY IF EXISTS sale_return_items_select_parent_company_allow ON public.sale_return_items;
DROP POLICY IF EXISTS product_variations_select_parent_company_allow ON public.product_variations;
DROP POLICY IF EXISTS sale_return_items_select_parent_company ON public.sale_return_items;
DROP POLICY IF EXISTS product_variations_select_parent_company ON public.product_variations;
DROP POLICY IF EXISTS erp_attachment_buckets_company_restrict ON storage.objects;
DROP FUNCTION IF EXISTS public._erp_rls_company_ok(uuid);
COMMIT;
