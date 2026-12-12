-- Records that a dump file exists. The bytes come from the rehearsal shell.
-- pg_dump cannot run inside this transaction. Do not treat this insert as the backup.
\set ON_ERROR_STOP on
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'stock_report_repair_rehearsal' THEN
    RAISE EXCEPTION 'REFUSED: backup marker is limited to stock_report_repair_rehearsal';
  END IF;
  IF COALESCE(current_setting('app.stock_repair_dump_bytes', true), '') = '' THEN
    RAISE EXCEPTION 'STOP: dump size was not provided';
  END IF;
END $$;
INSERT INTO stock_repair_backup_marker (run_id, dump_bytes)
VALUES ('CKPT-20261212-STOCK-36', current_setting('app.stock_repair_dump_bytes')::bigint);
COMMIT;
