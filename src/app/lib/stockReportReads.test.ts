import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  SALE_LINE_TABLE,
  saleReturnDocumentWarning,
  stockReportPostgrestPaths,
} from './stockReportReads';

const DIN = '30bd8592-3384-4f34-899a-f3907e336485';

describe('stock report company scope', () => {
  it('reads sales_items through the parent sale and never the empty sale_items table', () => {
    const paths = stockReportPostgrestPaths(DIN, ['product-a']);
    assert.equal(SALE_LINE_TABLE, 'sales_items');
    assert.match(paths.salesItems, /^\/rest\/v1\/sales_items\?/);
    assert.match(paths.salesItems, new RegExp(`sales\\.company_id=eq\\.${DIN}`));
    assert.equal(paths.salesItems.includes('/rest/v1/sale_items'), false);
    assert.match(paths.purchaseItems, /^\/rest\/v1\/purchase_items\?/);
    assert.match(paths.purchaseItems, new RegExp(`purchases\\.company_id=eq\\.${DIN}`));
  });

  it('loads variations only for product ids already limited to the company', () => {
    const scoped = stockReportPostgrestPaths(DIN, ['p1', 'p2']);
    assert.match(scoped.productVariations || '', /product_id=in\.\(p1,p2\)/);
    assert.equal(stockReportPostgrestPaths(DIN, []).productVariations, null);
    assert.match(scoped.products, new RegExp(`company_id=eq\\.${DIN}`));
    assert.match(scoped.stockMovements, new RegExp(`company_id=eq\\.${DIN}`));
  });

  it('uses only columns that exist on the restored production schema', () => {
    const paths = stockReportPostgrestPaths(DIN, ['p1']);
    const published = JSON.stringify(paths);
    assert.equal(published.includes('sale_date'), false);
    assert.equal(published.includes('purchase_date'), false);
    assert.equal(published.includes('contact_type'), false);
    assert.match(paths.salesItems, /invoice_date/);
    assert.match(paths.salesItems, /customer_bill_ref/);
    assert.match(paths.salesItems, /packing_details/);
    assert.match(paths.purchaseItems, /po_date/);
    assert.match(paths.purchaseItems, /packing_details/);
    assert.match(paths.productVariations || '', /select=id%2Cproduct_id%2Csku%2Cattributes%2Cprice/);
    assert.equal((paths.productVariations || '').includes('cost_price'), false);
    assert.equal((paths.productVariations || '').includes('purchase_price'), false);
    assert.equal((paths.productVariations || '').includes('retail_price'), false);
    assert.equal((paths.productVariations || '').includes('selling_price'), false);
    assert.match(paths.contacts, /select=id%2Cname%2Ctype/);
    assert.match(paths.contacts, /type=eq\.supplier/);
    assert.match(paths.products, /cost_price/);
    const service = readFileSync(new URL('../services/stockReportService.ts', import.meta.url), 'utf8');
    const page = readFileSync(new URL('../components/reports/StockReportPage.tsx', import.meta.url), 'utf8');
    for (const source of [service, page]) {
      assert.equal(source.includes('sale_date'), false);
      assert.equal(source.includes('purchase_date'), false);
      assert.equal(source.includes('contact_type'), false);
    }
  });

  it('keeps stock quantities when sale return documents are hidden', () => {
    assert.equal(
      saleReturnDocumentWarning({ error: true, rowCount: 0, movementHasReturn: true }),
      'Sale return documents are hidden for this login. Return quantities still come from stock movements.',
    );
    assert.equal(
      saleReturnDocumentWarning({ error: false, rowCount: 0, movementHasReturn: true }),
      'Sale return documents are hidden for this login. Return quantities still come from stock movements.',
    );
    assert.equal(
      saleReturnDocumentWarning({ error: false, rowCount: 5, movementHasReturn: true }),
      null,
    );
    assert.equal(
      saleReturnDocumentWarning({ error: false, rowCount: 0, movementHasReturn: false }),
      null,
    );
  });
});
