-- Local staging only. Proves a sale inserted already final posts stock at commit,
-- and a draft that later becomes final still posts once.
-- Refuses every database except stock_report_staging. Does not touch production.

\set ON_ERROR_STOP on

DO $$
BEGIN
  IF current_database() <> 'stock_report_staging' THEN
    RAISE EXCEPTION 'STOCK_REPORT_POSTING_FIXTURE_REFUSED database=%', current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS sales (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  branch_id uuid,
  status text,
  invoice_no text,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sales_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id uuid NOT NULL,
  product_id uuid NOT NULL,
  variation_id uuid,
  quantity numeric,
  unit_price numeric
);

ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS unit_cost numeric;
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS total_cost numeric;
ALTER TABLE stock_movements ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE stock_movements ALTER COLUMN id SET DEFAULT gen_random_uuid();

\ir ../../migrations/20261212190000_sale_final_stock_on_insert.sql

BEGIN;

INSERT INTO sales (id, company_id, status, invoice_no)
VALUES ('a1000000-0000-4000-8000-000000000028', '11111111-1111-1111-1111-111111111111', 'final', 'ST-FINAL-INSERT');
INSERT INTO sales_items (sale_id, product_id, quantity, unit_price)
VALUES ('a1000000-0000-4000-8000-000000000028', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 12.5, 40);

DO $$
DECLARE v_count int;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM stock_movements
  WHERE reference_id = 'a1000000-0000-4000-8000-000000000028';
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'deferred insert trigger posted before commit, count=%', v_count;
  END IF;
END $$;

COMMIT;

DO $$
DECLARE v_qty numeric;
BEGIN
  SELECT SUM(quantity) INTO v_qty
  FROM stock_movements
  WHERE reference_id = 'a1000000-0000-4000-8000-000000000028'
    AND lower(movement_type) = 'sale';
  IF v_qty IS DISTINCT FROM -12.5 THEN
    RAISE EXCEPTION 'insert-as-final did not post -12.5, got %', v_qty;
  END IF;
END $$;

BEGIN;

INSERT INTO sales (id, company_id, status, invoice_no)
VALUES ('a1000000-0000-4000-8000-000000000031', '11111111-1111-1111-1111-111111111111', 'draft', 'ST-DRAFT');
INSERT INTO sales_items (sale_id, product_id, quantity, unit_price)
VALUES ('a1000000-0000-4000-8000-000000000031', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 4, 10);
UPDATE sales SET status = 'final' WHERE id = 'a1000000-0000-4000-8000-000000000031';
UPDATE sales SET invoice_no = 'ST-DRAFT-AGAIN' WHERE id = 'a1000000-0000-4000-8000-000000000031';

DO $$
DECLARE v_count int;
BEGIN
  SELECT COUNT(*) INTO v_count
  FROM stock_movements
  WHERE reference_id = 'a1000000-0000-4000-8000-000000000031'
    AND lower(movement_type) = 'sale';
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'draft-to-final posted % sale rows', v_count;
  END IF;
END $$;

COMMIT;

DELETE FROM stock_movements
WHERE reference_id IN (
  'a1000000-0000-4000-8000-000000000028',
  'a1000000-0000-4000-8000-000000000031'
);
DELETE FROM sales_items
WHERE sale_id IN (
  'a1000000-0000-4000-8000-000000000028',
  'a1000000-0000-4000-8000-000000000031'
);
DELETE FROM sales
WHERE id IN (
  'a1000000-0000-4000-8000-000000000028',
  'a1000000-0000-4000-8000-000000000031'
);
