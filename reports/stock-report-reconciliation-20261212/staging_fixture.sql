-- Local staging fixture for the stock report RPC.
-- Refuses every database except stock_report_staging.
-- Synthetic companies only. Rolls nothing into production.
-- The shell runner creates that database and applies the migration first.

DO $$
BEGIN
  IF current_database() <> 'stock_report_staging' THEN
    RAISE EXCEPTION 'STOCK_REPORT_FIXTURE_REFUSED database=%', current_database();
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS companies (
  id uuid PRIMARY KEY,
  name text NOT NULL
);
CREATE TABLE IF NOT EXISTS branches (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  name text NOT NULL
);
CREATE TABLE IF NOT EXISTS units (
  id uuid PRIMARY KEY,
  short_code text,
  name text
);
CREATE TABLE IF NOT EXISTS product_categories (
  id uuid PRIMARY KEY,
  name text
);
CREATE TABLE IF NOT EXISTS products (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  sku text,
  name text,
  cost_price numeric,
  retail_price numeric,
  category_id uuid,
  unit_id uuid,
  is_active boolean DEFAULT true
);
CREATE TABLE IF NOT EXISTS product_variations (
  id uuid PRIMARY KEY,
  product_id uuid NOT NULL,
  sku text,
  attributes jsonb
);
CREATE TABLE IF NOT EXISTS stock_movements (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  branch_id uuid,
  product_id uuid NOT NULL,
  variation_id uuid,
  movement_type text,
  reference_type text,
  reference_id uuid,
  quantity numeric NOT NULL,
  unit_cost numeric,
  created_at timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS purchases (
  id uuid PRIMARY KEY,
  company_id uuid NOT NULL,
  supplier_id uuid,
  status text
);
CREATE TABLE IF NOT EXISTS purchase_items (
  id uuid PRIMARY KEY,
  purchase_id uuid NOT NULL,
  product_id uuid NOT NULL,
  variation_id uuid,
  quantity numeric
);

TRUNCATE purchase_items, purchases, stock_movements, product_variations, products, product_categories, units, branches, companies;

INSERT INTO companies (id, name) VALUES
  ('11111111-1111-1111-1111-111111111111', 'STAGING COMPANY A'),
  ('22222222-2222-2222-2222-222222222222', 'STAGING COMPANY B');

INSERT INTO branches (id, company_id, name) VALUES
  ('33333333-3333-3333-3333-333333333331', '11111111-1111-1111-1111-111111111111', 'B1'),
  ('33333333-3333-3333-3333-333333333332', '11111111-1111-1111-1111-111111111111', 'B2');

INSERT INTO products (id, company_id, sku, name, cost_price, retail_price) VALUES
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', '11111111-1111-1111-1111-111111111111', 'A', 'Case A', 11, 0),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', '11111111-1111-1111-1111-111111111111', 'B', 'Case B', 0, 0),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', '11111111-1111-1111-1111-111111111111', 'C', 'Case C', 0, 0),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', '11111111-1111-1111-1111-111111111111', 'D', 'Case D', 0, 0),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', '11111111-1111-1111-1111-111111111111', 'E', 'Case E', 0, 0),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', '11111111-1111-1111-1111-111111111111', 'F', 'Case F', 0, 0),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7', '11111111-1111-1111-1111-111111111111', 'G', 'Case G', 0, 0),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa8', '11111111-1111-1111-1111-111111111111', 'H1', 'Unpriced', 5, 0),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa9', '11111111-1111-1111-1111-111111111111', 'H2', 'Priced', 5, 20),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa10', '11111111-1111-1111-1111-111111111111', 'SKU 0008', 'Shared sku', 0, 0),
  ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', '22222222-2222-2222-2222-222222222222', 'SKU 0008', 'Other company', 0, 0);

