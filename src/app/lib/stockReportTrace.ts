/**
 * Shared invoice trace for the stock report drill-down.
 * Reference, packing, and business-versus-posted date use the same helpers as sales and roznamcha.
 */
import { readSaleBillRef } from '@/app/utils/saleBillRef';
import { getEventDateKey, sliceDateOnly } from '@/app/utils/transactionEventDateTime';

export function stockReportBillLine(customerBillRef?: string | null): string {
  const bill = readSaleBillRef({ customer_bill_ref: customerBillRef });
  return bill ? `Bill: ${bill}` : '';
}

export function stockReportReference(input: {
  documentNo?: string | null;
  customerBillRef?: string | null;
  notes?: string | null;
}): string {
  const documentNo = String(input.documentNo || '').trim();
  const bill = readSaleBillRef({
    customer_bill_ref: input.customerBillRef,
    notes: input.notes,
  });
  if (bill && documentNo && bill !== documentNo) return `${documentNo} · REF ${bill}`;
  return bill || documentNo;
}

export function stockReportPackingLabel(details: unknown): string {
  if (!details || typeof details !== 'object') return '';
  const pd = details as { total_boxes?: unknown; total_pieces?: unknown; total_meters?: unknown };
  const boxes = Number(pd.total_boxes);
  const pieces = Number(pd.total_pieces);
  const meters = Number(pd.total_meters);
  const parts: string[] = [];
  if (Number.isFinite(boxes) && boxes > 0) parts.push(`${boxes} box${boxes === 1 ? '' : 'es'}`);
  if (Number.isFinite(pieces) && pieces > 0) parts.push(`${pieces} pcs`);
  if (Number.isFinite(meters) && meters > 0) parts.push(`${meters} m`);
  return parts.join(' · ');
}

/** Business date is the invoice date. Posted date is shown only when it falls on another day. */
export function stockReportDateLabel(businessDate?: string | null, postedAt?: string | null): string {
  const business = getEventDateKey(businessDate, null);
  const posted = sliceDateOnly(postedAt);
  if (business && posted && business !== posted) return `${business} (posted ${posted})`;
  return business || posted || '';
}
