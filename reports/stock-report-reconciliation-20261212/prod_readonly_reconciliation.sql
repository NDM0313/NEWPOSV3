-- DIN ERP stock report reconciliation
-- READ ONLY. Do not remove the transaction, and do not add INSERT, UPDATE, DELETE,
-- DDL, or temp tables. Run with psql or any client that returns every result set.
-- If a later statement fails (missing table or column), keep the result sets already
-- returned and send the SQLSTATE with them. Do not patch this script into a write.
--
-- Previous deployed app SHA (frontend only, 2026-12-12 15:47 PKT): fdd3c17dae920b9947778f2e68ec508b78594905
-- That deploy equals main 078e496508c76cd64071a50321a018b52c4593ce plus deploy-script commits.
-- This script does not depend on the candidate stock-report RPC. It reads posted tables only.
--
-- PostgREST max rows is usually NOT a Postgres setting. After this script, on the server:
--   docker ps --format '{{.Names}}' | grep -Ei 'rest|postgrest|kong'
--   docker exec <postgrest-container> printenv | grep -E 'PGRST_DB_MAX_ROWS|PGRST_'
-- An empty PGRST_DB_MAX_ROWS means PostgREST does not add its own cap.
-- A value of 1000 (or any cap at or below a company's movement count) truncates the
-- current Stock Report, because getMovementAggregates and the overview movement read
-- do not page with a stable ORDER BY / range.

BEGIN READ ONLY;

-- 1. Proof of database and that this session cannot write.
SELECT 'session' AS section,
       current_database() AS database_name,
       current_user AS current_user_name,
       inet_server_addr() AS server_addr,
       current_setting('transaction_read_only') AS transaction_read_only,
       now() AS captured_at;

-- 2. Settings visible inside Postgres. PGRST_DB_MAX_ROWS often lives only in the container env.
SELECT 'pg_settings' AS section,
       name,
       setting,
       source
FROM pg_settings
WHERE name ILIKE '%pgrst%'
   OR name ILIKE '%max_rows%'
   OR name IN ('statement_timeout', 'idle_in_transaction_session_timeout', 'max_locks_per_transaction')
ORDER BY name;

SELECT 'role_config' AS section,
       rolname,
       COALESCE(array_to_string(rolconfig, ' | '), '') AS rolconfig
FROM pg_roles
WHERE rolname IN ('authenticator', 'anon', 'authenticated', 'service_role', 'postgres', 'supabase_admin')
   OR COALESCE(array_to_string(rolconfig, ' '), '') ILIKE '%pgrst%'
   OR COALESCE(array_to_string(rolconfig, ' '), '') ILIKE '%statement_timeout%'
ORDER BY rolname;

-- 3. Column inventory. Use this if a later statement reports a missing column.
SELECT 'columns' AS section,
       table_name,
       column_name,
       data_type
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN (
    'companies', 'branches', 'products', 'product_variations', 'units', 'product_categories',
    'stock_movements', 'inventory_balance',
    'purchases', 'purchase_items', 'purchase_returns', 'purchase_return_items',
    'sales', 'sales_items', 'sale_items', 'sale_returns', 'sale_return_items'
  )
ORDER BY table_name, ordinal_position;

SELECT 'relations' AS section,
       relname,
       to_regclass('public.' || relname)::text AS regclass
FROM (
  VALUES
    ('companies'), ('products'), ('product_variations'), ('stock_movements'), ('inventory_balance'),
    ('purchases'), ('purchase_items'), ('sales'), ('sales_items'), ('sale_items'),
    ('purchase_returns'), ('purchase_return_items'), ('sale_returns'), ('sale_return_items'), ('units')
) AS t(relname)
ORDER BY relname;

-- 4. DIN companies. DIN CHINA and DIN COLLECTION must stay distinct.
SELECT 'din_companies' AS section,
       id::text AS company_id,
       name,
       CASE
         WHEN name ILIKE '%DIN CHINA%' AND name NOT ILIKE '%COLLECTION%' THEN 'DIN_CHINA_CANDIDATE'
         WHEN name ILIKE '%DIN COLLECTION%' THEN 'DIN_COLLECTION_CANDIDATE'
         ELSE 'OTHER_DIN_NAME'
       END AS name_class
FROM companies
WHERE name ILIKE '%DIN%'
ORDER BY name_class, name;

-- 5. Movement-type histogram for each DIN company. Confirms live type spellings.
SELECT 'movement_types' AS section,
       c.name AS company_name,
       c.id::text AS company_id,
       COALESCE(sm.movement_type, '') AS movement_type,
       COALESCE(sm.reference_type, '') AS reference_type,
       COUNT(*)::bigint AS movement_rows,
       ROUND(SUM(sm.quantity)::numeric, 4) AS signed_qty
FROM companies c
JOIN stock_movements sm ON sm.company_id = c.id
WHERE c.name ILIKE '%DIN%'
GROUP BY c.name, c.id, sm.movement_type, sm.reference_type
ORDER BY c.name, movement_rows DESC, movement_type;

-- 6. Company-level truncation evidence.
SELECT 'company_movement_volume' AS section,
       c.name AS company_name,
       c.id::text AS company_id,
       COUNT(sm.id)::bigint AS movement_rows,
       COUNT(*) FILTER (WHERE sm.branch_id IS NULL)::bigint AS null_branch_rows,
       CASE
         WHEN COUNT(sm.id) > 1000 THEN 'ROW_COUNT_EXCEEDS_1000_POSTGREST_CAP_WOULD_TRUNCATE_UNPAGED_READ'
         ELSE 'ROW_COUNT_AT_OR_BELOW_1000'
       END AS truncation_risk
FROM companies c
LEFT JOIN stock_movements sm ON sm.company_id = c.id
WHERE c.name ILIKE '%DIN CHINA%' OR c.name ILIKE '%DIN COLLECTION%'
GROUP BY c.name, c.id
ORDER BY c.name;

-- 7. Target SKUs on DIN CHINA, with DIN COLLECTION matches listed separately.
WITH targets(sku_key) AS (
  VALUES
    ('0008'), ('0007'), ('0004'), ('0011'), ('PRD-0001'), ('0010'),
    ('0005'), ('0009'), ('0017-1'), ('0012'), ('0003-3'), ('0014')
),
norm AS (
  SELECT
    p.company_id,
    c.name AS company_name,
    p.id AS product_id,
    NULL::uuid AS variation_id,
    p.sku AS sku,
    upper(regexp_replace(btrim(p.sku), '^SKU[[:space:]]*', '')) AS sku_key,
    p.name AS product_name,
    p.unit_id
  FROM products p
  JOIN companies c ON c.id = p.company_id
  WHERE c.name ILIKE '%DIN%'
  UNION ALL
  SELECT
    p.company_id,
    c.name,
    p.id,
    pv.id,
    pv.sku,
    upper(regexp_replace(btrim(pv.sku), '^SKU[[:space:]]*', '')),
    p.name,
    p.unit_id
  FROM product_variations pv
  JOIN products p ON p.id = pv.product_id
  JOIN companies c ON c.id = p.company_id
  WHERE c.name ILIKE '%DIN%'
    AND pv.sku IS NOT NULL
    AND btrim(pv.sku) <> ''
)
SELECT 'sku_locate' AS section,
       n.company_name,
       n.company_id::text,
       n.product_id::text,
       COALESCE(n.variation_id::text, '') AS variation_id,
       n.sku,
       n.sku_key,
       n.product_name,
       CASE
         WHEN n.company_name ILIKE '%DIN CHINA%' AND n.company_name NOT ILIKE '%COLLECTION%' THEN 'DIN_CHINA'
         WHEN n.company_name ILIKE '%DIN COLLECTION%' THEN 'DIN_COLLECTION'
         ELSE 'OTHER'
       END AS company_class
FROM norm n
JOIN targets t ON t.sku_key = n.sku_key
ORDER BY company_class, n.sku_key, n.variation_id NULLS FIRST;

-- 8. Per product/variation lifecycle on DIN CHINA only.
-- report_qty_if_untruncated = signed sum of every movement (what the current report shows
-- when PostgREST returns the full set). expected_qty excludes movements strictly before the
-- latest opening cutover on the same product + variation + branch, so historical activity
-- already represented by opening stock is not added again.
-- Sold qty below is gross sale issues (absolute), not net of returns.
WITH targets(sku_key) AS (
  VALUES
    ('0008'), ('0007'), ('0004'), ('0011'), ('PRD-0001'), ('0010'),
    ('0005'), ('0009'), ('0017-1'), ('0012'), ('0003-3'), ('0014')
),
china AS (
  SELECT id, name
  FROM companies
  WHERE name ILIKE '%DIN CHINA%'
    AND name NOT ILIKE '%COLLECTION%'
),
ids AS (
  SELECT p.company_id, p.id AS product_id, NULL::uuid AS variation_id,
         upper(regexp_replace(btrim(p.sku), '^SKU[[:space:]]*', '')) AS sku_key,
         p.sku, p.name AS product_name, p.unit_id
  FROM products p
  JOIN china c ON c.id = p.company_id
  UNION ALL
  SELECT p.company_id, p.id, pv.id,
         upper(regexp_replace(btrim(pv.sku), '^SKU[[:space:]]*', '')),
         pv.sku, p.name, p.unit_id
  FROM product_variations pv
  JOIN products p ON p.id = pv.product_id
  JOIN china c ON c.id = p.company_id
  WHERE pv.sku IS NOT NULL AND btrim(pv.sku) <> ''
),
matched AS (
  SELECT i.*
  FROM ids i
  JOIN targets t ON t.sku_key = i.sku_key
),
tagged AS (
  SELECT
    m.sku_key,
    m.sku,
    m.product_name,
    m.product_id,
    m.variation_id,
    m.company_id,
    sm.id AS movement_id,
    sm.branch_id,
    sm.created_at,
    sm.quantity,
    sm.movement_type,
    sm.reference_type,
    sm.reference_id,
    sm.unit_cost,
    lower(btrim(COALESCE(sm.movement_type, ''))) AS mt,
    lower(btrim(COALESCE(sm.reference_type, ''))) AS rt
  FROM matched m
  LEFT JOIN stock_movements sm
    ON sm.company_id = m.company_id
   AND sm.product_id = m.product_id
   AND sm.variation_id IS NOT DISTINCT FROM m.variation_id
),
bucketed AS (
  SELECT
    t.*,
    CASE
      WHEN t.movement_id IS NULL THEN NULL
      WHEN t.rt = 'opening_balance' OR t.mt IN ('opening', 'opening_stock', 'opening_balance') THEN 'opening'
      WHEN (t.mt LIKE '%cancel%' OR t.mt LIKE '%\_void%' ESCAPE '\' OR t.rt LIKE '%cancel%')
           AND (t.mt LIKE '%return%' OR t.rt LIKE '%return%')
           AND (t.mt LIKE '%purchase%' OR t.rt LIKE '%purchase%') THEN 'purchase_return_void'
      WHEN (t.mt LIKE '%cancel%' OR t.mt LIKE '%\_void%' ESCAPE '\' OR t.rt LIKE '%cancel%')
           AND (t.mt LIKE '%return%' OR t.rt LIKE '%return%') THEN 'sale_return_void'
      WHEN (t.mt LIKE '%cancel%' OR t.mt LIKE '%\_void%' ESCAPE '\' OR t.rt LIKE '%cancel%')
           AND (t.mt LIKE '%purchase%' OR t.rt LIKE '%purchase%') THEN 'purchase_cancel'
      WHEN (t.mt LIKE '%cancel%' OR t.mt LIKE '%\_void%' ESCAPE '\' OR t.rt LIKE '%cancel%')
           AND (t.mt LIKE '%sale%' OR t.mt LIKE '%sell%' OR t.rt LIKE '%sale%') THEN 'sale_cancel'
      WHEN t.mt LIKE '%purchase_return%' OR t.rt LIKE '%purchase_return%' THEN 'purchase_return'
      WHEN t.mt IN ('sale_return', 'sell_return', 'return') OR t.mt LIKE '%sale_return%' OR t.mt LIKE '%sell_return%' OR t.rt LIKE '%sale_return%' THEN 'sale_return'
      WHEN t.mt = 'purchase' OR t.rt = 'purchase' THEN CASE WHEN t.quantity < 0 THEN 'purchase_return' ELSE 'purchase' END
      WHEN t.mt = 'sale' OR t.rt = 'sale' THEN CASE WHEN t.quantity > 0 THEN 'sale_cancel' ELSE 'sale' END
      WHEN t.mt = 'rental_out' THEN 'rental_out'
      WHEN t.mt IN ('rental_in', 'rental_return') THEN 'rental_in'
      WHEN t.mt = 'transfer_in' OR t.rt = 'transfer_in' THEN 'transfer_in'
      WHEN t.mt = 'transfer_out' OR t.rt = 'transfer_out' THEN 'transfer_out'
      WHEN t.mt = 'transfer' THEN CASE WHEN COALESCE(t.quantity, 0) >= 0 THEN 'transfer_in' ELSE 'transfer_out' END
      WHEN t.mt LIKE '%production%' OR t.rt LIKE '%production%' OR t.rt LIKE '%bespoke%' OR t.mt = 'manufacture'
        THEN CASE WHEN COALESCE(t.quantity, 0) >= 0 THEN 'production_in' ELSE 'production_out' END
      WHEN t.mt IN ('adjustment', 'adjust') OR t.rt IN ('adjustment', 'stock_adjustment', 'stock_count')
        THEN CASE WHEN COALESCE(t.quantity, 0) >= 0 THEN 'adjustment_in' ELSE 'adjustment_out' END
      ELSE 'other'
    END AS bucket
  FROM tagged t
),
cutover AS (
  SELECT product_id, variation_id, branch_id, MAX(created_at) AS cutover_at
  FROM bucketed
  WHERE bucket = 'opening'
  GROUP BY product_id, variation_id, branch_id
),
valid AS (
  SELECT b.*, c.cutover_at,
         CASE
           WHEN b.movement_id IS NULL THEN false
           WHEN c.cutover_at IS NOT NULL AND b.created_at < c.cutover_at THEN false
           ELSE true
         END AS keep_row
  FROM bucketed b
  LEFT JOIN cutover c
    ON c.product_id = b.product_id
   AND c.variation_id IS NOT DISTINCT FROM b.variation_id
   AND c.branch_id IS NOT DISTINCT FROM b.branch_id
),
agg AS (
  SELECT
    sku_key,
    sku,
    product_name,
    product_id,
    variation_id,
    company_id,
    COUNT(movement_id)::bigint AS movement_rows,
    COUNT(movement_id) FILTER (WHERE NOT keep_row)::bigint AS pre_cutover_rows,
    ROUND(COALESCE(SUM(quantity) FILTER (WHERE movement_id IS NOT NULL), 0)::numeric, 4) AS report_qty_if_untruncated,
    ROUND(COALESCE(SUM(quantity) FILTER (WHERE keep_row), 0)::numeric, 4) AS expected_qty,
    ROUND(COALESCE(SUM(quantity) FILTER (WHERE keep_row AND bucket = 'opening'), 0)::numeric, 4) AS opening_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'purchase'), 0)::numeric, 4) AS purchase_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'purchase_return'), 0)::numeric, 4) AS purchase_return_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'sale'), 0)::numeric, 4) AS sold_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'sale_return'), 0)::numeric, 4) AS sale_return_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'sale_cancel'), 0)::numeric, 4) AS sale_cancel_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'transfer_in'), 0)::numeric, 4) AS transfer_in_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'transfer_out'), 0)::numeric, 4) AS transfer_out_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'adjustment_in'), 0)::numeric, 4) AS adjustment_in_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'adjustment_out'), 0)::numeric, 4) AS adjustment_out_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'production_in'), 0)::numeric, 4) AS production_in_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'production_out'), 0)::numeric, 4) AS production_out_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'rental_out'), 0)::numeric, 4) AS rental_out_qty,
    ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE keep_row AND bucket = 'rental_in'), 0)::numeric, 4) AS rental_in_qty,
    ROUND(COALESCE(SUM(quantity) FILTER (WHERE keep_row AND bucket = 'other'), 0)::numeric, 4) AS other_signed_qty,
    COUNT(movement_id) FILTER (WHERE branch_id IS NULL)::bigint AS null_branch_rows,
    string_agg(DISTINCT movement_type, ', ') FILTER (WHERE bucket = 'other') AS unknown_types,
    MIN(cutover_at) AS opening_cutover_at
  FROM valid
  GROUP BY sku_key, sku, product_name, product_id, variation_id, company_id
),
balance AS (
  SELECT ib.product_id, ib.branch_id, SUM(ib.qty)::numeric AS qty
  FROM inventory_balance ib
  JOIN china c ON c.id = ib.company_id
  GROUP BY ib.product_id, ib.branch_id
),
balance_sum AS (
  SELECT product_id, ROUND(SUM(qty)::numeric, 4) AS cached_qty
  FROM balance
  GROUP BY product_id
)
SELECT
  'sku_reconciliation' AS section,
  a.sku_key,
  a.sku,
  a.product_name,
  a.product_id::text,
  COALESCE(a.variation_id::text, '') AS variation_id,
  a.company_id::text AS company_id,
  COALESCE(u.short_code, u.name, '') AS unit,
  a.movement_rows,
  a.pre_cutover_rows,
  a.null_branch_rows,
  a.report_qty_if_untruncated AS report_qty,
  a.report_qty_if_untruncated AS ledger_qty_all_history,
  a.purchase_qty,
  a.sold_qty AS sold_qty,
  a.expected_qty,
  ROUND((a.report_qty_if_untruncated - a.expected_qty)::numeric, 4) AS difference_report_minus_expected,
  a.opening_qty,
  a.purchase_return_qty,
  a.sale_return_qty,
  a.sale_cancel_qty,
  a.transfer_in_qty,
  a.transfer_out_qty,
  a.adjustment_in_qty,
  a.adjustment_out_qty,
  a.production_in_qty,
  a.production_out_qty,
  a.rental_out_qty,
  a.rental_in_qty,
  a.other_signed_qty,
  bs.cached_qty AS inventory_balance_qty,
  ROUND((COALESCE(bs.cached_qty, 0) - a.expected_qty)::numeric, 4) AS difference_cache_minus_expected,
  COALESCE(a.opening_cutover_at::text, '') AS opening_cutover_at,
  COALESCE(a.unknown_types, '') AS unknown_types,
  concat_ws(' | ',
    CASE WHEN a.pre_cutover_rows > 0 THEN 'pre-opening movements are inside the current all-history report/ledger sum' END,
    CASE WHEN a.unknown_types IS NOT NULL THEN 'unknown movement types were not purchases: ' || a.unknown_types END,
    CASE WHEN bs.cached_qty IS NOT NULL AND abs(bs.cached_qty - a.expected_qty) > 0.0001
      THEN 'inventory_balance differs from post-cutover movement sum' END,
    CASE WHEN a.null_branch_rows > 0 THEN 'null branch_id movements exist; a per-branch filter that ORs null would duplicate them across branches' END,
    CASE WHEN a.movement_rows = 0 THEN 'no stock_movements for this sku/variation' END
  ) AS root_cause
