/**
 * Stock report loader.
 * Prefers get_stock_report_lifecycle (server aggregate, company-checked).
 * If that function is not installed yet, reads stock_movements in stable id pages
 * and uses the same TypeScript contract. A failed read is an error, not a zero stock list.
 */
import { supabase } from '@/lib/supabase';
import {
  applyDocumentFactsToLines,
  buildStockReport,
  finalizeStockReportLines,
  type BuildStockReportInput,
  type StockReportDocumentInput,
  type StockReportLine,
  type StockReportMovementInput,
  type StockReportProductInput,
} from '@/app/lib/stockReportLifecycle';
import { normalizeAttachmentList } from '@/app/utils/transactionAttachments';
import { stockReportPackingLabel } from '@/app/lib/stockReportTrace';
import { saleReturnDocumentWarning } from '@/app/lib/stockReportReads';

const PAGE = 1000;
const SAFETY_CAP = 500000;

export type StockReportQuery = {
  companyId: string;
  branchId?: string | null;
  fromStart: boolean;
  startDate?: string | null;
  endDate?: string | null;
  supplierId?: string | null;
  categoryId?: string | null;
  productId?: string | null;
};

export type StockReportLoadResult = {
  error: string | null;
  lines: StockReportLine[];
  documentsProvided: boolean;
  documentWarning: string | null;
  excludedNullBranchCount: number;
  nullBranchMovementCount: number;
  excludedPreCutoverCount: number;
  source: 'rpc' | 'paginated_ledger' | null;
  /** Kept so drill-down can reuse the same document scope without a second formula. */
  drilldownInput: BuildStockReportInput | null;
};

function missingRpc(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  const msg = (error.message || '').toLowerCase();
  return (
    error.code === 'PGRST202' ||
    error.code === '42883' ||
    msg.includes('could not find the function') ||
    msg.includes('schema cache') ||
    (msg.includes('get_stock_report_lifecycle') && msg.includes('does not exist'))
  );
}

