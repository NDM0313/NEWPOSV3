-- Local staging only. Exercises _stock_report_assert_access with a stand-in auth.uid().
-- The stand-in functions exist only inside this transaction and are rolled back.
-- Refuses every database except stock_report_staging.

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF current_database() <> 'stock_report_staging' THEN
    RAISE EXCEPTION 'STOCK_REPORT_JWT_FIXTURE_REFUSED database=%', current_database();
  END IF;
END $$;

-- Postgres with no auth.uid stays allowed. API roles do not take this path.
SELECT public._stock_report_assert_access(
  '11111111-1111-1111-1111-111111111111'::uuid,
  NULL
);

CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT NULL::uuid $$;

SELECT set_config('request.jwt.claim.sub', '44444444-4444-4444-4444-444444444444', true);

DO $$
BEGIN
  PERFORM public._stock_report_assert_access('11111111-1111-1111-1111-111111111111'::uuid, NULL);
  RAISE EXCEPTION 'missing uid was allowed';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE '%STOCK_REPORT_AUTH_COMPANY_REQUIRED%' THEN
    RAISE;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT '44444444-4444-4444-4444-444444444444'::uuid $$;

CREATE OR REPLACE FUNCTION public.get_user_company_id() RETURNS uuid
LANGUAGE sql STABLE AS $$ SELECT '11111111-1111-1111-1111-111111111111'::uuid $$;

CREATE OR REPLACE FUNCTION public.get_user_role() RETURNS text
LANGUAGE sql STABLE AS $$ SELECT 'cashier' $$;

DO $$
BEGIN
  PERFORM public._stock_report_assert_access('22222222-2222-2222-2222-222222222222'::uuid, NULL);
  RAISE EXCEPTION 'other company was allowed';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE '%STOCK_REPORT_COMPANY_FORBIDDEN%' THEN
    RAISE;
  END IF;
END $$;

DO $$
BEGIN
  PERFORM public._stock_report_assert_access('11111111-1111-1111-1111-111111111111'::uuid, NULL);
  RAISE EXCEPTION 'cashier company-wide read was allowed';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE '%STOCK_REPORT_BRANCH_REQUIRED%' THEN
    RAISE;
  END IF;
END $$;

DO $$
BEGIN
  PERFORM public._stock_report_assert_access(
    '11111111-1111-1111-1111-111111111111'::uuid,
    '33333333-3333-3333-3333-333333333331'::uuid
  );
  RAISE EXCEPTION 'branch without has_branch_access was allowed';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE '%STOCK_REPORT_BRANCH_FORBIDDEN%' THEN
    RAISE;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.has_branch_access(p_branch_id uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT p_branch_id = '33333333-3333-3333-3333-333333333331'::uuid
$$;

SELECT public._stock_report_assert_access(
  '11111111-1111-1111-1111-111111111111'::uuid,
  '33333333-3333-3333-3333-333333333331'::uuid
);

DO $$
BEGIN
  PERFORM public._stock_report_assert_access(
    '11111111-1111-1111-1111-111111111111'::uuid,
    '33333333-3333-3333-3333-333333333332'::uuid
  );
  RAISE EXCEPTION 'unassigned branch was allowed';
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM NOT LIKE '%STOCK_REPORT_BRANCH_FORBIDDEN%' THEN
    RAISE;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.get_user_role() RETURNS text
LANGUAGE sql STABLE AS $$ SELECT 'admin' $$;

SELECT public._stock_report_assert_access(
  '11111111-1111-1111-1111-111111111111'::uuid,
  NULL
);

ROLLBACK;