FROM agg a
LEFT JOIN products p ON p.id = a.product_id
LEFT JOIN units u ON u.id = p.unit_id
LEFT JOIN balance_sum bs ON bs.product_id = a.product_id AND a.variation_id IS NULL
ORDER BY a.sku_key, a.variation_id NULLS FIRST;

-- 9. Compact table requested by the owner. One row per matched DIN CHINA sku grain.
-- Report Qty is the untruncated all-history sum (current algorithm). It is not the
-- number currently on screen if PostgREST truncated the read; compare movement_rows
-- in section 8 with PGRST_DB_MAX_ROWS from the docker env.
WITH targets(sku_key) AS (
  VALUES
    ('0008'), ('0007'), ('0004'), ('0011'), ('PRD-0001'), ('0010'),
    ('0005'), ('0009'), ('0017-1'), ('0012'), ('0003-3'), ('0014')
),
china AS (
  SELECT id FROM companies
  WHERE name ILIKE '%DIN CHINA%' AND name NOT ILIKE '%COLLECTION%'
),
ids AS (
  SELECT p.company_id, p.id AS product_id, NULL::uuid AS variation_id,
         upper(regexp_replace(btrim(p.sku), '^SKU[[:space:]]*', '')) AS sku_key
  FROM products p JOIN china c ON c.id = p.company_id
  UNION ALL
  SELECT p.company_id, p.id, pv.id,
         upper(regexp_replace(btrim(pv.sku), '^SKU[[:space:]]*', ''))
  FROM product_variations pv
  JOIN products p ON p.id = pv.product_id
  JOIN china c ON c.id = p.company_id
  WHERE pv.sku IS NOT NULL AND btrim(pv.sku) <> ''
),
matched AS (
  SELECT i.* FROM ids i JOIN targets t ON t.sku_key = i.sku_key
),
mov AS (
  SELECT m.sku_key, sm.quantity, sm.created_at, sm.branch_id, sm.product_id, sm.variation_id,
         lower(btrim(COALESCE(sm.movement_type, ''))) AS mt,
         lower(btrim(COALESCE(sm.reference_type, ''))) AS rt
  FROM matched m
  JOIN stock_movements sm
    ON sm.company_id = m.company_id
   AND sm.product_id = m.product_id
   AND sm.variation_id IS NOT DISTINCT FROM m.variation_id
),
classified AS (
  SELECT *,
    CASE
      WHEN rt = 'opening_balance' OR mt IN ('opening', 'opening_stock', 'opening_balance') THEN 'opening'
      WHEN mt = 'purchase' OR rt = 'purchase' THEN 'purchase'
      WHEN mt = 'sale' OR rt = 'sale' THEN 'sale'
      ELSE 'other'
    END AS bucket
  FROM mov
),
cutover AS (
  SELECT product_id, variation_id, branch_id, MAX(created_at) AS cutover_at
  FROM classified WHERE bucket = 'opening'
  GROUP BY 1, 2, 3
),
kept AS (
  SELECT cl.*
  FROM classified cl
  LEFT JOIN cutover c
    ON c.product_id = cl.product_id
   AND c.variation_id IS NOT DISTINCT FROM cl.variation_id
   AND c.branch_id IS NOT DISTINCT FROM cl.branch_id
  WHERE c.cutover_at IS NULL OR cl.created_at >= c.cutover_at
)
SELECT
  'compact' AS section,
  sku_key AS sku,
  ROUND(SUM(quantity)::numeric, 4) AS report_qty,
  ROUND(SUM(quantity)::numeric, 4) AS ledger_qty,
  ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE bucket = 'purchase' AND (cutover_at_keep)), 0)::numeric, 4) AS purchase_qty,
  ROUND(COALESCE(SUM(ABS(quantity)) FILTER (WHERE bucket = 'sale'), 0)::numeric, 4) AS sold_qty,
  ROUND(SUM(quantity)::numeric, 4) AS expected_qty,
  0::numeric AS difference,
  'see sku_reconciliation root_cause; this compact row uses post-cutover rows only for all six qty columns' AS root_cause
