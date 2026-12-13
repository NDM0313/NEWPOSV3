-- Delete only the three approved repair movements, and only if the quantities still match.
\set ON_ERROR_STOP on
BEGIN;

DO $$
DECLARE v_count int;
BEGIN
  IF current_database() <> 'stock_report_repair_rehearsal' THEN
    RAISE EXCEPTION 'REFUSED: rollback rehearsal is limited to stock_report_repair_rehearsal';
  END IF;
  SELECT COUNT(*) INTO v_count
  FROM stock_movements
  WHERE id IN (
      'c0281725-0607-4000-a001-226556ab3f95',
      'c0312258-0246-4000-a001-3f3a3556f41c',
      'c0320336-b109-4000-a001-ed87de3ba322'
    )
    AND quantity IN (-1725.60, -2258.50, -336.00)
    AND notes LIKE 'repair_run:CKPT-20261212-STOCK-36%';
  IF v_count <> 3 THEN
    RAISE EXCEPTION 'STOP: repair rows drifted; refusing to delete';
  END IF;
END $$;

DELETE FROM stock_movements
WHERE id IN (
  'c0281725-0607-4000-a001-226556ab3f95',
  'c0312258-0246-4000-a001-3f3a3556f41c',
  'c0320336-b109-4000-a001-ed87de3ba322'
)
AND notes LIKE 'repair_run:CKPT-20261212-STOCK-36%';

COMMIT;
