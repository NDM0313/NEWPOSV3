-- Future posting only. Do not apply to production until gate 3 is approved.
-- The ERP inserts the sale header and the sale lines in separate API requests.
-- A deferred AFTER INSERT trigger on the header commits before those lines exist,
-- so it must not post stock. This migration removes that trigger if it was created.
-- Stock is posted by complete_sale_stock_posting after the lines exist, and again
-- when a draft becomes final. Each eligible line is posted once. Null quantity is
-- skipped. Quantity is never replaced with 1.

DROP TRIGGER IF EXISTS sale_final_stock_movement_insert_trigger ON sales;

CREATE OR REPLACE FUNCTION public.complete_sale_stock_posting(p_sale_id uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_sale record;
  v_item record;
  v_posted integer := 0;
  v_uid uuid;
  v_company uuid;
  v_mark text;
BEGIN
  IF p_sale_id IS NULL THEN
    RAISE EXCEPTION 'SALE_STOCK_ID_REQUIRED';
  END IF;

  IF current_user IN ('anon', 'authenticated', 'authenticator')
     AND to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'SALE_STOCK_AUTH_REQUIRED';
  END IF;

  IF to_regprocedure('auth.uid()') IS NOT NULL THEN
    EXECUTE 'SELECT auth.uid()' INTO v_uid;
    IF v_uid IS NULL AND current_user IN ('anon', 'authenticated', 'authenticator') THEN
      RAISE EXCEPTION 'SALE_STOCK_AUTH_REQUIRED';
    END IF;
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_sale_id::text));

  SELECT id, company_id, branch_id, status, invoice_no
    INTO v_sale
  FROM sales
  WHERE id = p_sale_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'SALE_STOCK_NOT_FOUND';
  END IF;

  IF v_uid IS NOT NULL AND to_regprocedure('public.get_user_company_id()') IS NOT NULL THEN
    EXECUTE 'SELECT public.get_user_company_id()' INTO v_company;
    IF v_company IS NULL OR v_company IS DISTINCT FROM v_sale.company_id THEN
      RAISE EXCEPTION 'SALE_STOCK_COMPANY_FORBIDDEN';
    END IF;
  END IF;

  IF lower(v_sale.status::text) IS DISTINCT FROM 'final' THEN
    RETURN 0;
  END IF;

  FOR v_item IN
    SELECT id, product_id, variation_id, quantity, unit_price
    FROM sales_items
    WHERE sale_id = p_sale_id
    ORDER BY id
  LOOP
    IF v_item.quantity IS NULL OR v_item.quantity <= 0 OR v_item.product_id IS NULL THEN
      CONTINUE;
    END IF;
    v_mark := 'sale_item:' || v_item.id::text;
    IF EXISTS (
      SELECT 1
      FROM stock_movements sm
      WHERE sm.reference_id = p_sale_id
        AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
        AND lower(btrim(COALESCE(sm.movement_type, ''))) = 'sale'
        AND position(v_mark in COALESCE(sm.notes, '')) > 0
    ) THEN
      CONTINUE;
    END IF;
    INSERT INTO stock_movements (
      company_id, branch_id, product_id, variation_id,
      quantity, unit_cost, total_cost, movement_type,
      reference_type, reference_id, notes, created_at
    ) VALUES (
      v_sale.company_id,
      v_sale.branch_id,
      v_item.product_id,
      v_item.variation_id,
      -v_item.quantity,
      COALESCE(v_item.unit_price, 0),
      COALESCE(v_item.unit_price, 0) * v_item.quantity,
      'SALE',
      'sale',
      p_sale_id,
      v_mark,
      NOW()
    );
    v_posted := v_posted + 1;
  END LOOP;
  RETURN v_posted;
END;
$$;

CREATE OR REPLACE FUNCTION handle_sale_final_stock_movement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  -- Header insert is its own request. Lines are not visible yet.
  IF TG_OP = 'INSERT' THEN
    RETURN NEW;
  END IF;
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  IF (NEW.status IS DISTINCT FROM 'final') OR (OLD.status = 'final') THEN
    RETURN NEW;
  END IF;
  PERFORM public.complete_sale_stock_posting(NEW.id);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sale_final_stock_movement_trigger ON sales;
CREATE TRIGGER sale_final_stock_movement_trigger
  AFTER UPDATE ON sales
  FOR EACH ROW
  EXECUTE FUNCTION handle_sale_final_stock_movement();

COMMENT ON FUNCTION public.complete_sale_stock_posting(uuid) IS
  'Post one stock movement per final sale line that does not already have one. Call after the lines exist. Does not default a missing quantity to 1.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.complete_sale_stock_posting(uuid) TO authenticated;
  END IF;
END $$;
