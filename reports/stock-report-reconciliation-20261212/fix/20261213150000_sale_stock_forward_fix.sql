-- 20261213150000_sale_stock_forward_fix.sql
-- NOT APPLIED TO PRODUCTION. Builds on 20261212210000 (applied 2026-12-13 ~13:05 PKT).
-- Forward behaviour only: no historical row is changed by applying this file.
-- 1. Line eligibility mirrors the app (saleStockLineEligibility.ts @ b5c0ac94): bespoke fabric children, bespoke-content
--    parents, CUSTOM- skus, business_settings.custom_generic_product_ids and track_stock=false never post; combos never post.
-- 2. Final: net = sale + sale_cancelled rows. First posting writes SALE rows; a re-finalize undoes the earlier reversal with a
--    negative SALE_CANCELLED row, so the app's Z1 sync (which compares only sale-typed rows) sees nothing to correct.
-- 3. Cancel (final -> cancelled): puts back what is still held, net of reversals and active returns, case-insensitive, as
--    SALE_CANCELLED rows. The app's own exact-match reversal runs first; nothing is put back twice.
-- 4. Direct-final INSERT path: statement trigger on sales_items. Skips Studio sales, sales with any bespoke/CUSTOM line
--    (fabric children are linked after the insert), and sales whose lines were ever deleted (edit flow; the app posts deltas).
--    Each insert statement posts only its own gap, so lines inserted in several statements are all posted.
-- 5. Hold: public.sale_stock_posting_holds. The function returns 0 for a held sale and a BEFORE INSERT guard rejects any sale
--    movement for it (app or DB). SL-0028 is held. Release = DELETE FROM public.sale_stock_posting_holds WHERE sale_id = ...
-- Concurrency: advisory xact lock per sale + FOR UPDATE on the sale and its lines (unchanged).
-- No journal is written. Selling price is never inventory cost.

