/**
 * UI Formatting Utilities
 * 
 * These helpers ensure consistent, human-readable display across the ERP system.
 * UUIDs should NEVER appear in the UI - only names and short codes.
 */

// UUID regex pattern for detection
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Check if a string looks like a UUID
 */
export const isUUID = (value: string | null | undefined): boolean => {
  if (!value) return false;
  return UUID_PATTERN.test(value);
};

/**
 * Format branch/location for UI display
 * 
 * Rules:
 * - Never show UUID
 * - Show only branch name (not code unless explicitly needed)
 * 
 * @param branch - Branch object or string
 * @returns Human-readable branch name
 */
export const formatBranchLabel = (
  branch: { id?: string; code?: string; name?: string } | string | null | undefined
): string => {
  if (!branch) return '—';
  
  // If it's a string
  if (typeof branch === 'string') {
    // If it's a UUID, don't display it
    if (isUUID(branch)) return '—';
    // If it already contains formatted name (e.g., "BR-001 | Main Branch"), extract just the name
    if (branch.includes('|')) {
      const parts = branch.split('|');
      return parts[parts.length - 1].trim() || '—';
    }
    // Return as-is if it's already a name
    return branch;
  }
  
  // If it's an object
  if (typeof branch === 'object') {
    // Priority: name > code (but not UUID)
    if (branch.name) return branch.name;
    if (branch.code && !isUUID(branch.code)) return branch.code;
  }
  
  return '—';
};

/**
 * Format branch with code (for cases where code is explicitly needed)
 * 
 * @param branch - Branch object
 * @returns "BR-001 | Main Branch" format or just name
 */
export const formatBranchWithCode = (
  branch: { id?: string; code?: string; name?: string } | null | undefined
): string => {
  if (!branch) return '—';
  
  const name = branch.name || '';
  const code = branch.code && !isUUID(branch.code) ? branch.code : '';
  
  if (code && name) {
    return `${code} | ${name}`;
  }
  return name || '—';
};

/**
 * Format customer for UI display
 * 
 * Rules:
 * - Never show UUID
 * - Show customer name only (or with short code if available)
 * 
 * @param customer - Customer object or string
 * @param options - Display options
 * @returns Human-readable customer label
 */
export const formatCustomerLabel = (
  customer: { id?: string; code?: string; name?: string; customer_code?: string } | string | null | undefined,
  options: { includeCode?: boolean } = {}
): string => {
  if (!customer) return 'Walk-in Customer';
  
  // If it's a string
  if (typeof customer === 'string') {
    // If it's a UUID, don't display it
    if (isUUID(customer)) return 'Walk-in Customer';
    return customer;
  }
  
  // If it's an object
  if (typeof customer === 'object') {
    const name = customer.name || 'Walk-in Customer';
    const code = customer.code || customer.customer_code;
    
    // Include code only if requested and code is not a UUID
    if (options.includeCode && code && !isUUID(code)) {
      return `${name} (${code})`;
    }
    
    return name;
  }
  
  return 'Walk-in Customer';
};

/**
 * Format supplier for UI display
 * 
 * @param supplier - Supplier object or string
 * @param options - Display options
 * @returns Human-readable supplier label
 */
export const formatSupplierLabel = (
  supplier: { id?: string; code?: string; name?: string; supplier_code?: string } | string | null | undefined,
  options: { includeCode?: boolean } = {}
): string => {
  if (!supplier) return 'Unknown Supplier';
  
  // If it's a string
  if (typeof supplier === 'string') {
    if (isUUID(supplier)) return 'Unknown Supplier';
    return supplier;
  }
  
  // If it's an object
  if (typeof supplier === 'object') {
    const name = supplier.name || 'Unknown Supplier';
    const code = supplier.code || supplier.supplier_code;
    
    if (options.includeCode && code && !isUUID(code)) {
      return `${name} (${code})`;
    }
    
    return name;
  }
  
  return 'Unknown Supplier';
};

/**
 * Format user for UI display
 * 
 * @param user - User object or string
 * @returns Human-readable user label
 */
export const formatUserLabel = (
  user: { id?: string; user_code?: string; full_name?: string; name?: string } | string | null | undefined
): string => {
  if (!user) return 'Unknown';
  
  if (typeof user === 'string') {
    if (isUUID(user)) return 'Unknown';
    return user;
  }
  
  if (typeof user === 'object') {
    return user.full_name || user.name || 'Unknown';
  }
  
  return 'Unknown';
};

/**
 * Format any ID field for display - returns empty or placeholder if UUID
 * 
 * @param value - Any string value
 * @param placeholder - Placeholder if value is UUID or empty
 * @returns Safe display value
 */
export const formatIdForDisplay = (
  value: string | null | undefined,
  placeholder: string = '—'
): string => {
  if (!value) return placeholder;
  if (isUUID(value)) return placeholder;
  return value;
};

/**
 * Clean a pre-formatted branch string (remove code prefix if present)
 * 
 * Input: "BR-001 | Main Branch" → Output: "Main Branch"
 * Input: "Main Branch" → Output: "Main Branch"
 * Input: "f88a022f-d159-404f-..." → Output: "—"
 */
