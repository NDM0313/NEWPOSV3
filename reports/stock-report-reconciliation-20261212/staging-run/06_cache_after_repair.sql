-- Run only after 05 shows the 2-item or 3-item movements.
-- Sets inventory_balance, products.current_stock, and product_variations.stock
-- for the repaired product, variation, and branch rows only.
-- Snapshots those values first. Undo with 11_cache_rollback.sql.
-- Does not touch journals or any other product.
\set ON_ERROR_STOP on
\if :{?ALLOW_CACHE_RECONCILE}
\else
\echo Refusing. Re-run with -v ALLOW_CACHE_RECONCILE=yes
DO $$ BEGIN RAISE EXCEPTION 'REFUSED: set -v ALLOW_CACHE_RECONCILE=yes'; END $$;
\endif
SELECT CASE WHEN :'ALLOW_CACHE_RECONCILE' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;
DO $$
DECLARE v_n int;
BEGIN
  SELECT COUNT(*) INTO v_n FROM stock_movements WHERE id IN (
    'c0281725-0607-4000-a001-226556ab3f95',
    'c0312258-0246-4000-a001-3f3a3556f41c',
    'c0320336-b109-4000-a001-ed87de3ba322'
  );
  IF v_n NOT IN (2, 3) THEN
    RAISE EXCEPTION 'STOP: cache repair requires the 2-item or 3-item movements, found %', v_n;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM stock_movements WHERE id = 'c0312258-0246-4000-a001-3f3a3556f41c')
     OR NOT EXISTS (SELECT 1 FROM stock_movements WHERE id = 'c0320336-b109-4000-a001-ed87de3ba322') THEN
    RAISE EXCEPTION 'STOP: SL-0031 or SL-0032 movement is missing';
  END IF;
END $$;

CREATE TEMP TABLE stock_repair_affected ON COMMIT DROP AS
SELECT DISTINCT sm.company_id, sm.product_id, sm.variation_id, sm.branch_id
FROM stock_movements sm
WHERE sm.id IN (
  'c0281725-0607-4000-a001-226556ab3f95',
  'c0312258-0246-4000-a001-3f3a3556f41c',
  'c0320336-b109-4000-a001-ed87de3ba322'
);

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
CREATE TABLE IF NOT EXISTS erp_repair.stock_repair_20261212_cache_snapshot (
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
REVOKE ALL ON TABLE erp_repair.stock_repair_20261212_cache_snapshot FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE erp_repair.stock_repair_20261212_cache_snapshot FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE erp_repair.stock_repair_20261212_cache_snapshot FROM authenticated';
  END IF;
END $$;
DELETE FROM erp_repair.stock_repair_20261212_cache_snapshot;

INSERT INTO erp_repair.stock_repair_20261212_cache_snapshot (source, row_key, product_id, qty)
SELECT 'products.current_stock', p.id::text, p.id, p.current_stock
FROM products p
WHERE p.id IN (SELECT product_id FROM stock_repair_affected);

INSERT INTO erp_repair.stock_repair_20261212_cache_snapshot (source, row_key, product_id, variation_id, qty)
SELECT 'product_variations.stock', v.id::text, v.product_id, v.id, v.stock
FROM product_variations v
WHERE v.id IN (SELECT variation_id FROM stock_repair_affected WHERE variation_id IS NOT NULL);

INSERT INTO erp_repair.stock_repair_20261212_cache_snapshot (source, row_key, product_id, branch_id, qty, boxes, pieces)
SELECT 'inventory_balance', ib.id::text, ib.product_id, ib.branch_id, ib.qty, ib.boxes, ib.pieces
FROM inventory_balance ib
JOIN stock_repair_affected a
  ON a.product_id = ib.product_id
 AND a.company_id = ib.company_id
 AND a.branch_id IS NOT DISTINCT FROM ib.branch_id;

UPDATE inventory_balance ib
SET qty = src.qty, updated_at = now()
FROM (
  SELECT sm.company_id, sm.product_id, sm.branch_id, SUM(sm.quantity) AS qty
  FROM stock_movements sm
  JOIN stock_repair_affected a
    ON a.product_id = sm.product_id
   AND a.company_id = sm.company_id
   AND a.branch_id IS NOT DISTINCT FROM sm.branch_id
  GROUP BY sm.company_id, sm.product_id, sm.branch_id
) src
WHERE ib.company_id = src.company_id
  AND ib.product_id = src.product_id
  AND ib.branch_id IS NOT DISTINCT FROM src.branch_id;

UPDATE products p
SET current_stock = src.qty
FROM (
  SELECT sm.product_id, SUM(sm.quantity) AS qty
  FROM stock_movements sm
  WHERE sm.product_id IN (SELECT product_id FROM stock_repair_affected)
    AND sm.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
  GROUP BY sm.product_id
) src
WHERE p.id = src.product_id;

UPDATE product_variations v
SET stock = src.qty
FROM (
  SELECT sm.variation_id, SUM(sm.quantity) AS qty
  FROM stock_movements sm
  WHERE sm.variation_id IN (SELECT variation_id FROM stock_repair_affected WHERE variation_id IS NOT NULL)
    AND sm.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
  GROUP BY sm.variation_id
) src
WHERE v.id = src.variation_id;

COMMIT;
