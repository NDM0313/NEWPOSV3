-- Verify ledger totals. app.stock_repair_expect = repaired | original
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL default_transaction_read_only = on;

DO $$
DECLARE
  v_mode text := COALESCE(current_setting('app.stock_repair_expect', true), 'repaired');
  v_velvet numeric;
  v_tr numeric;
  v_expect_v numeric;
  v_expect_t numeric;
BEGIN
  SELECT ROUND(SUM(quantity)::numeric, 2) INTO v_velvet
  FROM stock_movements
  WHERE product_id = '71c8a39d-b31f-458b-801f-34c964fb9cb1';
  SELECT ROUND(SUM(quantity)::numeric, 2) INTO v_tr
  FROM stock_movements
  WHERE product_id = '45e72f65-67aa-48b9-8e3b-2533f543e86b';
  IF v_mode = 'original' THEN
    v_expect_v := 30988.67;
    v_expect_t := 733.50;
  ELSE
    v_expect_v := 27004.57;
    v_expect_t := 397.50;
  END IF;
  IF v_velvet IS DISTINCT FROM v_expect_v OR v_tr IS DISTINCT FROM v_expect_t THEN
    RAISE EXCEPTION 'VERIFY_FAILED mode % velvet % (want %) tr % (want %)', v_mode, v_velvet, v_expect_v, v_tr, v_expect_t;
  END IF;
END $$;

SELECT 'verify_ok' AS section, current_setting('app.stock_repair_expect', true) AS mode;
ROLLBACK;
