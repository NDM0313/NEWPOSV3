-- Restores inventory_balance, products.current_stock, and product_variations.stock
-- to the values snapshotted by 06. Does not delete the repair movements.
\set ON_ERROR_STOP on
\if :{?ALLOW_CACHE_ROLLBACK}
\else
\echo Refusing. Re-run with -v ALLOW_CACHE_ROLLBACK=yes
DO $$ BEGIN RAISE EXCEPTION 'REFUSED: set -v ALLOW_CACHE_ROLLBACK=yes'; END $$;
\endif
SELECT CASE WHEN :'ALLOW_CACHE_ROLLBACK' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM erp_repair.stock_repair_20261212_cache_snapshot) THEN
    RAISE EXCEPTION 'STOP: 06 cache snapshot is missing';
  END IF;
END $$;

UPDATE products p
SET current_stock = s.qty
FROM erp_repair.stock_repair_20261212_cache_snapshot s
WHERE s.source = 'products.current_stock' AND p.id = s.product_id;

UPDATE product_variations v
SET stock = s.qty
FROM erp_repair.stock_repair_20261212_cache_snapshot s
WHERE s.source = 'product_variations.stock' AND v.id = s.variation_id;

UPDATE inventory_balance ib
SET qty = s.qty, boxes = s.boxes, pieces = s.pieces
FROM erp_repair.stock_repair_20261212_cache_snapshot s
WHERE s.source = 'inventory_balance' AND ib.id::text = s.row_key;
-- One-shot: a used cache snapshot cannot be written back again later.
DELETE FROM erp_repair.stock_repair_20261212_cache_snapshot;
COMMIT;
