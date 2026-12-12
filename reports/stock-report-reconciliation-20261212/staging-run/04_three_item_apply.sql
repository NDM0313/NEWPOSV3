-- One transaction. Inserts the three missing sale movements or aborts.
-- Does not touch the other 80 grain mismatches, journals, or any other sale.
\set ON_ERROR_STOP on
\if :{?ALLOW_THREE_ITEM_REPAIR}
\else
\echo Refusing. Re-run with -v ALLOW_THREE_ITEM_REPAIR=yes
\quit 2
\endif
SELECT CASE WHEN :'ALLOW_THREE_ITEM_REPAIR' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;

CREATE TEMP TABLE stock_repair_before ON COMMIT DROP AS
SELECT si.id AS item_id, s.id AS sale_id, s.invoice_no, s.status::text AS status,
       s.company_id, si.product_id, si.variation_id, si.quantity, si.packing_details
FROM sales_items si
JOIN sales s ON s.id = si.sale_id
WHERE si.id IN (
  '06070a64-770b-4263-92b3-226556ab3f95',
  '02469151-3a15-4880-bbbc-3f3a3556f41c',
  'b1094207-be44-429f-bef0-ed87de3ba322'
);

LOCK TABLE sales IN ROW SHARE MODE;
SELECT id FROM sales WHERE id IN (
  '2ba50783-d861-4bf7-9dd4-ff3faf6d4049',
  '1d7750af-2ef8-4959-99ca-ad4291495508',
  '87abb7e9-10f5-48a4-92ed-ceb93e60dfdd'
) FOR UPDATE;
SELECT id FROM sales_items WHERE id IN (
  '06070a64-770b-4263-92b3-226556ab3f95',
  '02469151-3a15-4880-bbbc-3f3a3556f41c',
  'b1094207-be44-429f-bef0-ed87de3ba322'
) FOR UPDATE;

DO $$
DECLARE
  v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n FROM stock_repair_before;
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'STOP: expected 3 source lines, found %', v_n;
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM stock_repair_before
    WHERE item_id = '06070a64-770b-4263-92b3-226556ab3f95'
      AND sale_id = '2ba50783-d861-4bf7-9dd4-ff3faf6d4049'
      AND company_id = '30bd8592-3384-4f34-899a-f3907e336485'
      AND quantity = 1725.60
  ) OR NOT EXISTS (
    SELECT 1 FROM stock_repair_before
    WHERE item_id = '02469151-3a15-4880-bbbc-3f3a3556f41c'
      AND sale_id = '1d7750af-2ef8-4959-99ca-ad4291495508'
      AND quantity = 2258.50
  ) OR NOT EXISTS (
    SELECT 1 FROM stock_repair_before
    WHERE item_id = 'b1094207-be44-429f-bef0-ed87de3ba322'
      AND sale_id = '87abb7e9-10f5-48a4-92ed-ceb93e60dfdd'
      AND quantity = 336
      AND variation_id = 'df6daa8a-4790-49c4-8820-de568ff9bfd7'
  ) THEN
    RAISE EXCEPTION 'STOP: source drift. Snapshot stays in stock_repair_before for this transaction only.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM stock_movements sm
    JOIN stock_repair_before b ON b.sale_id = sm.reference_id AND b.product_id = sm.product_id
    WHERE lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
      AND lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled')
  ) THEN
    RAISE EXCEPTION 'STOP: a sale movement already exists for one of these lines';
  END IF;
END $$;

INSERT INTO stock_movements (
  id, company_id, branch_id, product_id, variation_id,
  quantity, unit_cost, total_cost, movement_type, reference_type, reference_id,
  notes, created_at, box_change, piece_change
)
SELECT
  v.movement_id,
  s.company_id,
  s.branch_id,
  si.product_id,
  si.variation_id,
  -si.quantity,
  COALESCE(p.cost_price, 0),
  COALESCE(p.cost_price, 0) * si.quantity,
  'SALE',
  'sale',
  s.id,
  'repair_run:CKPT-20261212-STOCK-36 sale_item:' || si.id::text,
  s.invoice_date::timestamptz,
  CASE WHEN NULLIF(si.packing_details->>'total_boxes', '') IS NULL THEN NULL
       ELSE -(si.packing_details->>'total_boxes')::numeric END,
  CASE WHEN NULLIF(si.packing_details->>'total_pieces', '') IS NULL THEN NULL
       ELSE -(si.packing_details->>'total_pieces')::numeric END
FROM (
  VALUES
    ('c0281725-0607-4000-a001-226556ab3f95'::uuid, '06070a64-770b-4263-92b3-226556ab3f95'::uuid),
    ('c0312258-0246-4000-a001-3f3a3556f41c'::uuid, '02469151-3a15-4880-bbbc-3f3a3556f41c'::uuid),
    ('c0320336-b109-4000-a001-ed87de3ba322'::uuid, 'b1094207-be44-429f-bef0-ed87de3ba322'::uuid)
) AS v(movement_id, item_id)
JOIN sales_items si ON si.id = v.item_id
JOIN sales s ON s.id = si.sale_id
JOIN products p ON p.id = si.product_id
WHERE s.company_id = '30bd8592-3384-4f34-899a-f3907e336485';

DO $$
DECLARE v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n FROM stock_movements
  WHERE id IN (
    'c0281725-0607-4000-a001-226556ab3f95',
    'c0312258-0246-4000-a001-3f3a3556f41c',
    'c0320336-b109-4000-a001-ed87de3ba322'
  );
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'STOP: expected 3 repair movements, found %', v_n;
  END IF;
END $$;

COMMIT;
