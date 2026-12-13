import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildStockReport,
  buildStockReportDrilldown,
  classifyStockReportMovement,
  presentStockReportLoad,
  summarizeQuantitiesByUnit,
  summarizeStockReportMoney,
  type BuildStockReportInput,
  type StockReportDocumentInput,
  type StockReportMovementInput,
  type StockReportProductInput,
} from './stockReportLifecycle';

const COMPANY = 'company-a';
const OTHER = 'company-b';

function product(partial: Partial<StockReportProductInput> & Pick<StockReportProductInput, 'productId' | 'sku'>): StockReportProductInput {
  return {
    companyId: COMPANY,
    variationId: null,
    productName: partial.productName || partial.sku,
    unit: partial.unit || 'pcs',
    sellingPrice: partial.sellingPrice ?? 0,
    productCostPrice: partial.productCostPrice ?? 0,
    ...partial,
  };
}

function mv(partial: Partial<StockReportMovementInput> & Pick<StockReportMovementInput, 'movementType' | 'quantity' | 'createdAt'>): StockReportMovementInput {
  return {
    companyId: COMPANY,
    productId: 'p1',
    variationId: null,
    branchId: null,
    ...partial,
  };
}

function doc(partial: Partial<StockReportDocumentInput> & Pick<StockReportDocumentInput, 'kind' | 'status' | 'quantity' | 'lineValue' | 'documentDate'>): StockReportDocumentInput {
  return {
    companyId: COMPANY,
    documentId: partial.documentId || `${partial.kind}-${partial.documentDate}`,
    productId: 'p1',
    variationId: null,
    ...partial,
  };
}

