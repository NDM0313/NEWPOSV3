import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatStockReference } from './formatters';

describe('formatStockReference bill line', () => {
  it('shows the ERP invoice and the manual bill together', () => {
    assert.equal(
      formatStockReference({
        referenceType: 'sale',
        saleInvoiceNo: 'SL-0028',
        customerBillRef: '3926',
      }),
      'SL-0028 / Bill: 3926',
    );
  });

  it('leaves the invoice alone when there is no manual bill', () => {
    assert.equal(
      formatStockReference({ referenceType: 'sale', saleInvoiceNo: 'SL-0028' }),
      'SL-0028',
    );
  });
});
