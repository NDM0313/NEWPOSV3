-- OPTIONAL historical repair for three confirmed missing sale movements. DO NOT RUN.
-- 2026-12-12 18:23 UTC read (prod_readonly_phase2b.sql): 80 rows are grain mismatches
-- (the product total already matches; the movement is on a variation and the document
-- variation is NULL). Only these three final lines have zero movements:
--   SL-0028 item 06070a64-770b-4263-92b3-226556ab3f95  qty 1725.60  variation NULL
--   SL-0031 item 02469151-3a15-4880-bbbc-3f3a3556f41c  qty 2258.50  variation NULL
--   SL-0032 item b1094207-be44-429f-bef0-ed87de3ba322  qty 336.00   variation df6daa8a-4790-49c4-8820-de568ff9bfd7
-- Company DIN CHINA 30bd8592-3384-4f34-899a-f3907e336485.
-- This file inserts those three outward movements and then ROLLBACK.
-- A committed run would also move inventory_balance through the existing movement
-- sync trigger. It does not post a journal: the adjustment trigger ignores SALE.
-- Gate 4 stays closed. Do not change ROLLBACK to COMMIT in this file.
-- Packing box and piece counts are not written. Grain mismatches are not rewritten.

\set ON_ERROR_STOP on

BEGIN;

DO $$
BEGIN
  IF COALESCE(current_setting('app.stock_report_repair_confirm', true), '')
     IS DISTINCT FROM 'YES_INSERT_THREE_MISSING_SALE_MOVEMENTS' THEN
    RAISE EXCEPTION 'REFUSED: set app.stock_report_repair_confirm only after a separate owner approval';
  END IF;
  IF current_database() = 'stock_report_staging' THEN
    RAISE EXCEPTION 'REFUSED: this package is for the reviewed production ids, not the synthetic staging database';
  END IF;
END $$;

DO $$
DECLARE
  v_bad int;
BEGIN
  WITH expected(item_id, sale_id, product_id, variation_id, qty, unit_price) AS (
    VALUES
      ('06070a64-770b-4263-92b3-226556ab3f95'::uuid, '2ba50783-d861-4bf7-9dd4-ff3faf6d4049'::uuid, '71c8a39d-b31f-458b-801f-34c964fb9cb1'::uuid, NULL::uuid, 1725.60::numeric, 350::numeric),
      ('02469151-3a15-4880-bbbc-3f3a3556f41c'::uuid, '1d7750af-2ef8-4959-99ca-ad4291495508'::uuid, '71c8a39d-b31f-458b-801f-34c964fb9cb1'::uuid, NULL::uuid, 2258.50::numeric, 350::numeric),
      ('b1094207-be44-429f-bef0-ed87de3ba322'::uuid, '87abb7e9-10f5-48a4-92ed-ceb93e60dfdd'::uuid, '45e72f65-67aa-48b9-8e3b-2533f543e86b'::uuid, 'df6daa8a-4790-49c4-8820-de568ff9bfd7'::uuid, 336.00::numeric, NULL::numeric)
  )
  SELECT COUNT(*) INTO v_bad
  FROM expected e
  LEFT JOIN sales_items si ON si.id = e.item_id
  LEFT JOIN sales s ON s.id = e.sale_id
  WHERE si.id IS NULL
     OR s.id IS NULL
     OR si.sale_id IS DISTINCT FROM e.sale_id
     OR si.product_id IS DISTINCT FROM e.product_id
     OR si.variation_id IS DISTINCT FROM e.variation_id
     OR s.company_id IS DISTINCT FROM '30bd8592-3384-4f34-899a-f3907e336485'::uuid
     OR lower(s.status::text) IS DISTINCT FROM 'final'
     OR ABS(si.quantity - e.qty) > 0.001
     OR (e.unit_price IS NOT NULL AND ABS(COALESCE(si.unit_price, 0) - e.unit_price) > 0.001)
     OR EXISTS (
       SELECT 1 FROM stock_movements sm
       WHERE sm.reference_id = e.sale_id
         AND sm.company_id = s.company_id
     );

  IF v_bad <> 0 THEN
    RAISE EXCEPTION 'REFUSED: a line no longer matches the 2026-12-12 18:23 UTC snapshot, or a movement already exists';
  END IF;
END $$;

INSERT INTO stock_movements (
  id, company_id, branch_id, product_id, variation_id,
  quantity, unit_cost, total_cost, movement_type,
  reference_type, reference_id, notes, created_at
)
SELECT
  v.movement_id,
  s.company_id,
  s.branch_id,
  si.product_id,
  si.variation_id,
  -si.quantity,
  COALESCE(si.unit_price, 0),
  COALESCE(si.unit_price, 0) * si.quantity,
  'SALE',
  'sale',
  s.id,
  'Historical repair ' || s.invoice_no || ' item ' || si.id::text,
  s.created_at
FROM (
  VALUES
    ('c0281725-0607-4000-a001-226556ab3f95'::uuid, '06070a64-770b-4263-92b3-226556ab3f95'::uuid),
    ('c0312258-0246-4000-a001-3f3a3556f41c'::uuid, '02469151-3a15-4880-bbbc-3f3a3556f41c'::uuid),
    ('c0320336-b109-4000-a001-ed87de3ba322'::uuid, 'b1094207-be44-429f-bef0-ed87de3ba322'::uuid)
) AS v(movement_id, item_id)
JOIN sales_items si ON si.id = v.item_id
JOIN sales s ON s.id = si.sale_id;

-- Nothing is saved. Replacing this ROLLBACK is a separate approval.
ROLLBACK;
