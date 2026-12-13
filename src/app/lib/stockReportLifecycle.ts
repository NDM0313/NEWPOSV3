/**
 * Canonical stock-report quantity contract.
 *
 * stock_movements.quantity is the posted stock ledger (signed).
 * Purchase and sale documents explain purchases, revenue, and integrity.
 * Document quantities are never added on top of the movements they already posted.
 *
 * The SQL RPC in migrations/20261212170000_stock_report_lifecycle_rpc.sql must
 * classify movement types the same way as classifyStockReportMovement.
 */

import { stockReportBillLine, stockReportDateLabel } from '@/app/lib/stockReportTrace';

export const STOCK_REPORT_QTY_SCALE = 10000;

export function roundStockReportQty(n: number): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * STOCK_REPORT_QTY_SCALE) / STOCK_REPORT_QTY_SCALE;
}

export function roundStockReportMoney(n: number): number {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.round(v * 100) / 100;
}

export type StockReportBucket =
  | 'opening'
  | 'purchase'
  | 'purchase_return'
  | 'purchase_return_void'
  | 'purchase_cancel'
  | 'sale'
  | 'sale_return'
  | 'sale_return_void'
  | 'sale_cancel'
  | 'transfer_in'
  | 'transfer_out'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'production_in'
  | 'production_out'
  | 'rental_out'
  | 'rental_in'
  | 'other';

export type StockReportMovementInput = {
  companyId: string;
  branchId?: string | null;
  productId: string;
  variationId?: string | null;
  movementType?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
  quantity: number;
  unitCost?: number | null;
  totalCost?: number | null;
  createdAt: string;
  notes?: string | null;
  supplierId?: string | null;
  boxChange?: number | null;
  pieceChange?: number | null;
};

export type StockReportProductInput = {
  companyId: string;
  productId: string;
  variationId?: string | null;
  sku: string;
  productName: string;
  variationLabel?: string | null;
  category?: string | null;
  categoryId?: string | null;
  unit: string;
  sellingPrice?: number | null;
  productCostPrice?: number | null;
  variationCostPrice?: number | null;
  cachedBalance?: number | null;
  supplierLabel?: string | null;
};

export type StockReportDocumentKind = 'purchase' | 'sale' | 'purchase_return' | 'sale_return';

export type StockReportDocumentInput = {
  companyId: string;
  documentId: string;
  productId: string;
  variationId?: string | null;
  branchId?: string | null;
  kind: StockReportDocumentKind;
  status: string;
  quantity: number;
  /** Stored line amount (already net of line discount; tax included when the line total includes it). */
  lineValue: number;
  /** Header discount repeated on each line of the same document. Allocated once by line share. */
  headerDiscount?: number | null;
  documentDate: string;
  supplierId?: string | null;
  supplierName?: string | null;
  documentNo?: string | null;
  customerBillRef?: string | null;
  postedAt?: string | null;
  packingLabel?: string | null;
  attachmentCount?: number | null;
};

export type BuildStockReportInput = {
  companyId: string;
  /** Null or omitted = company-wide. */
  branchId?: string | null;
  fromStart: boolean;
  startDate?: string | null;
  endDate?: string | null;
  supplierId?: string | null;
  category?: string | null;
  categoryId?: string | null;
  productId?: string | null;
  movements: StockReportMovementInput[];
  products: StockReportProductInput[];
  /**
   * Undefined: document revenue is unknown (show N/A, do not invent zero).
   * Array: document scope was loaded, including an empty array.
   */
  documents?: StockReportDocumentInput[] | null;
};

export type StockReportLine = {
  productId: string;
  variationId: string | null;
  sku: string;
  productName: string;
  variationLabel: string;
  category: string;
  categoryId: string | null;
  unit: string;
  openingStock: number;
  totalPurchased: number;
  totalPurchasedAllSuppliers: number;
  purchaseReturns: number;
  purchaseCancellations: number;
  netPurchased: number;
  grossSold: number;
  saleReturns: number;
  saleCancellations: number;
  netSold: number;
  netReturns: number;
  transfersIn: number;
  transfersOut: number;
  adjustmentIn: number;
  adjustmentOut: number;
  productionIn: number;
  productionOut: number;
  rentalOut: number;
  rentalIn: number;
  otherSigned: number;
  openingInPeriod: number;
  closingStock: number;
  liveClosing: number;
  approvedUnitCost: number | null;
  costSource: 'product_cost_price' | 'variation_cost' | 'movement_wac' | 'missing';
  closingValue: number | null;
  sellingPrice: number | null;
  priceSet: boolean;
  potentialRetail: number | null;
  potentialProfit: number | null;
  purchaseDocumentQty: number | null;
  purchaseValue: number | null;
  saleDocumentQty: number | null;
  actualSalesRevenue: number | null;
  actualCogs: number | null;
  grossProfit: number | null;
  supplierLabel: string;
  integrityStatus: string;
  integrityDetail: string;
  unknownMovementTypes: string[];
  cachedBalance: number | null;
  movementCount: number;
  excludedPreCutoverCount: number;
  lifecycleBalanced: boolean;
};

export type StockReportBuildResult = {
  lines: StockReportLine[];
  /** Null-branch movements excluded from a branch-scoped view. */
  excludedNullBranchCount: number;
  /** Null-branch movements included once because the view is company-wide. */
  nullBranchMovementCount: number;
  excludedPreCutoverCount: number;
  documentsProvided: boolean;
};

export type StockReportDrilldown = {
  suppliers: Array<{
    supplierId: string | null;
    supplierName: string;
    quantity: number;
    value: number;
    invoices: Array<{ documentId: string; documentNo: string; documentDate: string; quantity: number; value: number; reference: string; billLine: string; dateLabel: string; packingLabel: string; attachmentCount: number }>;
  }>;
  purchaseReturns: Array<{ documentId: string; documentNo: string; documentDate: string; quantity: number; value: number; reference: string; billLine: string; dateLabel: string; packingLabel: string; attachmentCount: number }>;
  sales: Array<{ documentId: string; documentNo: string; documentDate: string; quantity: number; revenue: number; status: string; reference: string; billLine: string; dateLabel: string; packingLabel: string; attachmentCount: number }>;
  saleReturns: Array<{ documentId: string; documentNo: string; documentDate: string; quantity: number; value: number; reference: string; billLine: string; dateLabel: string; packingLabel: string; attachmentCount: number }>;
  otherMovements: Array<{ movementType: string; quantity: number; createdAt: string; notes: string | null }>;
  runningNote: string;
};

export type StockReportLoadPresentation =
  | { state: 'error'; message: string; lines: null }
  | { state: 'ready'; lines: StockReportLine[] };

const INBOUND_COST_BUCKETS = new Set<StockReportBucket>(['opening', 'purchase', 'production_in']);

