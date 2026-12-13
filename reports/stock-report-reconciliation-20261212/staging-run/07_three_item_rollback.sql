-- Deletes only the three repair movements, and only if their notes still match.
\set ON_ERROR_STOP on
\if :{?ALLOW_THREE_ITEM_ROLLBACK}
\else
\echo Refusing. Re-run with -v ALLOW_THREE_ITEM_ROLLBACK=yes
DO $$ BEGIN RAISE EXCEPTION 'REFUSED: set -v ALLOW_THREE_ITEM_ROLLBACK=yes'; END $$;
\endif
SELECT CASE WHEN :'ALLOW_THREE_ITEM_ROLLBACK' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;
DO $$
BEGIN
  IF to_regclass('erp_repair.stock_repair_20261212_balance_snapshot') IS NULL THEN
    RAISE EXCEPTION 'STOP: 04 balance snapshot is missing; refusing to delete movements';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM stock_movements
    WHERE id IN (
      'c0281725-0607-4000-a001-226556ab3f95',
      'c0312258-0246-4000-a001-3f3a3556f41c',
      'c0320336-b109-4000-a001-ed87de3ba322'
    )
    AND notes LIKE 'repair_run:CKPT-20261212-STOCK-36 sale_item:%'
  ) THEN
    RAISE EXCEPTION 'STOP: no repair movements to roll back; refusing to write a stale balance snapshot';
  END IF;
END $$;
DELETE FROM stock_movements
WHERE id IN (
  'c0281725-0607-4000-a001-226556ab3f95',
  'c0312258-0246-4000-a001-3f3a3556f41c',
  'c0320336-b109-4000-a001-ed87de3ba322'
)
AND notes LIKE 'repair_run:CKPT-20261212-STOCK-36 sale_item:%';

-- Triggers on that delete move balances again. Put back the pre-insert snapshot from 04.
UPDATE products p
SET current_stock = s.qty
FROM erp_repair.stock_repair_20261212_balance_snapshot s
WHERE s.source = 'products.current_stock' AND p.id = s.product_id;

UPDATE product_variations v
SET stock = s.qty
FROM erp_repair.stock_repair_20261212_balance_snapshot s
WHERE s.source = 'product_variations.stock' AND v.id = s.variation_id;

UPDATE inventory_balance ib
SET qty = s.qty,
    boxes = s.boxes,
    pieces = s.pieces
FROM erp_repair.stock_repair_20261212_balance_snapshot s
WHERE s.source = 'inventory_balance' AND ib.id::text = s.row_key;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM erp_repair.stock_repair_20261212_balance_snapshot
    WHERE source = 'products.current_stock'
  ) THEN
    RAISE EXCEPTION 'STOP: 04 balance snapshot is missing; balances were not restored';
  END IF;
END $$;
-- One-shot: a used snapshot cannot be written back again later.
DELETE FROM erp_repair.stock_repair_20261212_balance_snapshot;
COMMIT;
