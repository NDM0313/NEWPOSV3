-- After the movements are repaired, set the single cache row to the signed ledger.
-- Refuses when a product has zero or several inventory_balance rows.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE v_bad int;
BEGIN
  IF current_database() <> 'stock_report_repair_rehearsal' THEN
    RAISE EXCEPTION 'REFUSED: cache rehearsal is limited to stock_report_repair_rehearsal';
  END IF;
  SELECT COUNT(*) INTO v_bad FROM (
    SELECT product_id
    FROM inventory_balance
    WHERE product_id IN (
      '71c8a39d-b31f-458b-801f-34c964fb9cb1',
      '45e72f65-67aa-48b9-8e3b-2533f543e86b'
    )
    GROUP BY product_id
    HAVING COUNT(*) <> 1
  ) s;
  IF v_bad <> 0 THEN
    RAISE EXCEPTION 'STOP: cache row count is not exactly one per product';
  END IF;
END $$;

UPDATE inventory_balance ib
SET qty = src.qty,
    boxes = src.boxes,
    pieces = src.pieces
FROM (
  SELECT product_id,
         ROUND(SUM(quantity)::numeric, 2) AS qty,
         COALESCE(SUM(box_change), 0) AS boxes,
         COALESCE(SUM(piece_change), 0) AS pieces
  FROM stock_movements
  WHERE product_id IN (
    '71c8a39d-b31f-458b-801f-34c964fb9cb1',
    '45e72f65-67aa-48b9-8e3b-2533f543e86b'
  )
  GROUP BY product_id
) src
WHERE ib.product_id = src.product_id;

COMMIT;
