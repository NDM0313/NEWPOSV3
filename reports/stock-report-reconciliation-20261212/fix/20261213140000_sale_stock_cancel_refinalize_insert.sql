-- complete_sale_stock_posting follow-up (cancel, re-finalize, direct-final insert). NOT APPLIED to production. Tested only on a throwaway postgres:16 with a synthetic minimal schema (see fix/README.md); NOT tested on the real schema or with real auth.
-- Builds on 20261212210000 (applied 2026-12-13). Changes: (1) final-branch net counts SALE_CANCELLED reversals, so a re-finalized sale is deducted again;
-- (2) final->cancelled puts back what is still held, net of reversals and active returns, matching type case-insensitively;
-- (3) statement-level trigger on sales_items posts a direct-final sale's lines when no sale movement exists yet.
-- Selling price is never inventory cost. No journal is written.
-- Same function: quantity gap for a final sale, reversal when cancelled or void,
-- and a fresh gap if the sale is final again. Combo parents are skipped because
-- they do not hold stock. Sale-return movements are not rewritten.
-- Selling price is never inventory cost. No journal is written.

DROP TRIGGER IF EXISTS sale_final_stock_movement_insert_trigger ON sales;

CREATE OR REPLACE FUNCTION public._sale_stock_completion_insert(
  p_company uuid,
  p_branch uuid,
  p_product uuid,
  p_variation uuid,
  p_qty numeric,
  p_cost numeric,
  p_sale uuid,
  p_boxes numeric,
  p_pieces numeric,
  p_has_box boolean
) RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_has_box AND p_boxes IS NOT NULL THEN
    INSERT INTO stock_movements (
      company_id, branch_id, product_id, variation_id,
      quantity, unit_cost, total_cost, movement_type,
      reference_type, reference_id, notes, created_at,
      box_change, piece_change
    ) VALUES (
      p_company, p_branch, p_product, p_variation,
      p_qty, p_cost, p_cost * abs(p_qty), 'SALE',
      'sale', p_sale,
      'sale_stock_completion gap=' || p_qty::text,
      NOW(), p_boxes, p_pieces
    );
  ELSE
    INSERT INTO stock_movements (
      company_id, branch_id, product_id, variation_id,
      quantity, unit_cost, total_cost, movement_type,
      reference_type, reference_id, notes, created_at
    ) VALUES (
      p_company, p_branch, p_product, p_variation,
      p_qty, p_cost, p_cost * abs(p_qty), 'SALE',
      'sale', p_sale,
      'sale_stock_completion gap=' || p_qty::text,
      NOW()
    );
  END IF;
