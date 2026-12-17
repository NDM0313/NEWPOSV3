'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { X, FileText, Paperclip, Image as ImageIcon, File, Pencil, RotateCcw, Trash2, ArrowLeftRight, Clock } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Button } from '@/app/components/ui/button';
import { Badge } from '@/app/components/ui/badge';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import { accountingService } from '@/app/services/accountingService';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useNavigation } from '@/app/context/NavigationContext';
import { format } from 'date-fns';
import { cn } from '@/app/components/ui/utils';
import { getAttachmentOpenUrl } from '@/app/utils/paymentAttachmentUrl';
import { collectTransactionOwnedAttachments } from '@/app/utils/transactionAttachments';
import type { AccountingEntry, PaymentMethod } from '@/app/context/AccountingContext';
import { toast } from 'sonner';
import { safeSessionStorageSetItem } from '@/app/lib/safeBrowserStorage';
import { getManualReceiptAllocationSummary, type ManualReceiptAllocationSummary } from '@/app/services/paymentAllocationService';
import {
  getManualReceiptGlDriftSummary,
  repairManualReceiptGlDrift,
  type ManualReceiptGlDriftSummary,
} from '@/app/services/manualReceiptGlDriftService';
import { UnifiedPaymentDialog, type PaymentDialogProps } from '@/app/components/shared/UnifiedPaymentDialog';
import { getSaleDisplayNumber, getPurchaseDisplayNumber } from '@/app/lib/documentDisplayNumbers';
import { contactService } from '@/app/services/contactService';
import { useAccounting } from '@/app/context/AccountingContext';
import { useSubmitLock } from '@/app/context/LoadingContext';
import {
  resolveUnifiedJournalEdit,
  inferTransactionKind,
  unifiedEditButtonLabel,
  dispatchAccountingEditCommitted,
  isPureManualJournalReferenceType,
} from '@/app/lib/unifiedTransactionEdit';
import { dispatchOpenAddEntryV2, type AddEntryV2Origin } from '@/app/components/accounting/AddEntryV2Host';
import { journalReversalBlockedReason, canOpenOrphanAdjustmentInJournalEditor } from '@/app/lib/journalEntryEditPolicy';
import { resolvePaymentIdForMutation } from '@/app/lib/paymentRowEditRouting';
import { getPaymentChainMutationBlockReason, fetchPaymentChainState } from '@/app/services/paymentChainMutationGuard';
import {
  getTransactionActions,
  isTransactionActionPanelEnabled,
  type TransactionActionId,
} from '@/app/lib/transactionActionRules';
import { canApplyDeveloperRepair } from '@/app/lib/developerAccountingAccess';
import {
  getStaleCorrectionReversalCandidates,
  voidStaleCorrectionReversals,
} from '@/app/services/accountingIntegrityService';
import {
  STALE_REVERSAL_VOID_LABEL,
  staleCorrectionReversalVoidConfirmMessage,
} from '@/app/lib/staleCorrectionReversalPolicy';
import {
  MANUAL_JE_CANCEL_LABEL,
  manualJournalCancelConfirmMessage,
} from '@/app/lib/manualJournalCancelPolicy';
import {
  MANUAL_JE_HARD_DELETE_CONFIRM_PHRASE,
  isManualJournalHardDeleteEligible,
  isPaymentHardDeleteTarget,
  manualJournalHardDeleteBlockedReason,
  manualJournalHardDeleteConfirmMessage,
} from '@/app/lib/manualJournalHardDeletePolicy';
import { hardDeleteJournalEntry } from '@/app/services/journalHardDeleteService';
import { TransactionActionPanel } from '@/app/components/accounting/TransactionActionPanel';
import { TransactionConfirmDialog } from '@/app/components/accounting/TransactionConfirmDialog';
import { openJournalSourceDocumentFromEntry } from '@/app/lib/openJournalSourceDocument';
import { getJournalEntrySourceDocumentOpenTarget } from '@/app/lib/journalEntryEditPolicy';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/app/components/ui/sheet';
import {
  fetchPaymentDeepTrace,
  buildPaymentPostingExpectedVsActual,
  type PaymentDeepTrace,
} from '@/app/services/truthLabTraceWorkbenchService';
import { activityLogService } from '@/app/services/activityLogService';
import { stripJournalEditAuditSuffix, journalDescriptionForDisplay } from '@/app/utils/journalDescriptionDisplay';
import { resolveRentalPaymentDisplay } from '@/app/lib/rentalPaymentRef';
import {
  isOrphanReceiptJournalEntry,
  ORPHAN_RECEIPT_HIDE_HELP,
} from '@/app/lib/orphanReceiptPolicy';

function rowMethodToPaymentMethod(m: unknown): PaymentMethod {
  const x = String(m || '').toLowerCase();
  if (x.includes('bank')) return 'Bank';
  if (x.includes('jazz') || x.includes('wallet') || x.includes('easypaisa')) return 'Mobile Wallet';
  return 'Cash';
}

interface TransactionDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  referenceNumber: string; // Can be journal_entry_id (UUID) or reference_no (string)
  /** When opening from Account Ledger, prefer this exact journal row over entry_no heuristics. */
  journalEntryIdHint?: string;
  /** PF-14.3B: When opening from grouped journal row, pass all entries in the document thread to show edit trail. */
  groupEntries?: AccountingEntry[];
  /** After load, open the same unified editor as the primary Edit action (journal / payment / source). */
  autoLaunchUnifiedEdit?: boolean;
  onAutoLaunchUnifiedEditConsumed?: () => void;
  /** Open payment trace sheet once transaction is loaded. */
  autoOpenPaymentTrace?: boolean;
  onAutoOpenPaymentTraceConsumed?: () => void;
  /** Scroll to activity / audit section once transaction is loaded. */
  autoScrollToAudit?: boolean;
  onAutoScrollToAuditConsumed?: () => void;
  /** When opened from Account Ledger, suppress accounting tab switch on unified edit launch. */
  /** Opened from a statement quick view: show the loaded transaction and hide edit, void, and delete. */
  readOnly?: boolean;
  editOrigin?: AddEntryV2Origin;
}

function mapRentalRowForPaymentDialog(row: Record<string, any>) {
  const customer = row.customer || {};
  return {
    id: String(row.id),
    rentalNo: String(row.rental_no || row.booking_no || ''),
    customerName: String(row.customer_name || customer.name || 'Customer'),
    customerId: String(row.customer_id || customer.id || ''),
    totalAmount: Number(row.total_amount ?? row.rental_charges ?? 0),
    paidAmount: Number(row.paid_amount ?? 0),
    dueAmount: Number(row.due_amount ?? 0),
  };
}

/** Resolve party name, document labels, due amounts, and ledger ref when opening UnifiedPaymentDialog from a journal row. */
async function enrichLedgerPaymentEditorFields(args: {
  full: {
    id: string;
    referenceNo: string;
    contactId?: string | null;
    referenceId?: string | null;
    referenceType?: string | null;
  };
  payContactId?: string | null;
  dialogContext: PaymentDialogProps['context'];
  transactionSnapshot: { entry_no?: string; reference_number?: string } | null | undefined;
}): Promise<{
  entityName: string;
  entityId?: string;
  referenceNo?: string;
  referenceId?: string;
  outstandingAmount: number;
  totalAmount?: number;
  paidAmount?: number;
  linkedJournalEntryNo?: string;
}> {
  const prt = String(args.full.referenceType || '').toLowerCase();
  const prid = args.full.referenceId ? String(args.full.referenceId) : '';
  const contactId = (args.full.contactId || args.payContactId || '').trim() || undefined;

  let entityName =
    args.dialogContext === 'supplier'
      ? 'Supplier'
      : args.dialogContext === 'worker'
        ? 'Worker'
        : args.dialogContext === 'rental'
          ? 'Rental'
          : 'Customer';
  let entityId: string | undefined = contactId;
  let totalAmount: number | undefined;
  let paidAmount: number | undefined;
  let outstandingAmount = 0;
  let referenceId: string | undefined =
    prt === 'sale' || prt === 'sale_extra_expense' || prt === 'purchase'
      ? prid || undefined
      : prt === 'manual_receipt'
        ? prid || contactId
        : prid || undefined;

  const docBits: string[] = [];

  if (contactId) {
    try {
      const c = await contactService.getContact(contactId);
      const n = String((c as { name?: string })?.name || '').trim();
      if (n) entityName = n;
    } catch {
      /* ignore */
    }
  }

  if ((prt === 'sale' || prt === 'sale_extra_expense') && prid) {
    try {
      const { saleService } = await import('@/app/services/saleService');
      const sale = await saleService.getSaleById(prid);
      if (sale) {
        const dn = getSaleDisplayNumber(sale as Parameters<typeof getSaleDisplayNumber>[0]);
        if (dn) docBits.push(prt === 'sale_extra_expense' ? `Sale (extra) ${dn}` : `Sale ${dn}`);
        totalAmount = Number((sale as { total?: number }).total) || 0;
        paidAmount = Number((sale as { paid_amount?: number }).paid_amount) || 0;
        outstandingAmount = Math.max(0, Number((sale as { due_amount?: number }).due_amount) || 0);
        const sid = String((sale as { customer_id?: string }).customer_id || '').trim();
        if (sid) entityId = sid;
        const cn = String((sale as { customer_name?: string }).customer_name || '').trim();
        if (cn) entityName = cn;
      }
    } catch {
      /* ignore */
    }
  } else if (prt === 'purchase' && prid) {
    try {
      const { purchaseService } = await import('@/app/services/purchaseService');
      const pu = await purchaseService.getPurchase(prid);
      if (pu) {
        const dn = getPurchaseDisplayNumber(pu as Parameters<typeof getPurchaseDisplayNumber>[0]);
        if (dn) docBits.push(`PO ${dn}`);
        totalAmount = Number((pu as { total?: number }).total) || 0;
        paidAmount = Number((pu as { paid_amount?: number }).paid_amount) || 0;
        outstandingAmount = Math.max(0, Number((pu as { due_amount?: number }).due_amount) || 0);
        const supId = String((pu as { supplier_id?: string }).supplier_id || '').trim();
        if (supId) entityId = supId;
        const sname = String(
          (pu as { supplier?: { name?: string } }).supplier?.name ||
            (pu as { supplier_name?: string }).supplier_name ||
            ''
        ).trim();
        if (sname) entityName = sname;
      }
    } catch {
      /* ignore */
    }
  } else if (prt === 'manual_receipt') {
    docBits.push('Manual customer receipt');
  } else if (prt === 'manual_payment' || prt === 'on_account') {
    docBits.push('Supplier payment');
  } else if (prt === 'payment_adjustment' || prt === 'payment') {
    docBits.push('Payment chain');
  } else if (prt === 'worker_payment' || prt === 'worker_advance_settlement') {
    docBits.push('Worker payment');
  }

  const v = String(args.full.referenceNo || '').trim();
  if (v) docBits.push(`Voucher ${v}`);

  const referenceNo = docBits.length ? docBits.join(' · ') : v || undefined;

  const linkedJournalEntryNo =
    String(args.transactionSnapshot?.entry_no || args.transactionSnapshot?.reference_number || '').trim() || undefined;

  return {
    entityName,
    entityId,
    referenceId,
    referenceNo,
    outstandingAmount,
    totalAmount,
    paidAmount,
    linkedJournalEntryNo,
  };
}

function resolveEffectivePaymentId(transaction: {
  payment_id?: string | null;
  reference_type?: string | null;
  reference_id?: string | null;
  payment?: { id?: string } | Array<{ id?: string }> | null;
} | null | undefined): string | null {
  if (!transaction) return null;
  if (transaction.payment_id) return String(transaction.payment_id);
  const embedded = Array.isArray(transaction.payment)
    ? transaction.payment[0]?.id
    : transaction.payment?.id;
  if (embedded) return String(embedded);
  const rt = String(transaction.reference_type || '').toLowerCase();
  if (
    (rt === 'payment' || rt === 'payment_adjustment') &&
    transaction.reference_id
  ) {
    return String(transaction.reference_id);
  }
  return null;
}

function collectTransactionAttachmentUrls(
  transaction: {
    attachments?: unknown;
    reference_type?: string;
    payment_id?: string;
    reference_id?: string;
    payment?: { id?: string; attachments?: unknown } | Array<{ id?: string; attachments?: unknown }> | null;
  } | null | undefined,
  options: {
    expenseReceiptUrl?: string | null;
    sourceDocumentAttachments?: unknown;
    paymentAttachments?: unknown;
  } = {}
): string[] {
  const effectivePaymentId = resolveEffectivePaymentId(transaction);
  const embeddedPayment = Array.isArray(transaction?.payment)
    ? transaction?.payment[0]
    : transaction?.payment;
  const owned = collectTransactionOwnedAttachments({
    referenceType: transaction?.reference_type,
    paymentId: effectivePaymentId,
    jeAttachments: transaction?.attachments,
    paymentAttachments: options.paymentAttachments ?? embeddedPayment?.attachments,
    expenseReceiptUrl: options.expenseReceiptUrl,
    documentAttachments: options.sourceDocumentAttachments,
  });
  return owned.map((a) => a.url);
}

