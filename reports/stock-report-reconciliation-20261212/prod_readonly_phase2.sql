-- DIN CHINA phase-2 inventory trace. READ ONLY.
-- Company: 30bd8592-3384-4f34-899a-f3907e336485
-- Does not insert, update, or delete. Ends with ROLLBACK.
-- sales.status, purchases.status, and sales.shipping_status are enums: cast with ::text.
-- If a later statement fails, keep earlier result sets and send the SQLSTATE. Do not turn this into a write.

BEGIN READ ONLY;

SELECT 'session' AS section,
       current_database() AS database_name,
       current_user AS current_user_name,
       current_setting('transaction_read_only') AS transaction_read_only,
       now() AS captured_at;

-- 1. Every DIN CHINA product that has a movement, a cache row, or is one of the priority products.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
),
mov AS (
  SELECT sm.product_id,
         ROUND(SUM(sm.quantity)::numeric, 4) AS ledger_qty,
         ROUND(COALESCE(SUM(sm.quantity) FILTER (WHERE sm.variation_id IS NULL), 0)::numeric, 4) AS parent_qty,
         ROUND(COALESCE(SUM(sm.quantity) FILTER (WHERE sm.variation_id IS NOT NULL), 0)::numeric, 4) AS variation_qty,
         ROUND(COALESCE(SUM(sm.quantity) FILTER (WHERE lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled') AND sm.quantity < 0), 0)::numeric, 4) AS sale_out_qty,
         ROUND(COALESCE(SUM(sm.quantity) FILTER (WHERE lower(btrim(COALESCE(sm.movement_type, ''))) = 'sale' AND sm.quantity > 0), 0)::numeric, 4) AS sale_positive_qty,
         COUNT(*)::bigint AS movement_rows
  FROM stock_movements sm
  JOIN china c ON c.id = sm.company_id
  GROUP BY sm.product_id
),
vars AS (
  SELECT pv.product_id, COUNT(*)::bigint AS variation_count
  FROM product_variations pv
  JOIN products p ON p.id = pv.product_id
  JOIN china c ON c.id = p.company_id
  GROUP BY pv.product_id
),
cache AS (
  SELECT ib.product_id,
         ROUND(SUM(ib.qty)::numeric, 4) AS cache_qty,
         ROUND(SUM(ib.boxes)::numeric, 4) AS cache_boxes,
         ROUND(SUM(ib.pieces)::numeric, 4) AS cache_pieces,
         COUNT(*)::bigint AS cache_rows
  FROM inventory_balance ib
  JOIN china c ON c.id = ib.company_id
  GROUP BY ib.product_id
)
SELECT 'product_ledger' AS section,
       p.id::text AS product_id,
       p.sku,
       p.name,
       COALESCE(u.short_code, u.symbol, u.name, '') AS product_unit,
       COALESCE(p.has_variations, false) AS has_variations,
       COALESCE(v.variation_count, 0) AS variation_count,
       COALESCE(m.ledger_qty, 0) AS ledger_qty,
       COALESCE(m.parent_qty, 0) AS parent_qty,
       COALESCE(m.variation_qty, 0) AS variation_qty,
       COALESCE(m.sale_out_qty, 0) AS sale_out_qty,
       COALESCE(m.sale_positive_qty, 0) AS sale_positive_qty,
       COALESCE(m.movement_rows, 0) AS movement_rows,
       ca.cache_qty,
       ca.cache_boxes,
       ca.cache_pieces,
       COALESCE(ca.cache_rows, 0) AS cache_rows,
       CASE
         WHEN ca.cache_qty IS NULL THEN 'no_cache_row'
         WHEN ABS(ca.cache_qty - COALESCE(m.ledger_qty, 0)) > 0.01 THEN 'cache_differs_from_ledger'
         ELSE 'cache_matches_ledger'
       END AS cache_status
FROM products p
JOIN china c ON c.id = p.company_id
LEFT JOIN units u ON u.id = p.unit_id
LEFT JOIN mov m ON m.product_id = p.id
LEFT JOIN vars v ON v.product_id = p.id
LEFT JOIN cache ca ON ca.product_id = p.id
WHERE m.product_id IS NOT NULL OR ca.product_id IS NOT NULL OR COALESCE(p.is_active, false)
ORDER BY p.sku, p.id;

-- 2. Variation grain for priority products and any product whose variations do not share one SKU.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
),
priority AS (
  SELECT p.id
  FROM products p
  JOIN china c ON c.id = p.company_id
  WHERE p.id IN (
    '45e72f65-67aa-48b9-8e3b-2533f543e86b',
    '97a2e574-53c1-4f41-8c23-0cdf48ceb746',
    'c7dec26c-e1c2-4554-842e-72a10a224ae8',
    '659126ee-dfaa-4e72-857e-9979c58c2cbc',
    '71c8a39d-b31f-458b-801f-34c964fb9cb1',
    'b881fbdd-b5c4-4fab-8e4b-5330263b2e42'
  )
  OR upper(regexp_replace(btrim(COALESCE(p.sku, '')), '^SKU[[:space:]]*', '')) IN
     ('0003-3', '0004', '0005', '0009', '0014', '0017-1')
)
SELECT 'variation_grain' AS section,
       p.sku AS product_sku,
       p.id::text AS product_id,
       COALESCE(pv.id::text, '') AS variation_id,
       COALESCE(pv.sku, '') AS variation_sku,
       ROUND(COALESCE(SUM(sm.quantity), 0)::numeric, 4) AS signed_qty,
       COUNT(sm.id)::bigint AS movement_rows
FROM products p
JOIN priority pr ON pr.id = p.id
LEFT JOIN product_variations pv ON pv.product_id = p.id
LEFT JOIN stock_movements sm
  ON sm.company_id = p.company_id
 AND sm.product_id = p.id
 AND sm.variation_id IS NOT DISTINCT FROM pv.id
GROUP BY p.sku, p.id, pv.id, pv.sku
UNION ALL
SELECT 'variation_grain',
       p.sku,
       p.id::text,
       '',
       '(no variation)',
       ROUND(COALESCE(SUM(sm.quantity), 0)::numeric, 4),
       COUNT(sm.id)::bigint
FROM products p
JOIN priority pr ON pr.id = p.id
LEFT JOIN stock_movements sm
  ON sm.company_id = p.company_id
 AND sm.product_id = p.id
 AND sm.variation_id IS NULL
GROUP BY p.sku, p.id
ORDER BY 2, 4;

-- 3. Named invoices. Search ERP number and manual bill ref. Do not assume a number is missing stock.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
)
SELECT 'named_sale' AS section,
       s.id::text AS sale_id,
       s.invoice_no,
       COALESCE(s.customer_bill_ref, '') AS customer_bill_ref,
       s.status::text AS sale_status,
       COALESCE(s.shipping_status::text, '') AS shipping_status,
       s.invoice_date AS business_date,
       s.created_at AS posted_at,
       s.branch_id::text,
       ROUND(COALESCE(s.total, 0)::numeric, 2) AS header_total,
       COALESCE(s.cancelled_at::text, '') AS cancelled_at
FROM sales s
JOIN china c ON c.id = s.company_id
WHERE upper(btrim(COALESCE(s.invoice_no, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037')
   OR upper(btrim(COALESCE(s.draft_no, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037')
   OR upper(btrim(COALESCE(s.order_no, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037')
   OR upper(btrim(COALESCE(s.customer_bill_ref, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037', '131')
ORDER BY s.invoice_no, s.created_at;

-- 4. Line items for those invoices, from both item tables.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
),
named AS (
  SELECT s.id
  FROM sales s
  JOIN china c ON c.id = s.company_id
  WHERE upper(btrim(COALESCE(s.invoice_no, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037')
     OR upper(btrim(COALESCE(s.customer_bill_ref, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037')
)
SELECT 'named_sale_line' AS section,
       'sales_items' AS source_table,
       s.invoice_no,
       s.status::text AS sale_status,
       si.id::text AS item_id,
       si.sale_id::text,
       si.product_id::text,
       COALESCE(si.variation_id::text, '') AS variation_id,
       COALESCE(si.sku, '') AS sku,
       ROUND(si.quantity::numeric, 4) AS quantity,
       COALESCE(si.unit, '') AS line_unit,
       ROUND(COALESCE(si.unit_price, 0)::numeric, 4) AS unit_price,
       ROUND(COALESCE(si.total, 0)::numeric, 2) AS line_total,
       COALESCE(si.packing_type, '') AS packing_type,
       COALESCE(si.packing_quantity::text, '') AS packing_quantity,
       COALESCE(si.packing_unit, '') AS packing_unit,
       left(COALESCE(si.packing_details::text, ''), 300) AS packing_details
FROM sales_items si
JOIN named n ON n.id = si.sale_id
JOIN sales s ON s.id = si.sale_id
UNION ALL
SELECT 'named_sale_line',
       'sale_items',
       s.invoice_no,
       s.status::text,
       si.id::text,
       si.sale_id::text,
       si.product_id::text,
       COALESCE(si.variation_id::text, ''),
       COALESCE(si.sku, ''),
       ROUND(si.quantity::numeric, 4),
       COALESCE(si.unit, ''),
       ROUND(COALESCE(si.unit_price, 0)::numeric, 4),
       ROUND(COALESCE(si.total, 0)::numeric, 2),
       COALESCE(si.packing_type, ''),
       COALESCE(si.packing_quantity::text, ''),
       COALESCE(si.packing_unit, ''),
       left(COALESCE(si.packing_details::text, ''), 300)
FROM sale_items si
JOIN named n ON n.id = si.sale_id
JOIN sales s ON s.id = si.sale_id
ORDER BY 3, 5;

-- 5. Stock movements posted against those sale ids.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
),
named AS (
  SELECT s.id, s.invoice_no
  FROM sales s
  JOIN china c ON c.id = s.company_id
  WHERE upper(btrim(COALESCE(s.invoice_no, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037')
     OR upper(btrim(COALESCE(s.customer_bill_ref, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037')
)
SELECT 'named_sale_movement' AS section,
       n.invoice_no,
       sm.id::text AS movement_id,
       sm.product_id::text,
       COALESCE(sm.variation_id::text, '') AS variation_id,
       sm.movement_type,
       COALESCE(sm.reference_type, '') AS reference_type,
       sm.reference_id::text,
       ROUND(sm.quantity::numeric, 4) AS quantity,
       COALESCE(sm.unit, '') AS movement_unit,
       COALESCE(sm.box_change::text, '') AS box_change,
       COALESCE(sm.piece_change::text, '') AS piece_change,
       sm.created_at AS posted_at
FROM stock_movements sm
JOIN named n ON n.id = sm.reference_id
ORDER BY n.invoice_no, sm.created_at, sm.id;

-- 6. Final sale lines summed per sale, product, and variation, then compared
--    with movements on that same grain. Split lines on one invoice no longer
--    each look short. A null variation still will not see a movement posted
--    on a variation; phase2b classifies that separately.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
),
docs AS (
  SELECT MIN(si.id::text) AS item_id,
         s.id AS sale_id,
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
mov AS (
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
)
SELECT 'sale_line_gap' AS section,
       d.invoice_no,
       d.sale_status,
       d.item_id::text,
       d.sale_id::text,
       d.product_id::text,
       COALESCE(d.variation_id::text, '') AS variation_id,
       COALESCE(d.sku, '') AS sku,
       d.line_count,
       ROUND(d.doc_qty, 4) AS document_qty,
       COALESCE(m.signed_qty, 0) AS movement_signed_qty,
       ROUND((d.doc_qty + COALESCE(m.signed_qty, 0))::numeric, 4) AS document_plus_signed,
       COALESCE(m.movement_rows, 0) AS movement_rows,
       d.business_date,
       d.posted_at
FROM docs d
LEFT JOIN mov m
  ON m.sale_id = d.sale_id
 AND m.product_id = d.product_id
 AND m.variation_id IS NOT DISTINCT FROM d.variation_id
WHERE ABS(d.doc_qty + COALESCE(m.signed_qty, 0)) > 0.01
ORDER BY d.invoice_no, d.sku, d.item_id;

-- 7. Received purchase lines vs purchase movements. Exceptions and grain notes.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
),
docs AS (
  SELECT MIN(pi.id::text) AS item_id,
         pu.id AS purchase_id,
         pu.po_no,
         pu.status::text AS purchase_status,
         pu.po_date AS business_date,
         pu.created_at AS posted_at,
         pi.product_id,
         pi.variation_id,
         MIN(pi.sku) AS sku,
         SUM(pi.quantity)::numeric AS doc_qty,
         COUNT(*)::bigint AS line_count,
         '' AS packing_type,
         '' AS packing_quantity,
         '' AS packing_unit
  FROM purchase_items pi
  JOIN purchases pu ON pu.id = pi.purchase_id
  JOIN china c ON c.id = pu.company_id
  WHERE lower(pu.status::text) IN ('final', 'received')
  GROUP BY pu.id, pu.po_no, pu.status, pu.po_date, pu.created_at, pi.product_id, pi.variation_id
),
mov AS (
  SELECT sm.reference_id AS purchase_id,
         sm.product_id,
         sm.variation_id,
         ROUND(SUM(sm.quantity)::numeric, 4) AS signed_qty
  FROM stock_movements sm
  JOIN china c ON c.id = sm.company_id
  WHERE lower(btrim(COALESCE(sm.movement_type, ''))) = 'purchase'
     OR lower(btrim(COALESCE(sm.reference_type, ''))) = 'purchase'
  GROUP BY sm.reference_id, sm.product_id, sm.variation_id
)
SELECT 'purchase_line_gap' AS section,
       d.po_no,
       d.purchase_status,
       d.item_id::text,
       d.purchase_id::text,
       d.product_id::text,
       COALESCE(d.variation_id::text, '') AS document_variation_id,
       COALESCE(d.sku, '') AS sku,
       d.line_count,
       ROUND(d.doc_qty, 4) AS document_qty,
       COALESCE(m.signed_qty, 0) AS movement_signed_qty,
       d.packing_type,
       d.packing_quantity,
       d.packing_unit,
       d.business_date,
       d.posted_at
FROM docs d
LEFT JOIN mov m
  ON m.purchase_id = d.purchase_id
 AND m.product_id = d.product_id
 AND m.variation_id IS NOT DISTINCT FROM d.variation_id
WHERE ABS(d.doc_qty - COALESCE(m.signed_qty, 0)) > 0.01
ORDER BY d.po_no, d.sku, d.item_id;

-- 8. Reversal candidates: positive sale-typed movements and explicit cancel/return rows.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
)
SELECT 'reversal_candidate' AS section,
       sm.id::text AS movement_id,
       p.sku,
       sm.product_id::text,
       COALESCE(sm.variation_id::text, '') AS variation_id,
       sm.movement_type,
       COALESCE(sm.reference_type, '') AS reference_type,
       COALESCE(sm.reference_id::text, '') AS reference_id,
       ROUND(sm.quantity::numeric, 4) AS quantity,
       sm.created_at AS posted_at,
       COALESCE(s.invoice_no, '') AS invoice_no,
       COALESCE(s.status::text, '') AS sale_status,
       s.invoice_date AS business_date
FROM stock_movements sm
JOIN china c ON c.id = sm.company_id
JOIN products p ON p.id = sm.product_id
LEFT JOIN sales s ON s.id = sm.reference_id
WHERE (
    lower(btrim(COALESCE(sm.movement_type, ''))) = 'sale' AND sm.quantity > 0
  )
  OR lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale_cancelled', 'sale_return', 'sell_return', 'purchase_return', 'purchase_cancelled')
  OR lower(btrim(COALESCE(sm.movement_type, ''))) LIKE '%cancel%'
  OR lower(btrim(COALESCE(sm.movement_type, ''))) LIKE '%void%'
ORDER BY p.sku, sm.created_at, sm.id;

-- 9. Returns recorded against the named sales.
WITH china AS (
  SELECT '30bd8592-3384-4f34-899a-f3907e336485'::uuid AS id
),
named AS (
  SELECT s.id, s.invoice_no
  FROM sales s
  JOIN china c ON c.id = s.company_id
  WHERE upper(btrim(COALESCE(s.invoice_no, ''))) IN ('SL-0028', 'SL-0031', 'SL-0037')
)
SELECT 'named_sale_return' AS section,
       n.invoice_no,
       sr.id::text AS return_id,
       sr.return_no,
       sr.status,
       sr.return_date AS business_date,
       sr.created_at AS posted_at,
       sri.id::text AS return_item_id,
       sri.product_id::text,
       COALESCE(sri.variation_id::text, '') AS variation_id,
       ROUND(COALESCE(sri.quantity, 0)::numeric, 4) AS quantity,
       COALESCE(sri.unit, '') AS line_unit
FROM sale_returns sr
JOIN named n ON n.id = sr.original_sale_id
LEFT JOIN sale_return_items sri ON sri.sale_return_id = sr.id
ORDER BY n.invoice_no, sr.created_at, sri.id;

ROLLBACK;
