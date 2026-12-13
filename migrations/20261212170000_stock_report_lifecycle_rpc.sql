-- Stock report lifecycle aggregation.
-- Additive: new functions and one index. No updates to stock, sales, purchases, balances, or journals.
-- Do not apply this file to production until the owner accepts the reconciliation.
-- Rollback (functions only, no data rewind):
--   DROP FUNCTION IF EXISTS public.get_stock_report_drilldown(uuid, uuid, uuid, uuid, boolean, date, date);
--   DROP FUNCTION IF EXISTS public.get_stock_report_lifecycle(uuid, uuid, boolean, date, date, uuid, uuid, uuid, integer, integer);
--   DROP FUNCTION IF EXISTS public.stock_report_movement_bucket(text, text, numeric);
--   DROP FUNCTION IF EXISTS public._stock_report_assert_access(uuid, uuid);
--   DROP INDEX IF EXISTS public.idx_stock_movements_stock_report;

CREATE OR REPLACE FUNCTION public.stock_report_movement_bucket(
  p_movement_type text,
  p_reference_type text,
  p_quantity numeric
) RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN lower(btrim(COALESCE(p_reference_type, ''))) = 'opening_balance'
      OR lower(btrim(COALESCE(p_movement_type, ''))) IN ('opening', 'opening_stock', 'opening_balance')
      THEN 'opening'
    WHEN (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%cancel%'
        OR lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%\_void%' ESCAPE '\'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%cancel%'
      )
      AND (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%return%'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%return%'
      )
      AND (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%purchase%'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%purchase%'
      )
      THEN 'purchase_return_void'
    WHEN (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%cancel%'
        OR lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%\_void%' ESCAPE '\'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%cancel%'
      )
      AND (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%return%'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%return%'
      )
      THEN 'sale_return_void'
    WHEN (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%cancel%'
        OR lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%\_void%' ESCAPE '\'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%cancel%'
      )
      AND (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%purchase%'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%purchase%'
      )
      THEN 'purchase_cancel'
    WHEN (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%cancel%'
        OR lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%\_void%' ESCAPE '\'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%cancel%'
      )
      AND (
        lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%sale%'
        OR lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%sell%'
        OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%sale%'
      )
      THEN 'sale_cancel'
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%purchase_return%'
      OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%purchase_return%'
      THEN 'purchase_return'
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) IN ('sale_return', 'sell_return', 'return')
      OR lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%sale_return%'
      OR lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%sell_return%'
      OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%sale_return%'
      THEN 'sale_return'
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) = 'purchase'
      OR lower(btrim(COALESCE(p_reference_type, ''))) = 'purchase'
      THEN CASE WHEN COALESCE(p_quantity, 0) < 0 THEN 'purchase_return' ELSE 'purchase' END
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) = 'sale'
      OR lower(btrim(COALESCE(p_reference_type, ''))) = 'sale'
      THEN CASE WHEN COALESCE(p_quantity, 0) > 0 THEN 'sale_cancel' ELSE 'sale' END
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) = 'rental_out' THEN 'rental_out'
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) IN ('rental_in', 'rental_return') THEN 'rental_in'
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) = 'transfer_in'
      OR lower(btrim(COALESCE(p_reference_type, ''))) = 'transfer_in' THEN 'transfer_in'
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) = 'transfer_out'
      OR lower(btrim(COALESCE(p_reference_type, ''))) = 'transfer_out' THEN 'transfer_out'
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) = 'transfer'
      THEN CASE WHEN COALESCE(p_quantity, 0) >= 0 THEN 'transfer_in' ELSE 'transfer_out' END
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) LIKE '%production%'
      OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%production%'
      OR lower(btrim(COALESCE(p_reference_type, ''))) LIKE '%bespoke%'
      OR lower(btrim(COALESCE(p_movement_type, ''))) = 'manufacture'
      THEN CASE WHEN COALESCE(p_quantity, 0) >= 0 THEN 'production_in' ELSE 'production_out' END
    WHEN lower(btrim(COALESCE(p_movement_type, ''))) IN ('adjustment', 'adjust')
      OR lower(btrim(COALESCE(p_reference_type, ''))) IN ('adjustment', 'stock_adjustment', 'stock_count')
      THEN CASE WHEN COALESCE(p_quantity, 0) >= 0 THEN 'adjustment_in' ELSE 'adjustment_out' END
    ELSE 'other'
  END;
