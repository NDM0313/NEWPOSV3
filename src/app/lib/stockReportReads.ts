/**
 * PostgREST reads for the stock report on the current production schema.
 * Line tables are not company-scoped by RLS, so every line read filters through the parent.
 * Sale return documents may be invisible to some logins. Quantities do not use that table.
 */

export const SALE_LINE_TABLE = 'sales_items';
export const PURCHASE_LINE_TABLE = 'purchase_items';

/** Columns confirmed on the restored production schema. Do not add sale_date, purchase_date, or variation cost columns. */
export const STOCK_REPORT_SALE_LINE_SELECT = [
  'id', 'product_id', 'variation_id', 'quantity', 'total', 'unit_price', 'discount_amount', 'sale_id', 'packing_details',
  'sales!inner(id,company_id,status,invoice_no,invoice_date,discount_amount,branch_id,created_at,customer_bill_ref,attachments)',
].join(',');

export const STOCK_REPORT_PURCHASE_LINE_SELECT = [
  'id', 'product_id', 'variation_id', 'quantity', 'total', 'unit_price', 'discount_amount', 'purchase_id', 'packing_details',
  'purchases!inner(id,company_id,status,po_no,po_date,supplier_id,discount_amount,branch_id,created_at,attachments)',
].join(',');

export const STOCK_REPORT_MOVEMENT_SELECT = 'id,company_id,branch_id,product_id,variation_id,movement_type,reference_type,reference_id,quantity,unit_cost,total_cost,created_at,notes,box_change,piece_change';
export const STOCK_REPORT_OPENING_SELECT = 'id,company_id,branch_id,product_id,variation_id,movement_type,reference_type,reference_id,quantity,unit_cost,created_at';
export const STOCK_REPORT_PRODUCT_SELECT = 'id,company_id,sku,name,cost_price,retail_price,category_id,unit_id,is_active,product_categories(name),units(short_code,name)';
export const STOCK_REPORT_PRODUCT_SELECT_PLAIN = 'id,company_id,sku,name,cost_price,retail_price,category_id,unit_id,is_active';
export const STOCK_REPORT_VARIATION_SELECT = 'id,product_id,sku,attributes,price';
export const STOCK_REPORT_BALANCE_SELECT = 'id,product_id,qty';
export const STOCK_REPORT_CONTACT_SELECT = 'id,name,type';

export function saleReturnDocumentWarning(input: {
  error: boolean;
  rowCount: number;
  movementHasReturn: boolean;
}): string | null {
  if (input.error || (input.movementHasReturn && input.rowCount === 0)) {
    return 'Sale return documents are hidden for this login. Return quantities still come from stock movements.';
  }
  return null;
}

export function stockReportPostgrestPaths(companyId: string, productIds: string[]) {
  const variationIds = productIds.filter(Boolean);
  return {
    salesItems: `/rest/v1/${SALE_LINE_TABLE}?select=${encodeURIComponent(STOCK_REPORT_SALE_LINE_SELECT)}&sales.company_id=eq.${companyId}&order=id.asc`,
    purchaseItems: `/rest/v1/${PURCHASE_LINE_TABLE}?select=${encodeURIComponent(STOCK_REPORT_PURCHASE_LINE_SELECT)}&purchases.company_id=eq.${companyId}&order=id.asc`,
    stockMovements: `/rest/v1/stock_movements?select=${encodeURIComponent(STOCK_REPORT_MOVEMENT_SELECT)}&company_id=eq.${companyId}&order=id.asc`,
    openingMovements: `/rest/v1/stock_movements?select=${encodeURIComponent(STOCK_REPORT_OPENING_SELECT)}&company_id=eq.${companyId}&or=(reference_type.eq.opening_balance,movement_type.ilike.opening*)&order=id.asc`,
    products: `/rest/v1/products?select=${encodeURIComponent(STOCK_REPORT_PRODUCT_SELECT)}&company_id=eq.${companyId}&order=id.asc`,
    productVariations: variationIds.length
      ? `/rest/v1/product_variations?select=${encodeURIComponent(STOCK_REPORT_VARIATION_SELECT)}&product_id=in.(${variationIds.join(',')})`
      : null,
    inventoryBalance: `/rest/v1/inventory_balance?select=${encodeURIComponent(STOCK_REPORT_BALANCE_SELECT)}&company_id=eq.${companyId}&order=id.asc`,
    saleReturnsOptional: `/rest/v1/sale_returns?select=id&company_id=eq.${companyId}&limit=1`,
    contacts: `/rest/v1/contacts?select=${encodeURIComponent(STOCK_REPORT_CONTACT_SELECT)}&company_id=eq.${companyId}&type=eq.supplier`,
    branches: `/rest/v1/branches?select=${encodeURIComponent('id,name,company_id')}&company_id=eq.${companyId}`,
    companies: `/rest/v1/companies?select=name&id=eq.${companyId}`,
    lifecycleRpcProbe: '/rest/v1/rpc/get_stock_report_lifecycle',
  };
}