export function classifyStockReportMovement(row: {
  movementType?: string | null;
  referenceType?: string | null;
  quantity?: number | null;
}): StockReportBucket {
  const mt = String(row.movementType || '').toLowerCase().trim();
  const rt = String(row.referenceType || '').toLowerCase().trim();
  const qty = Number(row.quantity) || 0;

  if (rt === 'opening_balance' || mt === 'opening' || mt === 'opening_stock' || mt === 'opening_balance') {
    return 'opening';
  }

  const voidOrCancel = mt.includes('cancel') || mt.includes('_void') || rt.includes('cancel');
  if (voidOrCancel && (mt.includes('return') || rt.includes('return'))) {
    if (mt.includes('purchase') || rt.includes('purchase')) return 'purchase_return_void';
    return 'sale_return_void';
  }
  if (voidOrCancel) {
    if (mt.includes('purchase') || rt.includes('purchase')) return 'purchase_cancel';
    if (mt.includes('sale') || mt.includes('sell') || rt.includes('sale')) return 'sale_cancel';
    return 'other';
  }

  if (mt.includes('purchase_return') || rt.includes('purchase_return')) return 'purchase_return';
  if (
    mt === 'sale_return' ||
    mt === 'sell_return' ||
    mt === 'return' ||
    mt.includes('sale_return') ||
    mt.includes('sell_return') ||
    rt.includes('sale_return')
  ) {
    return 'sale_return';
  }

  if (mt === 'purchase' || rt === 'purchase') return qty < 0 ? 'purchase_return' : 'purchase';
  if (mt === 'sale' || rt === 'sale') return qty > 0 ? 'sale_cancel' : 'sale';
  if (mt === 'rental_out') return 'rental_out';
  if (mt === 'rental_in' || mt === 'rental_return') return 'rental_in';
  if (mt === 'transfer_in' || rt === 'transfer_in') return 'transfer_in';
  if (mt === 'transfer_out' || rt === 'transfer_out') return 'transfer_out';
  if (mt === 'transfer') return qty >= 0 ? 'transfer_in' : 'transfer_out';

  if (mt.includes('production') || rt.includes('production') || rt.includes('bespoke') || mt === 'manufacture') {
    return qty >= 0 ? 'production_in' : 'production_out';
  }

  if (
    mt === 'adjustment' ||
    mt === 'adjust' ||
    rt === 'adjustment' ||
    rt === 'stock_adjustment' ||
    rt === 'stock_count'
  ) {
    return qty >= 0 ? 'adjustment_in' : 'adjustment_out';
  }

  return 'other';
}

export function isPostedStockDocument(kind: StockReportDocumentKind, status: string): boolean {
  const s = String(status || '').toLowerCase().trim();
  if (!s || s === 'draft' || s === 'quotation' || s === 'order' || s === 'cancelled' || s === 'void' || s === 'pending') {
    return false;
  }
  if (kind === 'purchase') return s === 'final' || s === 'received';
  if (kind === 'sale' || kind === 'sale_return' || kind === 'purchase_return') return s === 'final';
  return false;
}

function lineKey(productId: string, variationId?: string | null): string {
  return `${productId}::${variationId || ''}`;
}

function cutoverKey(productId: string, variationId: string | null | undefined, branchId: string | null | undefined): string {
  return `${productId}::${variationId || ''}::${branchId || ''}`;
}

function parseInstant(value: string): number {
  const t = Date.parse(value);
  if (Number.isNaN(t)) throw new Error(`Invalid stock report timestamp: ${value}`);
  return t;
}

function startMs(isoDate: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return Date.parse(`${isoDate}T00:00:00.000Z`);
  return parseInstant(isoDate);
}

function endExclusiveMs(isoDate: string): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return Date.parse(`${isoDate}T00:00:00.000Z`) + 86_400_000;
  return parseInstant(isoDate) + 1;
}

function inBranch(branchId: string | null | undefined, scopeBranch: string | null): boolean {
  if (!scopeBranch) return true;
  return (branchId || null) === scopeBranch;
}

type Working = {
  product: StockReportProductInput | null;
  productId: string;
  variationId: string | null;
  openingSigned: number;
  purchase: number;
  purchaseAll: number;
  purchaseReturn: number;
  purchaseReturnVoid: number;
  purchaseCancel: number;
  grossSold: number;
  saleReturn: number;
  saleReturnVoid: number;
  saleCancel: number;
  transferIn: number;
  transferOut: number;
  adjustmentIn: number;
  adjustmentOut: number;
  productionIn: number;
  productionOut: number;
  rentalOut: number;
  rentalIn: number;
  otherSigned: number;
  openingInPeriod: number;
  closing: number;
  liveClosing: number;
  wacQty: number;
  wacValue: number;
  unknown: Set<string>;
  movementCount: number;
  excludedPreCutover: number;
  packingWithoutQty: number;
  duplicateSuspects: number;
  seenDup: Map<string, number>;
};

function blankWorking(productId: string, variationId: string | null, product: StockReportProductInput | null): Working {
  return {
    product,
    productId,
    variationId,
    openingSigned: 0,
    purchase: 0,
    purchaseAll: 0,
    purchaseReturn: 0,
    purchaseReturnVoid: 0,
    purchaseCancel: 0,
    grossSold: 0,
    saleReturn: 0,
    saleReturnVoid: 0,
    saleCancel: 0,
    transferIn: 0,
    transferOut: 0,
    adjustmentIn: 0,
    adjustmentOut: 0,
    productionIn: 0,
    productionOut: 0,
    rentalOut: 0,
    rentalIn: 0,
    otherSigned: 0,
    openingInPeriod: 0,
    closing: 0,
    liveClosing: 0,
    wacQty: 0,
    wacValue: 0,
    unknown: new Set<string>(),
    movementCount: 0,
    excludedPreCutover: 0,
    packingWithoutQty: 0,
    duplicateSuspects: 0,
    seenDup: new Map<string, number>(),
  };
}