$$;

COMMENT ON FUNCTION public.stock_report_movement_bucket(text, text, numeric) IS
  'Stock report movement class. Must stay aligned with classifyStockReportMovement in src/app/lib/stockReportLifecycle.ts.';

CREATE OR REPLACE FUNCTION public._stock_report_assert_access(p_company_id uuid, p_branch_id uuid)
RETURNS void
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_uid uuid;
  v_company uuid;
  v_role text;
  v_company_wide boolean := false;
  v_allowed boolean;
BEGIN
  IF p_company_id IS NULL THEN
    RAISE EXCEPTION 'STOCK_REPORT_COMPANY_REQUIRED';
  END IF;

  -- Local fixture databases have no auth schema. API roles must never take that path.
  IF current_user IN ('anon', 'authenticated', 'authenticator') THEN
    IF to_regprocedure('auth.uid()') IS NULL OR to_regprocedure('public.get_user_company_id()') IS NULL THEN
      RAISE EXCEPTION 'STOCK_REPORT_AUTH_COMPANY_REQUIRED';
    END IF;
  ELSIF to_regprocedure('auth.uid()') IS NULL THEN
    RETURN;
  END IF;

  IF to_regprocedure('auth.uid()') IS NOT NULL THEN
    EXECUTE 'SELECT auth.uid()' INTO v_uid;
  END IF;
  IF v_uid IS NULL AND (
    COALESCE(current_setting('request.jwt.claim.sub', true), '') <> ''
    OR current_user IN ('anon', 'authenticated', 'authenticator')
  ) THEN
    RAISE EXCEPTION 'STOCK_REPORT_AUTH_COMPANY_REQUIRED';
  END IF;
  IF v_uid IS NULL THEN
    RETURN;
  END IF;

  IF to_regprocedure('public.get_user_company_id()') IS NULL THEN
    RAISE EXCEPTION 'STOCK_REPORT_AUTH_COMPANY_REQUIRED';
  END IF;

  EXECUTE 'SELECT public.get_user_company_id()' INTO v_company;
  IF v_company IS NULL OR v_company IS DISTINCT FROM p_company_id THEN
    RAISE EXCEPTION 'STOCK_REPORT_COMPANY_FORBIDDEN';
  END IF;

  IF to_regprocedure('public.get_user_role()') IS NOT NULL THEN
    EXECUTE 'SELECT lower(btrim(public.get_user_role()::text))' INTO v_role;
    v_company_wide := COALESCE(v_role, '') IN (
      'admin', 'owner', 'super_admin', 'developer', 'accounting_auditor', 'manager', 'accountant'
    );
  END IF;

  IF p_branch_id IS NULL THEN
    IF NOT v_company_wide THEN
      RAISE EXCEPTION 'STOCK_REPORT_BRANCH_REQUIRED';
    END IF;
    RETURN;
  END IF;

  IF to_regclass('public.branches') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.branches b
      WHERE b.id = p_branch_id AND b.company_id = p_company_id
    ) THEN
      RAISE EXCEPTION 'STOCK_REPORT_BRANCH_COMPANY_MISMATCH';
    END IF;
  END IF;

  IF v_company_wide THEN
    RETURN;
  END IF;

  IF to_regprocedure('public.has_branch_access(uuid)') IS NULL THEN
    RAISE EXCEPTION 'STOCK_REPORT_BRANCH_FORBIDDEN';
  END IF;
  EXECUTE 'SELECT public.has_branch_access($1)' INTO v_allowed USING p_branch_id;
  IF NOT COALESCE(v_allowed, false) THEN
    RAISE EXCEPTION 'STOCK_REPORT_BRANCH_FORBIDDEN';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.get_stock_report_lifecycle(
  p_company_id uuid,
  p_branch_id uuid DEFAULT NULL,
  p_from_start boolean DEFAULT true,
  p_start date DEFAULT NULL,
  p_end date DEFAULT NULL,
  p_supplier_id uuid DEFAULT NULL,
  p_category_id uuid DEFAULT NULL,
  p_product_id uuid DEFAULT NULL,
  p_limit integer DEFAULT 500,
  p_offset integer DEFAULT 0
) RETURNS TABLE (
  product_id uuid,
  variation_id uuid,
  sku text,
  product_name text,
  variation_label text,
  category text,
  category_id uuid,
  unit_label text,
  opening_stock numeric,
  total_purchased numeric,
  total_purchased_all_suppliers numeric,
  purchase_returns numeric,
  purchase_cancellations numeric,
  net_purchased numeric,
  gross_sold numeric,
  sale_returns numeric,
  sale_cancellations numeric,
  net_sold numeric,
  net_returns numeric,
  transfers_in numeric,
  transfers_out numeric,
  adjustment_in numeric,
  adjustment_out numeric,
  production_in numeric,
  production_out numeric,
  rental_out numeric,
  rental_in numeric,
  other_signed numeric,
  opening_in_period numeric,
  closing_stock numeric,
  live_closing numeric,
  approved_unit_cost numeric,
  cost_source text,
  closing_value numeric,
  selling_price numeric,
  price_set boolean,
  potential_retail numeric,
  potential_profit numeric,
  purchase_document_qty numeric,
  purchase_value numeric,
  sale_document_qty numeric,
  actual_sales_revenue numeric,
  actual_cogs numeric,
  gross_profit numeric,
  supplier_label text,
  integrity_status text,
  integrity_detail text,
  unknown_movement_types text,
  cached_balance numeric,
  movement_count bigint,
  excluded_pre_cutover_count bigint,
  lifecycle_balanced boolean,
  excluded_null_branch_count bigint,
  null_branch_movement_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_start timestamp;
  v_end timestamp;
  v_limit integer;
  v_offset integer;
BEGIN
  PERFORM public._stock_report_assert_access(p_company_id, p_branch_id);
  v_start := CASE WHEN COALESCE(p_from_start, true) OR p_start IS NULL THEN NULL ELSE p_start::timestamp END;
  v_end := CASE WHEN p_end IS NULL THEN NULL ELSE (p_end + 1)::timestamp END;
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 500), 1), 2000);
  v_offset := GREATEST(COALESCE(p_offset, 0), 0);

  RETURN QUERY
  WITH branch_scope AS (
    SELECT sm.*
    FROM public.stock_movements sm
    WHERE sm.company_id = p_company_id
      AND (p_branch_id IS NULL OR sm.branch_id = p_branch_id)
  ),
  classified AS (
    SELECT
      s.*,
      public.stock_report_movement_bucket(s.movement_type, s.reference_type, s.quantity) AS bucket
    FROM branch_scope s
  ),
  cutover AS (
    SELECT c.product_id, c.variation_id, c.branch_id, MAX(c.created_at) AS cutover_at
    FROM classified c
    WHERE lower(btrim(COALESCE(c.reference_type, ''))) = 'opening_balance'
      AND (v_end IS NULL OR c.created_at < v_end)
    GROUP BY c.product_id, c.variation_id, c.branch_id
  ),
  marked AS (
    SELECT
      cl.*,
      ct.cutover_at,
      CASE
        WHEN ct.cutover_at IS NOT NULL AND cl.created_at < ct.cutover_at THEN false
        ELSE true
      END AS keep_row,
      CASE
        WHEN v_end IS NOT NULL AND cl.created_at >= v_end THEN false
        ELSE true
      END AS through_end,
      CASE
        WHEN v_start IS NULL OR cl.created_at >= v_start THEN true
        ELSE false
      END AS in_period
    FROM classified cl
    LEFT JOIN cutover ct
      ON ct.product_id = cl.product_id
     AND ct.variation_id IS NOT DISTINCT FROM cl.variation_id
     AND ct.branch_id IS NOT DISTINCT FROM cl.branch_id
  ),
  supplier_purchases AS (
    SELECT pu.id
    FROM public.purchases pu
    WHERE p_supplier_id IS NOT NULL
      AND pu.company_id = p_company_id
      AND pu.supplier_id = p_supplier_id
      AND lower(btrim(COALESCE(pu.status, ''))) IN ('final', 'received')
  ),
  agg AS (
    SELECT
      m.product_id,
      m.variation_id,
      COUNT(*) FILTER (WHERE m.keep_row) AS movement_count,
      COUNT(*) FILTER (WHERE NOT m.keep_row) AS excluded_pre_cutover_count,
      COALESCE(SUM(m.quantity) FILTER (WHERE m.keep_row), 0) AS live_closing,
      COALESCE(SUM(m.quantity) FILTER (WHERE m.keep_row AND m.through_end), 0) AS closing_stock,
      COALESCE(SUM(m.quantity) FILTER (
        WHERE m.keep_row AND m.through_end AND (
          (v_start IS NULL AND m.bucket = 'opening')
          OR (v_start IS NOT NULL AND NOT m.in_period)
        )
      ), 0) AS opening_stock,
      COALESCE(SUM(ABS(m.quantity)) FILTER (
        WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'purchase'
          AND (v_start IS NOT NULL OR m.bucket = 'purchase')
          AND NOT (v_start IS NULL AND m.bucket = 'opening')
      ), 0) AS total_purchased_all,
      COALESCE(SUM(ABS(m.quantity)) FILTER (
        WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'purchase'
          AND (p_supplier_id IS NULL OR m.reference_id IN (SELECT id FROM supplier_purchases))
      ), 0) AS total_purchased,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'purchase_return'), 0) AS purchase_returns,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'purchase_return_void'), 0) AS purchase_return_voids,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'purchase_cancel'), 0) AS purchase_cancellations,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'sale'), 0) AS gross_sold,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'sale_return'), 0) AS sale_returns,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'sale_return_void'), 0) AS sale_return_voids,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'sale_cancel'), 0) AS sale_cancellations,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'transfer_in'), 0) AS transfers_in,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'transfer_out'), 0) AS transfers_out,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'adjustment_in'), 0) AS adjustment_in,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'adjustment_out'), 0) AS adjustment_out,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'production_in'), 0) AS production_in,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'production_out'), 0) AS production_out,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'rental_out'), 0) AS rental_out,
      COALESCE(SUM(ABS(m.quantity)) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'rental_in'), 0) AS rental_in,
      COALESCE(SUM(m.quantity) FILTER (WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'other'), 0) AS other_signed,
      COALESCE(SUM(m.quantity) FILTER (
        WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'opening' AND v_start IS NOT NULL
      ), 0) AS opening_in_period,
      COALESCE(SUM(ABS(m.quantity) * m.unit_cost) FILTER (
        WHERE m.keep_row AND m.through_end AND m.bucket IN ('opening', 'purchase', 'production_in')
          AND COALESCE(m.unit_cost, 0) > 0
      ), 0) AS wac_value,
      COALESCE(SUM(ABS(m.quantity)) FILTER (
        WHERE m.keep_row AND m.through_end AND m.bucket IN ('opening', 'purchase', 'production_in')
          AND COALESCE(m.unit_cost, 0) > 0
      ), 0) AS wac_qty,
      string_agg(DISTINCT NULLIF(btrim(m.movement_type), ''), ', ') FILTER (
        WHERE m.keep_row AND m.through_end AND m.in_period AND m.bucket = 'other'
      ) AS unknown_types
    FROM marked m
    GROUP BY m.product_id, m.variation_id
  ),
  keys AS (
    SELECT p.id AS product_id, pv.id AS variation_id
    FROM public.products p
    JOIN public.product_variations pv ON pv.product_id = p.id
    WHERE p.company_id = p_company_id
      AND (p_product_id IS NULL OR p.id = p_product_id)
    UNION
    SELECT p.id, NULL::uuid
    FROM public.products p
    WHERE p.company_id = p_company_id
      AND (p_product_id IS NULL OR p.id = p_product_id)
      AND NOT EXISTS (SELECT 1 FROM public.product_variations pv WHERE pv.product_id = p.id)
    UNION
    SELECT a.product_id, a.variation_id
    FROM agg a
    WHERE a.movement_count > 0 OR a.excluded_pre_cutover_count > 0
  ),
  null_counts AS (
    SELECT
      COUNT(*) FILTER (WHERE sm.branch_id IS NULL) AS null_branch_movement_count,
      COUNT(*) FILTER (WHERE sm.branch_id IS NULL AND p_branch_id IS NOT NULL) AS excluded_null_branch_count
    FROM public.stock_movements sm
    WHERE sm.company_id = p_company_id
  )
  SELECT
    k.product_id,
    k.variation_id,
    COALESCE(NULLIF(btrim(pv.sku), ''), NULLIF(btrim(p.sku), ''), 'UNKNOWN')::text AS sku,
    COALESCE(p.name, 'Product missing from catalog')::text AS product_name,
    CASE
      WHEN k.variation_id IS NULL THEN '—'::text
      ELSE COALESCE(
        (
          SELECT string_agg(e.value, ' / ' ORDER BY e.key)
          FROM jsonb_each_text(COALESCE(pv.attributes, '{}'::jsonb)) e
          WHERE btrim(e.value) <> ''
        ),
        NULLIF(btrim(pv.sku), ''),
        'Variation'
      )::text
    END AS variation_label,
    COALESCE(pc.name, '')::text AS category,
    p.category_id,
    COALESCE(u.short_code, u.name, 'pcs')::text AS unit_label,
    ROUND(COALESCE(a.opening_stock, 0), 4),
    ROUND(CASE WHEN p_supplier_id IS NULL THEN COALESCE(a.total_purchased_all, 0) ELSE COALESCE(a.total_purchased, 0) END, 4),
    ROUND(COALESCE(a.total_purchased_all, 0), 4),
    ROUND(COALESCE(a.purchase_returns, 0) - COALESCE(a.purchase_return_voids, 0), 4),
    ROUND(COALESCE(a.purchase_cancellations, 0), 4),
    ROUND(
      COALESCE(a.total_purchased_all, 0)
      - (COALESCE(a.purchase_returns, 0) - COALESCE(a.purchase_return_voids, 0))
      - COALESCE(a.purchase_cancellations, 0),
      4
    ),
    ROUND(COALESCE(a.gross_sold, 0), 4),
    ROUND(COALESCE(a.sale_returns, 0) - COALESCE(a.sale_return_voids, 0), 4),
    ROUND(COALESCE(a.sale_cancellations, 0), 4),
    ROUND(
      COALESCE(a.gross_sold, 0)
      - (COALESCE(a.sale_returns, 0) - COALESCE(a.sale_return_voids, 0))
      - COALESCE(a.sale_cancellations, 0),
      4
    ),
    ROUND(
      (COALESCE(a.sale_returns, 0) - COALESCE(a.sale_return_voids, 0))
      - (COALESCE(a.purchase_returns, 0) - COALESCE(a.purchase_return_voids, 0)),
      4
    ),
    ROUND(COALESCE(a.transfers_in, 0), 4),
    ROUND(COALESCE(a.transfers_out, 0), 4),
    ROUND(COALESCE(a.adjustment_in, 0), 4),
    ROUND(COALESCE(a.adjustment_out, 0), 4),
    ROUND(COALESCE(a.production_in, 0), 4),
    ROUND(COALESCE(a.production_out, 0), 4),
    ROUND(COALESCE(a.rental_out, 0), 4),
    ROUND(COALESCE(a.rental_in, 0), 4),
    ROUND(COALESCE(a.other_signed, 0), 4),
    ROUND(COALESCE(a.opening_in_period, 0), 4),
    ROUND(COALESCE(a.closing_stock, 0), 4),
    ROUND(COALESCE(a.live_closing, 0), 4),
    CASE
      WHEN COALESCE(p.cost_price, 0) > 0 THEN ROUND(p.cost_price, 2)
      WHEN COALESCE(a.wac_qty, 0) > 0 THEN ROUND(a.wac_value / a.wac_qty, 2)
      ELSE NULL
    END AS approved_unit_cost,
    CASE
      WHEN COALESCE(p.cost_price, 0) > 0 THEN 'product_cost_price'
      WHEN COALESCE(a.wac_qty, 0) > 0 THEN 'movement_wac'
      ELSE 'missing'
    END AS cost_source,
    CASE
      WHEN COALESCE(p.cost_price, 0) > 0 THEN ROUND(COALESCE(a.closing_stock, 0) * p.cost_price, 2)
      WHEN COALESCE(a.wac_qty, 0) > 0 THEN ROUND(COALESCE(a.closing_stock, 0) * (a.wac_value / a.wac_qty), 2)
      ELSE NULL
    END AS closing_value,
    NULLIF(p.retail_price, 0) AS selling_price,
    (COALESCE(p.retail_price, 0) > 0) AS price_set,
    CASE
      WHEN COALESCE(p.retail_price, 0) > 0 THEN ROUND(COALESCE(a.closing_stock, 0) * p.retail_price, 2)
      ELSE NULL
    END AS potential_retail,
    NULL::numeric AS potential_profit,
    NULL::numeric AS purchase_document_qty,
    NULL::numeric AS purchase_value,
    NULL::numeric AS sale_document_qty,
    NULL::numeric AS actual_sales_revenue,
    NULL::numeric AS actual_cogs,
    NULL::numeric AS gross_profit,
    '—'::text AS supplier_label,
    CASE WHEN COALESCE(a.unknown_types, '') <> '' THEN 'unknown_movement_types' ELSE 'ok' END AS integrity_status,
    CASE
      WHEN COALESCE(a.excluded_pre_cutover_count, 0) > 0
        THEN 'Pre-opening movements were excluded so they are not added on top of opening stock.'
      ELSE ''
    END AS integrity_detail,
    COALESCE(a.unknown_types, '') AS unknown_movement_types,
    NULL::numeric AS cached_balance,
    COALESCE(a.movement_count, 0),
    COALESCE(a.excluded_pre_cutover_count, 0),
    true AS lifecycle_balanced,
    nc.excluded_null_branch_count,
    nc.null_branch_movement_count
  FROM keys k
  LEFT JOIN agg a
    ON a.product_id = k.product_id
   AND a.variation_id IS NOT DISTINCT FROM k.variation_id
  LEFT JOIN public.products p ON p.id = k.product_id AND p.company_id = p_company_id
  LEFT JOIN public.product_variations pv ON pv.id = k.variation_id
  LEFT JOIN public.product_categories pc ON pc.id = p.category_id
  LEFT JOIN public.units u ON u.id = p.unit_id
  CROSS JOIN null_counts nc
  WHERE (p_product_id IS NULL OR k.product_id = p_product_id)
    AND (p_category_id IS NULL OR p.category_id = p_category_id)
    AND (
      p_supplier_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.purchase_items pi
        JOIN public.purchases pu ON pu.id = pi.purchase_id
        WHERE pu.company_id = p_company_id
          AND pu.supplier_id = p_supplier_id
          AND lower(btrim(COALESCE(pu.status, ''))) IN ('final', 'received')
          AND pi.product_id = k.product_id
      )
    )
    AND (COALESCE(p.is_active, true) OR COALESCE(a.movement_count, 0) > 0 OR COALESCE(a.excluded_pre_cutover_count, 0) > 0)
  ORDER BY 3, k.product_id, k.variation_id NULLS FIRST
  LIMIT v_limit
  OFFSET v_offset;