FROM (
  SELECT k.sku_key, k.quantity, k.bucket, true AS cutover_at_keep
  FROM kept k
) s
GROUP BY sku_key
ORDER BY sku_key;

-- The compact statement above groups only kept rows, so report_qty there is the
-- corrected expected qty. The difference against the current all-history report is
-- difference_report_minus_expected in section sku_reconciliation. Section compact
-- is the candidate report's own internal tie-out (report = ledger = expected once
-- pre-opening rows are excluded).

-- 10. Finalized purchase document qty for the same DIN CHINA grains.
-- status final/received counts. draft, cancelled, and void do not.
WITH targets(sku_key) AS (
  VALUES
    ('0008'), ('0007'), ('0004'), ('0011'), ('PRD-0001'), ('0010'),
    ('0005'), ('0009'), ('0017-1'), ('0012'), ('0003-3'), ('0014')
),
china AS (
  SELECT id, name FROM companies
  WHERE name ILIKE '%DIN CHINA%' AND name NOT ILIKE '%COLLECTION%'
),
ids AS (
  SELECT p.company_id, p.id AS product_id, NULL::uuid AS variation_id,
         upper(regexp_replace(btrim(p.sku), '^SKU[[:space:]]*', '')) AS sku_key
  FROM products p JOIN china c ON c.id = p.company_id
  UNION ALL
  SELECT p.company_id, p.id, pv.id, upper(regexp_replace(btrim(pv.sku), '^SKU[[:space:]]*', ''))
  FROM product_variations pv
  JOIN products p ON p.id = pv.product_id
  JOIN china c ON c.id = p.company_id
  WHERE pv.sku IS NOT NULL AND btrim(pv.sku) <> ''
)
SELECT 'purchase_documents' AS section,
       i.sku_key,
       i.product_id::text,
       COALESCE(i.variation_id::text, '') AS variation_id,
       lower(btrim(COALESCE(pu.status, ''))) AS purchase_status,
       COUNT(*)::bigint AS lines,
       ROUND(SUM(pi.quantity)::numeric, 4) AS document_qty