async function pageRange<T>(
  label: string,
  fetchPage: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message?: string } | null }>,
): Promise<T[]> {
  const all: T[] = [];
  let from = 0;
  for (;;) {
    const { data, error } = await fetchPage(from, from + PAGE - 1);
    if (error) throw new Error(`${label}: ${error.message || 'request failed'}`);
    const rows = data || [];
    all.push(...rows);
    if (rows.length < PAGE) return all;
    from += PAGE;
    if (from > SAFETY_CAP) {
      throw new Error(`${label} exceeded the safety cap before the read finished. Totals were not shown as zero.`);
    }
  }
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function numOrNull(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function mapRpcRow(row: Record<string, unknown>): StockReportLine {
  const selling = numOrNull(row.selling_price);
  return {
    productId: String(row.product_id),
    variationId: row.variation_id ? String(row.variation_id) : null,
    sku: String(row.sku || ''),
    productName: String(row.product_name || ''),
    variationLabel: String(row.variation_label || '—'),
    category: String(row.category || ''),
    categoryId: row.category_id ? String(row.category_id) : null,
    unit: String(row.unit_label || 'pcs'),
    openingStock: num(row.opening_stock),
    totalPurchased: num(row.total_purchased),
    totalPurchasedAllSuppliers: num(row.total_purchased_all_suppliers),
    purchaseReturns: num(row.purchase_returns),
    purchaseCancellations: num(row.purchase_cancellations),
    netPurchased: num(row.net_purchased),
    grossSold: num(row.gross_sold),
    saleReturns: num(row.sale_returns),
    saleCancellations: num(row.sale_cancellations),
    netSold: num(row.net_sold),
    netReturns: num(row.net_returns),
    transfersIn: num(row.transfers_in),
    transfersOut: num(row.transfers_out),
    adjustmentIn: num(row.adjustment_in),
    adjustmentOut: num(row.adjustment_out),
    productionIn: num(row.production_in),
    productionOut: num(row.production_out),
    rentalOut: num(row.rental_out),
    rentalIn: num(row.rental_in),
    otherSigned: num(row.other_signed),
    openingInPeriod: num(row.opening_in_period),
    closingStock: num(row.closing_stock),
    liveClosing: num(row.live_closing),
    approvedUnitCost: numOrNull(row.approved_unit_cost),
    costSource: (row.cost_source as StockReportLine['costSource']) || 'missing',
    closingValue: numOrNull(row.closing_value),
    sellingPrice: selling,
    priceSet: row.price_set === true || (selling != null && selling > 0),
    potentialRetail: numOrNull(row.potential_retail),
    potentialProfit: numOrNull(row.potential_profit),
    purchaseDocumentQty: numOrNull(row.purchase_document_qty),
    purchaseValue: numOrNull(row.purchase_value),
    saleDocumentQty: numOrNull(row.sale_document_qty),
    actualSalesRevenue: numOrNull(row.actual_sales_revenue),
    actualCogs: numOrNull(row.actual_cogs),
    grossProfit: numOrNull(row.gross_profit),
    supplierLabel: String(row.supplier_label || '—'),
    integrityStatus: String(row.integrity_status || 'ok'),
    integrityDetail: String(row.integrity_detail || ''),
    unknownMovementTypes: String(row.unknown_movement_types || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    cachedBalance: numOrNull(row.cached_balance),
    movementCount: num(row.movement_count),
    excludedPreCutoverCount: num(row.excluded_pre_cutover_count),
    lifecycleBalanced: row.lifecycle_balanced !== false,
  };
}

async function loadRpc(query: StockReportQuery): Promise<StockReportLine[]> {
  return pageRange('Stock report aggregate', (from, to) =>
    supabase.rpc('get_stock_report_lifecycle', {
      p_company_id: query.companyId,
      p_branch_id: query.branchId || null,
      p_from_start: query.fromStart,
      p_start: query.fromStart ? null : query.startDate || null,
      p_end: query.endDate || null,
      p_supplier_id: query.supplierId || null,
      p_category_id: query.categoryId || null,
      p_product_id: query.productId || null,
      p_limit: PAGE,
      p_offset: from,
    }).then((res) => {
      if (res.error) return { data: null, error: res.error };
      const rows = ((res.data || []) as Record<string, unknown>[]).map(mapRpcRow);
      if (rows.length < PAGE && to >= from) return { data: rows, error: null };
      return { data: rows, error: null };
    }),
  );
}

async function pageDocumentLines(
  label: string,
  companyColumn: 'purchases.company_id' | 'sales.company_id',
  companyId: string,
  rich: string,
  plain: string,
): Promise<Array<Record<string, any>>> {
  try {
    return await pageRange(label, (from, to) =>
      supabase.from(label.startsWith('Purchase') ? 'purchase_items' : 'sales_items')
        .select(rich)
        .eq(companyColumn, companyId)
        .order('id', { ascending: true })
        .range(from, to),
    );
  } catch {
    return await pageRange(label, (from, to) =>
      supabase.from(label.startsWith('Purchase') ? 'purchase_items' : 'sales_items')
        .select(plain)
        .eq(companyColumn, companyId)
        .order('id', { ascending: true })
        .range(from, to),
    );
  }
}

async function saleReturnVisibility(companyId: string, movementHasReturn: boolean): Promise<string | null> {
  try {
    const { data, error } = await supabase
      .from('sale_returns')
      .select('id')
      .eq('company_id', companyId)
      .limit(1);
    return saleReturnDocumentWarning({
      error: !!error,
      rowCount: data?.length ?? 0,
      movementHasReturn,
    });
  } catch {
    return saleReturnDocumentWarning({ error: true, rowCount: 0, movementHasReturn });
  }
}

async function loadDocuments(query: StockReportQuery): Promise<StockReportDocumentInput[]> {
  const purchaseSelect = 'id, product_id, variation_id, quantity, total, unit_price, discount_amount, purchase_id, purchases!inner(id, company_id, status, po_no, po_date, purchase_date, supplier_id, discount_amount, branch_id)';
  const saleSelect = 'id, product_id, variation_id, quantity, total, unit_price, discount_amount, sale_id, sales!inner(id, company_id, status, invoice_no, invoice_date, sale_date, discount_amount, branch_id)';
  const purchases = await pageDocumentLines(
    'Purchase lines',
    'purchases.company_id',
    query.companyId,
    `${purchaseSelect.replace('branch_id)', 'branch_id, created_at, attachments)')}, packing_details`,
    purchaseSelect,
  );
  const sales = await pageDocumentLines(
    'Sale lines',
    'sales.company_id',
    query.companyId,
    `${saleSelect.replace('branch_id)', 'branch_id, created_at, customer_bill_ref, attachments)')}, packing_details`,
    saleSelect,
  );
  const docs: StockReportDocumentInput[] = [];
  for (const row of purchases as Array<Record<string, any>>) {
    const header = row.purchases || {};
    const qty = num(row.quantity);
    const lineValue = row.total != null ? num(row.total) : num(row.quantity) * num(row.unit_price) - num(row.discount_amount);
    docs.push({
      companyId: query.companyId,
      documentId: String(header.id || row.purchase_id),
      productId: String(row.product_id),
      variationId: row.variation_id || null,
      branchId: header.branch_id || null,
      kind: 'purchase',
      status: String(header.status || ''),
      quantity: qty,
      lineValue,
      headerDiscount: num(header.discount_amount),
      documentDate: String(header.po_date || header.purchase_date || '1970-01-01'),
      supplierId: header.supplier_id || null,
      documentNo: header.po_no || null,
      postedAt: header.created_at || null,
      packingLabel: stockReportPackingLabel(row.packing_details),
      attachmentCount: normalizeAttachmentList(header.attachments).length,
    });
  }
  for (const row of sales as Array<Record<string, any>>) {
    const header = row.sales || {};
    const qty = num(row.quantity);
    const lineValue = row.total != null ? num(row.total) : num(row.quantity) * num(row.unit_price) - num(row.discount_amount);
    docs.push({
      companyId: query.companyId,
      documentId: String(header.id || row.sale_id),
      productId: String(row.product_id),
      variationId: row.variation_id || null,
      branchId: header.branch_id || null,
      kind: 'sale',
      status: String(header.status || ''),
      quantity: qty,
      lineValue,
      headerDiscount: num(header.discount_amount),
      documentDate: String(header.invoice_date || header.sale_date || '1970-01-01'),
      documentNo: header.invoice_no || null,
      customerBillRef: header.customer_bill_ref || null,
      postedAt: header.created_at || null,
      packingLabel: stockReportPackingLabel(row.packing_details),
      attachmentCount: normalizeAttachmentList(header.attachments).length,
    });
  }
  return docs;
}

async function loadOpeningMovements(query: StockReportQuery): Promise<StockReportMovementInput[]> {
  const rows = await pageRange('Opening movements', (from, to) =>
    supabase
      .from('stock_movements')
      .select('id, company_id, branch_id, product_id, variation_id, movement_type, reference_type, reference_id, quantity, unit_cost, created_at')
      .eq('company_id', query.companyId)
      .or('reference_type.eq.opening_balance,movement_type.ilike.opening%')
      .order('id', { ascending: true })
      .range(from, to),
  );
  return (rows as Array<Record<string, any>>).map(mapMovement);
}

function mapMovement(row: Record<string, any>): StockReportMovementInput {
  return {
    companyId: String(row.company_id),
    branchId: row.branch_id || null,
    productId: String(row.product_id),
    variationId: row.variation_id || null,
    movementType: row.movement_type,
    referenceType: row.reference_type,
    referenceId: row.reference_id || null,
    quantity: num(row.quantity),
    unitCost: numOrNull(row.unit_cost),
    totalCost: numOrNull(row.total_cost),
    createdAt: String(row.created_at),
    notes: row.notes || null,
    boxChange: numOrNull(row.box_change),
    pieceChange: numOrNull(row.piece_change),
  };
}

async function loadAllMovements(query: StockReportQuery): Promise<StockReportMovementInput[]> {
  const rows = await pageRange('Stock movements', (from, to) =>
    supabase
      .from('stock_movements')
      .select('id, company_id, branch_id, product_id, variation_id, movement_type, reference_type, reference_id, quantity, unit_cost, total_cost, created_at, notes, box_change, piece_change')
      .eq('company_id', query.companyId)
      .order('id', { ascending: true })
      .range(from, to),
  );
  return (rows as Array<Record<string, any>>).map(mapMovement);
}

async function loadProducts(query: StockReportQuery): Promise<StockReportProductInput[]> {
  let products: Array<Record<string, any>> = [];
  try {
    products = await pageRange('Products', (from, to) =>
      supabase
        .from('products')
        .select('id, company_id, sku, name, cost_price, retail_price, category_id, unit_id, is_active, product_categories(name), units(short_code, name)')
        .eq('company_id', query.companyId)
        .order('id', { ascending: true })
        .range(from, to),
    );
  } catch {
    products = await pageRange('Products', (from, to) =>
      supabase
        .from('products')
        .select('id, company_id, sku, name, cost_price, retail_price, category_id, unit_id, is_active')
        .eq('company_id', query.companyId)
        .order('id', { ascending: true })
        .range(from, to),
    );
  }
  let variations: Array<Record<string, any>> = [];
  try {
    const ids = (products as Array<{ id: string }>).map((p) => p.id);
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      if (!chunk.length) continue;
      const { data, error } = await supabase
        .from('product_variations')
        .select('id, product_id, sku, attributes, cost_price, purchase_price, retail_price, selling_price, price')
        .in('product_id', chunk);
      if (error) throw error;
      variations.push(...((data || []) as Array<Record<string, any>>));
    }
  } catch {
    variations = [];
    const ids = (products as Array<{ id: string }>).map((p) => p.id);
    for (let i = 0; i < ids.length; i += 100) {
      const chunk = ids.slice(i, i + 100);
      if (!chunk.length) continue;
      const { data, error } = await supabase
        .from('product_variations')
        .select('id, product_id, sku, attributes')
        .in('product_id', chunk);
      if (error) break;
      variations.push(...((data || []) as Array<Record<string, any>>));
    }
  }
  const byProduct = new Map<string, Array<Record<string, any>>>();
  for (const v of variations) {
    const list = byProduct.get(v.product_id) || [];
    list.push(v);
    byProduct.set(v.product_id, list);
  }
  const out: StockReportProductInput[] = [];
  for (const p of products as Array<Record<string, any>>) {
    const unit = p.units?.short_code || p.units?.name || 'pcs';
    const category = p.product_categories?.name || '';
    const vars = byProduct.get(p.id) || [];
    if (!vars.length) {
      out.push({
        companyId: query.companyId,
        productId: p.id,
        variationId: null,
        sku: p.sku || '',
        productName: p.name || '',
        variationLabel: '—',
        category,
        categoryId: p.category_id || null,
        unit,
        sellingPrice: numOrNull(p.retail_price),
        productCostPrice: numOrNull(p.cost_price),
      });
      continue;
    }
    for (const v of vars) {
      const attrs = v.attributes && typeof v.attributes === 'object' ? Object.values(v.attributes).filter((x) => String(x || '').trim()) : [];
      const variationCost = num(v.cost_price) || num(v.purchase_price) || null;
      const variationPrice = num(v.retail_price) || num(v.selling_price) || num(v.price) || null;
      out.push({
        companyId: query.companyId,
        productId: p.id,
        variationId: v.id,
        sku: v.sku || p.sku || '',
        productName: p.name || '',
        variationLabel: attrs.length ? attrs.join(' / ') : v.sku || 'Variation',
        category,
        categoryId: p.category_id || null,
        unit,
        sellingPrice: variationPrice || numOrNull(p.retail_price),
        productCostPrice: numOrNull(p.cost_price),
        variationCostPrice: variationCost,
      });
    }
  }
  return out;
}

async function attachCachedBalance(companyId: string, lines: StockReportLine[]): Promise<StockReportLine[]> {
  const cache = new Map<string, number>();
  try {
    const rows = await pageRange('Inventory balance', (from, to) =>
      supabase
        .from('inventory_balance')
        .select('id, product_id, qty')
        .eq('company_id', companyId)
        .order('id', { ascending: true })
        .range(from, to),
    );
    for (const row of rows as Array<{ product_id?: string; qty?: number | string | null }>) {
      if (!row.product_id) continue;
      cache.set(row.product_id, roundCache((cache.get(row.product_id) || 0) + num(row.qty)));
    }
  } catch {
    return finalizeStockReportLines(lines);
  }
  return finalizeStockReportLines(lines.map((line) => (
    cache.has(line.productId) ? { ...line, cachedBalance: cache.get(line.productId) ?? null } : line
  )));
}

function roundCache(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function scopeInput(query: StockReportQuery, movements: StockReportMovementInput[], products: StockReportProductInput[], documents: StockReportDocumentInput[] | null): BuildStockReportInput {
  return {
    companyId: query.companyId,
    branchId: query.branchId || null,
    fromStart: query.fromStart,
    startDate: query.startDate,
    endDate: query.endDate,
    supplierId: query.supplierId,
    categoryId: query.categoryId,
    productId: query.productId,
    movements,
    products,
    documents,
  };
}

export async function loadStockReport(query: StockReportQuery): Promise<StockReportLoadResult> {
  const empty = (error: string): StockReportLoadResult => ({
    error,
    lines: [],
    documentsProvided: false,
    documentWarning: null,
    excludedNullBranchCount: 0,
    nullBranchMovementCount: 0,
    excludedPreCutoverCount: 0,
    source: null,
    drilldownInput: null,
  });

  try {
    const probe = await supabase.rpc('get_stock_report_lifecycle', {
      p_company_id: query.companyId,
      p_branch_id: query.branchId || null,
      p_from_start: query.fromStart,
      p_start: query.fromStart ? null : query.startDate || null,
      p_end: query.endDate || null,
      p_supplier_id: query.supplierId || null,
      p_category_id: query.categoryId || null,
      p_product_id: query.productId || null,
      p_limit: PAGE,
      p_offset: 0,
    });
    if (probe.error && !missingRpc(probe.error)) {
      return empty(probe.error.message || 'Stock report could not be loaded.');
    }
    if (!probe.error) {
      let lines = ((probe.data || []) as Record<string, unknown>[]).map(mapRpcRow);
      if (lines.length === PAGE) {
        const rest = await loadRpc({ ...query });
        lines = rest;
      }
      let documents: StockReportDocumentInput[] | null = null;
      let documentWarning: string | null = null;
      let openings: StockReportMovementInput[] = [];
      try {
        documents = await loadDocuments(query);
      } catch (err) {
        documentWarning = err instanceof Error ? err.message : 'Finalized purchase and sale documents could not be loaded.';
      }
      try {
        openings = await loadOpeningMovements(query);
      } catch {
        documentWarning = documentWarning || 'Opening movements could not be loaded for document cutover.';
      }
      const drilldownInput = scopeInput(query, openings, [], documents);
      if (documents) lines = applyDocumentFactsToLines(lines, drilldownInput);
      lines = await attachCachedBalance(query.companyId, lines);
      const first = (probe.data || []) as Array<Record<string, unknown>>;
      return {
        error: null,
        lines,
        documentsProvided: documents != null,
        documentWarning,
        excludedNullBranchCount: num(first[0]?.excluded_null_branch_count),
        nullBranchMovementCount: num(first[0]?.null_branch_movement_count),
        excludedPreCutoverCount: lines.reduce((s, l) => s + l.excludedPreCutoverCount, 0),
        source: 'rpc',
        drilldownInput: { ...drilldownInput, products: [] },
      };
    }
  } catch (err) {
    return empty(err instanceof Error ? err.message : 'Stock report could not be loaded.');
  }

  try {
    const [movements, products] = await Promise.all([loadAllMovements(query), loadProducts(query)]);
    let documents: StockReportDocumentInput[] | null = null;
    let documentWarning: string | null = null;
    try {
      documents = await loadDocuments(query);
    } catch (err) {
      documentWarning = err instanceof Error ? err.message : 'Finalized purchase and sale documents could not be loaded.';
    }
    const input = scopeInput(query, movements, products, documents);
    const built = buildStockReport(input);
    const returnNote = await saleReturnVisibility(
      query.companyId,
      movements.some((row) => String(row.movementType || row.referenceType || '').toLowerCase().includes('return')),
    );
    if (returnNote) documentWarning = [documentWarning, returnNote].filter(Boolean).join(' ');
    const lines = await attachCachedBalance(query.companyId, built.lines);
    return {
      error: null,
      lines,
      documentsProvided: built.documentsProvided,
      documentWarning,
      excludedNullBranchCount: built.excludedNullBranchCount,
      nullBranchMovementCount: built.nullBranchMovementCount,
      excludedPreCutoverCount: built.excludedPreCutoverCount,
      source: 'paginated_ledger',
      drilldownInput: input,
    };
  } catch (err) {
    return empty(err instanceof Error ? err.message : 'Stock report could not be loaded.');
  }
}
