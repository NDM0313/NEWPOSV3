import assert from 'node:assert/strict';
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