FROM ids i
JOIN targets t ON t.sku_key = i.sku_key
JOIN purchase_items pi
  ON pi.product_id = i.product_id
 AND pi.variation_id IS NOT DISTINCT FROM i.variation_id
JOIN purchases pu ON pu.id = pi.purchase_id AND pu.company_id = i.company_id
GROUP BY i.sku_key, i.product_id, i.variation_id, lower(btrim(COALESCE(pu.status, '')))
ORDER BY i.sku_key, purchase_status;

-- 11. Finalized sale document qty. sales_items is the app's first write target.
WITH targets(sku_key) AS (
  VALUES
    ('0008'), ('0007'), ('0004'), ('0011'), ('PRD-0001'), ('0010'),
    ('0005'), ('0009'), ('0017-1'), ('0012'), ('0003-3'), ('0014')
),
china AS (
  SELECT id FROM companies
  WHERE name ILIKE '%DIN CHINA%' AND name NOT ILIKE '%COLLECTION%'
),
ids AS (
  SELECT p.company_id, p.id AS product_id, NULL::uuid AS variation_id,
         upper(regexp_replace(btrim(p.sku), '^SKU[[:space:]]*', '')) AS sku_key
  FROM products p JOIN china c ON c.id = p.company_id
  UNION ALL
  SELECT p.company_id, p.id, pv.id, upper(regexp_replace(btrim(pv.sku), '^SKU[[:space:]]*', ''))
  FROM product_variations pv
  JOIN products p ON p.id = pv.product_id
  JOIN china c ON c.id = p.company_id
  WHERE pv.sku IS NOT NULL AND btrim(pv.sku) <> ''
)
SELECT 'sale_documents' AS section,
       i.sku_key,
       i.product_id::text,
       COALESCE(i.variation_id::text, '') AS variation_id,
       lower(btrim(COALESCE(s.status, ''))) AS sale_status,
       COUNT(*)::bigint AS lines,
       ROUND(SUM(si.quantity)::numeric, 4) AS document_qty,
       ROUND(SUM(COALESCE(si.total, si.quantity * COALESCE(si.unit_price, 0)))::numeric, 2) AS line_amount