describe('stock report lifecycle', () => {
  it('A. opening 1000, purchase 500, sale 300 closes at 1200', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ movementType: 'opening_stock', referenceType: 'opening_balance', quantity: 1000, createdAt: '2026-01-01T00:00:00.000Z', unitCost: 10 }),
        mv({ movementType: 'purchase', referenceType: 'purchase', quantity: 500, createdAt: '2026-02-01T00:00:00.000Z', unitCost: 12 }),
        mv({ movementType: 'sale', referenceType: 'sale', quantity: -300, createdAt: '2026-02-02T00:00:00.000Z', unitCost: 40 }),
      ],
      products: [product({ productId: 'p1', sku: 'A', productCostPrice: 11 })],
      documents: [],
    });
    const row = result.lines[0];
    assert.equal(row.openingStock, 1000);
    assert.equal(row.totalPurchased, 500);
    assert.equal(row.grossSold, 300);
    assert.equal(row.closingStock, 1200);
    assert.equal(row.costSource, 'product_cost_price');
    assert.equal(row.approvedUnitCost, 11);
    assert.equal(row.closingValue, 13200);

    const ranged = buildStockReport({
      companyId: COMPANY,
      fromStart: false,
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      movements: [
        mv({ movementType: 'opening_stock', referenceType: 'opening_balance', quantity: 1000, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ movementType: 'purchase', quantity: 500, createdAt: '2026-02-01T00:00:00.000Z' }),
        mv({ movementType: 'sale', quantity: -300, createdAt: '2026-02-02T00:00:00.000Z' }),
      ],
      products: [product({ productId: 'p1', sku: 'A' })],
    });
    assert.equal(ranged.lines[0].openingStock, 1000);
    assert.equal(ranged.lines[0].totalPurchased, 500);
    assert.equal(ranged.lines[0].grossSold, 300);
    assert.equal(ranged.lines[0].closingStock, 1200);
    assert.equal(ranged.lines[0].closingStock, ranged.lines[0].liveClosing);
  });

  it('B. purchase, sale, sale return, purchase return closes at 550', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ movementType: 'purchase', quantity: 1000, createdAt: '2026-03-01T00:00:00.000Z' }),
        mv({ movementType: 'sale', quantity: -400, createdAt: '2026-03-02T00:00:00.000Z' }),
        mv({ movementType: 'sale_return', quantity: 50, createdAt: '2026-03-03T00:00:00.000Z' }),
        mv({ movementType: 'purchase_return', quantity: -100, createdAt: '2026-03-04T00:00:00.000Z' }),
      ],
      products: [product({ productId: 'p1', sku: 'B' })],
    });
    const row = result.lines[0];
    assert.equal(row.totalPurchased, 1000);
    assert.equal(row.purchaseReturns, 100);
    assert.equal(row.netPurchased, 900);
    assert.equal(row.grossSold, 400);
    assert.equal(row.saleReturns, 50);
    assert.equal(row.netSold, 350);
    assert.equal(row.netReturns, -50);
    assert.equal(row.closingStock, 550);
  });

  it('C. full sale cancellation leaves closing 1000 and net sold 0', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ movementType: 'purchase', quantity: 1000, createdAt: '2026-04-01T00:00:00.000Z' }),
        mv({ movementType: 'sale', quantity: -200, createdAt: '2026-04-02T00:00:00.000Z', referenceId: 'sale-1' }),
        mv({ movementType: 'SALE_CANCELLED', quantity: 200, createdAt: '2026-04-03T00:00:00.000Z', referenceId: 'sale-1' }),
      ],
      products: [product({ productId: 'p1', sku: 'C' })],
      documents: [
        doc({ kind: 'purchase', status: 'final', quantity: 1000, lineValue: 5000, documentDate: '2026-04-01T00:00:00.000Z' }),
        doc({ kind: 'sale', status: 'cancelled', quantity: 200, lineValue: 8000, documentDate: '2026-04-02T00:00:00.000Z', documentId: 'sale-1' }),
      ],
    });
    const row = result.lines[0];
    assert.equal(row.closingStock, 1000);
    assert.equal(row.grossSold, 200);
    assert.equal(row.saleCancellations, 200);
    assert.equal(row.netSold, 0);
    assert.equal(row.actualSalesRevenue, 0);
    assert.equal(row.saleDocumentQty, 0);
    assert.equal(row.integrityStatus.includes('sale_document_mismatch'), false);
  });

  it('D. more than 1000 movement rows are fully summed', () => {
    const movements: StockReportMovementInput[] = [
      mv({ movementType: 'purchase', quantity: 1001, createdAt: '2026-01-01T00:00:00.000Z' }),
    ];
    for (let i = 0; i < 1001; i += 1) {
      movements.push(
        mv({
          movementType: 'sale',
          quantity: -1,
          createdAt: `2026-01-02T00:00:${String(i % 60).padStart(2, '0')}.${String(i).padStart(3, '0')}Z`,
          referenceId: `s-${i}`,
        }),
      );
    }
    assert.ok(movements.length > 1000);
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements,
      products: [product({ productId: 'p1', sku: 'D' })],
    });
    assert.equal(result.lines[0].grossSold, 1001);
    assert.equal(result.lines[0].closingStock, 0);
    assert.equal(result.lines[0].movementCount, 1002);
  });

  it('E. variations are not double-counted onto the parent', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ productId: 'p1', variationId: 'v1', movementType: 'purchase', quantity: 10, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: 'v1', movementType: 'sale', quantity: -3, createdAt: '2026-01-02T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: 'v2', movementType: 'purchase', quantity: 4, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: null, movementType: 'adjustment', quantity: 1, createdAt: '2026-01-03T00:00:00.000Z' }),
      ],
      products: [
        product({ productId: 'p1', variationId: 'v1', sku: 'E-1', variationLabel: 'Red', productName: 'Cloth' }),
        product({ productId: 'p1', variationId: 'v2', sku: 'E-2', variationLabel: 'Blue', productName: 'Cloth' }),
      ],
    });
    const v1 = result.lines.find((l) => l.variationId === 'v1');
    const v2 = result.lines.find((l) => l.variationId === 'v2');
    const parent = result.lines.find((l) => l.variationId == null);
    assert.equal(v1?.closingStock, 7);
    assert.equal(v2?.closingStock, 4);
    assert.equal(parent?.closingStock, 1);
    const total = result.lines.reduce((s, l) => s + l.closingStock, 0);
    assert.equal(total, 12);
    assert.notEqual(v1?.closingStock, 12);
  });

  it('F. branch transfers net to zero company-wide and null-branch rows are not copied onto every branch', () => {
    const movements: StockReportMovementInput[] = [
      mv({ branchId: 'b1', movementType: 'purchase', quantity: 100, createdAt: '2026-05-01T00:00:00.000Z' }),
      mv({ branchId: 'b1', movementType: 'TRANSFER', referenceType: 'transfer', quantity: -40, createdAt: '2026-05-02T00:00:00.000Z', referenceId: 'tr-1' }),
      mv({ branchId: 'b2', movementType: 'TRANSFER', referenceType: 'transfer', quantity: 40, createdAt: '2026-05-02T00:00:00.000Z', referenceId: 'tr-1' }),
      mv({ branchId: null, movementType: 'sale', quantity: -10, createdAt: '2026-05-03T00:00:00.000Z' }),
    ];
    const products = [product({ productId: 'p1', sku: 'F' })];
    const company = buildStockReport({ companyId: COMPANY, fromStart: true, movements, products });
    assert.equal(company.lines[0].closingStock, 90);
    assert.equal(company.lines[0].transfersIn, 40);
    assert.equal(company.lines[0].transfersOut, 40);
    assert.equal(company.excludedNullBranchCount, 0);
    assert.equal(company.nullBranchMovementCount, 1);

    const b1 = buildStockReport({ companyId: COMPANY, branchId: 'b1', fromStart: true, movements, products });
    const b2 = buildStockReport({ companyId: COMPANY, branchId: 'b2', fromStart: true, movements, products });
    assert.equal(b1.lines[0].closingStock, 60);
    assert.equal(b2.lines[0].closingStock, 40);
    assert.equal(b1.lines[0].grossSold, 0);
    assert.equal(b2.lines[0].grossSold, 0);
    assert.equal(b1.excludedNullBranchCount, 1);
    assert.equal(b1.lines[0].closingStock + b2.lines[0].closingStock, 100);
    assert.notEqual(b1.lines[0].closingStock + b2.lines[0].closingStock, company.lines[0].closingStock);
  });

  it('G. historical documents and movements before opening cutover are not added again', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ movementType: 'purchase', quantity: 5000, createdAt: '2025-01-01T00:00:00.000Z', referenceId: 'old-po' }),
        mv({ movementType: 'sale', quantity: -200, createdAt: '2025-06-01T00:00:00.000Z', referenceId: 'old-sale' }),
        mv({ movementType: 'opening_stock', referenceType: 'opening_balance', quantity: 1000, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ movementType: 'purchase', quantity: 100, createdAt: '2026-02-01T00:00:00.000Z' }),
        mv({ movementType: 'sale', quantity: -40, createdAt: '2026-02-02T00:00:00.000Z' }),
      ],
      products: [product({ productId: 'p1', sku: 'G' })],
      documents: [
        doc({ kind: 'purchase', status: 'final', quantity: 5000, lineValue: 1, documentDate: '2025-01-01T00:00:00.000Z', documentId: 'old' }),
        doc({ kind: 'purchase', status: 'final', quantity: 100, lineValue: 1, documentDate: '2026-02-01T00:00:00.000Z', documentId: 'new' }),
        doc({ kind: 'sale', status: 'final', quantity: 40, lineValue: 1, documentDate: '2026-02-02T00:00:00.000Z', documentId: 'sale-new' }),
      ],
    });
    const row = result.lines[0];
    assert.equal(row.openingStock, 1000);
    assert.equal(row.totalPurchased, 100);
    assert.equal(row.grossSold, 40);
    assert.equal(row.closingStock, 1060);
    assert.equal(row.purchaseDocumentQty, 100);
    assert.equal(row.excludedPreCutoverCount, 2);
    assert.equal(result.excludedPreCutoverCount, 2);
  });

  it('H. missing selling price is N/A and is not a loss against priced goods', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ productId: 'p1', movementType: 'purchase', quantity: 10, createdAt: '2026-01-01T00:00:00.000Z', unitCost: 5 }),
        mv({ productId: 'p2', movementType: 'purchase', quantity: 2, createdAt: '2026-01-01T00:00:00.000Z', unitCost: 5 }),
      ],
      products: [
        product({ productId: 'p1', sku: 'H1', sellingPrice: 0, productCostPrice: 5, productName: 'Unpriced' }),
        product({ productId: 'p2', sku: 'H2', sellingPrice: 20, productCostPrice: 5, productName: 'Priced' }),
      ],
      documents: [
        doc({ productId: 'p2', kind: 'sale', status: 'final', quantity: 0, lineValue: 0, documentDate: '2026-01-02T00:00:00.000Z' }),
      ],
    });
    const unpriced = result.lines.find((l) => l.sku === 'H1');
    const priced = result.lines.find((l) => l.sku === 'H2');
    assert.equal(unpriced?.closingStock, 10);
    assert.equal(unpriced?.priceSet, false);
    assert.equal(unpriced?.potentialRetail, null);
    assert.equal(unpriced?.potentialProfit, null);
    assert.equal(unpriced?.closingValue, 50);
    assert.equal(priced?.potentialRetail, 40);
    assert.equal(priced?.potentialProfit, 30);
    const money = summarizeStockReportMoney(result.lines, true);
    assert.equal(money.pricedCount, 1);
    assert.equal(money.productCount, 2);
    assert.equal(money.potentialProfit, 30);
    assert.notEqual(money.potentialProfit, -20);
    const units = summarizeQuantitiesByUnit([
      { ...unpriced!, unit: 'm' },
      { ...priced!, unit: 'pcs' },
    ]);
    assert.equal(units.length, 2);
    assert.equal(units.find((u) => u.unit === 'm')?.closing, 10);
    assert.equal(units.find((u) => u.unit === 'pcs')?.closing, 2);
  });

  it('I. the same SKU in two companies does not leak', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ companyId: COMPANY, movementType: 'purchase', quantity: 8, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ companyId: OTHER, movementType: 'purchase', quantity: 80, createdAt: '2026-01-01T00:00:00.000Z' }),
      ],
      products: [
        product({ companyId: COMPANY, productId: 'p1', sku: 'SKU 0008' }),
        product({ companyId: OTHER, productId: 'p1', sku: 'SKU 0008' }),
      ],
    });
    assert.equal(result.lines.length, 1);
    assert.equal(result.lines[0].closingStock, 8);
    assert.equal(result.lines[0].sku, 'SKU 0008');
  });

  it('J. stock count adjustment matches the signed ledger balance', () => {
    const movements = [
      mv({ movementType: 'purchase', quantity: 10, createdAt: '2026-01-01T00:00:00.000Z' }),
      mv({ movementType: 'adjustment', referenceType: 'stock_count', quantity: 5, createdAt: '2026-01-02T00:00:00.000Z' }),
      mv({ movementType: 'adjustment', referenceType: 'stock_count', quantity: -2, createdAt: '2026-01-03T00:00:00.000Z' }),
    ];
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements,
      products: [product({ productId: 'p1', sku: 'J', cachedBalance: 13 })],
    });
    const ledger = movements.reduce((s, m) => s + m.quantity, 0);
    assert.equal(result.lines[0].closingStock, ledger);
    assert.equal(result.lines[0].adjustmentIn, 5);
    assert.equal(result.lines[0].adjustmentOut, 2);
    assert.equal(result.lines[0].liveClosing, 13);
    assert.equal(result.lines[0].integrityStatus.includes('cached_balance_mismatch'), false);
  });

  it('K. draft, void, and cancelled documents do not post stock by themselves', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ movementType: 'purchase', quantity: 1000, createdAt: '2026-06-01T00:00:00.000Z', unitCost: 4 }),
        mv({ movementType: 'purchase_return', quantity: -100, createdAt: '2026-06-02T00:00:00.000Z', referenceId: 'pr-1' }),
        mv({ movementType: 'purchase_return_void', quantity: 100, createdAt: '2026-06-03T00:00:00.000Z', referenceId: 'pr-1' }),
        mv({ movementType: 'sale', quantity: -20, createdAt: '2026-06-05T00:00:00.000Z', referenceId: 'sale-final' }),
      ],
      products: [product({ productId: 'p1', sku: 'K', productCostPrice: 4, sellingPrice: 9 })],
      documents: [
        doc({ kind: 'purchase', status: 'draft', quantity: 500, lineValue: 9999, documentDate: '2026-06-01T00:00:00.000Z', documentId: 'draft' }),
        doc({ kind: 'purchase', status: 'final', quantity: 1000, lineValue: 4000, documentDate: '2026-06-01T00:00:00.000Z', documentId: 'final', headerDiscount: 0 }),
        doc({ kind: 'sale', status: 'draft', quantity: 50, lineValue: 500, documentDate: '2026-06-04T00:00:00.000Z', documentId: 'sale-draft' }),
        doc({
          kind: 'sale',
          status: 'final',
          quantity: 10,
          lineValue: 100,
          headerDiscount: 20,
          documentDate: '2026-06-05T00:00:00.000Z',
          documentId: 'sale-final',
        }),
        doc({
          kind: 'sale',
          status: 'final',
          quantity: 10,
          lineValue: 300,
          headerDiscount: 20,
          documentDate: '2026-06-05T00:00:00.000Z',
          documentId: 'sale-final',
          productId: 'p1',
        }),
      ],
    });
    const row = result.lines[0];
    assert.equal(row.closingStock, 980);
    assert.equal(row.purchaseReturns, 0);
    assert.equal(row.purchaseCancellations, 0);
    assert.equal(row.netPurchased, 1000);
    assert.equal(row.purchaseDocumentQty, 1000);
    assert.equal(row.purchaseValue, 4000);
    assert.equal(row.saleDocumentQty, 20);
    assert.equal(row.actualSalesRevenue, 380);
    assert.equal(row.netSold, 20);
    assert.equal(row.actualCogs, 80);
    assert.equal(row.grossProfit, 300);
    assert.equal(classifyStockReportMovement({ movementType: 'weird_xyz', quantity: 2 }), 'other');
    const unknown = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [mv({ movementType: 'weird_xyz', quantity: 2, createdAt: '2026-01-01T00:00:00.000Z' })],
      products: [product({ productId: 'p1', sku: 'K2' })],
    });
    assert.equal(unknown.lines[0].closingStock, 2);
    assert.equal(unknown.lines[0].totalPurchased, 0);
    assert.deepEqual(unknown.lines[0].unknownMovementTypes, ['weird_xyz']);
    assert.ok(unknown.lines[0].integrityStatus.includes('unknown_movement_types'));
    assert.equal(unknown.lines[0].closingStock < 0 ? 'clamped' : 'signed', 'signed');
  });

  it('includes unassigned sales once on a single variation and does not copy them onto every variation', () => {
    const single = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ productId: 'p1', variationId: 'v1', movementType: 'purchase', quantity: 100, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: 'v1', movementType: 'sale', quantity: -20, createdAt: '2026-01-02T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: null, movementType: 'SALE', quantity: -30, createdAt: '2026-01-03T00:00:00.000Z' }),
      ],
      products: [product({ productId: 'p1', variationId: 'v1', sku: '0014', variationLabel: 'Velvet', cachedBalance: 50 })],
      documents: [],
    });
    assert.equal(single.lines.length, 1);
    assert.equal(single.lines[0].variationId, 'v1');
    assert.equal(single.lines[0].closingStock, 50);
    assert.equal(single.lines[0].grossSold, 50);
    assert.match(single.lines[0].integrityStatus, /sales_without_variation/);
    assert.equal(single.lines[0].integrityStatus.includes('cached_balance_mismatch'), false);

    const multi = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ productId: 'p1', variationId: 'v1', movementType: 'purchase', quantity: 5, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: 'v2', movementType: 'purchase', quantity: 5, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: null, movementType: 'SALE', quantity: -10, createdAt: '2026-01-02T00:00:00.000Z' }),
      ],
      products: [
        product({ productId: 'p1', variationId: 'v1', sku: 'M-1', variationLabel: 'Red' }),
        product({ productId: 'p1', variationId: 'v2', sku: 'M-2', variationLabel: 'Blue' }),
      ],
    });
    const red = multi.lines.find((l) => l.variationId === 'v1');
    const blue = multi.lines.find((l) => l.variationId === 'v2');
    const parent = multi.lines.find((l) => l.variationId == null);
    assert.equal(red?.closingStock, 5);
    assert.equal(blue?.closingStock, 5);
    assert.equal(parent?.closingStock, -10);
    assert.equal(parent?.variationLabel, 'Not assigned to a variation');
    assert.equal(multi.lines.reduce((s, l) => s + l.closingStock, 0), 0);

    const three = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ productId: 'p1', variationId: 'v1', movementType: 'purchase', quantity: 100, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: 'v2', movementType: 'purchase', quantity: 40, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: 'v3', movementType: 'purchase', quantity: 10, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ productId: 'p1', variationId: null, movementType: 'sale', quantity: -30, createdAt: '2026-01-02T00:00:00.000Z' }),
      ],
      products: [
        product({ productId: 'p1', variationId: 'v1', sku: '0003-3', variationLabel: 'A' }),
        product({ productId: 'p1', variationId: 'v2', sku: '0003-3B', variationLabel: 'B' }),
        product({ productId: 'p1', variationId: 'v3', sku: '0003-3C', variationLabel: 'C' }),
      ],
    });
    assert.equal(three.lines.find((l) => l.variationId === 'v1')?.closingStock, 100);
    assert.equal(three.lines.find((l) => l.variationId == null)?.closingStock, -30);
    assert.equal(three.lines.reduce((s, l) => s + l.closingStock, 0), 120);
  });

  it('ignores an opening_balance dated after the selected end', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: false,
      startDate: '2026-02-01',
      endDate: '2026-02-28',
      movements: [
        mv({ movementType: 'purchase', referenceType: 'purchase', quantity: 80, createdAt: '2026-02-10T00:00:00.000Z' }),
        mv({ movementType: 'opening_stock', referenceType: 'opening_balance', quantity: 5, createdAt: '2026-03-01T00:00:00.000Z' }),
      ],
      products: [product({ productId: 'p1', sku: 'FUTURE' })],
    });
    assert.equal(result.lines[0].closingStock, 80);
    assert.equal(result.lines[0].excludedPreCutoverCount, 0);
  });

  it('does not clamp negative stock to zero', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [mv({ movementType: 'sale', quantity: -5.5, createdAt: '2026-01-01T00:00:00.000Z' })],
      products: [product({ productId: 'p1', sku: 'NEG' })],
    });
    assert.equal(result.lines[0].closingStock, -5.5);
    assert.equal(result.lines[0].grossSold, 5.5);
  });

  it('L. an API failure is an error state and not a zero balance', () => {
    const failed = presentStockReportLoad({ error: 'stock report RPC failed', lines: [] });
    assert.equal(failed.state, 'error');
    assert.equal(failed.lines, null);
    assert.match(failed.state === 'error' ? failed.message : '', /RPC failed/);
    const empty = presentStockReportLoad({ error: null, lines: [] });
    assert.equal(empty.state, 'ready');
    assert.deepEqual(empty.lines, []);
  });

  it('supplier drill-down matches purchase documents and does not invent supplier stock', () => {
    const input = {
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ movementType: 'purchase', quantity: 70, createdAt: '2026-01-01T00:00:00.000Z', supplierId: 's1' }),
        mv({ movementType: 'purchase', quantity: 30, createdAt: '2026-01-02T00:00:00.000Z', supplierId: 's2' }),
      ],
      products: [product({ productId: 'p1', sku: 'SUP' })],
      documents: [
        doc({
          kind: 'purchase',
          status: 'final',
          quantity: 70,
          lineValue: 700,
          documentDate: '2026-01-01T00:00:00.000Z',
          documentId: 'po-1',
          documentNo: 'PO-1',
          supplierId: 's1',
          supplierName: 'Alpha',
        }),
        doc({
          kind: 'purchase',
          status: 'final',
          quantity: 30,
          lineValue: 300,
          documentDate: '2026-01-02T00:00:00.000Z',
          documentId: 'po-2',
          documentNo: 'PO-2',
          supplierId: 's2',
          supplierName: 'Beta',
        }),
      ],
    };
    const report = buildStockReport(input);
    assert.equal(report.lines[0].closingStock, 100);
    assert.equal(report.lines[0].totalPurchased, 100);
    const drill = buildStockReportDrilldown({ productId: 'p1', variationId: null }, input);
    const supplierQty = drill.suppliers.reduce((s, r) => s + r.quantity, 0);
    assert.equal(supplierQty, report.lines[0].purchaseDocumentQty);
    assert.equal(Object.prototype.hasOwnProperty.call(drill, 'remainingBySupplier'), false);
    assert.match(drill.runningNote, /not split by supplier/);

    const onlyAlpha = buildStockReport({ ...input, supplierId: 's1' });
    assert.equal(onlyAlpha.lines.length, 1);
    assert.equal(onlyAlpha.lines[0].totalPurchased, 70);
    assert.equal(onlyAlpha.lines[0].closingStock, 100);
  });

  it('keeps decimal quantities', () => {
    const result = buildStockReport({
      companyId: COMPANY,
      fromStart: true,
      movements: [
        mv({ movementType: 'purchase', quantity: 1.5, createdAt: '2026-01-01T00:00:00.000Z' }),
        mv({ movementType: 'sale', quantity: -0.25, createdAt: '2026-01-02T00:00:00.000Z' }),
      ],
      products: [product({ productId: 'p1', sku: 'DEC', unit: 'm' })],
    });
    assert.equal(result.lines[0].closingStock, 1.25);
  });

  it('drill-down keeps bill reference, packing, and a posted date that is not the business date', () => {
    const input: BuildStockReportInput = {
      companyId: COMPANY,
      fromStart: true,
      movements: [mv({ movementType: 'sale', quantity: -10, createdAt: '2026-12-12T11:17:14.000Z' })],
      products: [product({ productId: 'p1', sku: '0017-1' })],
      documents: [
        doc({
          kind: 'sale',
          status: 'final',
          quantity: 10,
          lineValue: 4000,
          documentDate: '2026-12-06T00:00:00.000Z',
          documentId: 'sale-37',
          documentNo: 'SL-0037',
          customerBillRef: '3941',
          postedAt: '2026-12-12T11:17:13.952Z',
          packingLabel: '1 box · 11 pcs',
          attachmentCount: 0,
        }),
      ],
    };
    const drill = buildStockReportDrilldown({ productId: 'p1', variationId: null }, input);
    assert.equal(drill.sales[0].reference, 'SL-0037');
    assert.equal(drill.sales[0].billLine, 'Bill: 3941');
    assert.equal(drill.sales[0].dateLabel, '2026-12-06 (posted 2026-12-12)');
    assert.equal(drill.sales[0].packingLabel, '1 box · 11 pcs');
    assert.equal(drill.sales[0].quantity, 10);
  });

  it('computes DIN CHINA velvet and TR closings from signed movements without a lifecycle RPC', () => {
    const companyId = '30bd8592-3384-4f34-899a-f3907e336485';
    const velvet = '71c8a39d-b31f-458b-801f-34c964fb9cb1';
    const velvetVariation = 'efeec767-d7b8-4c41-811b-56e2b4d40dbd';
    const tr = '45e72f65-67aa-48b9-8e3b-2533f543e86b';
    const tr1 = '698988bf-da75-4bca-8672-e36d75f8e465';
    const tr2 = '368492f0-79c9-4526-8447-ee1d72737d94';
    const tr3 = 'df6daa8a-4790-49c4-8820-de568ff9bfd7';
    const result = buildStockReport({
      companyId,
      fromStart: true,
      movements: [
        mv({ companyId, productId: velvet, variationId: null, movementType: 'sale', quantity: -23194.68, createdAt: '2026-06-01T00:00:00.000Z' }),
        mv({ companyId, productId: velvet, variationId: velvetVariation, movementType: 'purchase', quantity: 54183.35, createdAt: '2026-06-02T00:00:00.000Z' }),
        mv({ companyId, productId: tr, variationId: null, movementType: 'sale', quantity: -551.3, createdAt: '2026-06-01T00:00:00.000Z' }),
        mv({ companyId, productId: tr, variationId: tr1, movementType: 'sale', quantity: -1033.75, createdAt: '2026-06-02T00:00:00.000Z' }),
        mv({ companyId, productId: tr, variationId: tr2, movementType: 'sale', quantity: -313.8, createdAt: '2026-06-03T00:00:00.000Z' }),
        mv({ companyId, productId: tr, variationId: tr3, movementType: 'purchase', quantity: 2632.35, createdAt: '2026-06-04T00:00:00.000Z' }),
      ],
      products: [
        product({ companyId, productId: velvet, variationId: velvetVariation, sku: '0014', unit: 'meter' }),
        product({ companyId, productId: tr, variationId: tr1, sku: '0003-1', unit: 'meter' }),
        product({ companyId, productId: tr, variationId: tr2, sku: '0003-2', unit: 'meter' }),
        product({ companyId, productId: tr, variationId: tr3, sku: '0003-3', unit: 'meter' }),
      ],
    });
    const velvetLine = result.lines.find((line) => line.sku === '0014');
    const trOwn = result.lines.find((line) => line.sku === '0003-3');
    const trUnassigned = result.lines.find((line) => line.productId === tr && line.variationId == null);
    assert.equal(velvetLine?.closingStock, 30988.67);
    assert.equal(trOwn?.closingStock, 2632.35);
    assert.equal(trUnassigned?.closingStock, -551.3);
    const productClosing = result.lines
      .filter((line) => line.productId === tr)
      .reduce((sum, line) => sum + line.closingStock, 0);
    assert.equal(Math.round(productClosing * 100) / 100, 733.5);
  });
});
