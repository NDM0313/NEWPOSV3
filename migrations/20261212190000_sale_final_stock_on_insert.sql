-- Future posting only. Do not apply to production until gate 3 is approved.
-- handle_sale_final_stock_movement already inserts stock when a sale becomes
-- final, but the trigger was AFTER UPDATE only. A sale inserted already final
-- (import, or a create path that writes status = final) never posted stock.
-- SL-0028 and SL-0031 are examples: final, no stock_movements row.
-- This adds the same idempotent function on INSERT. It does not rewrite
-- historical sales. Applying it later does not backfill the missing rows.

DROP TRIGGER IF EXISTS sale_final_stock_movement_insert_trigger ON sales;
CREATE TRIGGER sale_final_stock_movement_insert_trigger
  AFTER INSERT ON sales
  FOR EACH ROW
  EXECUTE FUNCTION handle_sale_final_stock_movement();

COMMENT ON TRIGGER sale_final_stock_movement_insert_trigger ON sales IS
  'On INSERT of a sale that is already final, post stock movements. Same function as the UPDATE trigger. Not a historical repair.';