function addMagnitude(bucket: StockReportBucket, qty: number, w: Working, supplierScopedPurchase: boolean) {
  const abs = roundStockReportQty(Math.abs(qty));
  switch (bucket) {
    case 'purchase':
      w.purchaseAll = roundStockReportQty(w.purchaseAll + abs);
      if (supplierScopedPurchase) w.purchase = roundStockReportQty(w.purchase + abs);
      break;
    case 'purchase_return':
      w.purchaseReturn = roundStockReportQty(w.purchaseReturn + abs);
      break;
    case 'purchase_return_void':
      w.purchaseReturnVoid = roundStockReportQty(w.purchaseReturnVoid + abs);
      break;
    case 'purchase_cancel':
      w.purchaseCancel = roundStockReportQty(w.purchaseCancel + abs);
      break;
    case 'sale':
      w.grossSold = roundStockReportQty(w.grossSold + abs);
      break;
    case 'sale_return':
      w.saleReturn = roundStockReportQty(w.saleReturn + abs);
      break;
    case 'sale_return_void':
      w.saleReturnVoid = roundStockReportQty(w.saleReturnVoid + abs);
      break;
    case 'sale_cancel':
      w.saleCancel = roundStockReportQty(w.saleCancel + abs);
      break;
    case 'transfer_in':
      w.transferIn = roundStockReportQty(w.transferIn + abs);
      break;
    case 'transfer_out':
      w.transferOut = roundStockReportQty(w.transferOut + abs);
      break;
    case 'adjustment_in':
      w.adjustmentIn = roundStockReportQty(w.adjustmentIn + abs);
      break;
    case 'adjustment_out':
      w.adjustmentOut = roundStockReportQty(w.adjustmentOut + abs);
      break;
    case 'production_in':
      w.productionIn = roundStockReportQty(w.productionIn + abs);
      break;
    case 'production_out':
      w.productionOut = roundStockReportQty(w.productionOut + abs);
      break;
    case 'rental_out':
      w.rentalOut = roundStockReportQty(w.rentalOut + abs);
      break;
    case 'rental_in':
      w.rentalIn = roundStockReportQty(w.rentalIn + abs);
      break;
    case 'opening':
      break;
    case 'other':
      w.otherSigned = roundStockReportQty(w.otherSigned + qty);
      break;
    default:
      break;
  }
}

function priceIsSet(price: number | null | undefined): boolean {
  return Number(price) > 0;
}

type DocAcc = {
  purchaseQty: number;
  purchaseValue: number;
  saleQty: number;
  saleValue: number;
  purchaseReturnQty: number;
  saleReturnQty: number;
  suppliers: Map<string, { id: string | null; name: string; qty: number; value: number }>;
};

function emptyDoc(): DocAcc {
  return {
    purchaseQty: 0,
    purchaseValue: 0,
    saleQty: 0,
    saleValue: 0,
    purchaseReturnQty: 0,
    saleReturnQty: 0,
    suppliers: new Map(),
  };
}

function allocateHeaderDiscount(lineValue: number, headerDiscount: number, documentLineSum: number): number {
  if (!(headerDiscount > 0) || !(documentLineSum > 0)) return roundStockReportMoney(lineValue);
  const share = headerDiscount * (lineValue / documentLineSum);
  return roundStockReportMoney(lineValue - share);
}

