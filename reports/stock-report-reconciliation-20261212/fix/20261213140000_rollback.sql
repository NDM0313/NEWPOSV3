-- Rollback for 20261213140000. Restores the 20261212210000 bodies. Deletes no stock rows.
DROP TRIGGER IF EXISTS sales_items_final_insert_trigger ON sales_items;
DROP FUNCTION IF EXISTS public.handle_sales_items_final_insert();
\ir 20261212210000_complete_sale_stock_posting_finish.sql