CREATE TABLE IF NOT EXISTS public.sale_stock_posting_holds (
  sale_id uuid PRIMARY KEY,
  reason text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL DEFAULT current_user
);
ALTER TABLE public.sale_stock_posting_holds ENABLE ROW LEVEL SECURITY;
CREATE TABLE IF NOT EXISTS public.sale_stock_item_replacements (
  sale_id uuid PRIMARY KEY,
  replaced_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.sale_stock_item_replacements ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON public.sale_stock_posting_holds FROM %I', r);
      EXECUTE format('REVOKE ALL ON public.sale_stock_item_replacements FROM %I', r);
    END IF;
  END LOOP;
  REVOKE ALL ON public.sale_stock_posting_holds FROM PUBLIC;
  REVOKE ALL ON public.sale_stock_item_replacements FROM PUBLIC;
END $$;

INSERT INTO public.sale_stock_posting_holds (sale_id, reason)
SELECT id, 'Owner hold 2026-12-13: SL-0028 (shipping pending). Release only with explicit owner approval.'
FROM public.sales WHERE id = '2ba50783-d861-4bf7-9dd4-ff3faf6d4049'
ON CONFLICT (sale_id) DO NOTHING;

CREATE OR REPLACE FUNCTION public._sale_stock_on_hold(p_sale_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM public.sale_stock_posting_holds WHERE sale_id = p_sale_id);
$$;

CREATE OR REPLACE FUNCTION public._sale_line_bespoke_content(p jsonb)
RETURNS boolean LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  d jsonb := p;
  m jsonb;
BEGIN
  IF d IS NULL OR jsonb_typeof(d) = 'null' THEN RETURN false; END IF;
  IF jsonb_typeof(d) = 'string' THEN
    BEGIN d := (d #>> '{}')::jsonb; EXCEPTION WHEN others THEN RETURN false; END;
  END IF;
  IF d IS NULL OR jsonb_typeof(d) <> 'object' THEN RETURN false; END IF;
  IF jsonb_typeof(d->'customization_charges') IN ('number', 'string') THEN
    BEGIN
      IF (d->>'customization_charges')::numeric > 0 THEN RETURN true; END IF;
    EXCEPTION WHEN others THEN NULL;
    END;
  END IF;
  IF jsonb_typeof(d->'fabric_materials') = 'array' AND jsonb_array_length(d->'fabric_materials') > 0 THEN RETURN true; END IF;
  IF COALESCE(d->>'image_url', '') <> '' OR COALESCE(d->>'image_storage_path', '') <> ''
     OR COALESCE(d->>'color_name', '') <> '' OR COALESCE(d->>'shade_card_code', '') <> ''
     OR COALESCE(d->>'expected_delivery_date', '') <> '' OR btrim(COALESCE(d->>'notes', '')) <> '' THEN
    RETURN true;
  END IF;
  m := d->'measurements';
  IF m IS NOT NULL THEN
    IF jsonb_typeof(m) = 'string' AND btrim(m #>> '{}') <> '' THEN RETURN true; END IF;
    IF jsonb_typeof(m) = 'object' AND m <> '{}'::jsonb THEN RETURN true; END IF;
    IF jsonb_typeof(m) = 'array' AND jsonb_array_length(m) > 0 THEN RETURN true; END IF;
  END IF;
  RETURN false;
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
  v_posted integer := 0;
  v_uid uuid;
  v_company uuid;
  v_prod record;
  v_grain record;
  v_doc numeric;
  v_s numeric;
  v_c numeric;
  v_gap numeric;
  v_ds numeric;
  v_psale numeric;
  v_prev numeric;
  v_left numeric;
  v_g_actual numeric;
  v_g_delta numeric;
  v_post numeric;
  v_cost numeric;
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

  IF public._sale_stock_on_hold(p_sale_id) THEN
    RETURN 0;
  END IF;

  IF lower(v_sale.status::text) IN ('cancelled', 'canceled', 'void') THEN
    FOR v_grain IN
      SELECT t.product_id, t.variation_id, SUM(t.qty) AS qty,
             SUM(t.boxes) AS boxes, SUM(t.pieces) AS pieces,
             COALESCE(SUM(abs(t.qty) * t.uc) / NULLIF(SUM(abs(t.qty)), 0), 0) AS unit_cost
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
      INSERT INTO stock_movements (
        company_id, branch_id, product_id, variation_id, quantity, unit_cost, total_cost,
        movement_type, reference_type, reference_id, notes, created_at, box_change, piece_change
      ) VALUES (
        v_sale.company_id, v_sale.branch_id, v_grain.product_id, v_grain.variation_id,
        -v_grain.qty, v_grain.unit_cost, v_grain.unit_cost * abs(v_grain.qty),
        'SALE_CANCELLED', 'sale', p_sale_id,
        'sale_stock_completion cancel reversal qty=' || (-v_grain.qty)::text, NOW(),
        CASE WHEN v_grain.boxes = 0 THEN NULL ELSE -v_grain.boxes END,
        CASE WHEN v_grain.pieces = 0 THEN NULL ELSE -v_grain.pieces END
      );
      v_posted := v_posted + 1;
    END LOOP;
    RETURN v_posted;
  END IF;

  IF lower(v_sale.status::text) IS DISTINCT FROM 'final' THEN
    RETURN 0;
  END IF;

  FOR v_prod IN
    SELECT si.product_id, SUM(si.quantity) AS doc_qty, MAX(COALESCE(p.cost_price, 0)) AS cost
    FROM sales_items si
    JOIN products p ON p.id = si.product_id
    WHERE si.sale_id = p_sale_id
      AND si.quantity IS NOT NULL AND si.quantity > 0 AND si.product_id IS NOT NULL
      AND si.bespoke_parent_item_id IS NULL
      AND NOT public._sale_line_bespoke_content(si.customization_details)
      AND COALESCE(p.track_stock, true)
      AND NOT COALESCE(p.is_combo_product, false)
      AND upper(btrim(COALESCE(p.sku, si.sku, ''))) NOT LIKE 'CUSTOM-%'
      AND NOT EXISTS (SELECT 1 FROM business_settings bs WHERE bs.company_id = v_sale.company_id AND si.product_id = ANY (COALESCE(bs.custom_generic_product_ids, '{}'::uuid[])))
    GROUP BY si.product_id
  LOOP
    v_doc := v_prod.doc_qty;
    v_cost := v_prod.cost;
    SELECT COALESCE(SUM(sm.quantity) FILTER (WHERE lower(btrim(COALESCE(sm.movement_type, ''))) = 'sale'), 0),
           COALESCE(SUM(sm.quantity) FILTER (WHERE lower(btrim(COALESCE(sm.movement_type, ''))) = 'sale_cancelled'), 0)
      INTO v_s, v_c
    FROM stock_movements sm
    WHERE sm.reference_id = p_sale_id
      AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
      AND sm.product_id = v_prod.product_id;

    v_gap := (-v_doc) - (v_s + v_c);
    IF abs(v_gap) <= 0.0001 THEN
      CONTINUE;
    END IF;
    -- the part that brings sale-typed rows to the document is a SALE row; the rest undoes earlier reversals
    v_ds := (-v_doc) - v_s;
    IF v_gap < 0 AND v_ds < 0 THEN
      v_psale := GREATEST(v_ds, v_gap);
    ELSIF v_gap > 0 AND v_ds > 0 THEN
      v_psale := LEAST(v_ds, v_gap);
    ELSE
      v_psale := 0;
    END IF;
    v_prev := v_gap - v_psale;

    v_left := v_psale;
    FOR v_grain IN
      SELECT si.variation_id, SUM(si.quantity) AS qty
      FROM sales_items si
      JOIN products p ON p.id = si.product_id
      WHERE si.sale_id = p_sale_id
        AND si.product_id = v_prod.product_id
        AND si.quantity IS NOT NULL AND si.quantity > 0 AND si.product_id IS NOT NULL
      AND si.bespoke_parent_item_id IS NULL
      AND NOT public._sale_line_bespoke_content(si.customization_details)
      AND COALESCE(p.track_stock, true)
      AND NOT COALESCE(p.is_combo_product, false)
      AND upper(btrim(COALESCE(p.sku, si.sku, ''))) NOT LIKE 'CUSTOM-%'
      AND NOT EXISTS (SELECT 1 FROM business_settings bs WHERE bs.company_id = v_sale.company_id AND si.product_id = ANY (COALESCE(bs.custom_generic_product_ids, '{}'::uuid[])))
      GROUP BY si.variation_id
      ORDER BY SUM(si.quantity) DESC
    LOOP
      EXIT WHEN abs(v_left) <= 0.0001;
      SELECT COALESCE(SUM(sm.quantity), 0) INTO v_g_actual
      FROM stock_movements sm
      WHERE sm.reference_id = p_sale_id
        AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
        AND lower(btrim(COALESCE(sm.movement_type, ''))) = 'sale'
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
      IF abs(v_post + v_grain.qty) <= 0.0001 THEN
        SELECT NULLIF(COALESCE(SUM(NULLIF(si.packing_details->>'total_boxes', '')::numeric), 0), 0),
               NULLIF(COALESCE(SUM(NULLIF(si.packing_details->>'total_pieces', '')::numeric), 0), 0)
          INTO v_boxes, v_pieces
        FROM sales_items si
        JOIN products p ON p.id = si.product_id
        WHERE si.sale_id = p_sale_id AND si.product_id = v_prod.product_id
          AND si.variation_id IS NOT DISTINCT FROM v_grain.variation_id
          AND si.quantity IS NOT NULL AND si.quantity > 0 AND si.product_id IS NOT NULL
      AND si.bespoke_parent_item_id IS NULL
      AND NOT public._sale_line_bespoke_content(si.customization_details)
      AND COALESCE(p.track_stock, true)
      AND NOT COALESCE(p.is_combo_product, false)
      AND upper(btrim(COALESCE(p.sku, si.sku, ''))) NOT LIKE 'CUSTOM-%'
      AND NOT EXISTS (SELECT 1 FROM business_settings bs WHERE bs.company_id = v_sale.company_id AND si.product_id = ANY (COALESCE(bs.custom_generic_product_ids, '{}'::uuid[])));
        IF v_post < 0 THEN
          v_boxes := -v_boxes;
          v_pieces := -v_pieces;
        END IF;
      END IF;
      INSERT INTO stock_movements (
        company_id, branch_id, product_id, variation_id, quantity, unit_cost, total_cost,
        movement_type, reference_type, reference_id, notes, created_at, box_change, piece_change
      ) VALUES (
        v_sale.company_id, v_sale.branch_id, v_prod.product_id, v_grain.variation_id,
        v_post, v_cost, v_cost * abs(v_post), 'SALE', 'sale', p_sale_id,
        'sale_stock_completion gap=' || v_post::text, NOW(), v_boxes, v_pieces
      );
      v_left := v_left - v_post;
      v_posted := v_posted + 1;
    END LOOP;

    v_left := v_prev;
    FOR v_grain IN
      SELECT sm.variation_id, SUM(sm.quantity) AS qty,
             SUM(COALESCE(sm.box_change, 0)) AS boxes, SUM(COALESCE(sm.piece_change, 0)) AS pieces,
             COALESCE(SUM(sm.quantity * COALESCE(sm.unit_cost, 0)) / NULLIF(SUM(sm.quantity), 0), 0) AS unit_cost
      FROM stock_movements sm
      WHERE sm.reference_id = p_sale_id
        AND lower(btrim(COALESCE(sm.reference_type, ''))) = 'sale'
        AND lower(btrim(COALESCE(sm.movement_type, ''))) = 'sale_cancelled'
        AND sm.product_id = v_prod.product_id
      GROUP BY sm.variation_id
      ORDER BY abs(SUM(sm.quantity)) DESC
    LOOP
      EXIT WHEN abs(v_left) <= 0.0001;
      IF v_left < 0 AND v_grain.qty > 0 THEN
        v_post := GREATEST(-v_grain.qty, v_left);
      ELSIF v_left > 0 AND v_grain.qty < 0 THEN
        v_post := LEAST(-v_grain.qty, v_left);
      ELSE
        CONTINUE;
      END IF;
      IF abs(v_post + v_grain.qty) <= 0.0001 THEN
        v_boxes := NULLIF(-v_grain.boxes, 0);
        v_pieces := NULLIF(-v_grain.pieces, 0);
      ELSE
        v_boxes := NULL;
        v_pieces := NULL;
      END IF;
      INSERT INTO stock_movements (
        company_id, branch_id, product_id, variation_id, quantity, unit_cost, total_cost,
        movement_type, reference_type, reference_id, notes, created_at, box_change, piece_change
      ) VALUES (
        v_sale.company_id, v_sale.branch_id, v_prod.product_id, v_grain.variation_id,
        v_post, abs(v_grain.unit_cost), abs(v_grain.unit_cost) * abs(v_post), 'SALE_CANCELLED', 'sale', p_sale_id,
        'sale_stock_completion refinalize undo reversal qty=' || v_post::text, NOW(), v_boxes, v_pieces
      );
      v_left := v_left - v_post;
      v_posted := v_posted + 1;
    END LOOP;
  END LOOP;
  RETURN v_posted;
END;
$$;

COMMENT ON FUNCTION public.complete_sale_stock_posting(uuid) IS
  'Forward fix 20261213150000: app-mirrored line eligibility, re-finalize undoes earlier reversal, cancel net of reversals and returns, holds respected. Selling price is not inventory cost.';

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
  IF lower(OLD.status::text) = 'final' AND lower(NEW.status::text) IN ('cancelled', 'canceled', 'void') THEN
    PERFORM public.complete_sale_stock_posting(NEW.id);
    RETURN NEW;
  END IF;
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
    SELECT DISTINCT s.id
    FROM (SELECT DISTINCT sale_id FROM new_rows WHERE sale_id IS NOT NULL) n
    JOIN sales s ON s.id = n.sale_id
    WHERE lower(s.status::text) = 'final'
      AND NOT COALESCE(s.is_studio, false)
      AND NOT EXISTS (SELECT 1 FROM public.sale_stock_item_replacements r WHERE r.sale_id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM sales_items si
        LEFT JOIN products p ON p.id = si.product_id
        WHERE si.sale_id = s.id
          AND (si.bespoke_parent_item_id IS NOT NULL
               OR public._sale_line_bespoke_content(si.customization_details)
               OR upper(btrim(COALESCE(p.sku, si.sku, ''))) LIKE 'CUSTOM-%'
               OR EXISTS (SELECT 1 FROM business_settings bs
                          WHERE bs.company_id = s.company_id
                            AND si.product_id = ANY (COALESCE(bs.custom_generic_product_ids, '{}'::uuid[]))))
      )
  LOOP
    PERFORM public.complete_sale_stock_posting(v_id);
  END LOOP;
  RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.handle_sales_items_delete_mark()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.sale_stock_item_replacements (sale_id)
  SELECT DISTINCT sale_id FROM old_rows WHERE sale_id IS NOT NULL
  ON CONFLICT (sale_id) DO UPDATE SET replaced_at = now();
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS sales_items_final_insert_trigger ON sales_items;
CREATE TRIGGER sales_items_final_insert_trigger
  AFTER INSERT ON sales_items
  REFERENCING NEW TABLE AS new_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.handle_sales_items_final_insert();

DROP TRIGGER IF EXISTS sales_items_delete_mark_trigger ON sales_items;
CREATE TRIGGER sales_items_delete_mark_trigger
  AFTER DELETE ON sales_items
  REFERENCING OLD TABLE AS old_rows
  FOR EACH STATEMENT
  EXECUTE FUNCTION public.handle_sales_items_delete_mark();

CREATE OR REPLACE FUNCTION public.guard_sale_stock_hold()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.reference_id IS NOT NULL
     AND lower(btrim(COALESCE(NEW.reference_type, ''))) = 'sale'
     AND EXISTS (SELECT 1 FROM public.sale_stock_posting_holds h WHERE h.sale_id = NEW.reference_id) THEN
    RAISE EXCEPTION 'SALE_STOCK_ON_HOLD: sale % is on a stock posting hold', NEW.reference_id;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS stock_movements_sale_hold_guard ON stock_movements;
CREATE TRIGGER stock_movements_sale_hold_guard
  BEFORE INSERT ON stock_movements
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_sale_stock_hold();

REVOKE ALL ON FUNCTION public._sale_stock_on_hold(uuid) FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    GRANT EXECUTE ON FUNCTION public._sale_stock_on_hold(uuid) TO authenticated;
    GRANT EXECUTE ON FUNCTION public.complete_sale_stock_posting(uuid) TO authenticated;
  END IF;
END $$;
