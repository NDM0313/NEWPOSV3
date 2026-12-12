-- Future posting only. Do not apply to production until gate 3 is approved.
-- The original trigger is AFTER UPDATE. A sale inserted already final never posted stock.
-- SL-0028, SL-0031, and SL-0032 are that case. This does not backfill them.
-- On INSERT, OLD is not assigned, so the function must not read OLD.status.

CREATE OR REPLACE FUNCTION handle_sale_final_stock_movement()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_item RECORD;
  v_count INT;
  v_unit_price NUMERIC;
  v_qty NUMERIC;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IS DISTINCT FROM 'final' THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF (NEW.status IS DISTINCT FROM 'final') OR (OLD.status = 'final') THEN
      RETURN NEW;
    END IF;
  ELSE
    RETURN NEW;
  END IF;

  SELECT COUNT(*) INTO v_count
  FROM stock_movements
  WHERE reference_type = 'sale' AND reference_id = NEW.id
    AND LOWER(TRIM(movement_type)) = 'sale';
  IF v_count > 0 THEN
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'sales_items') THEN
    FOR v_item IN
      SELECT product_id, variation_id, quantity, unit_price
      FROM sales_items
      WHERE sale_id = NEW.id AND (quantity IS NULL OR quantity > 0)
    LOOP
      v_qty := COALESCE(v_item.quantity, 1)::NUMERIC;
      v_unit_price := COALESCE(v_item.unit_price, 0)::NUMERIC;
      INSERT INTO stock_movements (
        company_id, branch_id, product_id, variation_id,
        quantity, unit_cost, total_cost, movement_type,
        reference_type, reference_id, notes, created_at
      ) VALUES (
        NEW.company_id, NEW.branch_id, v_item.product_id, v_item.variation_id,
        -v_qty, v_unit_price, v_unit_price * v_qty, 'SALE',
        'sale', NEW.id,
        'Sale ' || COALESCE(NEW.invoice_no, NEW.id::TEXT) || ' – final',
        NOW()
      );
    END LOOP;
    RETURN NEW;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = 'public' AND table_name = 'sale_items') THEN
    FOR v_item IN
      SELECT product_id, variation_id, quantity, price AS unit_price
      FROM sale_items
      WHERE sale_id = NEW.id AND (quantity IS NULL OR quantity > 0)
    LOOP
      v_qty := COALESCE(v_item.quantity, 1)::NUMERIC;
      v_unit_price := COALESCE(v_item.unit_price, 0)::NUMERIC;
      INSERT INTO stock_movements (
        company_id, branch_id, product_id, variation_id,
        quantity, unit_cost, total_cost, movement_type,
        reference_type, reference_id, notes, created_at
      ) VALUES (
        NEW.company_id, NEW.branch_id, v_item.product_id, v_item.variation_id,
        -v_qty, v_unit_price, v_unit_price * v_qty, 'SALE',
        'sale', NEW.id,
        'Sale ' || COALESCE(NEW.invoice_no, NEW.id::TEXT) || ' – final',
        NOW()
      );
    END LOOP;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sale_final_stock_movement_trigger ON sales;
CREATE TRIGGER sale_final_stock_movement_trigger
  AFTER UPDATE ON sales
  FOR EACH ROW
  EXECUTE FUNCTION handle_sale_final_stock_movement();

DROP TRIGGER IF EXISTS sale_final_stock_movement_insert_trigger ON sales;
CREATE CONSTRAINT TRIGGER sale_final_stock_movement_insert_trigger
  AFTER INSERT ON sales
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW
  EXECUTE FUNCTION handle_sale_final_stock_movement();

COMMENT ON TRIGGER sale_final_stock_movement_insert_trigger ON sales IS
  'At commit, a sale inserted already final posts stock after its lines exist. Not a historical repair.';