export const cleanBranchDisplay = (value: string | null | undefined): string => {
  if (!value) return '—';
  if (isUUID(value)) return '—';
  
  // If it contains pipe separator, take the part after it
  if (value.includes('|')) {
    const parts = value.split('|');
    return parts[parts.length - 1].trim() || '—';
  }
  
  return value;
};

/**
 * Format stock ledger / movement reference for UI (human-readable short format).
 * UUID must NEVER appear in UI.
 *
 * Examples: SL-0016 / INV-840, PO-856, ADJ-0012
 *
 * @param options - referenceType (sale|purchase|adjustment), referenceId, movementId, saleInvoiceNo, purchaseInvoiceNo
 * @returns Short reference string (e.g. SL-0016, PO-856, ADJ-0012)
 */
export const formatStockReference = (options: {
  referenceType?: string | null;
  referenceId?: string | null;
  movementId?: string | null;
  saleInvoiceNo?: string | null;
  purchaseInvoiceNo?: string | null;
  customerBillRef?: string | null;
  notes?: string | null;
}): string => {
  const { referenceType, referenceId, movementId, saleInvoiceNo, purchaseInvoiceNo, notes } = options;
  const type = (referenceType || '').toLowerCase();

  // Sale return & purchase return: short ref only (SR-xxxx, PR-xxxx)
  if (type === 'sale_return' || type.includes('sale_return')) {
    if (referenceId && isUUID(referenceId)) return `SR-${referenceId.substring(0, 4)}`;
    if (referenceId) return referenceId.length > 8 ? `SR-${referenceId.substring(0, 4)}` : referenceId;
    return 'SR-????';
  }
  if (type === 'purchase_return' || type.includes('purchase_return')) {
    if (referenceId && isUUID(referenceId)) return `PR-${referenceId.substring(0, 4)}`;
    if (referenceId) return referenceId.length > 8 ? `PR-${referenceId.substring(0, 4)}` : referenceId;
    return 'PR-????';
  }

  if (type === 'bespoke_work_order') {
    const fromNotes = notes?.match(/BWO-[\w-]+/i)?.[0];
    if (fromNotes) return fromNotes;
    if (referenceId && isUUID(referenceId)) return `BWO-${referenceId.substring(0, 4)}`;
    return 'BWO';
  }

  if (type.includes('sale') || type.includes('invoice')) {
    const bill = String(options.customerBillRef || '').trim();
    const withBill = (label: string) => (bill ? `${label} / Bill: ${bill}` : label);
    if (saleInvoiceNo && !isUUID(saleInvoiceNo)) return withBill(saleInvoiceNo);
    if (referenceId && isUUID(referenceId)) return withBill(`SL-${referenceId.substring(0, 4)}`);
    if (referenceId) return withBill(referenceId);
    return withBill('SL-????');
  }
  if (type.includes('purchase') || type.includes('order')) {
    if (purchaseInvoiceNo && !isUUID(purchaseInvoiceNo)) return purchaseInvoiceNo;
    if (referenceId && isUUID(referenceId)) return `PO-${referenceId.substring(0, 4)}`;
    if (referenceId) return referenceId;
    return 'PO-????';
  }
  if (type.includes('adjustment') || type.includes('audit')) {
    if (movementId) return `ADJ-${movementId.slice(-4).toUpperCase()}`;
    return 'ADJ-????';
  }
  if (referenceId && isUUID(referenceId)) {
    const prefix = type ? type.substring(0, 2).toUpperCase() : 'REF';
    return `${prefix}-${referenceId.substring(0, 4)}`;
  }
  if (referenceId) return referenceId;
  return '—';
};

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function hundreds(n: number): string {
  if (n === 0) return '';
  if (n < 20) return ONES[n];
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ' ' + ONES[n % 10] : '');
  return ONES[Math.floor(n / 100)] + ' Hundred' + (n % 100 ? ' ' + hundreds(n % 100) : '');
}

/**
 * Convert numeric amount to words (English). E.g. 50000 -> "Fifty Thousand Only"
 */
export function amountToWords(num: number): string {
  if (num <= 0 || !Number.isFinite(num)) return '—';
  const n = Math.floor(num);
  if (n >= 1_00_00_00_00) {
    const cr = Math.floor(n / 1_00_00_00_00);
    const rest = n % 1_00_00_00_00;
    return hundreds(cr) + ' Crore' + (rest ? ' ' + amountToWords(rest) : '') + ' Only';
  }
  if (n >= 1_00_000) {
    const l = Math.floor(n / 1_00_000);
    const rest = n % 1_00_000;
    return hundreds(l) + ' Lakh' + (rest ? ' ' + amountToWords(rest) : '') + ' Only';
  }
  if (n >= 1000) {
    const t = Math.floor(n / 1000);
    const rest = n % 1000;
    return hundreds(t) + ' Thousand' + (rest ? ' ' + hundreds(rest) : '') + ' Only';
  }
  return hundreds(n) + ' Only';
}
