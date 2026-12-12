import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { stockReportBillLine, stockReportDateLabel, stockReportPackingLabel, stockReportReference } from './stockReportTrace.ts';

describe('stock report trace', () => {
  it('shows the bill reference beside the invoice number', () => {
    assert.equal(stockReportBillLine('3926'), 'Bill: 3926');
    assert.equal(stockReportBillLine('3925'), 'Bill: 3925');
    assert.equal(
      stockReportReference({ documentNo: 'SL-0028', customerBillRef: '3926' }),
      'SL-0028 · REF 3926',
    );
  });

  it('shows the posted day when it differs from the business date', () => {
    assert.equal(
      stockReportDateLabel('2026-12-06T00:00:00.000Z', '2026-12-12T11:17:13.952Z'),
      '2026-12-06 (posted 2026-12-12)',
    );
    assert.equal(
      stockReportDateLabel('2026-02-11T00:00:00.000Z', '2026-02-11T08:00:00.000Z'),
      '2026-02-11',
    );
  });

  it('formats packing counts and ignores an empty object', () => {
    assert.equal(
      stockReportPackingLabel({ total_boxes: 1, total_pieces: 11, total_meters: 0 }),
      '1 box · 11 pcs',
    );
    assert.equal(stockReportPackingLabel({ total_boxes: 0, total_pieces: 24, total_meters: 1725.6 }), '24 pcs · 1725.6 m');
    assert.equal(stockReportPackingLabel(null), '');
  });
});
