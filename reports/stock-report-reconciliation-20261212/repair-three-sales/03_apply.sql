-- Apply the three missing movements. Isolated rehearsal only.
-- Does not touch the 80 grain-mismatch invoices. Refuses every database
-- except stock_report_repair_rehearsal, so this file cannot run on production.
-- Requires the backup marker written by the rehearsal script. Idempotent.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE
  v_marker int;
BEGIN
  IF current_database() <> 'stock_report_repair_rehearsal' THEN
    RAISE EXCEPTION 'REFUSED: apply is limited to stock_report_repair_rehearsal';
  END IF;
  SELECT COUNT(*) INTO v_marker FROM stock_repair_backup_marker WHERE dump_bytes > 0;
  IF v_marker <> 1 THEN
    RAISE EXCEPTION 'STOP: BACKUP_EXISTS check failed or no backup marker';
  END IF;
END $$;

INSERT INTO stock_movements (
  id, company_id, branch_id, product_id, variation_id,
  quantity, movement_type, reference_type, reference_id, notes, created_at
)
SELECT
  v.movement_id,
  s.company_id,
  s.branch_id,
  si.product_id,
  si.variation_id,
  -si.quantity,
  'SALE',
  'sale',
  s.id,
  'repair_run:CKPT-20261212-STOCK-36 sale_item:' || si.id::text,
  s.created_at
FROM (
  VALUES
    ('c0281725-0607-4000-a001-226556ab3f95'::uuid, '06070a64-770b-4263-92b3-226556ab3f95'::uuid),
    ('c0312258-0246-4000-a001-3f3a3556f41c'::uuid, '02469151-3a15-4880-bbbc-3f3a3556f41c'::uuid),
    ('c0320336-b109-4000-a001-ed87de3ba322'::uuid, 'b1094207-be44-429f-bef0-ed87de3ba322'::uuid)
) AS v(movement_id, item_id)
JOIN sales_items si ON si.id = v.item_id
JOIN sales s ON s.id = si.sale_id
WHERE NOT EXISTS (
  SELECT 1 FROM stock_movements sm WHERE sm.id = v.movement_id OR sm.reference_id = s.id
);

DO $$
DECLARE v_count int;
BEGIN
  SELECT COUNT(*) INTO v_count FROM stock_movements
  WHERE id IN (
    'c0281725-0607-4000-a001-226556ab3f95',
    'c0312258-0246-4000-a001-3f3a3556f41c',
    'c0320336-b109-4000-a001-ed87de3ba322'
  );
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'STOP: expected 3 repair movements, found %', v_count;
  END IF;
END $$;

COMMIT;