INSERT INTO product_variations (id, product_id, sku, attributes) VALUES
  ('cccccccc-cccc-cccc-cccc-ccccccccccc1', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', 'E-1', '{"color":"Red"}'),
  ('cccccccc-cccc-cccc-cccc-ccccccccccc2', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', 'E-2', '{"color":"Blue"}');

INSERT INTO stock_movements (id, company_id, branch_id, product_id, variation_id, movement_type, reference_type, quantity, unit_cost, created_at)
SELECT
  ('d0000000-0000-0000-0000-' || lpad(n::text, 12, '0'))::uuid,
  '11111111-1111-1111-1111-111111111111',
  NULL,
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1',
  NULL,
  t.movement_type,
  t.reference_type,
  t.quantity,
  t.unit_cost,
  t.created_at
FROM (VALUES
  (1, 'opening_stock', 'opening_balance', 1000::numeric, 10::numeric, '2026-01-01T00:00:00Z'::timestamptz),
  (2, 'purchase', 'purchase', 500, 12, '2026-02-01T00:00:00Z'::timestamptz),
  (3, 'sale', 'sale', -300, 40, '2026-02-02T00:00:00Z'::timestamptz)
) AS t(n, movement_type, reference_type, quantity, unit_cost, created_at);

-- Case B
INSERT INTO stock_movements (id, company_id, product_id, movement_type, quantity, created_at) VALUES
  ('d1000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'purchase', 1000, '2026-03-01T00:00:00Z'),
  ('d1000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'sale', -400, '2026-03-02T00:00:00Z'),
  ('d1000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'sale_return', 50, '2026-03-03T00:00:00Z'),
  ('d1000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 'purchase_return', -100, '2026-03-04T00:00:00Z');

-- Case C
INSERT INTO stock_movements (id, company_id, product_id, movement_type, quantity, created_at) VALUES
  ('d2000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', 'purchase', 1000, '2026-04-01T00:00:00Z'),
  ('d2000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', 'sale', -200, '2026-04-02T00:00:00Z'),
  ('d2000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', 'SALE_CANCELLED', 200, '2026-04-03T00:00:00Z');

-- Case D: 1001 sale rows
INSERT INTO stock_movements (id, company_id, product_id, movement_type, quantity, created_at)
SELECT
  ('d3000000-0000-0000-0000-' || lpad(g::text, 12, '0'))::uuid,
  '11111111-1111-1111-1111-111111111111',
  'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4',
  'sale',
  -1,
  '2026-01-02T00:00:00Z'::timestamptz + (g || ' milliseconds')::interval
FROM generate_series(1, 1001) AS g;
INSERT INTO stock_movements (id, company_id, product_id, movement_type, quantity, created_at) VALUES
  ('d3000000-0000-0000-0000-000000001002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 'purchase', 1001, '2026-01-01T00:00:00Z');

-- Case E variations
INSERT INTO stock_movements (id, company_id, product_id, variation_id, movement_type, quantity, created_at) VALUES
  ('d4000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', 'cccccccc-cccc-cccc-cccc-ccccccccccc1', 'purchase', 10, '2026-01-01T00:00:00Z'),
  ('d4000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', 'cccccccc-cccc-cccc-cccc-ccccccccccc1', 'sale', -3, '2026-01-02T00:00:00Z'),
  ('d4000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', 'cccccccc-cccc-cccc-cccc-ccccccccccc2', 'purchase', 4, '2026-01-01T00:00:00Z'),
  ('d4000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', NULL, 'adjustment', 1, '2026-01-03T00:00:00Z');

-- Case F transfers
INSERT INTO stock_movements (id, company_id, branch_id, product_id, movement_type, reference_type, quantity, created_at) VALUES
  ('d5000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333331', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', 'purchase', 'purchase', 100, '2026-05-01T00:00:00Z'),
  ('d5000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333331', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', 'TRANSFER', 'transfer', -40, '2026-05-02T00:00:00Z'),
  ('d5000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333332', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', 'TRANSFER', 'transfer', 40, '2026-05-02T00:00:00Z'),
  ('d5000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', 'sale', 'sale', -10, '2026-05-03T00:00:00Z');

-- Case G cutover
INSERT INTO stock_movements (id, company_id, product_id, movement_type, reference_type, quantity, created_at) VALUES
  ('d6000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7', 'purchase', 'purchase', 5000, '2025-01-01T00:00:00Z'),
  ('d6000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7', 'sale', 'sale', -200, '2025-06-01T00:00:00Z'),
  ('d6000000-0000-0000-0000-000000000003', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7', 'opening_stock', 'opening_balance', 1000, '2026-01-01T00:00:00Z'),
  ('d6000000-0000-0000-0000-000000000004', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7', 'purchase', 'purchase', 100, '2026-02-01T00:00:00Z'),
  ('d6000000-0000-0000-0000-000000000005', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7', 'sale', 'sale', -40, '2026-02-02T00:00:00Z');

-- Case H prices
INSERT INTO stock_movements (id, company_id, product_id, movement_type, quantity, unit_cost, created_at) VALUES
  ('d7000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa8', 'purchase', 10, 5, '2026-01-01T00:00:00Z'),
  ('d7000000-0000-0000-0000-000000000002', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa9', 'purchase', 2, 5, '2026-01-01T00:00:00Z');

-- Case I companies
INSERT INTO stock_movements (id, company_id, product_id, movement_type, quantity, created_at) VALUES
  ('d8000000-0000-0000-0000-000000000001', '11111111-1111-1111-1111-111111111111', 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa10', 'purchase', 8, '2026-01-01T00:00:00Z'),
  ('d8000000-0000-0000-0000-000000000002', '22222222-2222-2222-2222-222222222222', 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', 'purchase', 80, '2026-01-01T00:00:00Z');

DO $$
DECLARE
  v_a numeric;
  v_b numeric;
  v_c numeric;
  v_c_net numeric;
  v_d numeric;
  v_d_sold numeric;
  v_e1 numeric;
  v_e2 numeric;
  v_e_parent numeric;
  v_f numeric;
  v_f1 numeric;
  v_f2 numeric;
  v_g numeric;
  v_g_purch numeric;
  v_h_retail numeric;
  v_h2_retail numeric;
  v_i numeric;
  v_i_other int;
BEGIN
  SELECT closing_stock INTO v_a FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 50, 0);
  IF v_a IS DISTINCT FROM 1200 THEN RAISE EXCEPTION 'A closing %', v_a; END IF;

  SELECT closing_stock INTO v_b FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa2', 50, 0);
  IF v_b IS DISTINCT FROM 550 THEN RAISE EXCEPTION 'B closing %', v_b; END IF;

  SELECT closing_stock, net_sold INTO v_c, v_c_net FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa3', 50, 0);
  IF v_c IS DISTINCT FROM 1000 OR v_c_net IS DISTINCT FROM 0 THEN RAISE EXCEPTION 'C closing % net %', v_c, v_c_net; END IF;

  SELECT closing_stock, gross_sold INTO v_d, v_d_sold FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa4', 50, 0);
  IF v_d IS DISTINCT FROM 0 OR v_d_sold IS DISTINCT FROM 1001 THEN RAISE EXCEPTION 'D closing % sold %', v_d, v_d_sold; END IF;

  SELECT closing_stock INTO v_e1 FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', 50, 0)
    WHERE variation_id = 'cccccccc-cccc-cccc-cccc-ccccccccccc1';
  SELECT closing_stock INTO v_e2 FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', 50, 0)
    WHERE variation_id = 'cccccccc-cccc-cccc-cccc-ccccccccccc2';
  SELECT closing_stock INTO v_e_parent FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa5', 50, 0)
    WHERE variation_id IS NULL;
  IF v_e1 IS DISTINCT FROM 7 OR v_e2 IS DISTINCT FROM 4 OR v_e_parent IS DISTINCT FROM 1 THEN
    RAISE EXCEPTION 'E % % %', v_e1, v_e2, v_e_parent;
  END IF;

  SELECT closing_stock INTO v_f FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', 50, 0);
  SELECT closing_stock INTO v_f1 FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333331', true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', 50, 0);
  SELECT closing_stock INTO v_f2 FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', '33333333-3333-3333-3333-333333333332', true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa6', 50, 0);
  IF v_f IS DISTINCT FROM 90 OR v_f1 IS DISTINCT FROM 60 OR v_f2 IS DISTINCT FROM 40 THEN
    RAISE EXCEPTION 'F company % b1 % b2 %', v_f, v_f1, v_f2;
  END IF;

  SELECT closing_stock, total_purchased INTO v_g, v_g_purch FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa7', 50, 0);
  IF v_g IS DISTINCT FROM 1060 OR v_g_purch IS DISTINCT FROM 100 THEN RAISE EXCEPTION 'G closing % purchased %', v_g, v_g_purch; END IF;

  SELECT potential_retail INTO v_h_retail FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa8', 50, 0);
  SELECT potential_retail INTO v_h2_retail FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa9', 50, 0);
  IF v_h_retail IS NOT NULL OR v_h2_retail IS DISTINCT FROM 40 THEN RAISE EXCEPTION 'H retail % %', v_h_retail, v_h2_retail; END IF;

  SELECT closing_stock INTO v_i FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa10', 50, 0);
  SELECT COUNT(*) INTO v_i_other FROM get_stock_report_lifecycle('11111111-1111-1111-1111-111111111111', NULL, true, NULL, NULL, NULL, NULL, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1', 50, 0);
  IF v_i IS DISTINCT FROM 8 OR v_i_other <> 0 THEN RAISE EXCEPTION 'I qty % leaked %', v_i, v_i_other; END IF;
END $$;

-- Date window for case A: opening before February, purchase and sale inside.
DO $$
DECLARE
  v_open numeric;
  v_close numeric;
  v_buy numeric;
  v_sold numeric;
BEGIN
  SELECT opening_stock, closing_stock, total_purchased, gross_sold
    INTO v_open, v_close, v_buy, v_sold
  FROM get_stock_report_lifecycle(
    '11111111-1111-1111-1111-111111111111', NULL, false, DATE '2026-02-01', DATE '2026-02-28',
    NULL, NULL, 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaa1', 50, 0
  );
  IF v_open IS DISTINCT FROM 1000 OR v_close IS DISTINCT FROM 1200 OR v_buy IS DISTINCT FROM 500 OR v_sold IS DISTINCT FROM 300 THEN
    RAISE EXCEPTION 'A range open % close % buy % sold %', v_open, v_close, v_buy, v_sold;
  END IF;
END $$;