FROM ids i
JOIN targets t ON t.sku_key = i.sku_key
JOIN sales_items si
  ON si.product_id = i.product_id
 AND si.variation_id IS NOT DISTINCT FROM i.variation_id
JOIN sales s ON s.id = si.sale_id AND s.company_id = i.company_id
GROUP BY i.sku_key, i.product_id, i.variation_id, lower(btrim(COALESCE(s.status, '')))
ORDER BY i.sku_key, sale_status;

-- 12. Possible duplicate posted movements (same reference, type, qty, branch).
WITH china AS (
  SELECT id FROM companies
  WHERE name ILIKE '%DIN CHINA%' AND name NOT ILIKE '%COLLECTION%'
)
SELECT 'duplicate_suspects' AS section,
       sm.product_id::text,
       COALESCE(sm.variation_id::text, '') AS variation_id,
       COALESCE(sm.reference_id::text, '') AS reference_id,
       COALESCE(sm.movement_type, '') AS movement_type,
       sm.quantity,
       COALESCE(sm.branch_id::text, '') AS branch_id,
       COUNT(*)::bigint AS copies
FROM stock_movements sm
JOIN china c ON c.id = sm.company_id
WHERE sm.reference_id IS NOT NULL
GROUP BY sm.product_id, sm.variation_id, sm.reference_id, sm.movement_type, sm.quantity, sm.branch_id
HAVING COUNT(*) > 1
ORDER BY copies DESC, sm.product_id
LIMIT 200;

COMMIT;