export function buildStockReport(input: BuildStockReportInput): StockReportBuildResult {
  const scopeBranch = input.branchId || null;
  const fromStart = input.fromStart || !input.startDate;
  const rangeStart = !fromStart && input.startDate ? startMs(input.startDate) : null;
  const rangeEnd = input.endDate ? endExclusiveMs(input.endDate) : null;
  const documentsProvided = Array.isArray(input.documents);

  const movements = input.movements.filter((m) => m.companyId === input.companyId);
  const products = input.products.filter((p) => p.companyId === input.companyId);
  const documents = (input.documents || []).filter((d) => d.companyId === input.companyId);

  let nullBranchMovementCount = 0;
  let excludedNullBranchCount = 0;
  for (const m of movements) {
    if (!m.branchId) {
      nullBranchMovementCount += 1;
      if (scopeBranch) excludedNullBranchCount += 1;
    }
  }

  const cutoverAt = new Map<string, number>();
  for (const m of movements) {
    if (scopeBranch && !m.branchId) continue;
    if (!inBranch(m.branchId, scopeBranch)) continue;
    if (String(m.referenceType || '').toLowerCase().trim() !== 'opening_balance') continue;
    const at = parseInstant(m.createdAt);
    if (rangeEnd != null && at >= rangeEnd) continue;
    const key = cutoverKey(m.productId, m.variationId, m.branchId);
    const prev = cutoverAt.get(key);
    if (prev == null || at > prev) cutoverAt.set(key, at);
  }

  const groups = new Map<string, Working>();
  const ensure = (productId: string, variationId: string | null, product: StockReportProductInput | null) => {
    const key = lineKey(productId, variationId);
    let row = groups.get(key);
    if (!row) {
      row = blankWorking(productId, variationId, product);
      groups.set(key, row);
    } else if (product && !row.product) {
      row.product = product;
    }
    return row;
  };

  for (const p of products) {
    if (input.productId && p.productId !== input.productId) continue;
    ensure(p.productId, p.variationId || null, p);
  }

  let excludedPreCutoverCount = 0;
  const supplierFilter = input.supplierId || null;
  const purchaseSupplierByRef = new Map<string, string | null>();
  for (const d of documents) {
    if (d.kind === 'purchase' && d.documentId) purchaseSupplierByRef.set(d.documentId, d.supplierId || null);
  }

  for (const m of movements) {
    if (scopeBranch && !m.branchId) continue;
    if (!inBranch(m.branchId, scopeBranch)) continue;
    const at = parseInstant(m.createdAt);
    const ck = cutoverKey(m.productId, m.variationId, m.branchId);
    const cut = cutoverAt.get(ck);
    if (cut != null && at < cut) {
      excludedPreCutoverCount += 1;
      const w = ensure(m.productId, m.variationId || null, null);
      w.excludedPreCutover += 1;
      continue;
    }

    const bucket = classifyStockReportMovement(m);
    const qty = roundStockReportQty(Number(m.quantity) || 0);
    const w = ensure(m.productId, m.variationId || null, null);
    w.movementCount += 1;
    w.liveClosing = roundStockReportQty(w.liveClosing + qty);

    if ((qty === 0) && ((Number(m.boxChange) || 0) !== 0 || (Number(m.pieceChange) || 0) !== 0)) {
      w.packingWithoutQty += 1;
    }

    if (m.referenceId) {
      const dupKey = `${m.referenceId}|${m.branchId || ''}|${bucket}|${qty}|${m.movementType || ''}`;
      const seen = (w.seenDup.get(dupKey) || 0) + 1;
      w.seenDup.set(dupKey, seen);
      if (seen === 2) w.duplicateSuspects += 1;
    }

    const throughEnd = rangeEnd == null || at < rangeEnd;
    if (!throughEnd) continue;
    w.closing = roundStockReportQty(w.closing + qty);

    const inPeriod = rangeStart == null || at >= rangeStart;
    if (!inPeriod) {
      w.openingSigned = roundStockReportQty(w.openingSigned + qty);
      if (INBOUND_COST_BUCKETS.has(bucket)) accumulateWac(w, bucket, qty, m.unitCost);
      continue;
    }

    if (fromStart && bucket === 'opening') {
      w.openingSigned = roundStockReportQty(w.openingSigned + qty);
      accumulateWac(w, bucket, qty, m.unitCost);
      continue;
    }

    if (!fromStart && bucket === 'opening') {
      w.openingInPeriod = roundStockReportQty(w.openingInPeriod + qty);
      accumulateWac(w, bucket, qty, m.unitCost);
      continue;
    }

    if (bucket === 'other') {
      const label = String(m.movementType || m.referenceType || 'unknown').trim() || 'unknown';
      w.unknown.add(label);
    }

    const movementSupplier = m.supplierId || (m.referenceId ? purchaseSupplierByRef.get(m.referenceId) || null : null);
    const purchaseMatchesSupplier = !supplierFilter || movementSupplier === supplierFilter;
    addMagnitude(bucket, qty, w, purchaseMatchesSupplier || bucket !== 'purchase');
    if (bucket === 'purchase' && !purchaseMatchesSupplier) {
      /* magnitude stored on purchaseAll only; purchase display stays supplier-scoped */
    } else if (bucket === 'purchase' && supplierFilter && purchaseMatchesSupplier) {
      /* both purchase and purchaseAll updated inside addMagnitude via supplierScopedPurchase true */
    }
    accumulateWac(w, bucket, qty, m.unitCost);
  }

  // When no supplier filter, displayed purchases equal all-supplier purchases.
  if (!supplierFilter) {
    for (const w of groups.values()) w.purchase = w.purchaseAll;
  } else {
    for (const w of groups.values()) {
      if (w.purchase === 0 && w.purchaseAll !== 0) {
        /* display stays 0 for non-matching; purchaseAll already set */
      }
    }
  }

  const docByLine = new Map<string, DocAcc>();
  if (documentsProvided) {
    const sums = new Map<string, number>();
    for (const d of documents) {
      if (!isPostedStockDocument(d.kind, d.status)) continue;
      const sumKey = `${d.kind}|${d.documentId}`;
      sums.set(sumKey, roundStockReportMoney((sums.get(sumKey) || 0) + (Number(d.lineValue) || 0)));
    }
    for (const d of documents) {
      if (!isPostedStockDocument(d.kind, d.status)) continue;
      if (scopeBranch && !d.branchId) continue;
      if (!inBranch(d.branchId, scopeBranch)) continue;
      const at = parseInstant(d.documentDate);
      if (rangeEnd != null && at >= rangeEnd) continue;
      if (rangeStart != null && at < rangeStart) continue;
      const ck = cutoverKey(d.productId, d.variationId, d.branchId);
      const cut = cutoverAt.get(ck);
      if (cut != null && at < cut) continue;
      if (supplierFilter && (d.kind === 'purchase' || d.kind === 'purchase_return') && d.supplierId !== supplierFilter) {
        continue;
      }
      const key = lineKey(d.productId, d.variationId);
      const acc = docByLine.get(key) || emptyDoc();
      const net = allocateHeaderDiscount(Number(d.lineValue) || 0, Number(d.headerDiscount) || 0, sums.get(`${d.kind}|${d.documentId}`) || 0);
      const qty = roundStockReportQty(Math.abs(Number(d.quantity) || 0));
      if (d.kind === 'purchase') {
        acc.purchaseQty = roundStockReportQty(acc.purchaseQty + qty);
        acc.purchaseValue = roundStockReportMoney(acc.purchaseValue + net);
        const sid = d.supplierId || null;
        const skey = sid || d.supplierName || 'unknown';
        const cur = acc.suppliers.get(skey) || { id: sid, name: d.supplierName || 'Supplier', qty: 0, value: 0 };
        cur.qty = roundStockReportQty(cur.qty + qty);
        cur.value = roundStockReportMoney(cur.value + net);
        acc.suppliers.set(skey, cur);
      } else if (d.kind === 'sale') {
        acc.saleQty = roundStockReportQty(acc.saleQty + qty);
        acc.saleValue = roundStockReportMoney(acc.saleValue + net);
      } else if (d.kind === 'sale_return') {
        acc.saleReturnQty = roundStockReportQty(acc.saleReturnQty + qty);
        acc.saleValue = roundStockReportMoney(acc.saleValue - net);
      } else if (d.kind === 'purchase_return') {
        acc.purchaseReturnQty = roundStockReportQty(acc.purchaseReturnQty + qty);
        acc.purchaseValue = roundStockReportMoney(acc.purchaseValue - net);
      }
      docByLine.set(key, acc);
    }
  }

  let lines: StockReportLine[] = [];
  for (const w of groups.values()) {
    const product = w.product;
    const sku = product?.sku || 'UNKNOWN';
    const productName = product?.productName || 'Product missing from catalog';
    const variationLabel = w.variationId
      ? product?.variationLabel || 'Variation'
      : product?.variationLabel && product.variationLabel !== '-'
        ? product.variationLabel
        : '—';
    const category = product?.category || '';
    const unit = product?.unit || 'pcs';
    const selling = product?.sellingPrice != null ? Number(product.sellingPrice) : null;
    const priceSet = priceIsSet(selling);

    let approved: number | null = null;
    let costSource: StockReportLine['costSource'] = 'missing';
    const productCost = Number(product?.productCostPrice) || 0;
    const variationCost = Number(product?.variationCostPrice) || 0;
    if (productCost > 0) {
      approved = roundStockReportMoney(productCost);
      costSource = 'product_cost_price';
    } else if (variationCost > 0) {
      approved = roundStockReportMoney(variationCost);
      costSource = 'variation_cost';
    } else if (w.wacQty > 0) {
      approved = roundStockReportMoney(w.wacValue / w.wacQty);
      costSource = 'movement_wac';
    }

    const purchaseReturnsNet = roundStockReportQty(w.purchaseReturn - w.purchaseReturnVoid);
    const saleReturnsNet = roundStockReportQty(w.saleReturn - w.saleReturnVoid);
    const netPurchased = roundStockReportQty(w.purchaseAll - purchaseReturnsNet - w.purchaseCancel);
    const netSold = roundStockReportQty(w.grossSold - saleReturnsNet - w.saleCancel);
    const netReturns = roundStockReportQty(saleReturnsNet - purchaseReturnsNet);
    const displayedPurchased = supplierFilter ? w.purchase : w.purchaseAll;
    const displayedNetPurchased = supplierFilter
      ? roundStockReportQty(w.purchase - purchaseReturnsNet - w.purchaseCancel)
      : netPurchased;

    const closingValue = approved == null ? null : roundStockReportMoney(w.closing * approved);
    const potentialRetail = priceSet ? roundStockReportMoney(w.closing * Number(selling)) : null;
    const potentialProfit =
      priceSet && approved != null && potentialRetail != null
        ? roundStockReportMoney(potentialRetail - (closingValue || 0))
        : null;

    const docs = docByLine.get(lineKey(w.productId, w.variationId)) || null;
    const purchaseDocumentQty = documentsProvided ? docs?.purchaseQty || 0 : null;
    const purchaseValue = documentsProvided ? docs?.purchaseValue || 0 : null;
    const saleDocumentQty = documentsProvided ? docs?.saleQty || 0 : null;
    const actualSalesRevenue = documentsProvided ? docs?.saleValue || 0 : null;
    const purchaseComparable = roundStockReportQty(w.purchaseAll - w.purchaseCancel);
    const saleComparable = roundStockReportQty(w.grossSold - w.saleCancel);
    const saleUnverified =
      documentsProvided && saleDocumentQty != null && Math.abs(saleDocumentQty - saleComparable) > 0.0001;
    const actualCogs =
      saleUnverified || (netSold !== 0 && approved == null)
        ? null
        : approved == null
          ? netSold === 0 && documentsProvided
            ? 0
            : null
          : roundStockReportMoney(netSold * approved);
    const grossProfit =
      actualSalesRevenue == null || actualCogs == null
        ? null
        : roundStockReportMoney(actualSalesRevenue - actualCogs);

    const supplierNames = docs ? [...docs.suppliers.values()].filter((s) => s.qty > 0) : [];
    let supplierLabel = product?.supplierLabel || '—';
    if (supplierNames.length === 1) supplierLabel = supplierNames[0].name;
    else if (supplierNames.length > 1) supplierLabel = 'Multiple suppliers';

    const reconstructed = roundStockReportQty(
      w.openingSigned +
        w.openingInPeriod +
        w.purchaseAll -
        purchaseReturnsNet -
        w.purchaseCancel +
        -w.grossSold +
        saleReturnsNet +
        w.saleCancel +
        w.transferIn -
        w.transferOut +
        w.adjustmentIn -
        w.adjustmentOut +
        w.productionIn -
        w.productionOut +
        -w.rentalOut +
        w.rentalIn +
        w.otherSigned,
    );
    const lifecycleBalanced = Math.abs(reconstructed - w.closing) < 0.0001;

    const statuses: string[] = [];
    const details: string[] = [];
    if (w.unknown.size) {
      statuses.push('unknown_movement_types');
      details.push(`Unknown movement types: ${[...w.unknown].join(', ')}.`);
    }
    if (w.excludedPreCutover > 0) {
      statuses.push('pre_opening_excluded');
      details.push(
        `${w.excludedPreCutover} movement(s) before the opening cutover were excluded so they are not added on top of opening stock.`,
      );
    }
    if (w.duplicateSuspects > 0) {
      statuses.push('possible_duplicate');
      details.push(`${w.duplicateSuspects} possible duplicate movement group(s) were kept in the total and flagged.`);
    }
    if (w.packingWithoutQty > 0) {
      statuses.push('packing_without_quantity');
      details.push(`${w.packingWithoutQty} movement(s) have box/piece changes with zero quantity.`);
    }
    if (!product) {
      statuses.push('missing_product_master');
      details.push('Movements exist without a product catalog row.');
    }
    if (!lifecycleBalanced) {
      statuses.push('lifecycle_imbalance');
      details.push(`Bucket reconstruction ${reconstructed} does not match signed closing ${w.closing}.`);
    }
    if (documentsProvided && purchaseDocumentQty != null && Math.abs(purchaseDocumentQty - purchaseComparable) > 0.0001 && !supplierFilter) {
      statuses.push('purchase_document_mismatch');
      details.push(`Final purchase documents ${purchaseDocumentQty} vs purchase movements ${purchaseComparable}.`);
    }
    if (documentsProvided && saleDocumentQty != null && Math.abs((saleDocumentQty || 0) - saleComparable) > 0.0001) {
      statuses.push('sale_document_mismatch');
      details.push(`Final sale documents ${saleDocumentQty} vs sale movements ${saleComparable}.`);
    }
    if (!documentsProvided) {
      details.push('Sales revenue is unavailable until finalized sale documents are loaded.');
    }
    if (supplierFilter) {
      details.push('Purchase columns are limited to the selected supplier. Remaining stock is the product ledger, not a supplier balance.');
    }
    if (w.movementCount === 0 && (product?.cachedBalance || 0) !== 0) {
      statuses.push('ledger_incomplete');
      details.push('Cached balance is non-zero and this scope has no stock movements.');
    }

    lines.push({
      productId: w.productId,
      variationId: w.variationId,
      sku,
      productName,
      variationLabel,
      category,
      categoryId: product?.categoryId || null,
      unit,
      openingStock: w.openingSigned,
      totalPurchased: displayedPurchased,
      totalPurchasedAllSuppliers: w.purchaseAll,
      purchaseReturns: purchaseReturnsNet,
      purchaseCancellations: w.purchaseCancel,
      netPurchased: displayedNetPurchased,
      grossSold: w.grossSold,
      saleReturns: saleReturnsNet,
      saleCancellations: w.saleCancel,
      netSold,
      netReturns,
      transfersIn: w.transferIn,
      transfersOut: w.transferOut,
      adjustmentIn: w.adjustmentIn,
      adjustmentOut: w.adjustmentOut,
      productionIn: w.productionIn,
      productionOut: w.productionOut,
      rentalOut: w.rentalOut,
      rentalIn: w.rentalIn,
      otherSigned: w.otherSigned,
      openingInPeriod: w.openingInPeriod,
      closingStock: w.closing,
      liveClosing: w.liveClosing,
      approvedUnitCost: approved,
      costSource,
      closingValue,
      sellingPrice: priceSet ? Number(selling) : selling,
      priceSet,
      potentialRetail,
      potentialProfit,
      purchaseDocumentQty,
      purchaseValue,
      saleDocumentQty,
      actualSalesRevenue,
      actualCogs,
      grossProfit,
      supplierLabel,
      integrityStatus: statuses.length ? statuses.join(',') : 'ok',
      integrityDetail: details.join(' '),
      unknownMovementTypes: [...w.unknown],
      cachedBalance: product?.cachedBalance ?? null,
      movementCount: w.movementCount,
      excludedPreCutoverCount: w.excludedPreCutover,
      lifecycleBalanced,
    });
  }

  if (supplierFilter) {
    const allowed = new Set<string>();
    for (const d of documents) {
      if (!isPostedStockDocument(d.kind, d.status)) continue;
      if (d.kind === 'purchase' && d.supplierId === supplierFilter) allowed.add(d.productId);
    }
    for (const m of movements) {
      const movementSupplier = m.supplierId || (m.referenceId ? purchaseSupplierByRef.get(m.referenceId) || null : null);
      if (movementSupplier === supplierFilter && classifyStockReportMovement(m) === 'purchase') allowed.add(m.productId);
    }
    lines = lines.filter((l) => allowed.has(l.productId));
  }

  if (input.category) lines = lines.filter((l) => l.category === input.category);
  if (input.categoryId) lines = lines.filter((l) => l.categoryId === input.categoryId);
  if (input.productId) lines = lines.filter((l) => l.productId === input.productId);

  lines = finalizeStockReportLines(lines);

  return {
    lines,
    excludedNullBranchCount,
    nullBranchMovementCount,
    excludedPreCutoverCount,
    documentsProvided,
  };
}

