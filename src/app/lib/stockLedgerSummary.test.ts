import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { summarizeStockMovements } from './stockLedgerSummary';

describe('stockLedgerSummary — rentals', () => {
  it('separates rent out, rental returns, and currently out', () => {
    const s = summarizeStockMovements([
      { movement_type: 'rental_out', quantity: -2 },
      { movement_type: 'rental_out', quantity: -1 },
      { movement_type: 'rental_in', quantity: 1 },
      { movement_type: 'sale', quantity: -5 },
      { movement_type: 'sale_return', quantity: 1 },
    ]);
    assert.equal(s.rentOutGross, 3);
    assert.equal(s.rentalReturnsGross, 1);
    assert.equal(s.currentlyOutOnRent, 2);
    assert.equal(s.totalSold, 5);
    assert.equal(s.totalSaleReturns, 1);
    assert.equal(s.totalRented, 3); // alias
  });

  it('does not treat rental_in as Other-equivalent missing return', () => {
    const s = summarizeStockMovements([{ movement_type: 'rental_in', quantity: 2 }]);
    assert.equal(s.rentalReturnsGross, 2);
    assert.equal(s.rentOutGross, 0);
    assert.equal(s.currentlyOutOnRent, 0);
  });

  it('keeps purchase returns distinct from sale returns', () => {
    const s = summarizeStockMovements([
      { movement_type: 'purchase_return', quantity: -3 },
      { movement_type: 'sale_return', quantity: 2 },
    ]);
    assert.equal(s.totalPurchaseReturns, 3);
    assert.equal(s.totalSaleReturns, 2);
  });

  it('period gross rent is not the same as currently out when filter omits returns', () => {
    const periodOnly = summarizeStockMovements([
      { movement_type: 'rental_out', quantity: -5 },
    ]);
    assert.equal(periodOnly.rentOutGross, 5);
    assert.equal(periodOnly.currentlyOutOnRent, 5);
    const fullHistory = summarizeStockMovements([
      { movement_type: 'rental_out', quantity: -5 },
      { movement_type: 'rental_in', quantity: 4 },
    ]);
    assert.equal(fullHistory.currentlyOutOnRent, 1);
    assert.notEqual(periodOnly.currentlyOutOnRent, fullHistory.currentlyOutOnRent);
  });

  it('does not add a positive sale-typed quantity on top of outward sales', () => {
    const s = summarizeStockMovements([
      { movement_type: 'sale', quantity: -100 },
      { movement_type: 'sale', quantity: 10 },
    ]);
    assert.equal(s.totalSold, 90);
    assert.equal(s.currentBalance, -90);
  });

  it('nets the DIN CHINA velvet reversal instead of adding it to sold', () => {
    const s = summarizeStockMovements([
      { movement_type: 'sale', quantity: -33919.38 },
      { movement_type: 'sale', quantity: 428 },
    ]);
    assert.equal(s.totalSold, 33491.38);
    assert.equal(Math.round(s.currentBalance * 100) / 100, -33491.38);
  });
});
