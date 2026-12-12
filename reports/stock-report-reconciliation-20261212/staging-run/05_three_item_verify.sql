\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT id, product_id, variation_id, quantity, unit_cost, box_change, piece_change, notes
FROM stock_movements
WHERE id IN (
  'c0281725-0607-4000-a001-226556ab3f95',
  'c0312258-0246-4000-a001-3f3a3556f41c',
  'c0320336-b109-4000-a001-ed87de3ba322'
)
ORDER BY id;
ROLLBACK;
