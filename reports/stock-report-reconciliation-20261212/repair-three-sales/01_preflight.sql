-- Read-only preflight for the three confirmed missing sale lines.
-- Stops when a movement already exists for one of those sales.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL default_transaction_read_only = on;

DO $$
DECLARE
  v_bad int;
BEGIN
  IF current_database() <> 'stock_report_repair_rehearsal' THEN
    RAISE EXCEPTION 'REFUSED: preflight rehearsal is bound to stock_report_repair_rehearsal (this run is %)', current_database();
  END IF;
  SELECT COUNT(*) INTO v_bad
  FROM (
    VALUES
      ('06070a64-770b-4263-92b3-226556ab3f95'::uuid, '2ba50783-d861-4bf7-9dd4-ff3faf6d4049'::uuid, 1725.60::numeric),
      ('02469151-3a15-4880-bbbc-3f3a3556f41c'::uuid, '1d7750af-2ef8-4959-99ca-ad4291495508'::uuid, 2258.50::numeric),
      ('b1094207-be44-429f-bef0-ed87de3ba322'::uuid, '87abb7e9-10f5-48a4-92ed-ceb93e60dfdd'::uuid, 336.00::numeric)
  ) AS e(item_id, sale_id, qty)
  LEFT JOIN sales_items si ON si.id = e.item_id
  LEFT JOIN sales s ON s.id = e.sale_id
  WHERE si.id IS NULL
     OR s.id IS NULL
     OR si.sale_id IS DISTINCT FROM e.sale_id
     OR lower(s.status) IS DISTINCT FROM 'final'
     OR ABS(si.quantity - e.qty) > 0.001
     OR EXISTS (
       SELECT 1 FROM stock_movements sm
       WHERE sm.reference_id = e.sale_id
     );
  IF v_bad <> 0 THEN
    RAISE EXCEPTION 'STOP: line drift or a movement already exists for one of the three sales';
  END IF;
END $$;

SELECT 'preflight_ok' AS section, s.invoice_no, s.status, COALESCE(s.shipping_status, '') AS shipping_status, si.quantity
FROM sales s
JOIN sales_items si ON si.sale_id = s.id
WHERE si.id IN (
  '06070a64-770b-4263-92b3-226556ab3f95',
  '02469151-3a15-4880-bbbc-3f3a3556f41c',
  'b1094207-be44-429f-bef0-ed87de3ba322'
)
ORDER BY s.invoice_no;

ROLLBACK;
