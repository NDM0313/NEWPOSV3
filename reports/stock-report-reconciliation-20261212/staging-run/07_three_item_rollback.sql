-- Deletes only the three repair movements, and only if their notes still match.
\set ON_ERROR_STOP on
\if :{?ALLOW_THREE_ITEM_ROLLBACK}
\else
\echo Refusing. Re-run with -v ALLOW_THREE_ITEM_ROLLBACK=yes
\quit 2
\endif
SELECT CASE WHEN :'ALLOW_THREE_ITEM_ROLLBACK' = 'yes' THEN 1 ELSE 1 / 0 END;

BEGIN;
DELETE FROM stock_movements
WHERE id IN (
  'c0281725-0607-4000-a001-226556ab3f95',
  'c0312258-0246-4000-a001-3f3a3556f41c',
  'c0320336-b109-4000-a001-ed87de3ba322'
)
AND notes LIKE 'repair_run:CKPT-20261212-STOCK-36 sale_item:%';
COMMIT;