function sumNullable(a: number | null, b: number | null): number | null {
  if (a == null && b == null) return null;
  return roundStockReportMoney((a || 0) + (b || 0));
}

function withIntegrity(line: StockReportLine, flag: string, detail: string): StockReportLine {
  const statuses = new Set(
    (line.integrityStatus === 'ok' ? [] : line.integrityStatus.split(','))
      .map((s) => s.trim())
      .filter(Boolean),
  );
  statuses.add(flag);
  return {
    ...line,
    integrityStatus: [...statuses].join(','),
    integrityDetail: [line.integrityDetail, detail].filter(Boolean).join(' '),
  };
}

function mergeUnassignedIntoVariation(target: StockReportLine, extra: StockReportLine): StockReportLine {
  const closing = roundStockReportQty(target.closingStock + extra.closingStock);
  const netSold = roundStockReportQty(target.netSold + extra.netSold);
  const cost = target.approvedUnitCost;
  const closingValue = cost == null ? null : roundStockReportMoney(closing * cost);
  const potentialRetail = target.priceSet && target.sellingPrice != null
    ? roundStockReportMoney(closing * Number(target.sellingPrice))
    : null;
  const potentialProfit = potentialRetail != null && closingValue != null
    ? roundStockReportMoney(potentialRetail - closingValue)
    : null;
  const actualSalesRevenue = sumNullable(target.actualSalesRevenue, extra.actualSalesRevenue);
  const actualCogs = cost == null ? null : roundStockReportMoney(netSold * cost);
  const salesMissingVariation = extra.grossSold !== 0 || extra.saleReturns !== 0 || extra.saleCancellations !== 0;
  let line: StockReportLine = {
    ...target,
    openingStock: roundStockReportQty(target.openingStock + extra.openingStock),
    totalPurchased: roundStockReportQty(target.totalPurchased + extra.totalPurchased),
    totalPurchasedAllSuppliers: roundStockReportQty(target.totalPurchasedAllSuppliers + extra.totalPurchasedAllSuppliers),
    purchaseReturns: roundStockReportQty(target.purchaseReturns + extra.purchaseReturns),
    purchaseCancellations: roundStockReportQty(target.purchaseCancellations + extra.purchaseCancellations),
    netPurchased: roundStockReportQty(target.netPurchased + extra.netPurchased),
    grossSold: roundStockReportQty(target.grossSold + extra.grossSold),
    saleReturns: roundStockReportQty(target.saleReturns + extra.saleReturns),
    saleCancellations: roundStockReportQty(target.saleCancellations + extra.saleCancellations),
    netSold,
    netReturns: roundStockReportQty(target.netReturns + extra.netReturns),
    transfersIn: roundStockReportQty(target.transfersIn + extra.transfersIn),
    transfersOut: roundStockReportQty(target.transfersOut + extra.transfersOut),
    adjustmentIn: roundStockReportQty(target.adjustmentIn + extra.adjustmentIn),
    adjustmentOut: roundStockReportQty(target.adjustmentOut + extra.adjustmentOut),
    productionIn: roundStockReportQty(target.productionIn + extra.productionIn),
    productionOut: roundStockReportQty(target.productionOut + extra.productionOut),
    rentalOut: roundStockReportQty(target.rentalOut + extra.rentalOut),
    rentalIn: roundStockReportQty(target.rentalIn + extra.rentalIn),
    otherSigned: roundStockReportQty(target.otherSigned + extra.otherSigned),
    openingInPeriod: roundStockReportQty(target.openingInPeriod + extra.openingInPeriod),
    closingStock: closing,
    liveClosing: roundStockReportQty(target.liveClosing + extra.liveClosing),
    closingValue,
    potentialRetail,
    potentialProfit,
    purchaseDocumentQty: sumNullable(target.purchaseDocumentQty, extra.purchaseDocumentQty),
    purchaseValue: sumNullable(target.purchaseValue, extra.purchaseValue),
    saleDocumentQty: sumNullable(target.saleDocumentQty, extra.saleDocumentQty),
    actualSalesRevenue,
    actualCogs,
    grossProfit: actualSalesRevenue == null || actualCogs == null ? null : roundStockReportMoney(actualSalesRevenue - actualCogs),
    movementCount: target.movementCount + extra.movementCount,
    excludedPreCutoverCount: target.excludedPreCutoverCount + extra.excludedPreCutoverCount,
    unknownMovementTypes: [...new Set([...target.unknownMovementTypes, ...extra.unknownMovementTypes])],
    cachedBalance: target.cachedBalance ?? extra.cachedBalance,
    lifecycleBalanced: target.lifecycleBalanced && extra.lifecycleBalanced,
  };
  if (salesMissingVariation) {
    line = withIntegrity(
      line,
      'sales_without_variation',
      `${extra.grossSold} sold on movements with no variation. This product has one variation, so those sales are included once here and are not added to any other row.`,
    );
  } else if (extra.movementCount > 0 || extra.closingStock !== 0) {
    line = withIntegrity(
      line,
      'movements_without_variation',
      `${extra.movementCount} movement(s) with no variation (${extra.closingStock}) are included once on this only variation.`,
    );
  }
  return line;
}