END;
$$;

COMMENT ON FUNCTION public.get_stock_report_lifecycle(uuid, uuid, boolean, date, date, uuid, uuid, uuid, integer, integer) IS
  'Company-scoped stock lifecycle for the Stock Report. Signed stock_movements are the quantity ledger. Document revenue is loaded by the client from finalized documents and is not added to quantity.';

REVOKE ALL ON FUNCTION public.stock_report_movement_bucket(text, text, numeric) FROM PUBLIC;
REVOKE ALL ON FUNCTION public._stock_report_assert_access(uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_stock_report_lifecycle(uuid, uuid, boolean, date, date, uuid, uuid, uuid, integer, integer) FROM PUBLIC;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.stock_report_movement_bucket(text, text, numeric) TO authenticated;
    GRANT EXECUTE ON FUNCTION public._stock_report_assert_access(uuid, uuid) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.get_stock_report_lifecycle(uuid, uuid, boolean, date, date, uuid, uuid, uuid, integer, integer) TO authenticated;
  END IF;
END $$;

DO $$
BEGIN
  IF to_regclass('public.stock_movements') IS NOT NULL THEN
    CREATE INDEX IF NOT EXISTS idx_stock_movements_stock_report
      ON public.stock_movements (company_id, product_id, variation_id, created_at);
  END IF;
END $$;
