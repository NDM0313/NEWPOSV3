-- Run only after 05_three_item_verify shows the three movements.
-- Updates inventory_balance.qty for Velvet 0014 and TR 0003-3 from stock_movements.
-- Does not touch journals or any other product.
\set ON_ERROR_STOP on
\if :{?ALLOW_CACHE_RECONCILE}
\else
\echo Refusing. Re-run with -v ALLOW_CACHE_RECONCILE=yes
\quit 2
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
  IF v_n <> 3 THEN
    RAISE EXCEPTION 'STOP: cache repair requires the three movements first';
  END IF;
END $$;

UPDATE inventory_balance ib
SET qty = src.qty, updated_at = now()
FROM (
  SELECT sm.company_id, sm.product_id, sm.branch_id, SUM(sm.quantity) AS qty
  FROM stock_movements sm
  JOIN products p ON p.id = sm.product_id
  WHERE p.company_id = '30bd8592-3384-4f34-899a-f3907e336485'
    AND p.sku IN ('0014', '0003-3')
  GROUP BY sm.company_id, sm.product_id, sm.branch_id
) src
WHERE ib.company_id = src.company_id
  AND ib.product_id = src.product_id
  AND ib.branch_id IS NOT DISTINCT FROM src.branch_id;
COMMIT;