/**
 * Parent-level movements (variation_id null) are not copied onto every variation.
 * A product with exactly one variation includes them once on that row and flags the sales.
 * A product with several variations keeps an "Not assigned to a variation" row.
 */
export function finalizeStockReportLines(lines: StockReportLine[]): StockReportLine[] {
  const groups = new Map<string, StockReportLine[]>();
  for (const line of lines) {
    const list = groups.get(line.productId) || [];
    list.push(line);
    groups.set(line.productId, list);
  }
  const merged: StockReportLine[] = [];
  for (const group of groups.values()) {
    const variations = group.filter((line) => line.variationId);
    const unassigned = group.find((line) => !line.variationId);
    const unassignedHasActivity = !!unassigned && (unassigned.movementCount > 0 || unassigned.closingStock !== 0 || unassigned.grossSold !== 0);
    if (variations.length === 1 && unassigned && unassignedHasActivity) {
      merged.push(mergeUnassignedIntoVariation(variations[0], unassigned));
      continue;
    }
    if (variations.length > 1 && unassigned && unassignedHasActivity) {
      merged.push(withIntegrity(
        { ...unassigned, variationLabel: 'Not assigned to a variation' },
        'sales_without_variation',
        'These movements have no variation. They are not copied onto variation rows. Product remaining stock is this row plus the variation rows.',
      ));
      for (const variation of variations) {
        merged.push(withIntegrity(
          variation,
          'sales_without_variation',
          'This variation row excludes movements posted without a variation. Do not read it as the whole product.',
        ));
      }
      continue;
    }
    merged.push(...group);
  }

  const ledgerByProduct = new Map<string, { cache: number | null; ledger: number }>();
  for (const line of merged) {
    const cur = ledgerByProduct.get(line.productId) || { cache: null, ledger: 0 };
    if (line.cachedBalance != null) cur.cache = Number(line.cachedBalance);
    cur.ledger = roundStockReportQty(cur.ledger + line.liveClosing);
    ledgerByProduct.set(line.productId, cur);
  }
  return merged.map((line) => {
    const totals = ledgerByProduct.get(line.productId);
    if (!totals || totals.cache == null || Math.abs(totals.cache - totals.ledger) <= 0.0001) return line;
    return withIntegrity(
      line,
      'cached_balance_mismatch',
      `inventory_balance ${totals.cache} differs from the signed movement total ${totals.ledger}. The report uses the movement total.`,
    );
  });
}

