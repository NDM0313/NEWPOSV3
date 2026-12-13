-- DIN CHINA follow-up. Read only. Run after prod_readonly_phase2.sql.
-- Phase 2 compared each sales line to the movements of the whole invoice and
-- product, so split lines looked short even when their sum matched.
-- This script sums the lines first. It emits a row only when that sum still
-- differs from movements on the same variation. If the product total matches
-- once variation is ignored, the row is grain_mismatch. If the product total
-- still differs, the row is true_quantity_gap. A matching grain is omitted
-- even when another variation on the same invoice has a reversal.
-- No writes. Do not change the transaction to read-write.

\set ON_ERROR_STOP on

BEGIN READ ONLY;
SET LOCAL default_transaction_read_only = on;

WITH china AS (
  SELECT id
  FROM companies
  WHERE lower(name) = 'din china'
  LIMIT 1
),
sale_docs AS (
  SELECT s.id AS sale_id,
         s.invoice_no,
         s.status::text AS sale_status,
         s.invoice_date AS business_date,
         s.created_at AS posted_at,
         si.product_id,
         si.variation_id,
         MIN(si.sku) AS sku,
         SUM(si.quantity)::numeric AS doc_qty,
         COUNT(*)::bigint AS line_count
  FROM sales_items si
  JOIN sales s ON s.id = si.sale_id
  JOIN china c ON c.id = s.company_id
  WHERE lower(s.status::text) = 'final'
  GROUP BY s.id, s.invoice_no, s.status, s.invoice_date, s.created_at, si.product_id, si.variation_id
),
sale_mov_grain AS (
  SELECT sm.reference_id AS sale_id,
         sm.product_id,
         sm.variation_id,
         ROUND(SUM(sm.quantity)::numeric, 4) AS signed_qty,
         COUNT(*)::bigint AS movement_rows
  FROM stock_movements sm
  JOIN china c ON c.id = sm.company_id
  WHERE lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
     OR lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled')
  GROUP BY sm.reference_id, sm.product_id, sm.variation_id
),
sale_mov_product AS (
  SELECT sm.reference_id AS sale_id,
         sm.product_id,
         ROUND(SUM(sm.quantity)::numeric, 4) AS signed_qty,
         COUNT(*)::bigint AS movement_rows
  FROM stock_movements sm
  JOIN china c ON c.id = sm.company_id
  WHERE lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
     OR lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled')
  GROUP BY sm.reference_id, sm.product_id
)
SELECT 'sale_gap_classified' AS section,
       d.invoice_no,
       d.sale_status,
       d.sale_id::text,
       d.product_id::text,
       COALESCE(d.variation_id::text, '') AS document_variation_id,
       COALESCE(d.sku, '') AS sku,
       d.line_count,
       ROUND(d.doc_qty, 4) AS document_qty,
       COALESCE(g.signed_qty, 0) AS same_grain_signed_qty,
       COALESCE(p.signed_qty, 0) AS product_signed_qty,
       COALESCE(p.movement_rows, 0) AS product_movement_rows,
       CASE
         WHEN ABS(d.doc_qty + COALESCE(p.signed_qty, 0)) <= 0.01 THEN 'grain_mismatch'
         ELSE 'true_quantity_gap'
       END AS classification,
       d.business_date,
       d.posted_at
FROM sale_docs d
LEFT JOIN sale_mov_grain g
  ON g.sale_id = d.sale_id
 AND g.product_id = d.product_id
 AND g.variation_id IS NOT DISTINCT FROM d.variation_id
LEFT JOIN sale_mov_product p
  ON p.sale_id = d.sale_id
 AND p.product_id = d.product_id
WHERE ABS(d.doc_qty + COALESCE(g.signed_qty, 0)) > 0.01
ORDER BY classification, d.invoice_no, d.sku;

WITH china AS (
  SELECT id FROM companies WHERE lower(name) = 'din china' LIMIT 1
)
SELECT 'named_sale_movement_count' AS section,
       s.invoice_no,
       s.id::text AS sale_id,
       s.status::text AS sale_status,
       COUNT(sm.id)::bigint AS movement_rows,
       COALESCE(ROUND(SUM(sm.quantity)::numeric, 4), 0) AS signed_qty
FROM sales s
JOIN china c ON c.id = s.company_id
LEFT JOIN stock_movements sm
  ON sm.reference_id = s.id
 AND sm.company_id = s.company_id
WHERE s.invoice_no IN ('SL-0028', 'SL-0031', 'SL-0032', 'SL-0037')
GROUP BY s.invoice_no, s.id, s.status
ORDER BY s.invoice_no;

ROLLBACK;