export const TransactionDetailModal: React.FC<TransactionDetailModalProps> = ({
  isOpen,
  onClose,
  referenceNumber,
  journalEntryIdHint,
  groupEntries,
  autoLaunchUnifiedEdit = false,
  onAutoLaunchUnifiedEditConsumed,
  autoOpenPaymentTrace = false,
  onAutoOpenPaymentTraceConsumed,
  autoScrollToAudit = false,
  onAutoScrollToAuditConsumed,
  readOnly = false,
  editOrigin,
}) => {
  const { companyId, branchId, userRole } = useSupabase();
  const { openDrawer, setCurrentView } = useNavigation();
  const accounting = useAccounting();
  const { run, busy } = useSubmitLock();
  const useTransactionActionPanel = isTransactionActionPanelEnabled();
  const activitySectionRef = useRef<HTMLDivElement | null>(null);
  const [transaction, setTransaction] = useState<any>(null);

  /** Prefer incremental journal merge (entityId) over full list reload after soft edits. */
  const commitJournalEdit = useCallback(
    (extra?: { customerId?: string; supplierId?: string; journalEntryId?: string }) => {
      const jeId = extra?.journalEntryId || (transaction?.id ? String(transaction.id) : undefined);
      dispatchAccountingEditCommitted({
        journalEntryId: jeId,
        companyId: companyId || undefined,
        branchId: (transaction?.branch_id as string | null | undefined) ?? branchId ?? null,
        customerId: extra?.customerId,
        supplierId: extra?.supplierId,
      });
    },
    [transaction, companyId, branchId],
  );
  /** Active PF-07 reversal child exists for loaded header — locks edit/reverse like Journal list. */
  const [txnHasActiveCorrectionReversal, setTxnHasActiveCorrectionReversal] = useState(false);
  const [loading, setLoading] = useState(false);
  const actionLocked = busy || loading;
  const [selectedAttachment, setSelectedAttachment] = useState<string | null>(null);
  const [expenseReceiptUrl, setExpenseReceiptUrl] = useState<string | null>(null);
  const [expenseDocumentNo, setExpenseDocumentNo] = useState<string | null>(null);
  const [sourceDocumentAttachments, setSourceDocumentAttachments] = useState<unknown>(null);
  const [paymentAttachments, setPaymentAttachments] = useState<unknown>(null);
  /** Effective journal lines for payment (original + account-adjustment JEs merged) so Bank shows after Cash→Bank edit */
  const [effectiveLines, setEffectiveLines] = useState<any[]>([]);
  const [manualReceiptSummary, setManualReceiptSummary] = useState<ManualReceiptAllocationSummary | null>(null);
  const [glDriftSummary, setGlDriftSummary] = useState<ManualReceiptGlDriftSummary | null>(null);
  const [glDriftRepairBusy, setGlDriftRepairBusy] = useState(false);
  const [manualReceiptEditorOpen, setManualReceiptEditorOpen] = useState(false);
  const [supplierManualEditorOpen, setSupplierManualEditorOpen] = useState(false);
  const [rentalPaymentEditorOpen, setRentalPaymentEditorOpen] = useState(false);
  const [rentalForPaymentDialog, setRentalForPaymentDialog] = useState<ReturnType<typeof mapRentalRowForPaymentDialog> | null>(
    null
  );
  const [genericPaymentEditor, setGenericPaymentEditor] = useState<{
    context: PaymentDialogProps['context'];
    entityName: string;
    entityId?: string;
    referenceId?: string;
    referenceNo?: string;
    outstandingAmount: number;
    totalAmount?: number;
    paidAmount?: number;
    rentalPaymentKind?: 'advance' | 'remaining';
    linkedJournalEntryNo?: string;
    paymentToEdit: NonNullable<PaymentDialogProps['paymentToEdit']>;
  } | null>(null);
  const autoLaunchConsumedRef = useRef(false);

  const [paymentTraceOpen, setPaymentTraceOpen] = useState(false);
  const [paymentTrace, setPaymentTrace] = useState<PaymentDeepTrace | null>(null);
  const [paymentTraceLoading, setPaymentTraceLoading] = useState(false);
  const [editingAccounts, setEditingAccounts] = useState(false);
  const [accountsList, setAccountsList] = useState<{ id: string; code: string; name: string }[]>([]);
  const [editLineChanges, setEditLineChanges] = useState<Record<string, string>>({});
  const [editAmountChanges, setEditAmountChanges] = useState<Record<string, { debit: number; credit: number }>>({});
  const [accountSearch, setAccountSearch] = useState<Record<string, string>>({});
  const [activityLogs, setActivityLogs] = useState<Awaited<ReturnType<typeof activityLogService.getEntityActivityLogs>>>([]);
  const [loadingActivityLogs, setLoadingActivityLogs] = useState(false);
  const [staleReversalVoidEligible, setStaleReversalVoidEligible] = useState(false);
  const [pendingConfirm, setPendingConfirm] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    action: 'reverse' | 'void_stale' | 'void_payment' | 'orphan' | 'undo_last' | 'complete_delete';
    requireTypedPhrase?: string;
  } | null>(null);
  const canVoidStaleReversal = canApplyDeveloperRepair(userRole);

  const loadPaymentTrace = useCallback(async () => {
    if (!companyId || !transaction?.id) return;
    setPaymentTraceLoading(true);
    try {
      const t = await fetchPaymentDeepTrace(companyId, { journalEntryId: String(transaction.id) });
      setPaymentTrace(t);
    } catch (err) {
      console.error(err);
      toast.error('Could not load payment trace');
    } finally {
      setPaymentTraceLoading(false);
    }
  }, [companyId, transaction?.id]);

  const loadActivityLogs = useCallback(async () => {
    if (!companyId || !transaction?.id) {
      setActivityLogs([]);
      return;
    }
    setLoadingActivityLogs(true);
    try {
      const logs = await activityLogService.getEntityActivityLogs(
        companyId,
        'accounting',
        String(transaction.id),
      );
      setActivityLogs(logs);
    } catch {
      setActivityLogs([]);
    } finally {
      setLoadingActivityLogs(false);
    }
  }, [companyId, transaction?.id]);

  useEffect(() => {
    if (isOpen && transaction?.id && companyId) void loadActivityLogs();
  }, [isOpen, transaction?.id, companyId, loadActivityLogs]);

  useEffect(() => {
    if (paymentTraceOpen && companyId && transaction?.id) {
      void loadPaymentTrace();
    }
  }, [paymentTraceOpen, companyId, transaction?.id, loadPaymentTrace]);

  const postingVsActual = useMemo(
    () => buildPaymentPostingExpectedVsActual(paymentTrace),
    [paymentTrace]
  );

  const [paymentChainBlockReason, setPaymentChainBlockReason] = useState<string | null>(null);
  const [paymentChainMemberCount, setPaymentChainMemberCount] = useState(0);

  useEffect(() => {
    if (!companyId || !transaction?.id) {
      setPaymentChainBlockReason(null);
      setPaymentChainMemberCount(groupEntries?.length ?? 0);
      return;
    }
    let cancelled = false;
    void (async () => {
      const r = await getPaymentChainMutationBlockReason(companyId, String(transaction.id));
      if (!cancelled) setPaymentChainBlockReason(r);
      const paymentId = transaction.payment_id ?? transaction.payment?.id;
      if (paymentId) {
        const chain = await fetchPaymentChainState(companyId, String(paymentId));
        if (!cancelled) setPaymentChainMemberCount(chain.memberCount);
      } else if (!cancelled) {
        setPaymentChainMemberCount(groupEntries?.length ?? 0);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, transaction?.id, transaction?.payment_id, transaction?.payment, groupEntries?.length]);

  useEffect(() => {
    autoLaunchConsumedRef.current = false;
  }, [referenceNumber]);

  useEffect(() => {
    if (isOpen && referenceNumber && companyId) {
      loadTransaction();
    }
  }, [isOpen, referenceNumber, journalEntryIdHint, companyId]);

  useEffect(() => {
    if (!isOpen) {
      setManualReceiptEditorOpen(false);
      setSupplierManualEditorOpen(false);
      setRentalPaymentEditorOpen(false);
      setGenericPaymentEditor(null);
      setRentalForPaymentDialog(null);
      setTxnHasActiveCorrectionReversal(false);
      setJournalQuickEditOpen(false);
      setExpenseReceiptUrl(null);
      setExpenseDocumentNo(null);
      setSourceDocumentAttachments(null);
      setPaymentAttachments(null);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!transaction || !companyId) {
      setExpenseReceiptUrl(null);
      setExpenseDocumentNo(null);
      setSourceDocumentAttachments(null);
      setPaymentAttachments(null);
      return;
    }
    const paymentId = resolveEffectivePaymentId(transaction);
    if (paymentId) {
      let cancelled = false;
      void (async () => {
        try {
          const { supabase } = await import('@/lib/supabase');
          const { data } = await supabase
            .from('payments')
            .select('attachments, reference_type, reference_id, reference_number')
            .eq('id', String(paymentId))
            .eq('company_id', companyId)
            .maybeSingle();
          if (cancelled) return;
          setPaymentAttachments((data as { attachments?: unknown } | null)?.attachments ?? null);
          setExpenseReceiptUrl(null);
          setSourceDocumentAttachments(null);
          const prt = String((data as { reference_type?: string } | null)?.reference_type || '').toLowerCase();
          const refId = (data as { reference_id?: string } | null)?.reference_id;
          if ((prt === 'expense' || prt === 'extra_expense') && refId) {
            const { data: exp } = await supabase
              .from('expenses')
              .select('expense_no, receipt_url')
              .eq('id', String(refId))
              .eq('company_id', companyId)
              .maybeSingle();
            if (cancelled) return;
            const no = exp?.expense_no != null ? String(exp.expense_no).trim() : '';
            setExpenseDocumentNo(no || null);
            if (exp?.receipt_url) setExpenseReceiptUrl(String(exp.receipt_url));
          } else {
            setExpenseDocumentNo(null);
          }
        } catch {
          if (!cancelled) {
            setPaymentAttachments(null);
            setExpenseReceiptUrl(null);
            setExpenseDocumentNo(null);
            setSourceDocumentAttachments(null);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    const prt = String(transaction.reference_type || '').toLowerCase();
    const refId = transaction.reference_id;
    if ((prt === 'expense' || prt === 'extra_expense') && refId) {
      let cancelled = false;
      void (async () => {
        try {
          const { supabase } = await import('@/lib/supabase');
          const { data } = await supabase
            .from('expenses')
            .select('receipt_url, expense_no')
            .eq('id', refId)
            .eq('company_id', companyId)
            .maybeSingle();
          if (!cancelled) {
            setExpenseReceiptUrl(data?.receipt_url ? String(data.receipt_url) : null);
            const no = data?.expense_no != null ? String(data.expense_no).trim() : '';
            setExpenseDocumentNo(no || null);
            setSourceDocumentAttachments(null);
            setPaymentAttachments(null);
          }
        } catch {
          if (!cancelled) {
            setExpenseReceiptUrl(null);
            setExpenseDocumentNo(null);
            setSourceDocumentAttachments(null);
            setPaymentAttachments(null);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    if (
      refId &&
      (prt === 'sale' ||
        prt === 'sale_adjustment' ||
        prt === 'sale_reversal' ||
        prt === 'purchase' ||
        prt === 'purchase_adjustment' ||
        prt === 'purchase_return')
    ) {
      let cancelled = false;
      void (async () => {
        try {
          const { supabase } = await import('@/lib/supabase');
          const table =
            prt === 'sale' || prt === 'sale_adjustment' || prt === 'sale_reversal' ? 'sales' : 'purchases';
          const { data } = await supabase
            .from(table)
            .select('attachments')
            .eq('id', refId)
            .eq('company_id', companyId)
            .maybeSingle();
          if (!cancelled) {
            setExpenseReceiptUrl(null);
            setExpenseDocumentNo(null);
            setSourceDocumentAttachments(data?.attachments ?? null);
            setPaymentAttachments(null);
          }
        } catch {
          if (!cancelled) {
            setExpenseReceiptUrl(null);
            setExpenseDocumentNo(null);
            setSourceDocumentAttachments(null);
            setPaymentAttachments(null);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }
    setExpenseReceiptUrl(null);
    setExpenseDocumentNo(null);
    setSourceDocumentAttachments(null);
    setPaymentAttachments(null);
  }, [transaction?.id, transaction?.reference_type, transaction?.reference_id, transaction?.payment_id, companyId]);

  const transactionAttachmentUrls = useMemo(
    () =>
      collectTransactionAttachmentUrls(transaction, {
        expenseReceiptUrl,
        sourceDocumentAttachments,
        paymentAttachments,
      }),
    [transaction, expenseReceiptUrl, sourceDocumentAttachments, paymentAttachments]
  );

  const openFirstTransactionAttachment = useCallback(async () => {
    const url = transactionAttachmentUrls[0];
    if (!url) return;
    const openUrl = await getAttachmentOpenUrl(url);
    setSelectedAttachment(openUrl);
  }, [transactionAttachmentUrls]);

  useEffect(() => {
    if (!transaction || String(transaction.reference_type || '').toLowerCase() !== 'manual_receipt') {
      setManualReceiptSummary(null);
      return;
    }
    const pid = transaction.payment_id ?? (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id);
    if (!pid) {
      setManualReceiptSummary(null);
      return;
    }
    getManualReceiptAllocationSummary(pid)
      .then((s) => setManualReceiptSummary(s))
      .catch(() => setManualReceiptSummary(null));
  }, [transaction]);

  useEffect(() => {
    if (!transaction || !companyId) {
      setEffectiveLines([]);
      return;
    }
    const paymentId = transaction.payment_id ?? (transaction.payment?.[0]?.id ?? transaction.payment?.id);
    if (!paymentId) {
      setEffectiveLines([]);
      return;
    }
    const payment = Array.isArray(transaction.payment) ? transaction.payment[0] : transaction.payment;
    const currentPaymentAccountId = (payment as any)?.payment_account_id ?? null;
    accountingService.getEffectiveJournalLinesForPayment(paymentId, companyId, currentPaymentAccountId).then(setEffectiveLines);
  }, [transaction, companyId]);

  const paymentForReversalPolicy = useMemo(() => {
    if (!transaction) return null;
    return Array.isArray(transaction.payment) ? transaction.payment[0] : transaction.payment;
  }, [transaction]);

  const transactionForUnifiedPolicy = useMemo(() => {
    if (!transaction) return null;
    return { ...transaction, has_active_correction_reversal: txnHasActiveCorrectionReversal };
  }, [transaction, txnHasActiveCorrectionReversal]);

  const journalSourceReverseBlockReason = useMemo(() => {
    if (!transaction) return null;
    return journalReversalBlockedReason(
      {
        reference_type: transaction.reference_type,
        reference_id: transaction.reference_id,
        payment_id: transaction.payment_id,
        is_void: transaction.is_void,
        payment_chain_is_historical: transaction.payment_chain_is_historical,
        action_fingerprint: transaction.action_fingerprint,
        description: transaction.description,
        hasActiveCorrectionReversal: txnHasActiveCorrectionReversal,
      },
      paymentForReversalPolicy
    );
  }, [transaction, paymentForReversalPolicy, txnHasActiveCorrectionReversal]);

  const paymentForActions = useMemo(() => {
    if (!transaction) return null;
    return Array.isArray(transaction.payment) ? transaction.payment[0] : transaction.payment;
  }, [transaction]);

  useEffect(() => {
    if (!companyId || !transaction?.id) {
      setStaleReversalVoidEligible(false);
      return;
    }
    const rt = String(transaction.reference_type || '').toLowerCase().trim();
    if (rt !== 'correction_reversal' || transaction.is_void === true) {
      setStaleReversalVoidEligible(false);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const candidates = await getStaleCorrectionReversalCandidates(companyId);
        if (!cancelled) {
          setStaleReversalVoidEligible(candidates.some((c) => c.id === String(transaction.id)));
        }
      } catch {
        if (!cancelled) setStaleReversalVoidEligible(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId, transaction?.id, transaction?.reference_type, transaction?.is_void]);

  useEffect(() => {
    if (!autoOpenPaymentTrace || !isOpen || loading || !transaction) return;
    setPaymentTraceOpen(true);
    onAutoOpenPaymentTraceConsumed?.();
  }, [autoOpenPaymentTrace, isOpen, loading, transaction, onAutoOpenPaymentTraceConsumed]);

  useEffect(() => {
    if (!autoScrollToAudit || !isOpen || loading || !transaction) return;
    activitySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    onAutoScrollToAuditConsumed?.();
  }, [autoScrollToAudit, isOpen, loading, transaction, onAutoScrollToAuditConsumed]);

  const runUnifiedEdit = useCallback(async () => {
    if (!transaction || !transactionForUnifiedPolicy || !companyId) return;
    const blockReason = await getPaymentChainMutationBlockReason(companyId, String(transaction.id));
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    const pay = Array.isArray(transaction?.payment) ? transaction.payment[0] : transaction?.payment;
    const resolution = resolveUnifiedJournalEdit(transactionForUnifiedPolicy, pay);

    if (resolution.kind === 'blocked') {
      toast.message(resolution.reason);
      return;
    }
    if (resolution.kind === 'noop') {
      toast.message(resolution.reason);
      return;
    }

    const pr = pay as
      | {
          id?: string;
          voided_at?: string | null;
          reference_type?: string;
          reference_id?: string;
        }
      | undefined;

    try {
      switch (resolution.kind) {
        case 'manual_journal_editor':
          if (typeof window !== 'undefined') {
            dispatchOpenAddEntryV2({
              entryType: 'pure_journal',
              editJournalEntryId: String(transaction.id),
              origin: editOrigin,
            });
          }
          if (editOrigin !== 'account_ledger') setCurrentView('accounting');
          onClose();
          return;
        case 'document_editor': {
          if (resolution.sourceType === 'sale') {
            const { saleService } = await import('@/app/services/saleService');
            const { convertFromSupabaseSale } = await import('@/app/context/SalesContext');
            const full = await saleService.getSaleById(resolution.sourceId);
            openDrawer('edit-sale', undefined, { sale: full ? convertFromSupabaseSale(full) : full });
            onClose();
            return;
          }
          if (resolution.sourceType === 'purchase') {
            const { purchaseService } = await import('@/app/services/purchaseService');
            const full = await purchaseService.getPurchase(resolution.sourceId);
            openDrawer('edit-purchase', undefined, { purchase: full });
            onClose();
            return;
          }
          safeSessionStorageSetItem('pendingRentalDetailsId', resolution.sourceId);
          setCurrentView('rentals');
          onClose();
          toast.info('Opening Rentals — use the booking drawer to edit.');
          return;
        }
        case 'payment_editor': {
          if (resolution.context === 'rental') {
            const rentalId =
              resolution.sourceId ||
              String(transaction.reference_id || '').trim() ||
              String(pr?.reference_id || '').trim();
            if (!rentalId) {
              toast.error('Missing rental reference on payment.');
              return;
            }
            const { rentalService } = await import('@/app/services/rentalService');
            const row = await rentalService.getRental(rentalId);
            setRentalForPaymentDialog(mapRentalRowForPaymentDialog(row as any));
            setRentalPaymentEditorOpen(true);
            return;
          }
          const pid =
            (transaction.payment_id as string | undefined) ||
            (pr?.id ? resolvePaymentIdForMutation({ id: pr.id, parentPaymentId: (pr as any).parentPaymentId }) : '') ||
            (String(transaction.reference_type || '').toLowerCase() === 'payment_adjustment'
              ? String(transaction.reference_id || '').trim()
              : '');
          if (!pid) {
            toast.error('Could not resolve payment id for editing.');
            return;
          }
          const { saleService } = await import('@/app/services/saleService');
          const full = await saleService.getPaymentById(pid);
          if (!full) {
            toast.error('Payment row not found.');
            return;
          }
          const prt = String(full.referenceType || '').toLowerCase();
          const prid = full.referenceId ? String(full.referenceId) : '';
          const dialogContext: PaymentDialogProps['context'] =
            prt === 'purchase' || prt === 'manual_payment' || prt === 'on_account'
              ? 'supplier'
              : prt === 'worker_payment' || prt === 'worker_advance_settlement'
                ? 'worker'
                : prt === 'rental'
                  ? 'rental'
                  : 'customer'; // includes sale, sale_extra_expense, payment, payment_adjustment, etc.
          if (prt === 'rental') {
            const rentalId = resolution.sourceId || prid;
            if (!rentalId) {
              toast.error('Missing rental reference on payment.');
              return;
            }
            const { rentalService } = await import('@/app/services/rentalService');
            const row = await rentalService.getRental(rentalId);
            setRentalForPaymentDialog(mapRentalRowForPaymentDialog(row as any));
            setRentalPaymentEditorOpen(true);
            return;
          }
          const enriched = await enrichLedgerPaymentEditorFields({
            full: {
              id: full.id,
              referenceNo: full.referenceNo,
              contactId: full.contactId,
              referenceId: full.referenceId,
              referenceType: full.referenceType,
            },
            payContactId: (pay as { contact_id?: string } | undefined)?.contact_id,
            dialogContext,
            transactionSnapshot: transaction,
          });

          setGenericPaymentEditor({
            context: dialogContext,
            entityName: enriched.entityName,
            entityId: enriched.entityId,
            referenceNo: enriched.referenceNo,
            referenceId: enriched.referenceId,
            outstandingAmount: enriched.outstandingAmount,
            totalAmount: enriched.totalAmount,
            paidAmount: enriched.paidAmount,
            linkedJournalEntryNo: enriched.linkedJournalEntryNo,
            paymentToEdit: {
              id: full.id,
              amount: full.amount,
              method: rowMethodToPaymentMethod(full.method),
              accountId: full.accountId,
              date: String(full.date || '').slice(0, 10),
              createdAt: full.createdAt,
              referenceNumber: full.referenceNo,
              notes: full.notes,
              attachments: (full as { attachments?: unknown }).attachments,
            },
          });
          return;
        }
        case 'transfer_editor':
          if (typeof window !== 'undefined') {
            dispatchOpenAddEntryV2({
              entryType: 'pure_journal',
              editJournalEntryId: String(transaction.id),
              origin: editOrigin,
            });
          }
          if (editOrigin !== 'account_ledger') setCurrentView('accounting');
          onClose();
          return;
        case 'adjustment_editor': {
          const rtAdj = String(transaction.reference_type || '').toLowerCase();
          const openPureJournalEditor = () => {
            if (typeof window !== 'undefined') {
              dispatchOpenAddEntryV2({
                entryType: 'pure_journal',
                editJournalEntryId: String(transaction.id),
                origin: editOrigin,
              });
            }
            if (editOrigin !== 'account_ledger') setCurrentView('accounting');
            onClose();
          };
          if (isPureManualJournalReferenceType(rtAdj)) {
            openPureJournalEditor();
            return;
          }
          if (resolution.sourceType === 'expense' && resolution.sourceId) {
            setCurrentView('expenses');
            onClose();
            toast.info(`Open expense ${resolution.sourceId.slice(0, 8)}… to edit this component.`);
            return;
          }
          if (resolution.sourceType === 'sale' && resolution.sourceId) {
            toast.message('Sale adjustments follow the invoice. Open the sale from Sales to change amounts.');
            return;
          }
          if (resolution.sourceType === 'purchase' && resolution.sourceId) {
            toast.message('Purchase adjustments follow the PO. Open the purchase from Purchases to change amounts.');
            return;
          }
          // Orphan free-form (e.g. legacy deposit) — open journal editor, not a dead toast
          if (
            canOpenOrphanAdjustmentInJournalEditor(rtAdj, {
              sourceType: resolution.sourceType,
              sourceId: resolution.sourceId,
            })
          ) {
            openPureJournalEditor();
            return;
          }
          toast.message(
            'This adjustment is source-controlled. Open the original document from its module, or use Cancel Entry to reverse amounts.',
          );
          return;
        }
      }
    } catch (e: any) {
      toast.error(e?.message || 'Could not open editor');
    }
  }, [transaction, transactionForUnifiedPolicy, companyId, openDrawer, setCurrentView, onClose, editOrigin]);

  useEffect(() => {
    if (readOnly || !autoLaunchUnifiedEdit || !isOpen || loading || !transaction) return;
    if (autoLaunchConsumedRef.current) return;
    autoLaunchConsumedRef.current = true;
    void (async () => {
      await runUnifiedEdit();
      onAutoLaunchUnifiedEditConsumed?.();
    })();
  }, [autoLaunchUnifiedEdit, isOpen, loading, transaction, runUnifiedEdit, onAutoLaunchUnifiedEditConsumed, readOnly]);

  const journalLines = useMemo(() => {
    if (!transaction?.lines) return [];
    return Array.isArray(transaction.lines) ? transaction.lines : [transaction.lines];
  }, [transaction?.lines]);

  const journalTotals = useMemo(() => {
    const debit = journalLines.reduce((sum: number, line: any) => sum + (Number(line.debit) || 0), 0);
    const credit = journalLines.reduce((sum: number, line: any) => sum + (Number(line.credit) || 0), 0);
    const diff = Math.round((debit - credit) * 100) / 100;
    return {
      debit: Math.round(debit * 100) / 100,
      credit: Math.round(credit * 100) / 100,
      diff,
      imbalanced: Math.abs(diff) > 0.01,
    };
  }, [journalLines]);

  const isOrphanReceipt = useMemo(() => {
    if (!transaction) return false;
    return isOrphanReceiptJournalEntry({
      reference_type: transaction.reference_type,
      payment_id: transaction.payment_id,
      is_void: transaction.is_void,
      journalLineCount: journalLines.length,
    });
  }, [transaction, journalLines.length]);

  const orphanLinkedPaymentAmount = useMemo(() => {
    if (!isOrphanReceipt) return 0;
    const pay = Array.isArray(transaction?.payment) ? transaction?.payment[0] : transaction?.payment;
    return Number(pay?.amount) || 0;
  }, [isOrphanReceipt, transaction?.payment]);

  const detailModalActions = useMemo(() => {
    if (!transaction || !useTransactionActionPanel) return [];
    const sourceOpen = getJournalEntrySourceDocumentOpenTarget({
      id: String(transaction.id),
      date: String(transaction.entry_date || ''),
      description: String(transaction.description || ''),
      amount: 0,
      type: 'debit',
      source: '',
      metadata: {
        referenceType: transaction.reference_type,
        referenceId: transaction.reference_id,
        paymentId: transaction.payment_id,
      },
    } as AccountingEntry);
    return getTransactionActions(
      {
        reference_type: transaction.reference_type,
        reference_id: transaction.reference_id,
        payment_id: transaction.payment_id,
        is_void: transaction.is_void,
        payment_chain_is_historical: transaction.payment_chain_is_historical,
        has_active_correction_reversal: txnHasActiveCorrectionReversal,
        action_fingerprint: transaction.action_fingerprint,
        description: transaction.description,
        payment_chain_member_count: paymentChainMemberCount,
        payment_obj: paymentForActions,
        journal_line_count: journalLines.length,
        is_orphan_receipt: isOrphanReceipt,
      },
      'detail_modal',
      {
        includeViewAction: false,
        paymentChainBlockReason: paymentChainBlockReason,
        sourceOpenTarget: sourceOpen,
        allowStaleReversalVoid: canVoidStaleReversal,
        staleReversalVoidEligible: staleReversalVoidEligible,
      }
    );
  }, [
    transaction,
    useTransactionActionPanel,
    txnHasActiveCorrectionReversal,
    paymentChainMemberCount,
    paymentChainBlockReason,
    paymentForActions,
    canVoidStaleReversal,
    staleReversalVoidEligible,
    journalLines.length,
    isOrphanReceipt,
  ]);

  const loadTransaction = async () => {
    if (!referenceNumber || !companyId) return;

    setLoading(true);
    setTxnHasActiveCorrectionReversal(false);
    setExpenseReceiptUrl(null);
    setExpenseDocumentNo(null);
    try {
      // CRITICAL FIX: Prioritize entry_no lookup (JE-0058) over UUID lookup
      // UUID format: 8-4-4-4-12 hex characters
      const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(referenceNumber);
      const looksLikeEntryNo = /^[A-Z]+-\d+$/i.test(referenceNumber.trim()); // JE-0058, EXP-0001, etc.
      
      console.log('[TRANSACTION DETAIL] Loading transaction:', {
        referenceNumber,
        isUUID,
        looksLikeEntryNo,
        companyId
      });

      let data = null;

      const hintId = String(journalEntryIdHint || '').trim();
      const hintIsUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(hintId);

      // PRIORITY 0a: Ledger row hint — exact journal the user clicked
      if (!data && hintIsUuid && companyId) {
        data = await accountingService.getEntryById(hintId, companyId);
      }

      // PRIORITY 0: Grouped journal row — load the clicked / primary entry by UUID
      if (groupEntries?.length && companyId) {
        const primary =
          groupEntries.find((e) => e.id === referenceNumber) ??
          groupEntries.find((e) => e.metadata?.journalEntryId === referenceNumber) ??
          groupEntries[0];
        if (primary?.id) {
          data = await accountingService.getEntryById(primary.id, companyId);
        }
      }

      // PRIORITY 1: UUID from journal table (most reliable)
      if (!data && isUUID) {
        data = await accountingService.getEntryById(referenceNumber, companyId);
      }

      // PRIORITY 2: Reference lookup (REN-*-PAY, PAY/RCV, booking_no, entry_no, etc.)
      if (!data) {
        console.log('[TRANSACTION DETAIL] Using reference lookup...');
        data = await accountingService.getEntryByReference(referenceNumber, companyId, {
          journalEntryIdHint: hintIsUuid ? hintId : undefined,
        });
        console.log('[TRANSACTION DETAIL] Reference lookup result:', data ? 'FOUND' : 'NOT FOUND');
      }

      // Modal double-entry truth must come from posted journal_entry_lines for the selected JE, not merged payment transforms.
      if (data?.id) {
        const posted = await accountingService.getPostedJournalLinesForEntry(companyId, data.id);
        if (posted.length) {
          data = { ...data, lines: posted };
        }
      }

      if (data?.id && data?.reference_type === 'rental') {
        try {
          const { supabase } = await import('@/lib/supabase');
          const { data: rp } = await supabase
            .from('rental_payments')
            .select('reference, rentals(booking_no)')
            .eq('journal_entry_id', data.id)
            .maybeSingle();
          if (rp) {
            const rentalJoin = (rp as { rentals?: { booking_no?: string } | { booking_no?: string }[] }).rentals;
            const rentalMeta = Array.isArray(rentalJoin) ? rentalJoin[0] : rentalJoin;
            const { referenceNo } = resolveRentalPaymentDisplay({
              bookingNo: rentalMeta?.booking_no,
              storedReference: (rp as { reference?: string }).reference,
            });
            if (referenceNo) (data as { rental_payment_ref?: string }).rental_payment_ref = referenceNo;
          }
        } catch {
          /* best-effort enrichment */
        }
      }
      if (data && !(data as { rental_payment_ref?: string }).rental_payment_ref && /^REN-.+-PAY$/i.test(referenceNumber.trim())) {
        (data as { rental_payment_ref?: string }).rental_payment_ref = referenceNumber.trim();
      }

      let hasActiveRev = false;
      if (data?.id) {
        const revId = await accountingService.findActiveCorrectionReversalJournalId(companyId, data.id);
        hasActiveRev = Boolean(revId);
      }
      setTxnHasActiveCorrectionReversal(hasActiveRev);
      setTransaction(data);

      if (!data) {
        setTxnHasActiveCorrectionReversal(false);
        console.error('[TRANSACTION DETAIL] Transaction not found:', referenceNumber);
        console.error('[TRANSACTION DETAIL] Tried:', {
          entryNoLookup: looksLikeEntryNo,
          uuidLookup: isUUID,
          referenceLookup: true
        });
      }
    } catch (error: any) {
      console.error('[TRANSACTION DETAIL] Error loading transaction:', error);
      setTransaction(null);
      setTxnHasActiveCorrectionReversal(false);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!companyId || !transaction || String(transaction.reference_type || '').toLowerCase() !== 'manual_receipt') {
      setGlDriftSummary(null);
      return;
    }
    const pid =
      transaction.payment_id ??
      (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id);
    const lines = Array.isArray(transaction.lines) ? transaction.lines : transaction.lines ? [transaction.lines] : [];
    if (!pid || lines.length < 2) {
      setGlDriftSummary(null);
      return;
    }
    const pay = Array.isArray(transaction.payment) ? transaction.payment[0] : transaction.payment;
    const paymentAccountId = (pay as { payment_account_id?: string | null })?.payment_account_id ?? null;
    getManualReceiptGlDriftSummary(companyId, String(pid), lines, paymentAccountId)
      .then((s) => setGlDriftSummary(s))
      .catch(() => setGlDriftSummary(null));
  }, [companyId, transaction, effectiveLines.length]);

  const handleRepairManualReceiptGlDrift = useCallback(async () => {
    if (!companyId || !glDriftSummary || glDriftSummary.netAligned || !transaction) return;
    const pid =
      transaction.payment_id ??
      (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id);
    const pay = Array.isArray(transaction.payment) ? transaction.payment[0] : transaction.payment;
    const customerId = String(transaction.reference_id || (pay as { contact_id?: string })?.contact_id || '');
    const paymentAccountId = String(
      (pay as { payment_account_id?: string })?.payment_account_id || '',
    ).trim();
    if (!pid || !customerId || !paymentAccountId) {
      toast.error('Missing customer or bank account on this receipt — cannot post GL repair.');
      return;
    }
    setGlDriftRepairBusy(true);
    try {
      const { supabase } = await import('@/lib/supabase');
      const { data: { user } } = await supabase.auth.getUser();
      await repairManualReceiptGlDrift({
        companyId,
        branchId: transaction.branch_id ?? null,
        paymentId: String(pid),
        customerId,
        primaryJeAmount: glDriftSummary.primaryJeAmount,
        paymentAmount: glDriftSummary.paymentAmount,
        paymentAccountId,
        paymentDate: String((pay as { payment_date?: string })?.payment_date || transaction.entry_date || '').slice(0, 10),
        referenceNumber: (pay as { reference_number?: string })?.reference_number ?? null,
        createdBy: user?.id ?? null,
      });
      toast.success('Posted payment adjustment so GL matches receipt amount.');
      await loadTransaction();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('accountingEntriesChanged'));
        window.dispatchEvent(new CustomEvent('ledgerUpdated', { detail: { ledgerType: 'customer', entityId: customerId } }));
      }
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'GL repair failed');
    } finally {
      setGlDriftRepairBusy(false);
    }
  }, [companyId, glDriftSummary, transaction]);

  const handleReverseJournal = async () => {
    if (!transaction?.id || !companyId) return;
    if (journalSourceReverseBlockReason) {
      toast.error(journalSourceReverseBlockReason);
      return;
    }
    const blockReason = await getPaymentChainMutationBlockReason(companyId, String(transaction.id));
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    setPendingConfirm({
      title: 'Create reversal entry?',
      description: 'Create a reversal entry for this journal? This posts an offsetting entry.',
      confirmLabel: 'Yes, Reverse',
      action: 'reverse',
    });
  };

  const executeReverseJournal = async () => {
    if (!transaction?.id) return;
    const ok = await accounting.createReversalEntry(transaction.id);
    if (ok) {
      toast.success('Reversal posted');
      await loadTransaction();
      commitJournalEdit();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('rentalPaymentsChanged'));
    } else {
      toast.error('Could not post reversal');
    }
  };

  const handleVoidStaleReversal = async () => {
    if (!transaction?.id || !companyId || !staleReversalVoidEligible) return;
    const entryNo = transaction.entry_no ?? transaction.reference_number;
    const amount = Math.max(
      ...(effectiveLines.length ? effectiveLines : journalLines).map(
        (l: { debit?: number; credit?: number }) => Math.max(Number(l.debit) || 0, Number(l.credit) || 0)
      ),
      0
    );
    setPendingConfirm({
      title: 'Remove from live GL?',
      description: staleCorrectionReversalVoidConfirmMessage(entryNo, amount || null),
      confirmLabel: 'Yes, Remove',
      action: 'void_stale',
    });
  };

  const executeVoidStaleReversal = async () => {
    if (!transaction?.id || !companyId) return;
    try {
      const res = await voidStaleCorrectionReversals(companyId, [String(transaction.id)]);
      if (!res.success) throw new Error(res.error || 'Void failed');
      toast.success('Reversal removed from live GL');
      await loadTransaction();
      commitJournalEdit();
      // Structural void — list must drop the live row.
      await accounting.refreshEntries?.();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Remove from live GL failed');
    }
  };

  // Void/Cancel: same path as Journal Entries row — createReversalEntry (posts offset + voids payment when linked).
  const handleVoidJournal = async () => {
    if (!transaction?.id || !companyId) return;
    if (journalSourceReverseBlockReason) {
      toast.error(journalSourceReverseBlockReason);
      return;
    }
    const blockReason = await getPaymentChainMutationBlockReason(companyId, String(transaction.id));
    if (blockReason) {
      toast.error(blockReason);
      return;
    }
    const paymentId =
      transaction.payment_id ??
      (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id);
    const isMultiMemberChain = paymentChainMemberCount > 1 && !!paymentId;
    const description = paymentId
      ? isMultiMemberChain
        ? 'Cancel this payment entirely? This voids the original posting plus every edit in the chain. Cannot be undone.'
        : 'Cancel this payment? This posts offsetting entries and removes it from live reports.'
      : manualJournalCancelConfirmMessage(false);
    setPendingConfirm({
      title: paymentId ? 'Cancel this payment?' : 'Cancel this journal?',
      description,
      confirmLabel: paymentId ? 'Yes, Cancel Payment' : 'Yes, Cancel',
      action: 'void_payment',
    });
  };

  const executeVoidJournal = async () => {
    if (!transaction?.id) return;
    const ok = await accounting.createReversalEntry(transaction.id);
    if (ok) {
      await loadTransaction();
      commitJournalEdit();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('rentalPaymentsChanged'));
    }
  };

  const handleCancelOrphanReceipt = async () => {
    if (!transaction || !companyId) return;
    const paymentId =
      transaction.payment_id ??
      (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id);
    if (!paymentId) {
      toast.error('Orphan receipt has no linked payment id.');
      return;
    }
    setPendingConfirm({
      title: 'Hide orphan receipt?',
      description:
        'Hide this failed receipt attempt from normal reports? The payment record and audit history are kept; no GL lines were posted.',
      confirmLabel: 'Yes, Hide',
      action: 'orphan',
    });
  };

  const executeCancelOrphanReceipt = async () => {
    if (!transaction || !companyId) return;
    const paymentId =
      transaction.payment_id ??
      (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id);
    if (!paymentId) {
      toast.error('Orphan receipt has no linked payment id.');
      return;
    }
    try {
      const { cancelOrphanManualReceipt } = await import('@/app/services/orphanReceiptService');
      await cancelOrphanManualReceipt({ companyId, paymentId: String(paymentId) });
      toast.success('Orphan receipt hidden from operational views');
      onClose();
      commitJournalEdit();
      await accounting.refreshEntries?.();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not hide orphan receipt');
    }
  };

  const handleUndoLastPaymentChange = async () => {
    if (!transaction || !companyId) return;
    const paymentId =
      transaction.payment_id ??
      (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id);
    if (!paymentId) return;
    setPendingConfirm({
      title: 'Undo last payment change?',
      description: 'Undo the last edit on this payment? This voids the latest adjustment and restores the previous state.',
      confirmLabel: 'Yes, Undo',
      action: 'undo_last',
    });
  };

  const executeUndoLastPaymentChange = async () => {
    if (!transaction || !companyId) return;
    const paymentId =
      transaction.payment_id ??
      (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id);
    if (!paymentId) return;
    const ok = await accounting.undoLastPaymentMutation(String(paymentId));
    if (ok) {
      toast.success('Last change undone');
      await loadTransaction();
      commitJournalEdit();
    } else {
      toast.error('Could not undo last change');
    }
  };

  const handleCompleteDelete = async () => {
    if (!transaction?.id || !companyId) return;
    const paymentId =
      transaction.payment_id ??
      (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id) ??
      null;
    const row = {
      reference_type: transaction.reference_type,
      reference_id: transaction.reference_id,
      payment_id: paymentId,
      is_void: transaction.is_void,
      description: transaction.description,
      payment_obj: Array.isArray(transaction.payment) ? transaction.payment[0] : transaction.payment,
    };
    if (!isManualJournalHardDeleteEligible(row)) {
      toast.error(manualJournalHardDeleteBlockedReason(row) || 'Hard delete not allowed.');
      return;
    }
    const isPayment = isPaymentHardDeleteTarget(row);
    setPendingConfirm({
      title: `Complete Delete ${transaction.entry_no || ''}?`.trim(),
      description: manualJournalHardDeleteConfirmMessage(transaction.entry_no, { isPayment }),
      confirmLabel: 'Yes, Hard Delete Forever',
      action: 'complete_delete',
      requireTypedPhrase: MANUAL_JE_HARD_DELETE_CONFIRM_PHRASE,
    });
  };

  const executeCompleteDelete = async () => {
    if (!transaction?.id || !companyId) return;
    try {
      const res = await hardDeleteJournalEntry(companyId, String(transaction.id));
      if (!res.success) throw new Error(res.error || 'Hard delete failed');
      toast.success(`${transaction.entry_no || 'Journal'} permanently deleted`);
      onClose();
      commitJournalEdit();
      if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('rentalPaymentsChanged'));
      await accounting.refreshEntries?.();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Hard delete failed');
    }
  };

  const runPendingConfirmAction = async (
    action: NonNullable<typeof pendingConfirm>['action'],
  ) => {
    if (action === 'reverse') await executeReverseJournal();
    else if (action === 'void_stale') await executeVoidStaleReversal();
    else if (action === 'void_payment') await executeVoidJournal();
    else if (action === 'orphan') await executeCancelOrphanReceipt();
    else if (action === 'undo_last') await executeUndoLastPaymentChange();
    else if (action === 'complete_delete') await executeCompleteDelete();
  };

  const handleOpenSourceDocumentFromModal = async () => {
    if (!transaction) return;
    const entry = {
      id: String(transaction.id),
      date: String(transaction.entry_date || ''),
      description: String(transaction.description || ''),
      amount: 0,
      type: 'debit' as const,
      source: '',
      metadata: {
        referenceType: transaction.reference_type,
        referenceId: transaction.reference_id,
        paymentId: transaction.payment_id,
      },
    };
    onClose();
    await new Promise<void>((resolve) => {
      requestAnimationFrame(() => resolve());
    });
    await openJournalSourceDocumentFromEntry(entry as AccountingEntry, { openDrawer, setCurrentView });
  };

  const handleDetailModalAction = (actionId: TransactionActionId) => {
    switch (actionId) {
      case 'edit':
        void run('Opening editor...', () => runUnifiedEdit());
        break;
      case 'cancel_payment':
      case 'cancel_entry':
        void run('Cancelling...', () => handleVoidJournal());
        break;
      case 'cancel_orphan':
        void run('Hiding orphan...', () => handleCancelOrphanReceipt());
        break;
      case 'void_stale_reversal':
        void run('Removing...', () => handleVoidStaleReversal());
        break;
      case 'complete_delete':
        void run('Preparing delete...', () => handleCompleteDelete());
        break;
      case 'undo_last_change':
        void run('Undoing...', () => handleUndoLastPaymentChange());
        break;
      case 'open_source_document':
        void run('Opening...', () => handleOpenSourceDocumentFromModal());
        break;
      case 'view_trace':
        setPaymentTraceOpen(true);
        break;
      case 'view_audit':
        activitySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        break;
      default:
        break;
    }
  };

  const handleLoadAccountsForEdit = async () => {
    if (!companyId) return;
    const { supabase } = await import('@/lib/supabase');
    const { data } = await supabase.from('accounts').select('id, code, name').eq('company_id', companyId).eq('is_active', true).order('code');
    setAccountsList((data || []) as any[]);
    setEditingAccounts(true);
    setEditLineChanges({});
    setEditAmountChanges({});
  };

  const handleSaveAccountEdits = async () => {
    if (!transaction?.id || !companyId) return;
    const hasAccountChanges = Object.keys(editLineChanges).length > 0;
    const hasAmountChanges = Object.keys(editAmountChanges).length > 0;
    if (!hasAccountChanges && !hasAmountChanges) return;
    const isPureManual = isPureManualJournalReferenceType(transaction.reference_type);
    try {
      const { supabase } = await import('@/lib/supabase');

      // Build edit history log
      const editLog: string[] = [];

      if (isPureManual) {
        for (const [lineId, newAccountId] of Object.entries(editLineChanges)) {
          const oldAcct = journalLines.find((l: any) => l.id === lineId);
          const oldName = oldAcct?.account?.name || 'Unknown';
          const newName = accountsList.find((a) => a.id === newAccountId)?.name || 'Unknown';
          editLog.push(`Account: ${oldName} → ${newName}`);
        }
        for (const [lineId, amounts] of Object.entries(editAmountChanges)) {
          const oldLine = journalLines.find((l: any) => l.id === lineId);
          const oldDr = Number(oldLine?.debit) || 0;
          const oldCr = Number(oldLine?.credit) || 0;
          if (amounts.debit !== oldDr) editLog.push(`Debit: Rs ${oldDr.toLocaleString()} → Rs ${amounts.debit.toLocaleString()}`);
          if (amounts.credit !== oldCr) editLog.push(`Credit: Rs ${oldCr.toLocaleString()} → Rs ${amounts.credit.toLocaleString()}`);
        }
        const lines = journalLines.map((line: any) => {
          const lineId = String(line.id || '');
          const amountPatch = editAmountChanges[lineId];
          const accountId =
            editLineChanges[lineId] ||
            line.account_id ||
            (Array.isArray(line.account) ? line.account[0]?.id : line.account?.id);
          return {
            account_id: String(accountId),
            debit: amountPatch?.debit ?? (Number(line.debit) || 0),
            credit: amountPatch?.credit ?? (Number(line.credit) || 0),
            description: line.description ?? null,
          };
        });
        const res = await accountingService.updateManualJournalEntry(companyId, transaction.id, { lines });
        if (!res.ok) {
          toast.error(res.error || 'Could not save journal lines');
          return;
        }
      } else {
        // Apply account changes (source-controlled / payment-linked rows)
        for (const [lineId, newAccountId] of Object.entries(editLineChanges)) {
          const oldAcct = journalLines.find((l: any) => l.id === lineId);
          const oldName = oldAcct?.account?.name || 'Unknown';
          const newName = accountsList.find((a) => a.id === newAccountId)?.name || 'Unknown';
          editLog.push(`Account: ${oldName} → ${newName}`);
          const { error } = await supabase
            .from('journal_entry_lines')
            .update({ account_id: newAccountId })
            .eq('id', lineId);
          if (error) throw error;
        }

        // Apply amount changes
        for (const [lineId, amounts] of Object.entries(editAmountChanges)) {
          const oldLine = journalLines.find((l: any) => l.id === lineId);
          const oldDr = Number(oldLine?.debit) || 0;
          const oldCr = Number(oldLine?.credit) || 0;
          if (amounts.debit !== oldDr) editLog.push(`Debit: Rs ${oldDr.toLocaleString()} → Rs ${amounts.debit.toLocaleString()}`);
          if (amounts.credit !== oldCr) editLog.push(`Credit: Rs ${oldCr.toLocaleString()} → Rs ${amounts.credit.toLocaleString()}`);
          const { error } = await supabase
            .from('journal_entry_lines')
            .update({ debit: amounts.debit, credit: amounts.credit })
            .eq('id', lineId);
          if (error) throw error;
        }
      }

      if (editLog.length > 0 && companyId) {
        const oldDesc = transaction.description || '';
        const cleanDesc = stripJournalEditAuditSuffix(oldDesc);
        await supabase
          .from('journal_entries')
          .update({ description: cleanDesc.slice(0, 500) })
          .eq('id', transaction.id);

        const {
          data: { user },
        } = await supabase.auth.getUser();
        const timestamp = new Date().toLocaleString('en-PK', { dateStyle: 'short', timeStyle: 'short' });
        const summary = editLog.join('; ');
        await activityLogService.logActivity({
          companyId,
          module: 'accounting',
          entityId: String(transaction.id),
          entityReference: String(transaction.entry_no || referenceNumber),
          action: 'update',
          description: `[Edited ${timestamp}] ${summary}`,
          notes: summary,
          performedBy: user?.id ?? undefined,
        });
      }

      toast.success(`Entry updated — ${editLog.length} change(s) saved`);
      setEditingAccounts(false);
      setEditLineChanges({});
      setEditAmountChanges({});
      await loadTransaction();
      await loadActivityLogs();
      // Incremental merge only — avoid full journal+CoA reload after soft edits.
      commitJournalEdit();
    } catch (e: any) {
      toast.error('Edit failed: ' + (e?.message || 'Unknown error'));
    }
  };

  if (!transaction && !loading) {
    return (
      <Dialog open={isOpen} onOpenChange={onClose}>
        <DialogContent className="max-w-4xl bg-card border-border">
          <DialogHeader>
            <DialogTitle className="text-foreground">Transaction Not Found</DialogTitle>
          </DialogHeader>
          <div className="text-center py-8 text-muted-foreground">
            Transaction with reference {referenceNumber} not found.
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  const payment = Array.isArray(transaction?.payment)
    ? transaction.payment[0] 
    : transaction?.payment;
  const rentalPaymentVoucherRef = String(
    (transaction as { rental_payment_ref?: string })?.rental_payment_ref || ''
  ).trim();
  const paymentRefRaw = String(payment?.reference_number || '').trim();
  const expenseDocNo = String(expenseDocumentNo || '').trim();
  const voucherDisplayRef =
    rentalPaymentVoucherRef ||
    (/^REN-.+-PAY$/i.test(referenceNumber.trim()) ? referenceNumber.trim() : '') ||
    expenseDocNo ||
    (paymentRefRaw && /^EXP-/i.test(paymentRefRaw) ? paymentRefRaw : '') ||
    String(transaction?.entry_no || referenceNumber || paymentRefRaw || '').trim();
  const paymentNotesDisplay = (() => {
    const rawNotes = String(payment?.notes || '').trim();
    if (!rawNotes) return '';

    const docRefMatch = rawNotes.match(/invoice\/ref:\s*([^.|]+)/i);
    const docRef = docRefMatch?.[1]?.trim() || '';

    if (!docRef) return rawNotes;
    return rawNotes.replace(/\bagainst\s+[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, `against ${docRef}`);
  })();
  const paymentContactName = String((payment as { contact?: { name?: string } })?.contact?.name || '').trim();
  const sale = Array.isArray(transaction?.sale) 
    ? transaction.sale[0] 
    : transaction?.sale;

  const nestedPaymentEditorOpen =
    manualReceiptEditorOpen ||
    supplierManualEditorOpen ||
    rentalPaymentEditorOpen ||
    genericPaymentEditor != null;

  const dismissNestedPaymentEditor = () => {
    if (genericPaymentEditor) setGenericPaymentEditor(null);
    else if (manualReceiptEditorOpen) setManualReceiptEditorOpen(false);
    else if (supplierManualEditorOpen) setSupplierManualEditorOpen(false);
    else if (rentalPaymentEditorOpen) setRentalPaymentEditorOpen(false);
  };

  return (
    <>
    {/* Keep parent open while nested editors (e.g. journal quick edit) are open — closing parent here unmounted the child Dialog and caused flicker. */}
    <Dialog
      open={isOpen}
      modal={!nestedPaymentEditorOpen}
      onOpenChange={(open) => {
        if (!open && nestedPaymentEditorOpen) return;
        onClose();
      }}
    >
      <DialogContent
        className="!w-[800px] !max-w-[800px] sm:!max-w-[800px] max-h-[95vh] overflow-auto bg-card border-border"
        onEscapeKeyDown={(e) => {
          if (nestedPaymentEditorOpen) {
            e.preventDefault();
            dismissNestedPaymentEditor();
          }
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-foreground flex items-center justify-between">
            <div>
              <h2 className="text-xl font-bold">Transaction Details</h2>
              <p className="text-sm text-muted-foreground mt-1 flex items-center gap-2 flex-wrap">
                <span>Reference: {voucherDisplayRef}</span>
                {transactionAttachmentUrls.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => void openFirstTransactionAttachment()}
                    className="inline-flex items-center p-0.5 hover:bg-amber-500/10 rounded transition-colors"
                    title="View attachment"
                  >
                    <Paperclip size={14} className="text-amber-400" />
                  </button>
                ) : null}
              </p>
              {rentalPaymentVoucherRef && transaction?.entry_no && (
                <p className="text-xs text-muted-foreground mt-0.5">Journal: {transaction.entry_no}</p>
              )}
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={onClose}
              className="text-muted-foreground hover:text-foreground"
            >
              <X size={20} />
            </Button>
          </DialogTitle>
        </DialogHeader>

        {loading ? (
          <div className="text-center py-12 text-muted-foreground">Loading transaction details...</div>
        ) : transaction ? (
          <div className="space-y-6">
            {isOrphanReceipt ? (
              <div className="rounded-lg border border-orange-600/45 bg-orange-950/35 px-3 py-2 text-sm text-orange-100/95 leading-relaxed space-y-1">
                <p>
                  <span className="font-semibold text-orange-200">Orphan / Posting failed — </span>
                  Payment record exists
                  {orphanLinkedPaymentAmount > 0
                    ? ` (Rs ${orphanLinkedPaymentAmount.toLocaleString()})`
                    : ''}{' '}
                  but no posted double-entry lines were created.
                </p>
                <p className="text-xs text-orange-200/80">{ORPHAN_RECEIPT_HIDE_HELP}</p>
              </div>
            ) : null}
            {paymentChainBlockReason ? (
              <div className="rounded-lg border border-amber-600/45 bg-amber-950/35 px-3 py-2 text-sm text-amber-100/95 leading-relaxed">
                <span className="font-semibold text-amber-200">Historical payment line — </span>
                {paymentChainBlockReason} Open the <strong className="text-gray-200">latest</strong> journal row for this
                receipt to edit or reverse.
              </div>
            ) : null}
            {journalSourceReverseBlockReason && !paymentChainBlockReason ? (
              <div className="rounded-lg border border-gray-600/50 bg-muted/60 px-3 py-2 text-sm text-muted-foreground leading-relaxed">
                <span className="font-semibold text-gray-200">Source-controlled — </span>
                {journalSourceReverseBlockReason}
              </div>
            ) : null}
            {/* PF-14.3B: Document trail (original + adjustments) when opened from grouped row */}
            {groupEntries && groupEntries.length > 1 && (
              <div className="bg-muted/50 rounded-lg p-4 border border-border">
                <h3 className="text-sm font-semibold text-muted-foreground mb-3">Document trail (same sale / payment)</h3>
                <p className="text-xs text-muted-foreground mb-3">Original entry and any edit or payment adjustments – one logical document.</p>
                <ul className="space-y-2">
                  {[...groupEntries]
                    .sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime())
                    .map((e) => {
                      const refType = e.metadata?.referenceType ?? '';
                      const label = refType === 'sale' ? 'Original sale' : refType === 'sale_adjustment' ? 'Sale edit' : refType === 'payment_adjustment' ? 'Payment edit' : refType === 'payment' ? 'Payment' : 'Entry';
                      const isPrimary = e.referenceNo === referenceNumber || e.id === referenceNumber;
                      return (
                        <li
                          key={e.id}
                          className={cn(
                            'flex items-center justify-between rounded px-3 py-2 text-sm',
                            isPrimary ? 'bg-blue-500/10 border border-blue-500/30' : 'bg-muted/50'
                          )}
                        >
                          <div className="flex items-center gap-3">
                            <span className="text-muted-foreground font-medium w-24">{label}</span>
                            <span className="text-foreground">{e.referenceNo}</span>
                            <span className="text-muted-foreground">{format(new Date(e.date), 'dd MMM yyyy')}</span>
                            <span className="text-muted-foreground max-w-[200px] truncate">{e.description || '—'}</span>
                          </div>
                          <span className={cn('font-medium tabular-nums', e.amount >= 0 ? 'text-[var(--erp-money-positive)]' : 'text-red-400')}>
                            Rs {Math.abs(e.amount).toLocaleString()}
                          </span>
                        </li>
                      );
                    })}
                </ul>
              </div>
            )}

            {/* SECTION A: BASIC INFO */}
            <div className="bg-muted/50 rounded-lg p-4 border border-border">
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 mb-3">
                <h3 className="text-sm font-semibold text-muted-foreground flex items-center gap-2 shrink-0">
                  <FileText size={16} />
                  Basic Information
                </h3>
                <div className="flex flex-wrap gap-2 max-w-full min-w-0">
                  {!readOnly && (<>
                  {useTransactionActionPanel ? (
                    <>
                      <TransactionActionPanel
                        actions={detailModalActions}
                        onAction={handleDetailModalAction}
                        disabled={actionLocked}
                        variant="modal"
                      />
                      {transaction.id && !transaction.is_void && !editingAccounts && (() => {
                        const rt = String(transaction.reference_type || '').toLowerCase();
                        const allowEdit =
                          !rt.startsWith('sale') &&
                          !rt.startsWith('purchase') &&
                          rt !== 'shipment' &&
                          !rt.startsWith('opening_balance') &&
                          rt !== 'commission_batch' &&
                          rt !== 'stock_adjustment';
                        if (!allowEdit) return null;
                        return (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="gap-1 border-blue-500/40 text-blue-300"
                            disabled={actionLocked}
                            onClick={() => void handleLoadAccountsForEdit()}
                          >
                            <ArrowLeftRight size={14} />
                            Edit Accounts
                          </Button>
                        );
                      })()}
                    </>
                  ) : (
                    <>
                  {(() => {
                    if (paymentChainBlockReason) return null;
                    if (!transactionForUnifiedPolicy) return null;
                    const r = resolveUnifiedJournalEdit(transactionForUnifiedPolicy, payment);
                    if (r.kind === 'noop' || r.kind === 'blocked') return null;
                    return (
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        className="gap-1"
                        disabled={actionLocked}
                        onClick={() => run('Opening editor...', () => runUnifiedEdit())}
                      >
                        <Pencil size={14} />
                        {unifiedEditButtonLabel(r)}
                      </Button>
                    );
                  })()}
                  {(transaction.payment_id ||
                    String(transaction.reference_type || '').toLowerCase() === 'payment_adjustment') && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="gap-1 border-sky-600/40 text-sky-300"
                      disabled={actionLocked}
                      onClick={() => setPaymentTraceOpen(true)}
                    >
                      View Trace
                    </Button>
                  )}
                  {transaction.id &&
                    !transaction.is_void &&
                    String(transaction.reference_type || '').toLowerCase() !== 'correction_reversal' &&
                    !journalSourceReverseBlockReason && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1 border-amber-500/40 text-amber-300"
                        disabled={actionLocked || !!paymentChainBlockReason}
                        title={paymentChainBlockReason || 'Create offsetting correction_reversal JE'}
                        onClick={() => run('Reversing...', () => handleReverseJournal())}
                      >
                        <RotateCcw size={14} />
                        Reverse
                      </Button>
                    )}
                  {transaction.id && !transaction.is_void && (
                    <>
                      {String(transaction.reference_type || '').toLowerCase() === 'correction_reversal' &&
                      staleReversalVoidEligible &&
                      canVoidStaleReversal ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="gap-1 border-rose-500/40 text-rose-300"
                          disabled={actionLocked}
                          onClick={() => run('Removing...', () => handleVoidStaleReversal())}
                        >
                          <Trash2 size={14} />
                          {STALE_REVERSAL_VOID_LABEL}
                        </Button>
                      ) : String(transaction.reference_type || '').toLowerCase() !== 'correction_reversal' ? (
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          className="gap-1 border-red-500/40 text-red-300"
                          disabled={actionLocked}
                          onClick={() => run('Voiding...', () => handleVoidJournal())}
                        >
                          <Trash2 size={14} />
                          {transaction.payment_id ||
                          (Array.isArray(transaction.payment) ? transaction.payment[0]?.id : transaction.payment?.id)
                            ? 'Cancel Payment'
                            : MANUAL_JE_CANCEL_LABEL}
                        </Button>
                      ) : null}
                    </>
                  )}
                  {transaction.id && !transaction.is_void && !editingAccounts && (() => {
                    const rt = String(transaction.reference_type || '').toLowerCase();
                    const allowEdit = !rt.startsWith('sale') && !rt.startsWith('purchase') && rt !== 'shipment' && !rt.startsWith('opening_balance') && rt !== 'commission_batch' && rt !== 'stock_adjustment';
                    if (!allowEdit) return null;
                    return (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="gap-1 border-blue-500/40 text-blue-300"
                        disabled={actionLocked}
                        onClick={() => void handleLoadAccountsForEdit()}
                      >
                        <ArrowLeftRight size={14} />
                        Edit Accounts
                      </Button>
                    );
                  })()}
                    </>
                  )}
                  {editingAccounts && (
                    <>
                      <Button
                        size="sm"
                        className="gap-1 bg-blue-600"
                        onClick={() => run('Saving changes...', () => handleSaveAccountEdits())}
                        disabled={
                          actionLocked ||
                          (Object.keys(editLineChanges).length === 0 && Object.keys(editAmountChanges).length === 0)
                        }
                      >
                        Save Changes
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="gap-1"
                        disabled={actionLocked}
                        onClick={() => { setEditingAccounts(false); setEditLineChanges({}); }}
                      >
                        Cancel Edit
                      </Button>
                    </>
                  )}
                  </>)}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4 text-sm">
                <div>
                  <span className="text-muted-foreground">Reference Number:</span>
                  <p className="text-foreground font-medium flex items-center gap-2 flex-wrap">
                    <span>{voucherDisplayRef}</span>
                    {transactionAttachmentUrls.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => void openFirstTransactionAttachment()}
                        className="inline-flex items-center p-0.5 hover:bg-amber-500/10 rounded transition-colors"
                        title="View attachment"
                      >
                        <Paperclip size={14} className="text-amber-400" />
                      </button>
                    ) : null}
                  </p>
                  {rentalPaymentVoucherRef && transaction?.entry_no && (
                    <p className="text-xs text-muted-foreground mt-0.5">Journal: {transaction.entry_no}</p>
                  )}
                </div>
                <div>
                  <span className="text-muted-foreground">Transaction date:</span>
                  <p className="text-foreground">
                    {transaction.entry_date ? format(new Date(transaction.entry_date), 'dd MMM yyyy') : '—'}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">Posted at:</span>
                  <p className="text-foreground text-xs">
                    {transaction.created_at ? format(new Date(transaction.created_at), 'dd MMM yyyy HH:mm') : '—'}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">Last updated:</span>
                  <p className="text-foreground text-xs">
                    {(transaction as { updated_at?: string }).updated_at
                      ? format(new Date((transaction as { updated_at?: string }).updated_at!), 'dd MMM yyyy HH:mm')
                      : '—'}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">Source link:</span>
                  <p className="text-foreground font-mono text-xs break-all">
                    {transaction.reference_type || '—'}
                    {transaction.reference_id ? ` · ${String(transaction.reference_id).slice(0, 8)}…` : ''}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">Transaction kind:</span>
                  <p className="text-foreground text-xs uppercase tracking-wide">
                    {inferTransactionKind(transactionForUnifiedPolicy || transaction, payment).replace(/_/g, ' ')}
                  </p>
                </div>
                <div>
                  <span className="text-muted-foreground">Module:</span>
                  <Badge className="bg-blue-500/20 text-blue-400 border-blue-500/30 ml-2">
                    {transaction.reference_type === 'sale' || transaction.reference_type === 'sale_adjustment'
                      ? 'Sales'
                      : transaction.reference_type === 'purchase' || transaction.reference_type === 'purchase_adjustment'
                        ? 'Purchases'
                        : transaction.reference_type === 'expense' || transaction.reference_type === 'extra_expense'
                          ? 'Expense'
                          : transaction.reference_type === 'payment' || transaction.reference_type === 'payment_adjustment'
                            ? 'Payment'
                            : transaction.reference_type === 'manual_receipt'
                              ? 'Customer receipt'
                              : transaction.reference_type === 'manual_payment' || transaction.reference_type === 'on_account'
                                ? 'Supplier payment'
                                : transaction.reference_type === 'rental'
                                  ? 'Rental'
                                  : transaction.reference_type === 'journal'
                                    ? 'Manual journal'
                                    : 'Accounting'}
                  </Badge>
                </div>
                <div>
                  <span className="text-muted-foreground">Created By:</span>
                  <p className="text-foreground">{transaction.created_by ? 'User' : 'System'}</p>
                </div>
                {(transaction as any).branch && (
                  <div>
                    <span className="text-muted-foreground">Branch:</span>
                    <p className="text-foreground">
                      {(transaction as any).branch.code 
                        ? `${(transaction as any).branch.code} | ${(transaction as any).branch.name}`
                        : (transaction as any).branch.name}
                    </p>
                  </div>
                )}
                <div className="col-span-2">
                  <span className="text-muted-foreground">Description:</span>
                  <p className="text-foreground">
                    {journalDescriptionForDisplay(transaction.description, 'No description')}
                  </p>
                </div>
              </div>
            </div>

            {/* SECTION B: LINKED RECORDS */}
            {(sale || payment) && (
              <div className="bg-muted/50 rounded-lg p-4 border border-border">
                <h3 className="text-sm font-semibold text-muted-foreground mb-3">Linked Records</h3>
                <div className="grid grid-cols-2 gap-4 text-sm">
                  {sale && (
                    <>
                      <div>
                        <span className="text-muted-foreground">Invoice Number:</span>
                        <p className="text-foreground font-medium">{sale.invoice_no}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Customer:</span>
                        <p className="text-foreground">{sale.customer_name}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Total Amount:</span>
                        <p className="text-foreground">Rs {parseFloat(sale.total || 0).toLocaleString()}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Paid Amount:</span>
                        <p className="text-[var(--erp-money-positive)]">Rs {parseFloat(sale.paid_amount || 0).toLocaleString()}</p>
                      </div>
                    </>
                  )}
                  {payment && (
                    <>
                      <div>
                        <span className="text-muted-foreground">Payment Reference:</span>
                        <p className="text-foreground font-medium">{payment.reference_number}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Payment Method:</span>
                        <Badge className="bg-green-500/20 text-[var(--erp-money-positive)] border-green-500/30 ml-2 capitalize">
                          {payment.payment_method}
                        </Badge>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Payment Amount:</span>
                        <p className="text-foreground">Rs {parseFloat(payment.amount || 0).toLocaleString()}</p>
                      </div>
                      <div>
                        <span className="text-muted-foreground">Payment Date:</span>
                        <p className="text-foreground">
                          {format(new Date(payment.payment_date), 'dd MMM yyyy')}
                        </p>
                      </div>
                      {paymentNotesDisplay && (
                        <div className="col-span-2">
                          <span className="text-muted-foreground">Payment Notes / Trace:</span>
                          <p className="text-foreground break-words mt-1">{paymentNotesDisplay}</p>
                        </div>
                      )}
                      {/* CRITICAL FIX: Show attachment icon if payment has attachments */}
                      {payment.attachments && (
                        <div className="col-span-2">
                          <span className="text-muted-foreground">Attachments:</span>
                          <div className="flex flex-wrap gap-2 mt-2">
                            {Array.isArray(payment.attachments) ? (
                              payment.attachments.map((att: any, idx: number) => {
                                const url = att.url || att.fileUrl || att;
                                const name = att.name || att.fileName || `Attachment ${idx + 1}`;
                                const isImage = /\.(jpg|jpeg|png|gif|webp)$/i.test(url);
                                return (
                                  <button
                                    key={idx}
                                    onClick={async () => {
                                      const openUrl = await getAttachmentOpenUrl(url);
                                      setSelectedAttachment(openUrl);
                                    }}
                                    className="flex items-center gap-2 px-3 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 rounded-lg text-blue-400 transition-colors"
                                  >
                                    {isImage ? <ImageIcon size={16} /> : <File size={16} />}
                                    <span className="text-sm">{name}</span>
                                    <Paperclip size={14} />
                                  </button>
                                );
                              })
                            ) : typeof payment.attachments === 'string' ? (
                              <button
                                onClick={async () => {
                                  const openUrl = await getAttachmentOpenUrl(payment.attachments);
                                  setSelectedAttachment(openUrl);
                                }}
                                className="flex items-center gap-2 px-3 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 rounded-lg text-blue-400 transition-colors"
                              >
                                <Paperclip size={16} />
                                <span className="text-sm">View Attachment</span>
                              </button>
                            ) : null}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            {glDriftSummary && !glDriftSummary.netAligned && (
              <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-amber-100">
                <p className="font-medium text-amber-200">Payment amount differs from posted journal</p>
                <p className="mt-1 text-xs text-amber-100/90">
                  Roznamcha receipt is Rs {glDriftSummary.paymentAmount.toLocaleString()}, but the primary journal entry
                  shows Rs {glDriftSummary.primaryJeAmount.toLocaleString()}
                  {glDriftSummary.netEffectiveAmount != null && glDriftSummary.adjustmentJeCount > 0
                    ? ` (net after ${glDriftSummary.adjustmentJeCount} adjustment(s): Rs ${glDriftSummary.netEffectiveAmount.toLocaleString()})`
                    : ''}
                  . This usually means a receipt edit updated the payment row without posting a GL adjustment.
                </p>
                {glDriftSummary.adjustmentJeCount === 0 && Math.abs(glDriftSummary.driftVsPrimary) > 0.01 && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="mt-3 border-amber-500/40 text-amber-100 hover:bg-amber-500/20"
                    disabled={glDriftRepairBusy}
                    onClick={() => void handleRepairManualReceiptGlDrift()}
                  >
                    {glDriftRepairBusy ? 'Posting adjustment…' : 'Repair GL to match receipt'}
                  </Button>
                )}
              </div>
            )}

            {manualReceiptSummary && (
              <div className="bg-slate-800/50 rounded-lg p-4 border border-slate-600/40">
                <h3 className="text-sm font-semibold text-slate-200 mb-2">Receipt allocation (FIFO)</h3>
                <p className="text-xs text-slate-500 mb-3">
                  One payment record; amounts below are invoice apply lines only (not separate bank deposits).
                </p>
                <div className="grid grid-cols-2 gap-3 text-sm mb-3">
                  <div>
                    <span className="text-slate-400">Receipt total</span>
                    <p className="text-foreground font-medium tabular-nums">Rs {manualReceiptSummary.receiptTotal.toLocaleString()}</p>
                  </div>
                  <div>
                    <span className="text-slate-400">Allocated to invoices</span>
                    <p className="text-emerald-400 font-medium tabular-nums">Rs {manualReceiptSummary.allocatedTotal.toLocaleString()}</p>
                  </div>
                  <div className="col-span-2">
                    <span className="text-slate-400">Unapplied customer credit</span>
                    <p className="text-amber-300 font-medium tabular-nums">Rs {manualReceiptSummary.unapplied.toLocaleString()}</p>
                  </div>
                </div>
                {manualReceiptSummary.lines.length > 0 ? (
                  <ul className="space-y-1.5 text-xs border-t border-slate-700 pt-3">
                    {manualReceiptSummary.lines.map((l) => (
                      <li key={`${l.saleId}-${l.allocationOrder}`} className="flex justify-between gap-2 text-slate-300">
                        <span>
                          #{l.allocationOrder} — {l.invoiceNo || l.saleId.slice(0, 8)}
                          <Badge className="ml-2 bg-blue-500/15 text-blue-300 border-blue-500/30 text-[10px]">manual receipt</Badge>
                        </span>
                        <span className="tabular-nums text-foreground">Rs {l.amount.toLocaleString()}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-slate-500">No invoice allocations — full amount is unapplied credit (no open invoices or zero due).</p>
                )}
              </div>
            )}

            {/* SECTION C: JOURNAL ENTRIES (MOST IMPORTANT) */}
            <div className="bg-muted/50 rounded-lg p-4 border border-border">
              <h3 className="text-sm font-semibold text-muted-foreground mb-3">Journal Entries (Double Entry)</h3>
              {journalTotals.imbalanced && (
                <div className="mb-3 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-200">
                  <p className="font-medium text-red-300">Out of balance</p>
                  <p className="mt-1 text-xs text-red-200/90">
                    Debit Rs {journalTotals.debit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                    ≠ Credit Rs {journalTotals.credit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}{' '}
                    (difference Rs {Math.abs(journalTotals.diff).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})
                  </p>
                  {(() => {
                    const rt = String(transaction?.reference_type || '').toLowerCase();
                    const canRebuildSale = rt === 'sale' && transaction?.reference_id && !transaction?.payment_id;
                    const canRebuildReversal =
                      rt === 'sale_reversal' && transaction?.reference_id && !transaction?.payment_id;
                    if (!canRebuildSale && !canRebuildReversal) return null;
                    return (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="mt-2 border-red-500/40 text-red-200 hover:bg-red-500/20"
                        onClick={async () => {
                          try {
                            const saleId = String(transaction.reference_id);
                            if (canRebuildReversal) {
                              const { rebuildSaleReversalAccounting } = await import(
                                '@/app/services/documentPostingEngine'
                              );
                              const newJeId = await rebuildSaleReversalAccounting(saleId);
                              if (newJeId) {
                                toast.success('Sale cancellation reversal rebuilt from cancelled sale.');
                                await loadTransaction();
                                commitJournalEdit({ journalEntryId: String(newJeId) });
                                accounting.refreshEntries?.();
                              } else {
                                toast.error('Rebuild failed — check sale is cancelled.');
                              }
                            } else {
                              const { rebuildSaleDocumentAccounting } = await import(
                                '@/app/services/documentPostingEngine'
                              );
                              const newJeId = await rebuildSaleDocumentAccounting(saleId);
                              if (newJeId) {
                                toast.success('Sale document journal rebuilt from current invoice.');
                                await loadTransaction();
                                commitJournalEdit({ journalEntryId: String(newJeId) });
                                accounting.refreshEntries?.();
                              } else {
                                toast.error('Rebuild failed — check sale is final with a positive total.');
                              }
                            }
                          } catch (e: unknown) {
                            toast.error(e instanceof Error ? e.message : 'Rebuild failed');
                          }
                        }}
                      >
                        {canRebuildReversal ? 'Rebuild sale reversal' : 'Rebuild from sale'}
                      </Button>
                    );
                  })()}
                </div>
              )}
              {journalLines.length > 0 ? (
                <p className="text-xs text-muted-foreground mb-2">
                  Posted lines for this journal entry (journal_entry_lines). Same basis as GL.
                </p>
              ) : (
                <p className="text-xs text-amber-400/90 mb-2">
                  No posted lines returned for this journal entry — check RLS or line data. (Merged payment &quot;effective&quot;
                  lines are shown below only as secondary context, not as posted double-entry.)
                </p>
              )}
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-card">
                    <tr className="text-xs font-semibold text-muted-foreground uppercase">
                      <th className="px-4 py-2 text-left">Account Name</th>
                      <th className="px-4 py-2 text-right">Debit</th>
                      <th className="px-4 py-2 text-right">Credit</th>
                    </tr>
                  </thead>
                  <tbody>
                    {journalLines.length === 0 && (
                      <tr>
                        <td colSpan={3} className="px-4 py-4 text-center text-muted-foreground text-sm">
                          No posted lines in this grid.
                        </td>
                      </tr>
                    )}
                    {journalLines.map((line: any, idx: number) => {
                      const account = line.account || {};
                      const typeLower = String(account.type || '').toLowerCase();
                      const nameLower = String(account.name || '').toLowerCase();
                      const codeStr = String(account.code || '').trim();
                      const isApPartyLine =
                        (!!paymentContactName &&
                          ((typeLower.includes('liability') && nameLower.includes('payable')) || codeStr === '2000')) ||
                        nameLower.includes('accounts payable');
                      const partySuffix = isApPartyLine && paymentContactName ? ` — ${paymentContactName}` : '';
                      return (
                        <tr key={`jel-${line.id ?? line.account_id ?? 'row'}-${idx}`} className="border-b border-border">
                          <td className="px-4 py-3 text-sm text-foreground">
                            {editingAccounts && line.id ? (
                              <div className="relative">
                                <input
                                  type="text"
                                  placeholder="Search account..."
                                  className="w-full bg-muted border border-gray-600 rounded px-2 py-1 text-sm text-foreground mb-1"
                                  value={accountSearch[line.id] ?? (editLineChanges[line.id] ? accountsList.find(a => a.id === editLineChanges[line.id])?.name || '' : `${account.name || ''} (${account.code || ''})`)}
                                  onChange={(e) => {
                                    setAccountSearch(prev => ({ ...prev, [line.id]: e.target.value }));
                                  }}
                                  onFocus={() => setAccountSearch(prev => ({ ...prev, [line.id]: '' }))}
                                />
                                {accountSearch[line.id] !== undefined && (
                                  <div className="absolute z-50 w-full max-h-48 overflow-y-auto bg-muted border border-gray-600 rounded shadow-lg">
                                    {accountsList
                                      .filter(a => {
                                        const q = (accountSearch[line.id] || '').toLowerCase();
                                        if (!q) return true;
                                        return a.name.toLowerCase().includes(q) || a.code.toLowerCase().includes(q);
                                      })
                                      .slice(0, 20)
                                      .map(a => (
                                        <button
                                          key={a.id}
                                          type="button"
                                          className={cn(
                                            'w-full text-left px-2 py-1.5 text-xs hover:bg-muted transition-colors',
                                            (editLineChanges[line.id] || line.account_id || account.id) === a.id ? 'bg-blue-900/40 text-blue-300' : 'text-muted-foreground'
                                          )}
                                          onClick={() => {
                                            setEditLineChanges(prev => ({ ...prev, [line.id]: a.id }));
                                            setAccountSearch(prev => { const n = { ...prev }; delete n[line.id]; return n; });
                                          }}
                                        >
                                          <span className="font-mono text-muted-foreground mr-1">{a.code}</span>
                                          {a.name}
                                        </button>
                                      ))}
                                  </div>
                                )}
                                {editLineChanges[line.id] && accountSearch[line.id] === undefined && (
                                  <div className="text-[10px] text-blue-400">Changed → {accountsList.find(a => a.id === editLineChanges[line.id])?.code} {accountsList.find(a => a.id === editLineChanges[line.id])?.name}</div>
                                )}
                              </div>
                            ) : (
                              <div>
                                <p className="font-medium">
                                  {account.name || 'Unknown Account'}
                                  {account.code ? ` (${account.code})` : ''}
                                  {partySuffix}
                                </p>
                              </div>
                            )}
                          </td>
                          <td className={cn("px-4 py-3 text-sm text-right tabular-nums", line.debit > 0 ? "text-[var(--erp-money-positive)] font-medium" : "text-muted-foreground")}>
                            {editingAccounts && line.id ? (
                              <input
                                type="number"
                                className="w-24 bg-muted border border-gray-600 rounded px-2 py-1 text-sm text-right text-[var(--erp-money-positive)]"
                                value={editAmountChanges[line.id]?.debit ?? line.debit ?? 0}
                                onChange={(e) => {
                                  const val = Number(e.target.value) || 0;
                                  setEditAmountChanges(prev => ({
                                    ...prev,
                                    [line.id]: { debit: val, credit: prev[line.id]?.credit ?? line.credit ?? 0 }
                                  }));
                                }}
                              />
                            ) : (
                              line.debit > 0 ? line.debit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'
                            )}
                          </td>
                          <td className={cn("px-4 py-3 text-sm text-right tabular-nums", line.credit > 0 ? "text-red-400 font-medium" : "text-muted-foreground")}>
                            {editingAccounts && line.id ? (
                              <input
                                type="number"
                                className="w-24 bg-muted border border-gray-600 rounded px-2 py-1 text-sm text-right text-red-400"
                                value={editAmountChanges[line.id]?.credit ?? line.credit ?? 0}
                                onChange={(e) => {
                                  const val = Number(e.target.value) || 0;
                                  setEditAmountChanges(prev => ({
                                    ...prev,
                                    [line.id]: { debit: prev[line.id]?.debit ?? line.debit ?? 0, credit: val }
                                  }));
                                }}
                              />
                            ) : (
                              line.credit > 0 ? line.credit.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '-'
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot className="bg-card">
                    <tr className="font-semibold text-foreground">
                      <td className="px-4 py-2 text-right">Total:</td>
                      <td className="px-4 py-2 text-right text-[var(--erp-money-positive)]">
                        {journalLines.reduce((sum: number, line: any) => sum + (line.debit || 0), 0).toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                      <td className="px-4 py-2 text-right text-red-400">
                        {journalLines.reduce((sum: number, line: any) => sum + (line.credit || 0), 0).toLocaleString('en-US', {
                          minimumFractionDigits: 2,
                          maximumFractionDigits: 2,
                        })}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
              {effectiveLines.length > 0 && (transaction.payment_id || payment?.id) && (
                <div className="mt-4 rounded-lg border border-border/80 bg-card/40 p-3">
                  <p className="text-xs font-medium text-muted-foreground mb-2">
                    Auxiliary: effective payment accounts (merged JEs — not primary posted truth)
                  </p>
                  <p className="text-xs text-muted-foreground mb-2">
                    Use only to explain cash/bank account changes across payment_adjustment entries. The double-entry table
                    above is authoritative.
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-muted-foreground text-xs uppercase">
                          <th className="text-left py-1">Account</th>
                          <th className="text-right py-1">Debit</th>
                          <th className="text-right py-1">Credit</th>
                        </tr>
                      </thead>
                      <tbody>
                        {effectiveLines.map((line: any, idx: number) => {
                          const account = line.account || {};
                          return (
                            <tr key={`eff-${line.account_id ?? line.id ?? 'row'}-${idx}`} className="border-b border-border/80">
                              <td className="py-1.5 text-gray-200">
                                {(account.name || '—') + (account.code ? ` (${account.code})` : '')}
                              </td>
                              <td className="py-1.5 text-right tabular-nums text-muted-foreground">
                                {line.debit > 0 ? Number(line.debit).toLocaleString() : '—'}
                              </td>
                              <td className="py-1.5 text-right tabular-nums text-muted-foreground">
                                {line.credit > 0 ? Number(line.credit).toLocaleString() : '—'}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              <p className="text-xs text-muted-foreground mt-3">Double-entry: total debit must equal total credit.</p>
            </div>

            <div ref={activitySectionRef} className="bg-muted/50 rounded-lg p-4 border border-border">
              <h3 className="text-sm font-semibold text-muted-foreground mb-3">Activity</h3>
              {loadingActivityLogs ? (
                <p className="text-sm text-muted-foreground">Loading activity…</p>
              ) : activityLogs.length > 0 ? (
                <div className="space-y-3 max-h-48 overflow-y-auto">
                  {activityLogs.map((log, index) => (
                    <div key={log.id || index} className="flex gap-3 text-sm">
                      <Clock className="w-4 h-4 text-muted-foreground shrink-0 mt-0.5" />
                      <div>
                        <p className="text-foreground">
                          {log.description || activityLogService.formatActivityLog(log)}
                        </p>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {log.created_at ? format(new Date(log.created_at), 'dd MMM yyyy, h:mm a') : ''}
                          {log.performed_by_name ? ` · ${log.performed_by_name}` : ''}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No activity recorded for this entry yet.</p>
              )}
            </div>

            {/* SECTION D: EXTRA CONTEXT (if applicable) */}
            {transaction.description?.toLowerCase().includes('discount') && (
              <div className="bg-yellow-500/10 rounded-lg p-4 border border-yellow-500/30">
                <h3 className="text-sm font-semibold text-yellow-400 mb-2">Sales Discount Applied</h3>
                <p className="text-sm text-muted-foreground">
                  This transaction includes a sales discount. The discount amount reduces Accounts Receivable.
                </p>
              </div>
            )}

            {(() => {
              const desc = (transaction.description || '').toLowerCase();
              const rt = String(transaction.reference_type || '').toLowerCase();
              const isRentalDevaluation =
                desc.includes('rental devaluation') ||
                desc.includes('rental expense') ||
                (rt === 'rental' && (desc.includes('devaluation') || desc.includes('(wear)')));
              if (isRentalDevaluation) {
                return (
                  <div className="bg-orange-500/10 rounded-lg p-4 border border-orange-500/30">
                    <h3 className="text-sm font-semibold text-orange-400 mb-2">Rental dress devaluation</h3>
                    <p className="text-sm text-muted-foreground">
                      This posting reflects wear / devaluation on rented inventory. For named customers it reduces rental
                      income and the customer&apos;s receivable (party AR), not operating cash.
                    </p>
                  </div>
                );
              }
              if (desc.includes('expense') && !desc.includes('commission')) {
                return (
                  <div className="bg-orange-500/10 rounded-lg p-4 border border-orange-500/30">
                    <h3 className="text-sm font-semibold text-orange-400 mb-2">Extra Expense Recorded</h3>
                    <p className="text-sm text-muted-foreground">
                      This transaction records an extra expense (e.g., stitching, packing) linked to the sale.
                    </p>
                  </div>
                );
              }
              return null;
            })()}

            {transaction.description?.toLowerCase().includes('commission') && (
              <div className="bg-purple-500/10 rounded-lg p-4 border border-purple-500/30">
                <h3 className="text-sm font-semibold text-purple-400 mb-2">Commission Expense</h3>
                <p className="text-sm text-muted-foreground">
                  This transaction records commission expense for the salesperson.
                </p>
              </div>
            )}
          </div>
        ) : null}

        {/* Attachment Viewer Modal */}
        {selectedAttachment && (
          <div 
            className="fixed inset-0 z-[200] bg-black/90 flex items-center justify-center p-4"
            onClick={() => setSelectedAttachment(null)}
          >
            <div className="relative max-w-6xl max-h-[90vh] w-full h-full flex items-center justify-center">
              <button
                onClick={() => setSelectedAttachment(null)}
                className="absolute top-4 right-4 text-foreground hover:text-muted-foreground z-10 bg-card rounded-full p-2"
              >
                <X size={24} />
              </button>
              {/\.(jpg|jpeg|png|gif|webp)$/i.test(selectedAttachment) ? (
                <img 
                  src={selectedAttachment} 
                  alt="Attachment" 
                  className="max-w-full max-h-full object-contain"
                  onClick={(e) => e.stopPropagation()}
                />
              ) : (
                <iframe
                  src={selectedAttachment}
                  className="w-full h-full border-0"
                  onClick={(e) => e.stopPropagation()}
                />
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>

    {manualReceiptEditorOpen &&
      payment?.id &&
      String(transaction?.reference_type || '').toLowerCase() === 'manual_receipt' &&
      transaction?.reference_id && (
        <UnifiedPaymentDialog
          isOpen={manualReceiptEditorOpen}
          onClose={() => setManualReceiptEditorOpen(false)}
          context="customer"
          entityName={paymentContactName || 'Customer'}
          entityId={String(
            (payment as { contact_id?: string | null })?.contact_id ||
              transaction.reference_id ||
              '',
          )}
          outstandingAmount={0}
          linkedJournalEntryNo={
            String(transaction?.entry_no || transaction?.reference_number || '').trim() || undefined
          }
          editMode
          paymentToEdit={{
            id: String(payment.id),
            amount: Number((payment as any).amount) || 0,
            method: rowMethodToPaymentMethod((payment as any).payment_method),
            accountId: (payment as any).payment_account_id ?? undefined,
            date: String((payment as any).payment_date || '').slice(0, 10),
            createdAt: (payment as any).created_at ?? (payment as any).createdAt,
            referenceNumber: (payment as any).reference_number,
            notes: (payment as any).notes ?? undefined,
            attachments: (payment as any).attachments,
          }}
          onSuccess={() => {
            setManualReceiptEditorOpen(false);
            void loadTransaction();
            commitJournalEdit({ customerId: String(transaction.reference_id) });
          }}
        />
      )}

    {supplierManualEditorOpen &&
      payment?.id &&
      ['manual_payment', 'on_account'].includes(String(transaction?.reference_type || '').toLowerCase()) &&
      transaction?.reference_id && (
        <UnifiedPaymentDialog
          isOpen={supplierManualEditorOpen}
          onClose={() => setSupplierManualEditorOpen(false)}
          context="supplier"
          entityName="Supplier"
          entityId={String(transaction.reference_id)}
          outstandingAmount={0}
          linkedJournalEntryNo={
            String(transaction?.entry_no || transaction?.reference_number || '').trim() || undefined
          }
          editMode
          paymentToEdit={{
            id: resolvePaymentIdForMutation({
              id: String((payment as any).id),
              parentPaymentId: (payment as any).parentPaymentId,
            }),
            amount: Number((payment as any).amount) || 0,
            method: rowMethodToPaymentMethod((payment as any).payment_method),
            accountId: (payment as any).payment_account_id ?? undefined,
            date: String((payment as any).payment_date || '').slice(0, 10),
            createdAt: (payment as any).created_at ?? (payment as any).createdAt,
            referenceNumber: (payment as any).reference_number,
            notes: (payment as any).notes ?? undefined,
            attachments: (payment as any).attachments,
          }}
          onSuccess={() => {
            setSupplierManualEditorOpen(false);
            void loadTransaction();
            commitJournalEdit({ supplierId: String(transaction.reference_id) });
          }}
        />
      )}

    {rentalPaymentEditorOpen && rentalForPaymentDialog && payment?.id && (
      <UnifiedPaymentDialog
        isOpen={rentalPaymentEditorOpen}
        onClose={() => {
          setRentalPaymentEditorOpen(false);
          setRentalForPaymentDialog(null);
        }}
        context="rental"
        entityName={rentalForPaymentDialog.customerName}
        entityId={rentalForPaymentDialog.customerId || rentalForPaymentDialog.id}
        outstandingAmount={rentalForPaymentDialog.dueAmount}
        totalAmount={rentalForPaymentDialog.totalAmount}
        paidAmount={rentalForPaymentDialog.paidAmount}
        referenceNo={rentalForPaymentDialog.rentalNo}
        referenceId={rentalForPaymentDialog.id}
        rentalPaymentKind="remaining"
        linkedJournalEntryNo={
          String(transaction?.entry_no || transaction?.reference_number || '').trim() || undefined
        }
        editMode
        paymentToEdit={{
          id: resolvePaymentIdForMutation({
            id: String((payment as any).id),
            parentPaymentId: (payment as any).parentPaymentId,
          }),
          amount: Number((payment as any).amount) || 0,
          method: rowMethodToPaymentMethod((payment as any).payment_method),
          accountId: (payment as any).payment_account_id ?? undefined,
          date: String((payment as any).payment_date || '').slice(0, 10),
          createdAt: (payment as any).created_at ?? (payment as any).createdAt,
          referenceNumber: (payment as any).reference_number,
          notes: (payment as any).notes ?? undefined,
          attachments: (payment as any).attachments,
        }}
        onSuccess={() => {
          setRentalPaymentEditorOpen(false);
          setRentalForPaymentDialog(null);
          void loadTransaction();
          commitJournalEdit();
          if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('rentalPaymentsChanged'));
        }}
      />
    )}

    <Sheet open={paymentTraceOpen} onOpenChange={setPaymentTraceOpen} modal>
      <SheetContent
        side="right"
        overlayClassName="z-[115]"
        className="z-[120] w-full sm:max-w-lg overflow-y-auto bg-input-background border-border text-gray-200"
      >
        <SheetHeader>
          <SheetTitle className="text-foreground">Payment / GL trace</SheetTitle>
          <p className="text-xs text-muted-foreground font-normal">
            Read-only chain from Truth Lab services — mutations, journal entries, allocations. Use AR/AP Truth Lab for deep
            analysis.
          </p>
        </SheetHeader>
        <div className="mt-4 space-y-3 text-sm">
          {paymentTraceLoading ? (
            <p className="text-muted-foreground">Loading trace…</p>
          ) : paymentTrace?.errors?.length ? (
            <p className="text-amber-300 text-xs">{paymentTrace.errors.join(' · ')}</p>
          ) : null}
          {paymentTrace?.payment && (
            <div className="rounded-lg border border-border bg-muted/60 p-3 space-y-1 text-xs">
              <p>
                <span className="text-muted-foreground">Payment id:</span>{' '}
                <span className="font-mono text-gray-200">{String((paymentTrace.payment as { id?: string }).id || '')}</span>
              </p>
              <p>
                <span className="text-muted-foreground">Reference:</span>{' '}
                <span className="text-gray-200">
                  {String((paymentTrace.payment as { reference_number?: string }).reference_number || '—')}
                </span>
              </p>
              <p>
                <span className="text-muted-foreground">payment_account_id:</span>{' '}
                <span className="font-mono text-gray-200">
                  {String((paymentTrace.payment as { payment_account_id?: string }).payment_account_id || '—')}
                </span>
              </p>
            </div>
          )}
          {postingVsActual && (
            <div className="rounded-lg border border-border bg-card/40 p-3">
              <p className="text-[11px] font-semibold text-muted-foreground uppercase mb-1">Expected vs actual (heuristic)</p>
              <p className="text-xs text-muted-foreground leading-relaxed">{postingVsActual.narrative}</p>
            </div>
          )}
          <div className="text-xs text-muted-foreground space-y-1">
            <p>
              Linked journal entries: <span className="text-muted-foreground">{paymentTrace?.journalEntries?.length ?? 0}</span>
            </p>
            <p>
              Journal lines: <span className="text-muted-foreground">{paymentTrace?.journalLines?.length ?? 0}</span>
            </p>
            <p>
              transaction_mutations: <span className="text-muted-foreground">{paymentTrace?.transactionMutations?.length ?? 0}</span>
            </p>
            <p>
              payment_allocations: <span className="text-muted-foreground">{paymentTrace?.allocations?.length ?? 0}</span>
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="w-full border-border"
            onClick={() => {
              setPaymentTraceOpen(false);
              if (typeof window !== 'undefined') {
                window.history.pushState({}, '', '/test/ar-ap-truth-lab');
                window.dispatchEvent(new PopStateEvent('popstate'));
              }
            }}
          >
            Open AR/AP Truth Lab
          </Button>
        </div>
      </SheetContent>
    </Sheet>

    {genericPaymentEditor && (
      <UnifiedPaymentDialog
        isOpen
        onClose={() => setGenericPaymentEditor(null)}
        context={genericPaymentEditor.context}
        entityName={genericPaymentEditor.entityName}
        entityId={genericPaymentEditor.entityId}
        outstandingAmount={genericPaymentEditor.outstandingAmount}
        totalAmount={genericPaymentEditor.totalAmount}
        paidAmount={genericPaymentEditor.paidAmount}
        referenceNo={genericPaymentEditor.referenceNo}
        referenceId={genericPaymentEditor.referenceId}
        rentalPaymentKind={genericPaymentEditor.rentalPaymentKind}
        linkedJournalEntryNo={genericPaymentEditor.linkedJournalEntryNo}
        editMode
        paymentToEdit={genericPaymentEditor.paymentToEdit}
        onSuccess={() => {
          setGenericPaymentEditor(null);
          void loadTransaction();
          commitJournalEdit({
            customerId: genericPaymentEditor.context === 'customer' ? genericPaymentEditor.entityId : undefined,
            supplierId: genericPaymentEditor.context === 'supplier' ? genericPaymentEditor.entityId : undefined,
          });
          if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('rentalPaymentsChanged'));
        }}
      />
    )}
    {pendingConfirm ? (
      <TransactionConfirmDialog
        open
        title={pendingConfirm.title}
        description={pendingConfirm.description}
        confirmLabel={pendingConfirm.confirmLabel}
        cancelLabel="No"
        requireTypedPhrase={pendingConfirm.requireTypedPhrase}
        typedPhraseHint={
          pendingConfirm.requireTypedPhrase
            ? `Type ${pendingConfirm.requireTypedPhrase} exactly to enable hard delete`
            : undefined
        }
        onConfirm={() => {
          const action = pendingConfirm.action;
          setPendingConfirm(null);
          void run('Confirming...', () => runPendingConfirmAction(action));
        }}
        onCancel={() => setPendingConfirm(null)}
      />
    ) : null}
    </>
  );
};