function accumulateWac(w: Working, bucket: StockReportBucket, qty: number, unitCost: number | null | undefined) {
  if (!INBOUND_COST_BUCKETS.has(bucket)) return;
  const cost = Number(unitCost);
  const q = Math.abs(qty);
  if (!(cost > 0) || !(q > 0)) return;
  w.wacQty = roundStockReportQty(w.wacQty + q);
  w.wacValue = roundStockReportMoney(w.wacValue + q * cost);
}

export function presentStockReportLoad(result: { error: string | null; lines: StockReportLine[] }): StockReportLoadPresentation {
  if (result.error) {
    return { state: 'error', message: result.error, lines: null };
  }
  return { state: 'ready', lines: result.lines };
}

export type UnitQtyTotals = {
  unit: string;
  opening: number;
  purchased: number;
  sold: number;
  closing: number;
};

export function summarizeQuantitiesByUnit(lines: StockReportLine[]): UnitQtyTotals[] {
  const map = new Map<string, UnitQtyTotals>();
  for (const line of lines) {
    const unit = line.unit || 'pcs';
    const cur = map.get(unit) || { unit, opening: 0, purchased: 0, sold: 0, closing: 0 };
    cur.opening = roundStockReportQty(cur.opening + line.openingStock);
    cur.purchased = roundStockReportQty(cur.purchased + line.totalPurchased);
    cur.sold = roundStockReportQty(cur.sold + line.grossSold);
    cur.closing = roundStockReportQty(cur.closing + line.closingStock);
    map.set(unit, cur);
  }
  return [...map.values()].sort((a, b) => a.unit.localeCompare(b.unit));
}

export type StockReportMoneySummary = {
  closingInventoryCost: number | null;
  actualSalesRevenue: number | null;
  grossProfit: number | null;
  grossProfitRowCount: number;
  potentialRetail: number | null;
  potentialProfit: number | null;
  pricedCount: number;
  productCount: number;
  costMissingOnSoldCount: number;
};

export function summarizeStockReportMoney(lines: StockReportLine[], documentsProvided: boolean): StockReportMoneySummary {
  let cost = 0;
  let costRows = 0;
  let revenue = 0;
  let profit = 0;
  let profitRows = 0;
  let retail = 0;
  let retailRows = 0;
  let potential = 0;
  let potentialRows = 0;
  let priced = 0;
  let costMissingOnSold = 0;
  for (const line of lines) {
    if (line.priceSet) priced += 1;
    if (line.closingValue != null) {
      cost = roundStockReportMoney(cost + line.closingValue);
      costRows += 1;
    }
    if (line.actualSalesRevenue != null) revenue = roundStockReportMoney(revenue + line.actualSalesRevenue);
    if (line.grossProfit != null) {
      profit = roundStockReportMoney(profit + line.grossProfit);
      profitRows += 1;
    }
    if (line.netSold !== 0 && line.actualCogs == null) costMissingOnSold += 1;
    if (line.potentialRetail != null) {
      retail = roundStockReportMoney(retail + line.potentialRetail);
      retailRows += 1;
    }
    if (line.potentialProfit != null) {
      potential = roundStockReportMoney(potential + line.potentialProfit);
      potentialRows += 1;
    }
  }
  return {
    closingInventoryCost: costRows ? cost : lines.length ? null : 0,
    actualSalesRevenue: documentsProvided ? revenue : null,
    grossProfit: profitRows ? profit : documentsProvided && lines.length === 0 ? 0 : profitRows === 0 ? null : profit,
    grossProfitRowCount: profitRows,
    potentialRetail: retailRows ? retail : null,
    potentialProfit: potentialRows ? potential : null,
    pricedCount: priced,
    productCount: lines.length,
    costMissingOnSoldCount: costMissingOnSold,
  };
}

/**
 * Apply finalized purchase and sale documents onto lines whose quantities already
 * came from the movement ledger (RPC or builder). Document quantities are not added
 * to closing stock.
 */
export function applyDocumentFactsToLines(
  lines: StockReportLine[],
  input: BuildStockReportInput,
): StockReportLine[] {
  if (!Array.isArray(input.documents)) return lines;
  const withDocs = buildStockReport({
    ...input,
    products: lines.map((line) => ({
      companyId: input.companyId,
      productId: line.productId,
      variationId: line.variationId,
      sku: line.sku,
      productName: line.productName,
      variationLabel: line.variationLabel,
      category: line.category,
      categoryId: line.categoryId,
      unit: line.unit,
      sellingPrice: line.sellingPrice,
      productCostPrice: line.costSource === 'product_cost_price' ? line.approvedUnitCost : 0,
      variationCostPrice: line.costSource === 'variation_cost' ? line.approvedUnitCost : 0,
    })),
  });
  const byKey = new Map(withDocs.lines.map((line) => [`${line.productId}::${line.variationId || ''}`, line]));
  return lines.map((line) => {
    const extra = byKey.get(`${line.productId}::${line.variationId || ''}`);
    if (!extra) return line;
    return {
      ...line,
      purchaseDocumentQty: extra.purchaseDocumentQty,
      purchaseValue: extra.purchaseValue,
      saleDocumentQty: extra.saleDocumentQty,
      actualSalesRevenue: extra.actualSalesRevenue,
      actualCogs: extra.actualCogs != null && line.netSold === extra.netSold ? extra.actualCogs : (
        line.approvedUnitCost == null || (extra.saleDocumentQty != null && Math.abs(extra.saleDocumentQty - (line.grossSold - line.saleCancellations)) > 0.0001)
          ? null
          : roundStockReportMoney(line.netSold * (line.approvedUnitCost || 0))
      ),
      grossProfit: null,
      supplierLabel: extra.supplierLabel,
      integrityStatus: [line.integrityStatus, extra.integrityStatus].filter((s) => s && s !== 'ok').join(',') || 'ok',
      integrityDetail: [line.integrityDetail, extra.integrityDetail].filter(Boolean).join(' '),
    };
  }).map((line) => ({
    ...line,
    grossProfit:
      line.actualSalesRevenue == null || line.actualCogs == null
        ? null
        : roundStockReportMoney(line.actualSalesRevenue - line.actualCogs),
  }));
}

