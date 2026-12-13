-- Accepts either the 3-item set or the 2-item set (SL-0031 + SL-0032, SL-0028 excluded).
-- 2-item ledger: 0014 = 30988.67 - 2258.50 = 28730.17 (29 movements).
-- 3-item ledger: 0014 = 30988.67 - 1725.60 - 2258.50 = 27004.57 (30 movements).
-- Both: 0003-3 = 733.50 - 336 = 397.50 (33 movements).
-- Variation df6daa8a = 2632.35 - 336 = 2296.35.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT id, product_id, variation_id, quantity, unit_cost, box_change, piece_change, notes
FROM stock_movements
WHERE id IN (
  'c0281725-0607-4000-a001-226556ab3f95',
  'c0312258-0246-4000-a001-3f3a3556f41c',
  'c0320336-b109-4000-a001-ed87de3ba322'
)
ORDER BY id;

DO $$
DECLARE
  v_n int;
  v_has28 boolean;
  v_qty numeric;
  v_count int;
BEGIN
  SELECT COUNT(*) INTO v_n FROM stock_movements WHERE id IN (
    'c0281725-0607-4000-a001-226556ab3f95',
    'c0312258-0246-4000-a001-3f3a3556f41c',
    'c0320336-b109-4000-a001-ed87de3ba322'
  );
  SELECT EXISTS (
    SELECT 1 FROM stock_movements WHERE id = 'c0281725-0607-4000-a001-226556ab3f95'
  ) INTO v_has28;
  IF v_n = 2 AND v_has28 THEN
    RAISE EXCEPTION 'STOP: 2 repair rows include SL-0028 and omit another line';
  END IF;
  IF v_n NOT IN (2, 3) THEN
    RAISE EXCEPTION 'STOP: expected 2 or 3 repair movements, found %', v_n;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM stock_movements WHERE id = 'c0312258-0246-4000-a001-3f3a3556f41c')
     OR NOT EXISTS (SELECT 1 FROM stock_movements WHERE id = 'c0320336-b109-4000-a001-ed87de3ba322') THEN
    RAISE EXCEPTION 'STOP: SL-0031 or SL-0032 movement is missing';
  END IF;

  SELECT COALESCE(SUM(sm.quantity), 0), COUNT(*) INTO v_qty, v_count
  FROM stock_movements sm
  JOIN products p ON p.id = sm.product_id
  WHERE p.company_id = '30bd8592-3384-4f34-899a-f3907e336485' AND p.sku = '0014';
  IF v_has28 THEN
    IF abs(v_qty - 27004.57) > 0.001 OR v_count <> 30 THEN
      RAISE EXCEPTION 'STOP: 3-item 0014 expected 27004.57 / 30, got % / %', v_qty, v_count;
    END IF;
  ELSE
    IF abs(v_qty - 28730.17) > 0.001 OR v_count <> 29 THEN
      RAISE EXCEPTION 'STOP: 2-item 0014 expected 28730.17 / 29, got % / %', v_qty, v_count;
    END IF;
  END IF;

  SELECT COALESCE(SUM(sm.quantity), 0), COUNT(*) INTO v_qty, v_count
  FROM stock_movements sm
  JOIN products p ON p.id = sm.product_id
  WHERE p.company_id = '30bd8592-3384-4f34-899a-f3907e336485' AND p.sku = '0003-3';
  IF abs(v_qty - 397.50) > 0.001 OR v_count <> 33 THEN
    RAISE EXCEPTION 'STOP: 0003-3 expected 397.50 / 33, got % / %', v_qty, v_count;
  END IF;

  SELECT COALESCE(SUM(quantity), 0) INTO v_qty
  FROM stock_movements
  WHERE company_id = '30bd8592-3384-4f34-899a-f3907e336485'
    AND variation_id = 'df6daa8a-4790-49c4-8820-de568ff9bfd7';
  IF abs(v_qty - 2296.35) > 0.001 THEN
    RAISE EXCEPTION 'STOP: variation df6daa8a expected 2296.35 (2632.35 - 336), got %', v_qty;
  END IF;
END $$;
ROLLBACK;
