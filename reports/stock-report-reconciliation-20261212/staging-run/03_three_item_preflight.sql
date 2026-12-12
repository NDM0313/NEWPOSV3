-- Read-only check for the three missing sale movements. Changes nothing.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SELECT si.id AS item_id, s.id AS sale_id, s.invoice_no, s.invoice_date, s.company_id,
       si.quantity, si.variation_id, si.packing_details, p.sku
FROM sales_items si
JOIN sales s ON s.id = si.sale_id
LEFT JOIN products p ON p.id = si.product_id
WHERE si.id IN (
  '06070a64-770b-4263-92b3-226556ab3f95',
  '02469151-3a15-4880-bbbc-3f3a3556f41c',
  'b1094207-be44-429f-bef0-ed87de3ba322'
);
SELECT sm.id, sm.reference_id, sm.product_id, sm.quantity
FROM stock_movements sm
WHERE sm.reference_id IN (
  '2ba50783-d861-4bf7-9dd4-ff3faf6d4049',
  '1d7750af-2ef8-4959-99ca-ad4291495508',
  '87abb7e9-10f5-48a4-92ed-ceb93e60dfdd'
);
ROLLBACK;