END;
$$;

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
  v_prod record;
  v_doc numeric;
  v_grain record;
  v_actual numeric;
  v_gap numeric;
  v_left numeric;
  v_g_actual numeric;
  v_g_delta numeric;
  v_post numeric;
  v_cost numeric;
  v_sku text;
  v_track boolean;
  v_has_track boolean;
  v_has_bespoke boolean;
  v_has_pack boolean;
  v_has_box boolean;
  v_branch_ok boolean;
  v_boxes numeric;
  v_pieces numeric;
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

  PERFORM 1 FROM sales_items WHERE sale_id = p_sale_id FOR UPDATE;

  IF to_regprocedure('public.has_branch_access(uuid)') IS NOT NULL AND v_sale.branch_id IS NOT NULL THEN
    EXECUTE 'SELECT public.has_branch_access($1)' INTO v_branch_ok USING v_sale.branch_id;
    IF v_branch_ok IS NOT TRUE AND current_user IN ('anon', 'authenticated', 'authenticator') THEN
      RAISE EXCEPTION 'SALE_STOCK_BRANCH_FORBIDDEN';
    END IF;
  END IF;

  IF lower(v_sale.status::text) IN ('cancelled', 'canceled', 'void') THEN
    FOR v_grain IN
      SELECT t.product_id, t.variation_id, SUM(t.qty) AS qty,
             SUM(t.boxes) AS boxes,
             SUM(t.pieces) AS pieces,
             COALESCE(SUM(t.qty * t.uc) / NULLIF(SUM(t.qty), 0), 0) AS unit_cost
      FROM (
        SELECT sm.product_id, sm.variation_id, sm.quantity AS qty,
               COALESCE(sm.box_change, 0) AS boxes, COALESCE(sm.piece_change, 0) AS pieces,
               COALESCE(sm.unit_cost, 0) AS uc
        FROM stock_movements sm
        WHERE sm.reference_id = p_sale_id
          AND sm.company_id = v_sale.company_id
          AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
          AND lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled')
        UNION ALL
        -- stock already put back by active returns of this sale must not be put back twice
        SELECT sm.product_id, sm.variation_id, sm.quantity,
               COALESCE(sm.box_change, 0), COALESCE(sm.piece_change, 0), COALESCE(sm.unit_cost, 0)
        FROM stock_movements sm
        JOIN sale_returns r ON r.id = sm.reference_id
        WHERE r.original_sale_id = p_sale_id
          AND lower(COALESCE(r.status::text, '')) <> 'void'
          AND sm.company_id = v_sale.company_id
          AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale_return'
          AND lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale_return', 'sell_return')
      ) t
      GROUP BY t.product_id, t.variation_id
    LOOP
      IF abs(v_grain.qty) <= 0.0001 THEN
        CONTINUE;
      END IF;
      PERFORM public._sale_stock_completion_insert(
        v_sale.company_id, v_sale.branch_id, v_grain.product_id, v_grain.variation_id,
        -v_grain.qty, v_grain.unit_cost, p_sale_id,
        CASE WHEN v_grain.boxes = 0 THEN NULL ELSE -v_grain.boxes END,
        CASE WHEN v_grain.pieces = 0 THEN NULL ELSE -v_grain.pieces END,
        TRUE
      );
      v_posted := v_posted + 1;
    END LOOP;
    RETURN v_posted;
  END IF;

  IF lower(v_sale.status::text) IS DISTINCT FROM 'final' THEN
    RETURN 0;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'track_stock'
  ) INTO v_has_track;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sales_items' AND column_name = 'bespoke_parent_item_id'
  ) INTO v_has_bespoke;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sales_items' AND column_name = 'packing_details'
  ) INTO v_has_pack;
  SELECT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'stock_movements' AND column_name = 'box_change'
  ) INTO v_has_box;

  FOR v_prod IN
    SELECT si.product_id, SUM(si.quantity) AS doc_qty
    FROM sales_items si
    WHERE si.sale_id = p_sale_id
      AND si.quantity IS NOT NULL
      AND si.quantity > 0
      AND si.product_id IS NOT NULL
    GROUP BY si.product_id
  LOOP
    v_doc := v_prod.doc_qty;
    v_sku := '';
    v_cost := 0;
    v_track := true;
    IF to_regclass('public.products') IS NOT NULL THEN
      SELECT COALESCE(sku, ''), COALESCE(cost_price, 0)
        INTO v_sku, v_cost
      FROM products
      WHERE id = v_prod.product_id;
      IF v_has_track THEN
        EXECUTE 'SELECT COALESCE(track_stock, true) FROM products WHERE id = $1'
          INTO v_track USING v_prod.product_id;
      END IF;
    END IF;
    IF v_sku ILIKE 'CUSTOM-%' OR v_track IS FALSE THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'products' AND column_name = 'is_combo_product'
    ) THEN
      EXECUTE 'SELECT COALESCE(is_combo_product, false) FROM products WHERE id = $1'
        INTO v_track USING v_prod.product_id;
      IF v_track IS TRUE THEN
        CONTINUE;
      END IF;
      v_track := true;
    END IF;

    IF v_has_bespoke THEN
      EXECUTE
        'SELECT COALESCE(SUM(quantity), 0) FROM sales_items
         WHERE sale_id = $1 AND product_id = $2 AND quantity > 0 AND bespoke_parent_item_id IS NULL'
        INTO v_doc USING p_sale_id, v_prod.product_id;
      IF v_doc IS NULL OR v_doc <= 0 THEN
        CONTINUE;
      END IF;
    END IF;

    SELECT COALESCE(SUM(sm.quantity), 0) INTO v_actual
    FROM stock_movements sm
    WHERE sm.reference_id = p_sale_id
      AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
      AND lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled')
      AND sm.product_id = v_prod.product_id;

    v_gap := (-v_doc) - v_actual;
    IF abs(v_gap) <= 0.0001 THEN
      CONTINUE;
    END IF;

    v_left := v_gap;
    IF v_has_bespoke THEN
      FOR v_grain IN EXECUTE
        'SELECT variation_id, SUM(quantity) AS qty
         FROM sales_items
         WHERE sale_id = $1 AND product_id = $2 AND quantity > 0 AND bespoke_parent_item_id IS NULL
         GROUP BY variation_id
         ORDER BY SUM(quantity) DESC'
        USING p_sale_id, v_prod.product_id
      LOOP
        EXIT WHEN abs(v_left) <= 0.0001;
        SELECT COALESCE(SUM(sm.quantity), 0) INTO v_g_actual
        FROM stock_movements sm
        WHERE sm.reference_id = p_sale_id
          AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
          AND lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled')
          AND sm.product_id = v_prod.product_id
          AND sm.variation_id IS NOT DISTINCT FROM v_grain.variation_id;
        v_g_delta := (-v_grain.qty) - v_g_actual;
        IF v_left < 0 AND v_g_delta < 0 THEN
          v_post := GREATEST(v_g_delta, v_left);
        ELSIF v_left > 0 AND v_g_delta > 0 THEN
          v_post := LEAST(v_g_delta, v_left);
        ELSE
          v_post := 0;
        END IF;
        IF abs(v_post) > 0.0001 THEN
          v_boxes := NULL;
          v_pieces := NULL;
          IF v_has_pack AND v_has_box AND abs(v_post + v_grain.qty) <= 0.0001 THEN
            EXECUTE
              'SELECT COALESCE(SUM(NULLIF(packing_details->>''total_boxes'', '''')::numeric), 0),
                      COALESCE(SUM(NULLIF(packing_details->>''total_pieces'', '''')::numeric), 0)
               FROM sales_items
               WHERE sale_id = $1 AND product_id = $2
                 AND variation_id IS NOT DISTINCT FROM $3 AND quantity > 0
                 AND bespoke_parent_item_id IS NULL'
              INTO v_boxes, v_pieces
              USING p_sale_id, v_prod.product_id, v_grain.variation_id;
            IF v_post < 0 THEN
              v_boxes := -v_boxes;
              v_pieces := -v_pieces;
            END IF;
          END IF;
          PERFORM public._sale_stock_completion_insert(
            v_sale.company_id, v_sale.branch_id, v_prod.product_id, v_grain.variation_id,
            v_post, v_cost, p_sale_id, v_boxes, v_pieces, v_has_box
          );
          v_left := v_left - v_post;
          v_posted := v_posted + 1;
        END IF;
      END LOOP;
    ELSE
    FOR v_grain IN
      SELECT si.variation_id, SUM(si.quantity) AS qty
      FROM sales_items si
      WHERE si.sale_id = p_sale_id
        AND si.product_id = v_prod.product_id
        AND si.quantity IS NOT NULL
        AND si.quantity > 0
      GROUP BY si.variation_id
      ORDER BY SUM(si.quantity) DESC
    LOOP
      EXIT WHEN abs(v_left) <= 0.0001;
      SELECT COALESCE(SUM(sm.quantity), 0) INTO v_g_actual
      FROM stock_movements sm
      WHERE sm.reference_id = p_sale_id
        AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
        AND lower(btrim(COALESCE(sm.movement_type, ''))) IN ('sale', 'sale_cancelled')
        AND sm.product_id = v_prod.product_id
        AND sm.variation_id IS NOT DISTINCT FROM v_grain.variation_id;
      v_g_delta := (-v_grain.qty) - v_g_actual;
      IF v_left < 0 AND v_g_delta < 0 THEN
        v_post := GREATEST(v_g_delta, v_left);
      ELSIF v_left > 0 AND v_g_delta > 0 THEN
        v_post := LEAST(v_g_delta, v_left);
      ELSE
        v_post := 0;
      END IF;
      IF abs(v_post) <= 0.0001 THEN
        CONTINUE;
      END IF;

      v_boxes := NULL;
      v_pieces := NULL;
      IF v_has_pack AND v_has_box AND abs(v_post + v_grain.qty) <= 0.0001 THEN
        EXECUTE
          'SELECT COALESCE(SUM(NULLIF(packing_details->>''total_boxes'', '''')::numeric), 0),
                  COALESCE(SUM(NULLIF(packing_details->>''total_pieces'', '''')::numeric), 0)
           FROM sales_items
           WHERE sale_id = $1 AND product_id = $2
             AND variation_id IS NOT DISTINCT FROM $3
             AND quantity > 0'
          INTO v_boxes, v_pieces
          USING p_sale_id, v_prod.product_id, v_grain.variation_id;
        IF v_post < 0 THEN
          v_boxes := -v_boxes;
          v_pieces := -v_pieces;
        END IF;
      END IF;

      PERFORM public._sale_stock_completion_insert(
        v_sale.company_id, v_sale.branch_id, v_prod.product_id, v_grain.variation_id,
        v_post, v_cost, p_sale_id, v_boxes, v_pieces, v_has_box AND v_boxes IS NOT NULL
      );
      v_left := v_left - v_post;
      v_posted := v_posted + 1;
    END LOOP;
    END IF;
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
  IF TG_OP <> 'UPDATE' THEN
    RETURN NEW;
  END IF;
  -- final -> cancelled: put back whatever is still held (covers legacy 'SALE' rows the app's exact-match reversal misses)
  IF lower(OLD.status::text) = 'final'
     AND lower(NEW.status::text) IN ('cancelled', 'canceled', 'void') THEN
    PERFORM public.complete_sale_stock_posting(NEW.id);
    RETURN NEW;
  END IF;
  -- anything -> final: post the real quantity gap (re-finalize counts earlier reversals)
  IF lower(NEW.status::text) = 'final' AND lower(OLD.status::text) IS DISTINCT FROM 'final' THEN
    PERFORM public.complete_sale_stock_posting(NEW.id);
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS sale_final_stock_movement_trigger ON sales;
CREATE TRIGGER sale_final_stock_movement_trigger
  AFTER UPDATE ON sales
  FOR EACH ROW
  EXECUTE FUNCTION handle_sale_final_stock_movement();


-- Direct-final INSERT path. The header insert is its own request, so the lines are posted when they arrive.
-- Fires only for a final sale that has no sale movement yet; edits of a posted sale (delete + insert of lines) are skipped.
CREATE OR REPLACE FUNCTION public.handle_sales_items_final_insert()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_id uuid;
BEGIN
  FOR v_id IN
    SELECT DISTINCT n.sale_id
    FROM new_rows n
    JOIN sales s ON s.id = n.sale_id
    WHERE lower(s.status::text) = 'final'
      AND NOT EXISTS (
        SELECT 1 FROM stock_movements m
        WHERE m.reference_id = s.id
          AND lower(btrim(COALESCE(m.reference_type, ''))) = 'sale'
      )
  LOOP
    PERFORM public.complete_sale_stock_posting(v_id);
  END LOOP;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS sales_items_final_insert_trigger ON sales_items;
CREATE TRIGGER sales_items_final_insert_trigger
  AFTER INSERT ON sales_items
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.handle_sales_items_final_insert();

COMMENT ON FUNCTION public.complete_sale_stock_posting(uuid) IS
  'Fill only a real quantity gap between final sale lines and existing sale movements. A matching product total is left alone. Selling price is not inventory cost.';

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public.complete_sale_stock_posting(uuid) TO authenticated;
  END IF;
END $$;
