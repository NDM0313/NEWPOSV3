-- One transaction. Inserts the missing sale movements or aborts.
-- Default is all three. -v EXCLUDE_SL0028=1 posts only SL-0031 and SL-0032.
-- Does not touch the other 80 grain mismatches, journals, or any other sale.
\set ON_ERROR_STOP on
\if :{?ALLOW_THREE_ITEM_REPAIR}
\else
\echo Refusing. Re-run with -v ALLOW_THREE_ITEM_REPAIR=yes
DO $$ BEGIN RAISE EXCEPTION 'REFUSED: set -v ALLOW_THREE_ITEM_REPAIR=yes'; END $$;
\endif
SELECT CASE WHEN :'ALLOW_THREE_ITEM_REPAIR' = 'yes' THEN 1 ELSE 1 / 0 END;
\if :{?ALLOW_PENDING_SHIPPING_SL0028}
SELECT set_config('repair.allow_pending_sl0028', :'ALLOW_PENDING_SHIPPING_SL0028', false);
\else
SELECT set_config('repair.allow_pending_sl0028', '0', false);
\endif
\if :{?EXCLUDE_SL0028}
SELECT set_config('repair.exclude_sl0028', :'EXCLUDE_SL0028', false);
\else
SELECT set_config('repair.exclude_sl0028', '0', false);
\endif
DO $$
BEGIN
  IF current_setting('repair.exclude_sl0028', true) = '1'
     AND current_setting('repair.allow_pending_sl0028', true) = '1' THEN
    RAISE EXCEPTION 'REFUSED: set only one of -v ALLOW_PENDING_SHIPPING_SL0028=1 or -v EXCLUDE_SL0028=1';
  END IF;
END $$;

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
    SELECT 1 FROM stock_repair_before
    WHERE lower(status) IS DISTINCT FROM 'final'
  ) THEN
    RAISE EXCEPTION 'STOP: a source sale is not final';
  END IF;
  IF current_setting('repair.exclude_sl0028', true) IS DISTINCT FROM '1' AND EXISTS (
    SELECT 1
    FROM sales s
    JOIN stock_repair_before b ON b.sale_id = s.id
    WHERE lower(COALESCE(s.shipping_status::text, '')) = 'pending'
      AND NOT (
        s.id = '2ba50783-d861-4bf7-9dd4-ff3faf6d4049'
        AND current_setting('repair.allow_pending_sl0028', true) = '1'
      )
  ) THEN
    RAISE EXCEPTION 'STOP: shipping_status is pending. SL-0028 is pending. Re-run with -v ALLOW_PENDING_SHIPPING_SL0028=1, or -v EXCLUDE_SL0028=1 to post only SL-0031 and SL-0032.';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM sales s
    JOIN stock_repair_before b ON b.sale_id = s.id
    WHERE s.id <> '2ba50783-d861-4bf7-9dd4-ff3faf6d4049'
      AND lower(COALESCE(s.shipping_status::text, '')) = 'pending'
  ) THEN
    RAISE EXCEPTION 'STOP: a sale other than SL-0028 has pending shipping';
  END IF;

  CREATE TEMP TABLE stock_repair_included ON COMMIT DROP AS
  SELECT * FROM stock_repair_before
  WHERE NOT (
    current_setting('repair.exclude_sl0028', true) = '1'
    AND item_id = '06070a64-770b-4263-92b3-226556ab3f95'
  );

  SELECT COUNT(*) INTO v_n FROM stock_repair_included;
  IF v_n NOT IN (2, 3) THEN
    RAISE EXCEPTION 'STOP: expected 2 or 3 included lines, found %', v_n;
  END IF;
  SELECT COUNT(*) INTO v_n
  FROM stock_movements sm
  JOIN stock_repair_included b ON b.sale_id = sm.reference_id AND b.product_id = sm.product_id
  WHERE lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
    AND lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled');
  IF v_n = (SELECT COUNT(*) FROM stock_repair_included) THEN
    RAISE EXCEPTION 'NO-OP exit 3: repair movements already exist for this set; no rows changed';
  END IF;
  IF v_n > 0 THEN
    RAISE EXCEPTION 'STOP: some included lines already have movements and some do not';
  END IF;
END $$;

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

CREATE TABLE IF NOT EXISTS erp_repair.stock_repair_20261212_balance_snapshot (
  source text NOT NULL,
  row_key text NOT NULL,
  product_id uuid,
  variation_id uuid,
  branch_id uuid,
  qty numeric,
  boxes numeric,
  pieces numeric,
  captured_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source, row_key)
);
REVOKE ALL ON TABLE erp_repair.stock_repair_20261212_balance_snapshot FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE erp_repair.stock_repair_20261212_balance_snapshot FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE erp_repair.stock_repair_20261212_balance_snapshot FROM authenticated';
  END IF;
END $$;
DELETE FROM erp_repair.stock_repair_20261212_balance_snapshot;

INSERT INTO erp_repair.stock_repair_20261212_balance_snapshot (source, row_key, product_id, qty)
SELECT 'products.current_stock', p.id::text, p.id, p.current_stock
FROM products p
WHERE p.id IN (SELECT product_id FROM stock_repair_included);

INSERT INTO erp_repair.stock_repair_20261212_balance_snapshot (source, row_key, product_id, variation_id, qty)
SELECT 'product_variations.stock', v.id::text, v.product_id, v.id, v.stock
FROM product_variations v
WHERE v.id IN (SELECT variation_id FROM stock_repair_included WHERE variation_id IS NOT NULL);

INSERT INTO erp_repair.stock_repair_20261212_balance_snapshot (source, row_key, product_id, branch_id, qty, boxes, pieces)
SELECT 'inventory_balance', ib.id::text, ib.product_id, ib.branch_id, ib.qty, ib.boxes, ib.pieces
FROM inventory_balance ib
WHERE ib.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
  AND ib.product_id IN (SELECT product_id FROM stock_repair_included);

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
WHERE s.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
  AND si.id IN (SELECT item_id FROM stock_repair_included);

DO $$
DECLARE
  v_n int;
  v_expect int;
BEGIN
  v_expect := CASE WHEN current_setting('repair.exclude_sl0028', true) = '1' THEN 2 ELSE 3 END;
  SELECT COUNT(*) INTO v_n FROM stock_movements
  WHERE id IN (
    'c0312258-0246-4000-a001-3f3a3556f41c',
    'c0320336-b109-4000-a001-ed87de3ba322'
  ) OR (
    v_expect = 3 AND id = 'c0281725-0607-4000-a001-226556ab3f95'
  );
  IF v_n <> v_expect THEN
    RAISE EXCEPTION 'STOP: expected % repair movements, found %', v_expect, v_n;
  END IF;
  IF v_expect = 2 AND EXISTS (
    SELECT 1 FROM stock_movements WHERE id = 'c0281725-0607-4000-a001-226556ab3f95'
  ) THEN
    RAISE EXCEPTION 'STOP: EXCLUDE_SL0028 inserted SL-0028';
  END IF;
END $$;

COMMIT;
