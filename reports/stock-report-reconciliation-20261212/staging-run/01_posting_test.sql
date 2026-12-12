-- Proves complete_sale_stock_posting on an isolated database, then rolls back.
-- A missing sale raises. A final line with no movement posts one gap.
-- A second call posts nothing. A cancel posts one reversal. A sale_return row is ignored.
-- Combo parents are skipped. Selling price is not written as cost.
\set ON_ERROR_STOP on
BEGIN;

\ir ../../../migrations/20261212210000_complete_sale_stock_posting_finish.sql

DO $$
DECLARE
  v_company uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  v_branch uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  v_contact uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3';
  v_product uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4';
  v_combo uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5';
  v_sale uuid := 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6';
  v_n int;
  v_cost numeric;
  v_qty numeric;
BEGIN
  BEGIN
    PERFORM public.complete_sale_stock_posting('00000000-0000-4000-8000-000000000000');
    RAISE EXCEPTION 'expected missing sale';
  EXCEPTION WHEN OTHERS THEN
    IF SQLERRM NOT LIKE '%SALE_STOCK_NOT_FOUND%' THEN
      RAISE;
    END IF;
  END;

  INSERT INTO companies (id, name) VALUES (v_company, 'posting-test')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO branches (id, company_id, name) VALUES (v_branch, v_company, 'posting-test')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO contacts (id, company_id, type, name) VALUES (v_contact, v_company, 'customer', 'posting-test')
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO products (id, company_id, name, sku, cost_price, retail_price, is_combo_product)
  VALUES (v_product, v_company, 'Velvet', 'TEST-0014', 12.5, 400, false),
         (v_combo, v_company, 'Combo', 'TEST-COMBO', 9, 400, true)
  ON CONFLICT (id) DO NOTHING;
  INSERT INTO sales (
    id, company_id, branch_id, invoice_no, invoice_date, customer_id, customer_name,
    status, type, payment_status, subtotal, total
  ) VALUES (
    v_sale, v_company, v_branch, 'TEST-SL', DATE '2026-12-12', v_contact, 'posting-test',
    'final', 'invoice', 'unpaid', 3800, 3800
  );
  INSERT INTO sales_items (id, sale_id, product_id, product_name, sku, quantity, unit_price, total)
  VALUES
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10', v_sale, v_product, 'Velvet', 'TEST-0014', 3.5, 400, 1400),
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11', v_sale, v_product, 'Velvet', 'TEST-0014', 4.0, 400, 1600),
    ('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa12', v_sale, v_combo, 'Combo', 'TEST-COMBO', 2, 400, 800);

  v_n := public.complete_sale_stock_posting(v_sale);
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'expected 1 gap movement, got %', v_n;
  END IF;
  SELECT COUNT(*), MAX(unit_cost), SUM(quantity) INTO v_n, v_cost, v_qty
  FROM stock_movements
  WHERE reference_id = v_sale AND product_id = v_product;
  IF v_n <> 1 OR v_cost IS DISTINCT FROM 12.5 OR v_qty IS DISTINCT FROM -7.5 THEN
    RAISE EXCEPTION 'bad gap row count=% cost=% qty=%', v_n, v_cost, v_qty;
  END IF;
  IF EXISTS (SELECT 1 FROM stock_movements WHERE reference_id = v_sale AND product_id = v_combo) THEN
    RAISE EXCEPTION 'combo parent was posted';
  END IF;
  IF public.complete_sale_stock_posting(v_sale) <> 0 THEN
    RAISE EXCEPTION 'retry posted again';
  END IF;

  INSERT INTO stock_movements (company_id, branch_id, product_id, quantity, movement_type, reference_type, reference_id, unit_cost)
  VALUES (v_company, v_branch, v_product, 1, 'sale_return', 'sale_return', v_sale, 99);
  IF public.complete_sale_stock_posting(v_sale) <> 0 THEN
    RAISE EXCEPTION 'sale_return movement changed the sale gap';
  END IF;

  UPDATE sales SET status = 'cancelled' WHERE id = v_sale;
  IF public.complete_sale_stock_posting(v_sale) <> 1 THEN
    RAISE EXCEPTION 'cancel did not reverse once';
  END IF;
  SELECT SUM(quantity) INTO v_qty FROM stock_movements
  WHERE reference_id = v_sale AND product_id = v_product AND lower(movement_type) = 'sale';
  IF v_qty IS DISTINCT FROM 0 THEN
    RAISE EXCEPTION 'cancel net qty %', v_qty;
  END IF;
  IF public.complete_sale_stock_posting(v_sale) <> 0 THEN
    RAISE EXCEPTION 'second cancel posted again';
  END IF;
END $$;

ROLLBACK;