export function buildStockReportDrilldown(
  line: { productId: string; variationId: string | null },
  input: BuildStockReportInput,
): StockReportDrilldown {
  const scopeBranch = input.branchId || null;
  const fromStart = input.fromStart || !input.startDate;
  const rangeStart = !fromStart && input.startDate ? startMs(input.startDate) : null;
  const rangeEnd = input.endDate ? endExclusiveMs(input.endDate) : null;
  const variationIds = new Set<string>();
  for (const movement of input.movements) {
    if (movement.companyId === input.companyId && movement.productId === line.productId && movement.variationId) {
      variationIds.add(movement.variationId);
    }
  }
  for (const product of input.products) {
    if (product.companyId === input.companyId && product.productId === line.productId && product.variationId) {
      variationIds.add(product.variationId);
    }
  }
  const foldUnassigned = !!line.variationId && variationIds.size === 1 && variationIds.has(line.variationId);
  const sameGrain = (variationId?: string | null) =>
    (variationId || null) === (line.variationId || null) || (foldUnassigned && !variationId);
  const documents = (input.documents || []).filter(
    (d) => d.companyId === input.companyId && d.productId === line.productId && sameGrain(d.variationId),
  );

  const cutoverAt = new Map<string, number>();
  for (const m of input.movements) {
    if (m.companyId !== input.companyId) continue;
    if (m.productId !== line.productId || !sameGrain(m.variationId)) continue;
    if (String(m.referenceType || '').toLowerCase().trim() !== 'opening_balance') continue;
    const at = parseInstant(m.createdAt);
    if (rangeEnd != null && at >= rangeEnd) continue;
    const key = cutoverKey(m.productId, m.variationId, m.branchId);
    const prev = cutoverAt.get(key);
    if (prev == null || at > prev) cutoverAt.set(key, at);
  }

  const sums = new Map<string, number>();
  for (const d of documents) {
    if (!isPostedStockDocument(d.kind, d.status)) continue;
    const sumKey = `${d.kind}|${d.documentId}`;
    sums.set(sumKey, roundStockReportMoney((sums.get(sumKey) || 0) + (Number(d.lineValue) || 0)));
  }

  const suppliers = new Map<string, StockReportDrilldown['suppliers'][number]>();
  const purchaseReturns: StockReportDrilldown['purchaseReturns'] = [];
  const sales: StockReportDrilldown['sales'] = [];
  const saleReturns: StockReportDrilldown['saleReturns'] = [];

  for (const d of documents) {
    const posted = isPostedStockDocument(d.kind, d.status);
    if (scopeBranch && !d.branchId) continue;
    if (!inBranch(d.branchId, scopeBranch)) continue;
    const at = parseInstant(d.documentDate);
    if (rangeEnd != null && at >= rangeEnd) continue;
    if (rangeStart != null && at < rangeStart) continue;
    const cut = cutoverAt.get(cutoverKey(d.productId, d.variationId, d.branchId));
    if (cut != null && at < cut) continue;
    if (!posted && d.kind !== 'sale') continue;
    const net = allocateHeaderDiscount(Number(d.lineValue) || 0, Number(d.headerDiscount) || 0, sums.get(`${d.kind}|${d.documentId}`) || 0);
    const qty = roundStockReportQty(Math.abs(Number(d.quantity) || 0));
    const documentNo = d.documentNo || d.documentId;
    const trace = {
      documentId: d.documentId,
      documentNo,
      documentDate: d.documentDate,
      reference: d.documentNo || d.documentId,
      billLine: stockReportBillLine(d.customerBillRef),
      dateLabel: stockReportDateLabel(d.documentDate, d.postedAt),
      packingLabel: d.packingLabel || '',
      attachmentCount: Number(d.attachmentCount) || 0,
    };
    if (d.kind === 'purchase' && posted) {
      const skey = d.supplierId || d.supplierName || 'unknown';
      const cur = suppliers.get(skey) || {
        supplierId: d.supplierId || null,
        supplierName: d.supplierName || 'Supplier',
        quantity: 0,
        value: 0,
        invoices: [],
      };
      cur.quantity = roundStockReportQty(cur.quantity + qty);
      cur.value = roundStockReportMoney(cur.value + net);
      cur.invoices.push({ ...trace, quantity: qty, value: net });
      suppliers.set(skey, cur);
    } else if (d.kind === 'purchase_return' && posted) {
      purchaseReturns.push({ ...trace, quantity: qty, value: net });
    } else if (d.kind === 'sale') {
      sales.push({
        ...trace,
        quantity: posted ? qty : 0,
        revenue: posted ? net : 0,
        status: d.status,
      });
    } else if (d.kind === 'sale_return' && posted) {
      saleReturns.push({ ...trace, quantity: qty, value: net });
    }
  }

  const otherMovements = input.movements
    .filter((m) => m.companyId === input.companyId && m.productId === line.productId && sameGrain(m.variationId))
    .filter((m) => !scopeBranch || (m.branchId || null) === scopeBranch)
    .filter((m) => {
      const bucket = classifyStockReportMovement(m);
      return bucket !== 'purchase' && bucket !== 'sale' && bucket !== 'sale_return' && bucket !== 'purchase_return';
    })
    .map((m) => ({
      movementType: String(m.movementType || ''),
      quantity: roundStockReportQty(Number(m.quantity) || 0),
      createdAt: m.createdAt,
      notes: m.notes || null,
    }));

  return {
    suppliers: [...suppliers.values()],
    purchaseReturns,
    sales,
    saleReturns,
    otherMovements,
    runningNote: foldUnassigned
      ? 'Sales posted without a variation are listed with this only variation. They are included once and are not a second stock balance. Remaining stock is not split by supplier.'
      : 'Running stock is the signed movement ledger for this product. Supplier invoices explain purchases only. Remaining stock is not split by supplier because lot tracking is not available.',
  };
}
