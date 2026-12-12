/**
 * Add Entry V2 – Rebuild of Add Entry. Theme-matched, typed, accounting-safe.
 * Entry types: General Entry, Customer Receipt, Supplier Payment, Worker Payment, Expense Payment, Courier Payment.
 */

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  FileText,
  ArrowLeft,
  Truck,
  UserCog,
  Receipt,
  Wallet,
  CreditCard,
  X,
  Check,
  Loader2,
  Info,
  Building2,
  AlertCircle,
  ChevronDown,
  Calendar,
  Upload,
  Trash2,
  ChevronsUpDown,
  ScanText,
} from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Badge } from '@/app/components/ui/badge';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@/app/components/ui/popover';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/app/components/ui/command';
import { cn } from '@/app/components/ui/utils';
import { DateTimePicker } from '@/app/components/ui/DateTimePicker';
import { formatLocalDateTimeYYYYMMDDHHmm } from '@/app/utils/localDate';
import { Textarea } from '@/app/components/ui/textarea';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useAccounting } from '@/app/context/AccountingContext';
import { useExpenses } from '@/app/context/ExpenseContext';
import { useSettings } from '@/app/context/SettingsContext';
import { useFormatCurrency } from '@/app/hooks/useFormatCurrency';
import {
  resolveDefaultPaymentAccountId,
  branchPaymentDefaultsFromSettings,
} from '@/app/utils/resolveDefaultPaymentAccount';
import { accountService } from '@/app/services/accountService';
import { userService } from '@/app/services/userService';
import { contactService } from '@/app/services/contactService';
import { loadPartyFormBalances } from '@/app/services/partyFormBalanceService';
import { warnIfUsingStoredBalanceAsTruth } from '@/app/services/accountingCanonicalGuard';
import { dispatchContactBalancesRefresh } from '@/app/lib/contactBalancesRefresh';
import { expenseCategoryService, type ExpenseCategoryTreeItem } from '@/app/services/expenseCategoryService';
import {
  findPathToCategory,
  isExpenseSalaryCategory,
  resolveExpenseCategoryIdFromLevels,
} from '@/app/lib/expenseCategoryTreeUtils';
import { courierService } from '@/app/services/courierService';
import { shipmentAccountingService } from '@/app/services/shipmentAccountingService';
import { studioService } from '@/app/services/studioService';
import {
  createPureJournalEntry,
  updatePureJournalEntry,
  createCustomerReceiptEntry,
  createSupplierPaymentEntry,
  createWorkerPaymentEntry,
  createExpensePaymentEntry,
  createCourierPaymentEntry,
} from '@/app/services/addEntryV2Service';
import { toast } from 'sonner';
import { mapJournalAccountGuardError } from '@/app/lib/mapJournalAccountGuardError';
import {
  uploadJournalEntryAttachments,
  uploadUnifiedStylePaymentAttachments,
  MAX_FILE_SIZE_BYTES as ATTACHMENT_MAX_BYTES,
} from '@/app/utils/uploadTransactionAttachments';
import { prepareAttachmentFilesForUpload, RAW_IMAGE_PROCESS_CAP_BYTES } from '@/app/utils/imageCompression';
import { formatAccountSelectOptionLabel } from '@/app/lib/accountPostingInOutLabel';
import { AccountPickerFieldLabel } from '@/app/components/accounting/AccountPickerFieldLabel';
import { SearchableAccountSelect } from '@/app/components/accounting/SearchableAccountSelect';
import { accountingService } from '@/app/services/accountingService';
import {
  extractPureJournalFormFromLines,
  journalEntryDateTimeFromRow,
} from '@/app/lib/pureJournalFormFromEntry';
import {
  assertPureJournalAccounts,
  listPartyJeAccountChoices,
  resolvePartyLinkedAccountId,
  type PartyJeAccountChoice,
} from '@/app/lib/journalPartyPosting';
import { loadVerifiedAccountRemaps } from '@/app/services/partyAttributedGlLedgerService';
import { paymentEventTimestampFromPicker } from '@/app/utils/transactionEventDateTime';
import { handleAttachmentPaste } from '@/app/utils/pasteAttachmentFiles';
import { ocrDateTimeLocal } from '@/app/lib/ocr/receiptOcrTypes';
import {
  WebReceiptScanFlow,
  buildDescriptionFromOcrDraft,
  type WebReceiptScanResult,
} from '@/app/components/accounting/WebReceiptScanFlow';

export type AddEntryV2Type =
  | 'pure_journal'
  | 'customer_receipt'
  | 'supplier_payment'
  | 'worker_payment'
  | 'expense_payment'
  | 'internal_transfer'
  | 'courier_payment';

const ENTRY_TYPES: { key: AddEntryV2Type; label: string; description: string; icon: React.ReactNode }[] = [
  { key: 'pure_journal', label: 'General Entry', description: 'Payment from one account to another', icon: <FileText size={20} /> },
  { key: 'customer_receipt', label: 'Customer Receipt', description: 'Record payment received from customer', icon: <Receipt size={20} /> },
  { key: 'supplier_payment', label: 'Supplier Payment', description: 'Record payment made to supplier', icon: <CreditCard size={20} /> },
  { key: 'worker_payment', label: 'Worker Payment', description: 'Record payment made to worker', icon: <UserCog size={20} /> },
  { key: 'expense_payment', label: 'Expense Payment', description: 'Record an operating expense payment', icon: <Wallet size={20} /> },
  { key: 'courier_payment', label: 'Courier Payment', description: 'Record payment made to courier company', icon: <Truck size={20} /> },
];

const today = () => new Date().toISOString().slice(0, 10);

function entryDateFromDateTime(value: string): string {
  const v = String(value || '').trim();
  if (!v) return today();
  return v.includes('T') ? v.split('T')[0] : v.slice(0, 10);
}

export interface AddEntryV2Props {
  onClose: () => void;
  initialEntryType?: AddEntryV2Type;
  /** Pre-select party after contacts load (contact row `id` / UUID). */
  initialCustomerContactId?: string;
  initialSupplierContactId?: string;
  /** Pre-fill amount (e.g. outstanding due). */
  initialAmount?: number;
  /** Journal voucher / transfer deep link: pre-select credit (OUT) account. */
  initialFromAccountId?: string;
  /** Journal voucher / transfer deep link: pre-select debit (IN) account. */
  initialToAccountId?: string;
  /** Called after a successful save; runs async after the dialog closes. */
  onRecorded?: () => void | Promise<void>;
  /** Edit existing General Entry (pure journal) — opens form pre-filled. */
  editJournalEntryId?: string;
}

type AddEntryStep = 'select-type' | 'scan-receipt' | 'entry-form';

export function AddEntryV2({
  onClose,
  initialEntryType,
  initialCustomerContactId,
  initialSupplierContactId,
  initialAmount,
  initialFromAccountId,
  initialToAccountId,
  onRecorded,
  editJournalEntryId,
}: AddEntryV2Props) {
  const isEditMode = Boolean(editJournalEntryId);
  const { companyId, branchId, user } = useSupabase();
  const settings = useSettings();
  const { formatCurrency } = useFormatCurrency();
  const accounting = useAccounting();
  const { createExpense } = useExpenses();
  const [step, setStep] = useState<AddEntryStep>(isEditMode ? 'entry-form' : 'select-type');
  const [entryType, setEntryType] = useState<AddEntryV2Type>('pure_journal');
  useEffect(() => {
    if (editJournalEntryId) {
      setEntryType('pure_journal');
      setStep('entry-form');
      return;
    }
    if (!initialEntryType) return;
    setEntryType(initialEntryType === 'internal_transfer' ? 'pure_journal' : initialEntryType);
    setStep('entry-form');
  }, [initialEntryType, editJournalEntryId]);

  const [accounts, setAccounts] = useState<
    { id: string; name: string; code?: string; linked_contact_id?: string | null; isActive?: boolean }[]
  >([]);
  /** Contacts for General Entry party assist (suppliers + customers; workers/couriers via linked accounts). */
  const [jePartyContacts, setJePartyContacts] = useState<{ id: string; name: string; type: string }[]>([]);
  const [suppliers, setSuppliers] = useState<{ id: string; name: string; dueGl: number; dueOp: number }[]>([]);
  const [customers, setCustomers] = useState<{ id: string; name: string; dueGl: number; dueOp: number }[]>([]);
  const [workers, setWorkers] = useState<{ id: string; name: string; dueGl: number; dueOp: number }[]>([]);
  const [couriers, setCouriers] = useState<
    { id: string; name: string; contact_id?: string | null; account_id?: string | null; dueGl: number; dueOp: number }[]
  >([]);
  /** Journal-derived party balances (AR/AP/worker accounts) — includes manual receipts/payments. */
  const [glBalancesOk, setGlBalancesOk] = useState(false);
  /** Sales/purchases/worker_ledger RPC — open-document view. */
  const [operationalBalancesOk, setOperationalBalancesOk] = useState(false);
  /** courier_summary (shipment payable) loaded for Courier Payment due. */
  const [courierSummaryOk, setCourierSummaryOk] = useState(false);
  const [expenseCategoryTree, setExpenseCategoryTree] = useState<ExpenseCategoryTreeItem[]>([]);
  const [mainExpenseCategoryId, setMainExpenseCategoryId] = useState('');
  const [subExpenseCategoryId, setSubExpenseCategoryId] = useState('');
  const [leafExpenseCategoryId, setLeafExpenseCategoryId] = useState('');
  const [paymentAccountsList, setPaymentAccountsList] = useState<{ id: string; name: string; code?: string | null }[]>([]);
  const [salaryUsers, setSalaryUsers] = useState<{ id: string; full_name: string }[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editLoadError, setEditLoadError] = useState<string | null>(null);
  const initialPropsAppliedRef = useRef(false);
  const editPrefillAppliedRef = useRef(false);

  // Form state – shared where applicable
  const [entryDateTime, setEntryDateTime] = useState(() => formatLocalDateTimeYYYYMMDDHHmm(new Date()));
  const entryDate = entryDateFromDateTime(entryDateTime);
  const [amount, setAmount] = useState<number>(0);
  const [description, setDescription] = useState('');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<'Cash' | 'Bank' | 'Mobile Wallet'>('Cash');
  const [debitAccountId, setDebitAccountId] = useState('');
  const [creditAccountId, setCreditAccountId] = useState('');
  /** General Entry: optional party assist (fills one leg with linked party account). */
  const [jeAssistContactId, setJeAssistContactId] = useState('');
  const [jeAssistSide, setJeAssistSide] = useState<'debit' | 'credit'>('debit');
  const [jeAssistAccountId, setJeAssistAccountId] = useState('');
  const [verifiedRemaps, setVerifiedRemaps] = useState<
    { fromAccountId: string; toAccountId: string }[]
  >([]);
  const [supplierContactId, setSupplierContactId] = useState('');
  const [supplierName, setSupplierName] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [customerSearchOpen, setCustomerSearchOpen] = useState(false);
  const [customerSearchTerm, setCustomerSearchTerm] = useState('');
  const [workerId, setWorkerId] = useState('');
  const [workerName, setWorkerName] = useState('');
  const [courierId, setCourierId] = useState('');
  const [courierName, setCourierName] = useState('');
  const [expenseSalaryUserId, setExpenseSalaryUserId] = useState('');
  const [expenseSalaryUserName, setExpenseSalaryUserName] = useState('');
  const [expenseBonus, setExpenseBonus] = useState<number>(0);
  const [expenseDeduction, setExpenseDeduction] = useState<number>(0);
  /** Optional files — stored on `payments` (receipt/pay flows) or `journal_entries` (pure journal / transfer). Same bucket/layout as UnifiedPaymentDialog. */
  const [entryAttachmentFiles, setEntryAttachmentFiles] = useState<File[]>([]);
  const [isProcessingEntryAttachments, setIsProcessingEntryAttachments] = useState(false);

  const showEntryAttachments = useMemo(
    () =>
      step === 'entry-form' &&
      entryType !== 'expense_payment' &&
      !loading,
    [step, entryType, loading]
  );

  const mergeEntryAttachmentFiles = useCallback(async (incoming: File[]) => {
    if (!incoming.length) return;
    setIsProcessingEntryAttachments(true);
    try {
      const { files, compressionMessages, skippedMessages } =
        await prepareAttachmentFilesForUpload(incoming, ATTACHMENT_MAX_BYTES);
      skippedMessages.forEach((msg) => toast.error(msg));
      compressionMessages.forEach((msg) => toast.success(msg));
      if (files.length) setEntryAttachmentFiles((prev) => [...prev, ...files]);
    } finally {
      setIsProcessingEntryAttachments(false);
    }
  }, []);

  const applyScanReceiptResult = useCallback((result: WebReceiptScanResult) => {
    setEntryType(result.entryType as AddEntryV2Type);
    if (result.draft?.amount != null && result.draft.amount > 0) {
      setAmount(result.draft.amount);
    }
    const dt = ocrDateTimeLocal(result.draft?.date, result.draft?.time);
    if (dt) setEntryDateTime(dt);
    const desc = buildDescriptionFromOcrDraft(result.draft);
    if (desc) setDescription(desc);
    if (result.files.length) setEntryAttachmentFiles(result.files);
    setStep('entry-form');
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const loadFormData = useCallback(async (opts?: { silent?: boolean }) => {
    if (!companyId) return;
    const silent = Boolean(opts?.silent);
    if (!silent) setLoading(true);
    try {
      const [
        { byContactId, glRpcOk, operationalRpcOk },
        acc,
        payAcc,
        allContacts,
        courierList,
        courierBalanceRows,
        expCats,
        workerList,
      ] = await Promise.all([
        loadPartyFormBalances(companyId, branchId === 'all' ? null : branchId || null),
        accountService.getAllAccounts(companyId, branchId === 'all' ? undefined : branchId || undefined),
        accountService.getPaymentAccountsOnly(companyId),
        contactService.getAllContacts(companyId),
        courierService.getByCompanyId(companyId, false),
        shipmentAccountingService.getCourierBalances(companyId).catch(() => [] as Awaited<
          ReturnType<typeof shipmentAccountingService.getCourierBalances>
        >),
        expenseCategoryService.getTree(companyId),
        studioService.getWorkersWithStats(companyId).catch(() => null as null),
      ]);

      setGlBalancesOk(glRpcOk);
      setOperationalBalancesOk(operationalRpcOk);
      setCourierSummaryOk(Array.isArray(courierBalanceRows));

      const accList = (acc || [])
        .map((a: any) => ({
          id: a.id,
          name: a.name || '',
          code: a.code,
          linked_contact_id: a.linked_contact_id ?? null,
          isActive: a.is_active !== false && a.isActive !== false,
        }))
        .sort((a: { code?: string | null; name: string }, b: { code?: string | null; name: string }) => {
          const ca = String(a.code ?? '').trim();
          const cb = String(b.code ?? '').trim();
          const na = Number(ca.replace(/\D/g, '')) || 0;
          const nb = Number(cb.replace(/\D/g, '')) || 0;
          if (na !== nb) return na - nb;
          if (ca !== cb) return ca.localeCompare(cb, undefined, { numeric: true });
          return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        });
      const coaBalanceById = new Map<string, number>();
      for (const a of acc || []) {
        if (a?.id) coaBalanceById.set(a.id, Number((a as { balance?: number }).balance) || 0);
      }
      setAccounts(accList);
      try {
        const remaps = await loadVerifiedAccountRemaps(companyId);
        setVerifiedRemaps(remaps);
      } catch {
        setVerifiedRemaps([]);
      }
      const payList = (payAcc || []).map((a: any) => ({ id: a.id, name: a.name || '', code: a.code }));
      setPaymentAccountsList(payList);

      const row = (id: string) => byContactId.get(id);
      const courierDueById = new Map<string, number>();
      for (const r of courierBalanceRows || []) {
        if (r.courier_id) courierDueById.set(r.courier_id, Number(r.balance) || 0);
      }

      const contacts = allContacts || [];
      setJePartyContacts(
        contacts
          .filter((c: any) => {
            const t = String(c.type || '').toLowerCase();
            return (
              t === 'supplier' ||
              t === 'customer' ||
              t === 'both' ||
              t.includes('worker') ||
              t.includes('courier') ||
              t === 'money_exchange'
            );
          })
          .map((c: any) => ({
            id: c.id,
            name: c.name || c.id,
            type: String(c.type || 'contact'),
          }))
          .sort((a: { name: string }, b: { name: string }) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
          ),
      );
      setSuppliers(
        contacts
          .filter((c: any) => c.type === 'supplier' || c.type === 'both')
          .map((c: any) => {
            const r = row(c.id);
            const dueOp =
              operationalRpcOk && r ? r.opPayable : Number(c.current_balance) || 0;
            const dueGl = glRpcOk && r ? r.glApPayable : 0;
            return { id: c.id, name: c.name || c.id, dueGl, dueOp };
          })
      );
      setCustomers(
        contacts
          .filter((c: any) => c.type === 'customer' || c.type === 'both')
          .map((c: any) => {
            const r = row(c.id);
            const dueOp =
              operationalRpcOk && r ? r.opReceivable : Number(c.current_balance) || 0;
            const dueGl = glRpcOk && r ? r.glArReceivable : 0;
            return { id: c.id, name: c.name || c.id, dueGl, dueOp };
          })
      );
      setCouriers(
        (courierList || []).map((c: any) => {
          const cid = (c as any).contact_id as string | null | undefined;
          const accountId = ((c as any).account_id as string | null | undefined) ?? null;
          const r = cid ? row(cid) : undefined;
          const dueGl = cid && glRpcOk && r ? r.glApPayable : 0;
          const fromSummary = courierDueById.has(c.id) ? courierDueById.get(c.id)! : null;
          const fromCoa = accountId ? Math.abs(coaBalanceById.get(accountId) ?? 0) : 0;
          // Primary due = courier_summary (Pay Courier); fallback COA liability on courier account.
          const dueOp = fromSummary != null ? fromSummary : fromCoa;
          return {
            id: c.id,
            name: c.name || c.id,
            contact_id: cid ?? null,
            account_id: accountId,
            dueGl,
            dueOp,
          };
        })
      );

      const workersSrc = workerList ?? (await studioService.getAllWorkers(companyId));
      setWorkers(
        (workersSrc || []).map((w: any) => {
          const r = row(w.id);
          const dueOp =
            operationalRpcOk && r ? r.opPayable : Number(w.pendingAmount ?? w.current_balance) || 0;
          const dueGl = glRpcOk && r ? r.glWorkerPayable : 0;
          return { id: w.id, name: w.name || w.id, dueGl, dueOp };
        })
      );

      const tree = expCats || [];
      setExpenseCategoryTree(tree);
      setPaymentAccountId((prev) => {
        if (prev) return prev;
        const branchDefs = branchPaymentDefaultsFromSettings(
          settings.branches || [],
          branchId,
        );
        return (
          resolveDefaultPaymentAccountId('Cash', payList, {
            branchDefaults: branchDefs,
            defaultAccounts: settings.defaultAccounts,
          }) ||
          payList[0]?.id ||
          ''
        );
      });
      if (!editJournalEntryId) {
        setDebitAccountId((prev) => prev || accList[0]?.id || '');
        setCreditAccountId((prev) => prev || accList[accList.length - 1]?.id || accList[0]?.id || '');
      }
      setMainExpenseCategoryId((prev) => prev || tree[0]?.id || '');
      if (!operationalRpcOk) {
        warnIfUsingStoredBalanceAsTruth(
          'AddEntryV2',
          'current_balance',
          'Open-doc column may use contact/worker cache when get_contact_balances_summary fails'
        );
      }
    } catch (e) {
      if (import.meta.env?.DEV) console.error('[AddEntryV2] loadFormData', e);
      toast.error('Failed to load data');
    } finally {
      if (!silent) setLoading(false);
    }
  }, [companyId, branchId, editJournalEntryId, settings.branches, settings.defaultAccounts]);

  useEffect(() => {
    loadFormData();
  }, [loadFormData]);

  useEffect(() => {
    editPrefillAppliedRef.current = false;
    setEditLoadError(null);
  }, [editJournalEntryId]);

  useEffect(() => {
    if (!editJournalEntryId || !companyId || loading || editPrefillAppliedRef.current) return;
    editPrefillAppliedRef.current = true;
    void (async () => {
      try {
        const entry = await accountingService.getEntryById(editJournalEntryId, companyId);
        if (!entry) {
          setEditLoadError('Journal entry not found');
          return;
        }
        const rawLines = (entry as { lines?: Array<{ account_id?: string; account?: { id?: string }; debit?: number; credit?: number }> }).lines || [];
        const mapped = rawLines.map((l) => ({
          account_id: l.account_id || l.account?.id,
          debit: l.debit,
          credit: l.credit,
        }));
        const form = extractPureJournalFormFromLines(mapped);
        if (!form) {
          setEditLoadError('Could not read journal lines for editing');
          return;
        }
        setEntryDateTime(
          journalEntryDateTimeFromRow({
            entry_date: (entry as { entry_date?: string }).entry_date,
            created_at: (entry as { created_at?: string }).created_at,
          }),
        );
        setDescription(String((entry as { description?: string }).description || ''));
        setDebitAccountId(form.debitAccountId);
        setCreditAccountId(form.creditAccountId);
        setAmount(form.amount);
      } catch (e: unknown) {
        setEditLoadError(e instanceof Error ? e.message : 'Failed to load entry');
      }
    })();
  }, [editJournalEntryId, companyId, loading]);

  useEffect(() => {
    initialPropsAppliedRef.current = false;
  }, [initialCustomerContactId, initialSupplierContactId, initialAmount, initialFromAccountId, initialToAccountId]);

  useEffect(() => {
    if (loading || initialPropsAppliedRef.current) return;
    if (initialCustomerContactId) {
      const c = customers.find((x) => x.id === initialCustomerContactId);
      if (c) {
        setCustomerId(initialCustomerContactId);
        setCustomerName(c.name);
      }
    }
    if (initialSupplierContactId) {
      const s = suppliers.find((x) => x.id === initialSupplierContactId);
      if (s) {
        setSupplierContactId(initialSupplierContactId);
        setSupplierName(s.name);
      }
    }
    if (initialAmount != null && Number.isFinite(Number(initialAmount))) {
      setAmount(Math.max(0, Number(initialAmount)));
    }
    const accountIds = new Set(accounts.map((a) => a.id));
    if (initialFromAccountId && accountIds.has(initialFromAccountId)) {
      setCreditAccountId(initialFromAccountId);
      if (initialToAccountId && accountIds.has(initialToAccountId)) {
        setDebitAccountId(initialToAccountId);
      } else {
        const other = accounts.find((a) => a.id !== initialFromAccountId);
        if (other) setDebitAccountId(other.id);
      }
    } else if (initialToAccountId && accountIds.has(initialToAccountId)) {
      setDebitAccountId(initialToAccountId);
    }
    initialPropsAppliedRef.current = true;
  }, [
    loading,
    customers,
    suppliers,
    accounts,
    initialCustomerContactId,
    initialSupplierContactId,
    initialAmount,
    initialFromAccountId,
    initialToAccountId,
  ]);

  const selectedExpenseMain = expenseCategoryTree.find((m) => m.id === mainExpenseCategoryId);
  const expenseSubOptions = selectedExpenseMain?.children ?? [];
  const selectedExpenseSub = expenseSubOptions.find((s) => s.id === subExpenseCategoryId);
  const expenseLeafOptions = selectedExpenseSub?.children ?? [];
  const selectedExpenseLeaf = expenseLeafOptions.find((n) => n.id === leafExpenseCategoryId);
  const deepestExpenseCategory = selectedExpenseLeaf ?? selectedExpenseSub ?? selectedExpenseMain;
  const expenseCategorySlug = deepestExpenseCategory?.slug ?? '';
  const resolvedExpenseCategoryId = resolveExpenseCategoryIdFromLevels(
    mainExpenseCategoryId,
    subExpenseCategoryId,
    leafExpenseCategoryId,
  );
  const expenseCategoryPath = useMemo(() => {
    if (!resolvedExpenseCategoryId) return null;
    return findPathToCategory(expenseCategoryTree, resolvedExpenseCategoryId);
  }, [expenseCategoryTree, resolvedExpenseCategoryId]);
  const isExpenseSalary = useMemo(() => {
    if (isExpenseSalaryCategory(expenseCategoryPath)) return true;
    const slug = (expenseCategorySlug || '').toLowerCase();
    return slug === 'salaries' || slug === 'salary' || slug === 'wages';
  }, [expenseCategoryPath, expenseCategorySlug]);

  useEffect(() => {
    if (!companyId || !isExpenseSalary) return;
    userService.getUsersForSalary(companyId).then((list) =>
      setSalaryUsers((list || []).map((u: any) => ({ id: u.id, full_name: u.full_name || u.email || 'Unknown' })))
    ).catch(() => setSalaryUsers([]));
  }, [companyId, isExpenseSalary]);

  const paymentAccounts = useMemo(
    () =>
      paymentAccountsList.length > 0
        ? paymentAccountsList
        : accounts.filter((a) => /cash|bank|wallet/.test((a.name || '').toLowerCase())),
    [paymentAccountsList, accounts],
  );

  /** COA balance from AccountingContext (journal merge) — same source as UnifiedPaymentDialog. */
  const glBalanceByAccountId = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of accounting.accounts || []) {
      m.set(a.id, Number((a as { balance?: number }).balance) || 0);
    }
    return m;
  }, [accounting.accounts]);

  /** Primary due: GL journal subledger when available (matches manual receipts/payments); else open-document RPC. */
  const selectedPartyDue = useMemo(() => {
    switch (entryType) {
      case 'customer_receipt': {
        const c = customers.find((x) => x.id === customerId);
        if (!c) return 0;
        return glBalancesOk ? c.dueGl : c.dueOp;
      }
      case 'supplier_payment': {
        const s = suppliers.find((x) => x.id === supplierContactId);
        if (!s) return 0;
        return glBalancesOk ? s.dueGl : s.dueOp;
      }
      case 'worker_payment': {
        const w = workers.find((x) => x.id === workerId);
        if (!w) return 0;
        return glBalancesOk ? w.dueGl : w.dueOp;
      }
      case 'courier_payment': {
        const c = couriers.find((x) => x.id === courierId);
        if (!c) return 0;
        return Number(c.dueOp) || Number(c.dueGl) || 0;
      }
      default:
        return null;
    }
  }, [entryType, customerId, customers, supplierContactId, suppliers, workerId, workers, courierId, couriers, glBalancesOk]);

  const selectedPartyLabel = useMemo(() => {
    switch (entryType) {
      case 'customer_receipt':
        return {
          entity: 'Customer',
          badge: 'CUSTOMER',
          dueLabel: glBalancesOk ? 'Due (GL — Accounts Receivable)' : 'Due (open invoices / opening)',
        };
      case 'supplier_payment':
        return {
          entity: 'Supplier',
          badge: 'SUPPLIER',
          dueLabel: glBalancesOk ? 'Due (GL — Accounts Payable)' : 'Due (open bills / opening)',
        };
      case 'worker_payment':
        return {
          entity: 'Worker',
          badge: 'WORKER',
          dueLabel: glBalancesOk ? 'Due (GL — worker payable / advance)' : 'Due (studio ledger / opening)',
        };
      case 'courier_payment':
        return {
          entity: 'Courier',
          badge: 'COURIER',
          dueLabel: courierSummaryOk ? 'Due (courier payable)' : 'Due (courier payable / COA)',
        };
      default:
        return null;
    }
  }, [entryType, glBalancesOk, courierSummaryOk]);

  const formatCustomerBalanceLabel = useCallback(
    (c: { dueGl: number; dueOp: number }) => {
      if (glBalancesOk && operationalBalancesOk) {
        return `GL ${formatCurrency(c.dueGl)} · Doc ${formatCurrency(c.dueOp)}`;
      }
      return `Due: ${formatCurrency(glBalancesOk ? c.dueGl : c.dueOp)}`;
    },
    [glBalancesOk, operationalBalancesOk, formatCurrency],
  );

  const filteredCustomers = useMemo(() => {
    const q = customerSearchTerm.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter((c) => c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q));
  }, [customers, customerSearchTerm]);

  const selectedCustomer = useMemo(
    () => customers.find((x) => x.id === customerId) ?? null,
    [customers, customerId],
  );

  /** Prefill remarks when opening payment flows — only overwrites empty or prior auto-lines. */
  useEffect(() => {
    const isAutoOrEmpty = (d: string) => {
      const t = d.trim();
      if (!t) return true;
      if (t.startsWith('Worker payment to')) return true;
      if (t.startsWith('Customer receipt from')) return true;
      if (t.startsWith('Supplier payment to')) return true;
      if (t.startsWith('Courier payment to')) return true;
      if (/\s•\sOUT\s*→\s*.+\s•\sIN/.test(t)) return true;
      if (/\(OUT\)\s*→\s*.+\(IN\)/.test(t)) return true;
      return false;
    };
    setDescription((prev) => {
      if (!isAutoOrEmpty(prev)) return prev;
      if (entryType === 'pure_journal') {
        const credit = accounts.find((a) => a.id === creditAccountId);
        const debit = accounts.find((a) => a.id === debitAccountId);
        if (credit && debit) {
          const outLeg = formatAccountSelectOptionLabel(credit, {
            postingSide: 'credit',
            forceInOut: 'OUT',
            includeGlBalance: false,
          });
          const inLeg = formatAccountSelectOptionLabel(debit, {
            postingSide: 'debit',
            forceInOut: 'IN',
            includeGlBalance: false,
          });
          return `${outLeg} → ${inLeg}`;
        }
        return prev;
      }
      if (entryType === 'worker_payment' && workerName.trim()) {
        return `Worker payment to ${workerName.trim()}.`;
      }
      if (entryType === 'customer_receipt' && customerName.trim()) {
        return `Customer receipt from ${customerName.trim()}.`;
      }
      if (entryType === 'supplier_payment' && supplierName.trim()) {
        return `Supplier payment to ${supplierName.trim()}.`;
      }
      if (entryType === 'courier_payment' && courierName.trim()) {
        return `Courier payment to ${courierName.trim()}.`;
      }
      return prev;
    });
  }, [
    entryType,
    workerName,
    customerName,
    supplierName,
    courierName,
    accounts,
    creditAccountId,
    debitAccountId,
  ]);

  const preview = useMemo(() => {
    const touchesPayment = ['customer_receipt', 'supplier_payment', 'worker_payment', 'expense_payment', 'courier_payment'].includes(entryType);
    const ledgerSync =
      entryType === 'supplier_payment'
        ? 'Supplier Ledger'
        : entryType === 'worker_payment'
          ? 'Worker Ledger'
          : entryType === 'courier_payment'
            ? 'Courier Reports'
            : null;
    return {
      paymentRow: touchesPayment,
      journalEntry: true,
      ledgerSync,
      roznamcha: touchesPayment,
    };
  }, [entryType]);

  const canSave = useMemo(() => {
    if (amount <= 0) return false;
    switch (entryType) {
      case 'pure_journal':
        return !!(debitAccountId && creditAccountId);
      case 'customer_receipt':
        return !!(customerId && customerName && paymentAccountId);
      case 'supplier_payment':
        return !!(supplierContactId && supplierName && paymentAccountId);
      case 'worker_payment':
        return !!(workerId && workerName && paymentAccountId);
      case 'expense_payment':
        if (!resolvedExpenseCategoryId || !paymentAccountId) return false;
        if (isExpenseSalary && !expenseSalaryUserId) return false;
        if (!branchId || branchId === 'all') return false;
        return true;
      case 'courier_payment':
        return !!(courierId && courierName && paymentAccountId);
      default:
        return false;
    }
  }, [entryType, amount, debitAccountId, creditAccountId, customerId, customerName, supplierContactId, supplierName, workerId, workerName, paymentAccountId, resolvedExpenseCategoryId, isExpenseSalary, expenseSalaryUserId, branchId, courierId, courierName]);

  const handleSubmit = async () => {
    if (!companyId) return;
    const branch = branchId && branchId !== 'all' ? branchId : null;
    const uid = (user as any)?.id ?? null;
    setSaving(true);
    try {
      let uploadedAttachments: { url: string; name: string }[] | undefined;
      if (entryAttachmentFiles.length > 0) {
        if (entryType === 'pure_journal') {
          const up = await uploadJournalEntryAttachments(companyId, entryAttachmentFiles);
          uploadedAttachments = up.length ? up : undefined;
        } else if (
          entryType === 'customer_receipt' ||
          entryType === 'supplier_payment' ||
          entryType === 'worker_payment' ||
          entryType === 'courier_payment'
        ) {
          const segment =
            entryType === 'customer_receipt'
              ? `manual-receipt/${customerId}`
              : entryType === 'supplier_payment'
                ? `manual-payment/${supplierContactId}`
                : entryType === 'worker_payment'
                  ? `worker-payment/${workerId}`
                  : `courier-payment/${courierId}`;
          const up = await uploadUnifiedStylePaymentAttachments(companyId, segment, entryAttachmentFiles);
          uploadedAttachments = up.length ? up : undefined;
        }
      }

      switch (entryType) {
        case 'pure_journal': {
          if (!debitAccountId || !creditAccountId || amount <= 0) {
            toast.error('Select both accounts and enter amount');
            return;
          }
          const guarded = assertPureJournalAccounts(
            accounts.map((a) => ({
              id: a.id,
              code: a.code,
              linked_contact_id: a.linked_contact_id ?? null,
              isActive: a.isActive !== false,
            })),
            debitAccountId,
            creditAccountId,
            { verifiedRemaps },
          );
          if (!guarded.ok) {
            toast.error(guarded.error);
            return;
          }
          const useDebit = guarded.debitAccountId!;
          const useCredit = guarded.creditAccountId!;
          if (useDebit !== debitAccountId || useCredit !== creditAccountId) {
            setDebitAccountId(useDebit);
            setCreditAccountId(useCredit);
            toast.message('Retired account remapped to the party’s active linked account');
          }
          if (isEditMode && editJournalEntryId) {
            const res = await updatePureJournalEntry({
              companyId,
              journalEntryId: editJournalEntryId,
              entryDate,
              createdAt: paymentEventTimestampFromPicker(entryDateTime),
              debitAccountId: useDebit,
              creditAccountId: useCredit,
              amount,
              description: description || undefined,
              accountsForGuard: accounts.map((a) => ({
                id: a.id,
                code: a.code,
                linked_contact_id: a.linked_contact_id ?? null,
                isActive: a.isActive !== false,
              })),
            });
            if (!res.ok) {
              toast.error(res.error || 'Could not update entry');
              return;
            }
            toast.success('General entry updated');
            break;
          }
          await createPureJournalEntry({
            companyId,
            branchId: branch,
            entryDate,
            debitAccountId: useDebit,
            creditAccountId: useCredit,
            amount,
            description: description || undefined,
            createdBy: uid,
            attachments: uploadedAttachments,
            accountsForGuard: accounts.map((a) => ({
              id: a.id,
              code: a.code,
              linked_contact_id: a.linked_contact_id ?? null,
              isActive: a.isActive !== false,
            })),
          });
          toast.success('General entry saved');
          break;
        }
        case 'customer_receipt': {
          if (!customerId || !customerName || amount <= 0 || !paymentAccountId) {
            toast.error('Select customer, amount, and payment account');
            return;
          }
          await createCustomerReceiptEntry({
            companyId,
            branchId: branch,
            customerId,
            customerName,
            amount,
            paymentAccountId,
            paymentDate: entryDate,
            paymentMethod,
            notes: description || undefined,
            attachments: uploadedAttachments,
          });
          toast.success('Customer receipt saved');
          break;
        }
        case 'supplier_payment': {
          if (!supplierContactId || !supplierName || amount <= 0 || !paymentAccountId) {
            toast.error('Select supplier, amount, and payment account');
            return;
          }
          await createSupplierPaymentEntry({
            companyId,
            branchId: branch,
            supplierContactId,
            supplierName,
            amount,
            paymentAccountId,
            paymentDate: entryDate,
            paymentMethod,
            notes: description || undefined,
            attachments: uploadedAttachments,
          });
          toast.success('Supplier payment saved');
          break;
        }
        case 'worker_payment': {
          if (!workerId || !workerName || amount <= 0 || !paymentAccountId) {
            toast.error('Select worker, amount, and payment account');
            return;
          }
          await createWorkerPaymentEntry({
            companyId,
            branchId: branch,
            workerId,
            workerName,
            amount,
            paymentAccountId,
            paymentDate: entryDate,
            paymentMethod,
            notes: description || undefined,
            attachments: uploadedAttachments,
          });
          toast.success('Worker payment saved');
          break;
        }
        case 'expense_payment': {
          if (!resolvedExpenseCategoryId || !expenseCategorySlug || amount <= 0 || !paymentAccountId) {
            toast.error('Select expense category, amount, and payment account');
            return;
          }
          if (isExpenseSalary && !expenseSalaryUserId) {
            toast.error('Select employee for Salary expense');
            return;
          }
          const effectiveBranchId = branch || (branchId !== 'all' ? branchId : null);
          if (!effectiveBranchId) {
            toast.error('Select a branch for expense');
            return;
          }
          const paidFromAccount = paymentAccounts.find((a) => a.id === paymentAccountId);
          const paymentMethodName = paidFromAccount?.name || paymentMethod;
          const netAmount = amount + (expenseBonus || 0) - (expenseDeduction || 0);
          const expenseDesc =
            description ||
            (isExpenseSalary && expenseSalaryUserName
              ? `${expenseSalaryUserName} – Salary`
              : deepestExpenseCategory?.name || expenseCategorySlug);
          const notes = [expenseBonus ? `Bonus: ${expenseBonus}` : '', expenseDeduction ? `Deduction: ${expenseDeduction}` : ''].filter(Boolean).join('; ') || undefined;
          await createExpense(
            {
              category: expenseCategorySlug,
              description: expenseDesc,
              amount: netAmount,
              date: entryDate,
              paymentMethod: paymentMethodName,
              payeeName: isExpenseSalary ? expenseSalaryUserName : '',
              location: effectiveBranchId,
              status: 'paid',
              submittedBy: '',
              receiptAttached: false,
              notes: notes || description || undefined,
            },
            {
              branchId: effectiveBranchId,
              payment_account_id: paymentAccountId,
              paidToUserId: isExpenseSalary && expenseSalaryUserId ? expenseSalaryUserId : undefined,
              expense_category_id: resolvedExpenseCategoryId,
            }
          );
          if (typeof window !== 'undefined' && process.env.NODE_ENV === 'development') {
            console.log('[AddEntryV2] expense_payment saved:', {
              category: expenseCategorySlug,
              expense_category_id: resolvedExpenseCategoryId,
              amount: netAmount,
              payment_account_id: paymentAccountId,
              paidToUserId: isExpenseSalary ? expenseSalaryUserId : null,
            });
          }
          toast.success('Expense saved');
          break;
        }
        case 'courier_payment': {
          if (!courierId || !courierName || amount <= 0 || !paymentAccountId) {
            toast.error('Select courier, amount, and payment account');
            return;
          }
          const courier = couriers.find((c) => c.id === courierId);
          await createCourierPaymentEntry({
            companyId,
            branchId: branch,
            courierId,
            courierName,
            courierContactId: courier?.contact_id ?? null,
            amount,
            paymentAccountId,
            paymentDate: entryDate,
            paymentMethod,
            notes: description || undefined,
            attachments: uploadedAttachments,
          });
          toast.success('Courier payment saved');
          break;
        }
      }
      const partyPaymentFlow =
        entryType === 'customer_receipt' ||
        entryType === 'supplier_payment' ||
        entryType === 'worker_payment' ||
        entryType === 'courier_payment';
      if (partyPaymentFlow) {
        dispatchContactBalancesRefresh(companyId);
      }
      setSaving(false);
      onClose();
      void Promise.resolve(onRecorded?.()).catch((err: unknown) => {
        console.error('[AddEntryV2] onRecorded failed after save', err);
        toast.error('Entry saved, but the screen could not refresh automatically.');
      });
      return;
    } catch (e: any) {
      toast.error(mapJournalAccountGuardError(e) || 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  if (!companyId) {
    const empty = (
      <div className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-md flex items-center justify-center p-6 animate-in fade-in duration-200">
        <p className="text-muted-foreground">Select a company first.</p>
      </div>
    );
    return typeof document !== 'undefined' ? createPortal(empty, document.body) : null;
  }

  const inputClass =
    'w-full bg-card border-2 border-border rounded-lg px-4 py-2.5 text-foreground placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-colors';
  const labelClass = 'block text-sm font-semibold text-muted-foreground mb-2';
  const cardInnerClass = 'bg-muted/40 border border-border rounded-xl p-4';
  const currencyPrefix =
    settings.company?.currency === 'PKR' || !settings.company?.currency ? 'Rs.' : settings.company?.currency || 'Rs.';

  const modal = (
    <>
      {/* Shell matches UnifiedPaymentDialog; portaled to body so parent overflow-hidden (e.g. Accounting dashboard) does not clip. */}
      <div
        className="fixed inset-0 bg-black/70 backdrop-blur-md z-[100] animate-in fade-in duration-200"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 pointer-events-none overflow-y-auto">
        <div
          className="bg-card border border-border/80 rounded-2xl shadow-2xl shadow-black/40 w-full max-w-[700px] h-[850px] pointer-events-auto animate-in zoom-in-95 duration-200 my-6 max-h-[92vh] overflow-y-auto ring-1 ring-white/5"
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
        >
          {/* Step 1: Entry type selection */}
          {step === 'select-type' && (
            <>
              <div className="flex items-center justify-between p-5 border-b border-border bg-gradient-to-r from-gray-900 via-gray-900 to-gray-800">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center">
                    <FileText className="w-5 h-5 text-blue-400" />
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-foreground">Add Entry</h2>
                    <p className="text-xs text-muted-foreground mt-0.5">Select the type of accounting entry you want to record</p>
                  </div>
                </div>
                <button type="button" onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors p-1.5 hover:bg-muted rounded-lg" aria-label="Close">
                  <X size={20} />
                </button>
              </div>
              <div className="p-5">
                <button
                  type="button"
                  onClick={() => setStep('scan-receipt')}
                  className="w-full mb-4 p-4 rounded-xl border-2 border-dashed border-blue-500/40 bg-blue-500/5 hover:bg-blue-500/10 hover:border-blue-500/60 transition-all text-left flex items-center gap-3"
                >
                  <div className="w-10 h-10 rounded-lg bg-blue-500/20 text-blue-400 flex items-center justify-center flex-shrink-0">
                    <ScanText size={20} />
                  </div>
                  <div className="min-w-0">
                    <div className="font-semibold text-foreground">Scan Receipt</div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      OCR bank screenshot → review → pick entry type (prefill + attach)
                    </div>
                  </div>
                </button>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" role="group" aria-label="Entry type">
                  {ENTRY_TYPES.map((t) => {
                    const selected = entryType === t.key;
                    return (
                      <button
                        key={t.key}
                        type="button"
                        onClick={() => setEntryType(t.key)}
                        className={`text-left p-4 rounded-xl border-2 transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 focus-visible:ring-offset-gray-900 shadow-sm ${
                          selected
                            ? 'border-blue-500 bg-gradient-to-br from-blue-500/15 to-gray-900/80 text-foreground ring-1 ring-blue-500/30'
                            : 'border-border/80 bg-muted/40 text-muted-foreground hover:border-gray-600 hover:bg-muted/70 hover:shadow-md'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${selected ? 'bg-blue-500/20 text-blue-400' : 'bg-muted/50 text-muted-foreground'}`}>
                            {t.icon}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="font-semibold text-foreground">{t.label}</div>
                            <div className="text-xs text-muted-foreground mt-0.5">{t.description}</div>
                            {selected && (
                              <div className="mt-2 flex items-center gap-1 text-blue-400 text-xs font-medium">
                                <Check size={14} /> Selected
                              </div>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
                <div className="flex gap-3 mt-6 pt-4 border-t border-border">
                  <Button variant="outline" className="border-border text-muted-foreground hover:text-foreground" onClick={onClose}>
                    Cancel
                  </Button>
                  <Button className="bg-blue-600 hover:bg-blue-700" onClick={() => setStep('entry-form')}>
                    Next
                  </Button>
                </div>
              </div>
            </>
          )}

          {step === 'scan-receipt' && (
            <div className="p-5">
              <WebReceiptScanFlow
                onBack={() => setStep('select-type')}
                onComplete={applyScanReceiptResult}
              />
            </div>
          )}

          {/* Step 2: Entry form */}
          {step === 'entry-form' && (
            <>
              <div className="flex items-center justify-between p-5 border-b border-border bg-gradient-to-r from-gray-900 via-gray-900 to-gray-800">
                <div className="flex items-center gap-3">
                  {!isEditMode && (
                    <button
                      type="button"
                      onClick={() => {
                        setEntryAttachmentFiles([]);
                        setStep('select-type');
                      }}
                      className="p-2 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                      aria-label="Back to entry type"
                    >
                      <ArrowLeft size={20} />
                    </button>
                  )}
                  <div className="w-10 h-10 rounded-lg bg-blue-500/10 border border-blue-500/20 flex items-center justify-center flex-shrink-0">
                    {ENTRY_TYPES.find((t) => t.key === entryType)?.icon ?? <FileText className="w-5 h-5 text-blue-400" />}
                  </div>
                  <div>
                    <h2 className="text-lg font-bold text-foreground">
                      {isEditMode ? 'Edit Entry' : ENTRY_TYPES.find((t) => t.key === entryType)?.label ?? 'Add Entry'}
                    </h2>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {isEditMode
                        ? 'Update accounts, amount, date, and description'
                        : ENTRY_TYPES.find((t) => t.key === entryType)?.description ?? ''}
                    </p>
                  </div>
                </div>
                <button type="button" onClick={onClose} className="text-muted-foreground hover:text-foreground transition-colors p-1.5 hover:bg-muted rounded-lg" aria-label="Close">
                  <X size={20} />
                </button>
              </div>

              <div className="p-5">
                {loading ? (
                  <div className="flex items-center justify-center py-12 text-muted-foreground">
                    <Loader2 className="w-8 h-8 animate-spin" />
                  </div>
                ) : editLoadError ? (
                  <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-4 text-sm text-red-300">{editLoadError}</div>
                ) : (
                  <>
                    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                      {/* LEFT — party / accounts / amount / method (UnifiedPaymentDialog style) */}
                      <div className="space-y-4">
                        {entryType === 'customer_receipt' && selectedPartyLabel && (
                          <div className="bg-gradient-to-br from-gray-950/80 to-gray-900/50 border border-border rounded-xl p-4">
                            <div className="flex items-center justify-between mb-3">
                              <span className="text-xs font-medium text-muted-foreground">{selectedPartyLabel.entity} details</span>
                              <Badge variant="outline" className="border-blue-500/40 text-blue-300 bg-blue-500/10">
                                {selectedPartyLabel.badge}
                              </Badge>
                            </div>
                            <Label className={labelClass}>{selectedPartyLabel.entity}</Label>
                            <Popover open={customerSearchOpen} onOpenChange={setCustomerSearchOpen}>
                              <PopoverTrigger asChild>
                                <Button
                                  type="button"
                                  variant="outline"
                                  role="combobox"
                                  aria-expanded={customerSearchOpen}
                                  className={cn(
                                    inputClass,
                                    'h-auto min-h-[2.75rem] justify-between font-normal hover:bg-card hover:text-foreground',
                                  )}
                                >
                                  {selectedCustomer ? (
                                    <span className="truncate text-left">
                                      {selectedCustomer.name}
                                      <span className="block text-xs text-muted-foreground font-normal truncate">
                                        {formatCustomerBalanceLabel(selectedCustomer)}
                                      </span>
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">Select customer</span>
                                  )}
                                  <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                </Button>
                              </PopoverTrigger>
                              <PopoverContent
                                className="w-[var(--radix-popover-trigger-width)] min-w-[280px] p-0 bg-card border-border text-foreground"
                                align="start"
                              >
                                <Command shouldFilter={false} className="bg-card text-foreground">
                                  <CommandInput
                                    placeholder="Search customer..."
                                    className="h-9 border-none focus:ring-0 text-foreground"
                                    value={customerSearchTerm}
                                    onValueChange={setCustomerSearchTerm}
                                  />
                                  <CommandList>
                                    <CommandEmpty>No customer found.</CommandEmpty>
                                    <CommandGroup>
                                      {filteredCustomers.map((c) => (
                                        <CommandItem
                                          key={c.id}
                                          value={`${c.name} ${c.id}`}
                                          onSelect={() => {
                                            setCustomerId(c.id);
                                            setCustomerName(c.name);
                                            setCustomerSearchOpen(false);
                                            setCustomerSearchTerm('');
                                          }}
                                          className="text-foreground hover:bg-muted cursor-pointer"
                                        >
                                          <Check
                                            className={cn(
                                              'mr-2 h-4 w-4 shrink-0',
                                              customerId === c.id ? 'opacity-100' : 'opacity-0',
                                            )}
                                          />
                                          <div className="flex flex-col min-w-0">
                                            <span className="truncate">{c.name}</span>
                                            <span className="text-xs text-muted-foreground truncate">
                                              {formatCustomerBalanceLabel(c)}
                                            </span>
                                          </div>
                                        </CommandItem>
                                      ))}
                                    </CommandGroup>
                                  </CommandList>
                                </Command>
                              </PopoverContent>
                            </Popover>
                            {customerId && (
                              <div className="mt-4 pt-4 border-t border-border space-y-2">
                                <p className="text-lg font-bold text-foreground">{customerName}</p>
                                <div className="space-y-2 pt-2 border-t border-border">
                                  {glBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">Due (GL — Accounts Receivable)</span>
                                      <span className="text-xl font-bold text-amber-400 tabular-nums shrink-0">
                                        {formatCurrency(customers.find((x) => x.id === customerId)?.dueGl ?? 0)}
                                      </span>
                                    </div>
                                  )}
                                  {operationalBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">Due (open-doc — invoices / opening)</span>
                                      <span
                                        className={`text-xl font-bold tabular-nums shrink-0 ${glBalancesOk ? 'text-slate-300' : 'text-amber-400'}`}
                                      >
                                        {formatCurrency(customers.find((x) => x.id === customerId)?.dueOp ?? 0)}
                                      </span>
                                    </div>
                                  )}
                                  {!glBalancesOk && !operationalBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">{selectedPartyLabel.dueLabel}</span>
                                      <span className="text-xl font-bold text-amber-400 tabular-nums">{formatCurrency(selectedPartyDue ?? 0)}</span>
                                    </div>
                                  )}
                                </div>
                                {!glBalancesOk && (
                                  <p className="text-[10px] text-amber-500/90 flex items-start gap-1">
                                    <AlertCircle size={12} className="mt-0.5 shrink-0" />
                                    GL party balances need <code className="text-amber-400/90">get_contact_party_gl_balances</code>; showing open-doc or fallback.
                                  </p>
                                )}
                                {!operationalBalancesOk && glBalancesOk && (
                                  <p className="text-[10px] text-slate-500 flex items-start gap-1">
                                    <Info size={12} className="mt-0.5 shrink-0" />
                                    Open-doc totals unavailable — compare to Contacts when RPC is restored.
                                  </p>
                                )}
                              </div>
                            )}
                            {customerId && (
                              <p className="mt-3 text-[10px] text-muted-foreground leading-relaxed">
                                Open invoices are settled automatically in <span className="text-muted-foreground">oldest-first (FIFO)</span> order. Any unused amount stays as unapplied customer credit.
                              </p>
                            )}
                          </div>
                        )}

                        {entryType === 'supplier_payment' && selectedPartyLabel && (
                          <div className="bg-gradient-to-br from-gray-950/80 to-gray-900/50 border border-border rounded-xl p-4">
                            <div className="flex items-center justify-between mb-3">
                              <span className="text-xs font-medium text-muted-foreground">{selectedPartyLabel.entity} details</span>
                              <Badge variant="outline" className="border-emerald-500/40 text-emerald-300 bg-emerald-500/10">
                                {selectedPartyLabel.badge}
                              </Badge>
                            </div>
                            <Label className={labelClass}>{selectedPartyLabel.entity}</Label>
                            <div className="relative">
                              <select
                                value={supplierContactId}
                                onChange={(e) => {
                                  const s = suppliers.find((x) => x.id === e.target.value);
                                  setSupplierContactId(e.target.value);
                                  setSupplierName(s?.name ?? '');
                                }}
                                className={`${inputClass} appearance-none pr-10`}
                              >
                                <option value="">Select supplier</option>
                                {suppliers.map((s) => (
                                  <option key={s.id} value={s.id}>
                                    {s.name}
                                    {glBalancesOk && operationalBalancesOk
                                      ? ` — GL ${formatCurrency(s.dueGl)} · Doc ${formatCurrency(s.dueOp)}`
                                      : ` — due: ${formatCurrency(glBalancesOk ? s.dueGl : s.dueOp)}`}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                            </div>
                            {supplierContactId && (
                              <div className="mt-4 pt-4 border-t border-border space-y-2">
                                <p className="text-lg font-bold text-foreground">{supplierName}</p>
                                <div className="space-y-2 pt-2 border-t border-border">
                                  {glBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">Due (GL — Accounts Payable)</span>
                                      <span className="text-xl font-bold text-yellow-400 tabular-nums shrink-0">
                                        {formatCurrency(suppliers.find((x) => x.id === supplierContactId)?.dueGl ?? 0)}
                                      </span>
                                    </div>
                                  )}
                                  {operationalBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">Due (open-doc — bills / opening)</span>
                                      <span
                                        className={`text-xl font-bold tabular-nums shrink-0 ${glBalancesOk ? 'text-slate-300' : 'text-yellow-400'}`}
                                      >
                                        {formatCurrency(suppliers.find((x) => x.id === supplierContactId)?.dueOp ?? 0)}
                                      </span>
                                    </div>
                                  )}
                                  {!glBalancesOk && !operationalBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">{selectedPartyLabel.dueLabel}</span>
                                      <span className="text-xl font-bold text-yellow-400 tabular-nums">{formatCurrency(selectedPartyDue ?? 0)}</span>
                                    </div>
                                  )}
                                </div>
                                {!glBalancesOk && (
                                  <p className="text-[10px] text-amber-500/90 flex items-start gap-1">
                                    <AlertCircle size={12} className="mt-0.5 shrink-0" />
                                    GL party balances need <code className="text-amber-400/90">get_contact_party_gl_balances</code>; showing open-doc or fallback.
                                  </p>
                                )}
                                {!operationalBalancesOk && glBalancesOk && (
                                  <p className="text-[10px] text-slate-500 flex items-start gap-1">
                                    <Info size={12} className="mt-0.5 shrink-0" />
                                    Open-doc totals unavailable — compare to Contacts when RPC is restored.
                                  </p>
                                )}
                                {amount > 0 && (selectedPartyDue ?? 0) > 0 && amount > (selectedPartyDue ?? 0) && (
                                  <div className="flex items-center gap-2 text-amber-400 text-xs bg-amber-500/10 border border-amber-500/20 rounded-lg p-2">
                                    <AlertCircle size={14} />
                                    <span>Amount exceeds recorded due — allowed if paying extra on account.</span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {entryType === 'worker_payment' && selectedPartyLabel && (
                          <div className="bg-gradient-to-br from-gray-950/80 to-gray-900/50 border border-border rounded-xl p-4">
                            <div className="flex items-center justify-between mb-3">
                              <span className="text-xs font-medium text-muted-foreground">{selectedPartyLabel.entity} details</span>
                              <Badge variant="outline" className="border-violet-500/40 text-violet-300 bg-violet-500/10">
                                {selectedPartyLabel.badge}
                              </Badge>
                            </div>
                            <Label className={labelClass}>Worker</Label>
                            <div className="relative">
                              <select
                                value={workerId}
                                onChange={(e) => {
                                  const w = workers.find((x) => x.id === e.target.value);
                                  setWorkerId(e.target.value);
                                  setWorkerName(w?.name ?? '');
                                }}
                                className={`${inputClass} appearance-none pr-10`}
                              >
                                <option value="">Select worker</option>
                                {workers.map((w) => (
                                  <option key={w.id} value={w.id}>
                                    {w.name}
                                    {glBalancesOk && operationalBalancesOk
                                      ? ` — GL ${formatCurrency(w.dueGl)} · Doc ${formatCurrency(w.dueOp)}`
                                      : ` — due: ${formatCurrency(glBalancesOk ? w.dueGl : w.dueOp)}`}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                            </div>
                            {workerId && (
                              <div className="mt-4 pt-4 border-t border-border space-y-2">
                                <p className="text-lg font-bold text-foreground">{workerName}</p>
                                <div className="space-y-2 pt-2 border-t border-border">
                                  {glBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">Due (GL — worker payable / advance)</span>
                                      <span className="text-xl font-bold text-yellow-400 tabular-nums shrink-0">
                                        {formatCurrency(workers.find((x) => x.id === workerId)?.dueGl ?? 0)}
                                      </span>
                                    </div>
                                  )}
                                  {operationalBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">Due (open-doc — studio / opening)</span>
                                      <span
                                        className={`text-xl font-bold tabular-nums shrink-0 ${glBalancesOk ? 'text-slate-300' : 'text-yellow-400'}`}
                                      >
                                        {formatCurrency(workers.find((x) => x.id === workerId)?.dueOp ?? 0)}
                                      </span>
                                    </div>
                                  )}
                                  {!glBalancesOk && !operationalBalancesOk && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">{selectedPartyLabel.dueLabel}</span>
                                      <span className="text-xl font-bold text-yellow-400 tabular-nums">{formatCurrency(selectedPartyDue ?? 0)}</span>
                                    </div>
                                  )}
                                </div>
                                {!glBalancesOk && (
                                  <p className="text-[10px] text-amber-500/90 flex items-start gap-1">
                                    <AlertCircle size={12} className="mt-0.5 shrink-0" />
                                    GL worker balances need <code className="text-amber-400/90">get_contact_party_gl_balances</code>; showing studio ledger or fallback.
                                  </p>
                                )}
                                {!operationalBalancesOk && glBalancesOk && (
                                  <p className="text-[10px] text-slate-500 flex items-start gap-1">
                                    <Info size={12} className="mt-0.5 shrink-0" />
                                    Open-doc totals unavailable — compare to Contacts when RPC is restored.
                                  </p>
                                )}
                                {amount > 0 && (selectedPartyDue ?? 0) > 0 && amount > (selectedPartyDue ?? 0) && (
                                  <div className="flex items-center gap-2 text-amber-400 text-xs bg-amber-500/10 border border-amber-500/20 rounded-lg p-2">
                                    <AlertCircle size={14} />
                                    <span>Amount exceeds unpaid ledger total — allowed if intentional.</span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {entryType === 'courier_payment' && selectedPartyLabel && (
                          <div className="bg-gradient-to-br from-gray-950/80 to-gray-900/50 border border-border rounded-xl p-4">
                            <div className="flex items-center justify-between mb-3">
                              <span className="text-xs font-medium text-muted-foreground">{selectedPartyLabel.entity} details</span>
                              <Badge variant="outline" className="border-cyan-500/40 text-cyan-300 bg-cyan-500/10">
                                {selectedPartyLabel.badge}
                              </Badge>
                            </div>
                            <Label className={labelClass}>Courier</Label>
                            <div className="relative">
                              <select
                                value={courierId}
                                onChange={(e) => {
                                  const c = couriers.find((x) => x.id === e.target.value);
                                  setCourierId(e.target.value);
                                  setCourierName(c?.name ?? '');
                                }}
                                className={`${inputClass} appearance-none pr-10`}
                              >
                                <option value="">Select courier</option>
                                {couriers.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                    {glBalancesOk && c.contact_id
                                      ? ` — Courier ${formatCurrency(c.dueOp)} · GL ${formatCurrency(c.dueGl)}`
                                      : c.dueOp > 0
                                        ? ` — due: ${formatCurrency(c.dueOp)}`
                                        : ''}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                            </div>
                            {courierId && (
                              <div className="mt-4 pt-4 border-t border-border space-y-2">
                                <p className="text-lg font-bold text-foreground">{courierName}</p>
                                <div className="space-y-2 pt-2 border-t border-border">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-xs text-muted-foreground">
                                      {selectedPartyLabel.dueLabel}
                                    </span>
                                    <span className="text-xl font-bold text-yellow-400 tabular-nums shrink-0">
                                      {formatCurrency(couriers.find((x) => x.id === courierId)?.dueOp ?? 0)}
                                    </span>
                                  </div>
                                  {glBalancesOk && Boolean(couriers.find((x) => x.id === courierId)?.contact_id) && (
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="text-xs text-muted-foreground">Due (GL — party AP)</span>
                                      <span className="text-xl font-bold text-slate-300 tabular-nums shrink-0">
                                        {formatCurrency(couriers.find((x) => x.id === courierId)?.dueGl ?? 0)}
                                      </span>
                                    </div>
                                  )}
                                </div>
                                {!courierSummaryOk && (
                                  <p className="text-[10px] text-amber-500/90 flex items-start gap-1">
                                    <AlertCircle size={12} className="mt-0.5 shrink-0" />
                                    Courier summary unavailable — showing COA liability when linked account exists.
                                  </p>
                                )}
                                {(couriers.find((c) => c.id === courierId)?.dueOp ?? 0) === 0 &&
                                  (couriers.find((c) => c.id === courierId)?.dueGl ?? 0) === 0 && (
                                  <p className="text-[10px] text-muted-foreground">
                                    No outstanding courier payable for this courier yet.
                                  </p>
                                )}
                                {amount > 0 && (selectedPartyDue ?? 0) > 0 && amount > (selectedPartyDue ?? 0) && (
                                  <div className="flex items-center gap-2 text-amber-400 text-xs bg-amber-500/10 border border-amber-500/20 rounded-lg p-2">
                                    <AlertCircle size={14} />
                                    <span>Amount exceeds unpaid courier total — allowed if intentional.</span>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {entryType === 'pure_journal' && (
                          <div className={cardInnerClass}>
                            <div className="mb-4 rounded-lg border border-border bg-muted/30 px-3 py-3 space-y-2">
                              <Label className={labelClass}>Party assist (optional)</Label>
                              <p className="text-[10px] text-muted-foreground leading-snug">
                                Choose a party, then the exact GL leaf (AP / AR / worker advance / worker payable /
                                courier / legacy). When more than one account is valid, you must pick — nothing is
                                chosen silently. Attribution is the account’s linked contact, not the description.
                              </p>
                              <div className="relative">
                                <select
                                  value={jeAssistContactId}
                                  onChange={(e) => {
                                    setJeAssistContactId(e.target.value);
                                    setJeAssistAccountId('');
                                  }}
                                  className={`${inputClass} appearance-none pr-10`}
                                >
                                  <option value="">Select party…</option>
                                  {jePartyContacts.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name} ({c.type})
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                              </div>
                              {jeAssistContactId ? (
                                <div className="relative">
                                  <select
                                    value={jeAssistAccountId}
                                    onChange={(e) => setJeAssistAccountId(e.target.value)}
                                    className={`${inputClass} appearance-none pr-10`}
                                  >
                                    <option value="">
                                      {listPartyJeAccountChoices(accounts, jeAssistContactId).length > 1
                                        ? 'Select account (required — multiple valid)…'
                                        : 'Select account…'}
                                    </option>
                                    {listPartyJeAccountChoices(accounts, jeAssistContactId).map((c: PartyJeAccountChoice) => (
                                      <option key={c.accountId} value={c.accountId}>
                                        {c.label}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                                </div>
                              ) : null}
                              <div className="flex flex-wrap items-center gap-2">
                                <select
                                  value={jeAssistSide}
                                  onChange={(e) => setJeAssistSide(e.target.value as 'debit' | 'credit')}
                                  className={`${inputClass} appearance-none pr-10 max-w-[10rem]`}
                                >
                                  <option value="debit">Debit leg</option>
                                  <option value="credit">Credit leg</option>
                                </select>
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  disabled={!jeAssistContactId}
                                  onClick={() => {
                                    const choices = listPartyJeAccountChoices(accounts, jeAssistContactId);
                                    if (choices.length === 0) {
                                      toast.error(
                                        'No active linked GL account for this party. Link an AP/AR/worker/courier leaf on CoA, or pick accounts manually.',
                                      );
                                      return;
                                    }
                                    let accountId = jeAssistAccountId;
                                    if (!accountId) {
                                      if (choices.length === 1) {
                                        accountId = choices[0].accountId;
                                      } else {
                                        const auto = resolvePartyLinkedAccountId(accounts, jeAssistContactId, {
                                          preferCanonical: true,
                                        });
                                        if (!auto) {
                                          toast.error(
                                            'This party has multiple valid accounts. Select the exact leaf (advance vs payable, AP vs legacy, etc.).',
                                          );
                                          return;
                                        }
                                        accountId = auto;
                                      }
                                    }
                                    if (jeAssistSide === 'debit') setDebitAccountId(accountId);
                                    else setCreditAccountId(accountId);
                                    setJeAssistAccountId(accountId);
                                    const acc = accounts.find((a) => a.id === accountId);
                                    toast.success(
                                      `Filled ${jeAssistSide} with ${acc?.code || accountId.slice(0, 8)}`,
                                    );
                                  }}
                                >
                                  Apply to {jeAssistSide}
                                </Button>
                              </div>
                            </div>
                            <AccountPickerFieldLabel className={labelClass} base="Debit account" drCr="Dr" inOut="IN" />
                            <div className="mb-4">
                              <SearchableAccountSelect
                                accounts={accounts}
                                value={debitAccountId}
                                onChange={setDebitAccountId}
                                placeholder="Select debit account"
                                preferCanonicalPartySubledgers={false}
                                formatOptionLabel={(a) =>
                                  formatAccountSelectOptionLabel(a, {
                                    postingSide: 'debit',
                                    balance: glBalanceByAccountId.get(a.id) ?? 0,
                                    formatBalance: formatCurrency,
                                    includeGlBalance: true,
                                  })
                                }
                              />
                            </div>
                            <AccountPickerFieldLabel className={labelClass} base="Credit account" drCr="Cr" inOut="OUT" />
                            <div>
                              <SearchableAccountSelect
                                accounts={accounts}
                                value={creditAccountId}
                                onChange={setCreditAccountId}
                                placeholder="Select credit account"
                                preferCanonicalPartySubledgers={false}
                                formatOptionLabel={(a) =>
                                  formatAccountSelectOptionLabel(a, {
                                    postingSide: 'credit',
                                    balance: glBalanceByAccountId.get(a.id) ?? 0,
                                    formatBalance: formatCurrency,
                                    includeGlBalance: true,
                                  })
                                }
                              />
                            </div>
                            {(debitAccountId || creditAccountId) && (
                              <div className="mt-3 space-y-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs">
                                {debitAccountId && (
                                  <div className="flex justify-between gap-2 text-muted-foreground">
                                    <span>Debit (GL balance)</span>
                                    <span className="font-mono text-emerald-400 tabular-nums">
                                      {formatCurrency(glBalanceByAccountId.get(debitAccountId) ?? 0)}
                                    </span>
                                  </div>
                                )}
                                {creditAccountId && (
                                  <div className="flex justify-between gap-2 text-muted-foreground">
                                    <span>Credit (GL balance)</span>
                                    <span className="font-mono text-emerald-400 tabular-nums">
                                      {formatCurrency(glBalanceByAccountId.get(creditAccountId) ?? 0)}
                                    </span>
                                  </div>
                                )}
                                {(accounts.find((a) => a.id === debitAccountId)?.linked_contact_id ||
                                  accounts.find((a) => a.id === creditAccountId)?.linked_contact_id) && (
                                  <p className="text-[10px] text-muted-foreground pt-1 border-t border-border/60">
                                    Party attribution uses each account’s linked contact (not name matching).
                                  </p>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {entryType === 'expense_payment' && (
                          <div className={cardInnerClass}>
                            <Label className={labelClass}>Expense category</Label>
                            <div className="relative mb-3">
                              <select
                                value={mainExpenseCategoryId}
                                onChange={(e) => {
                                  setMainExpenseCategoryId(e.target.value);
                                  setSubExpenseCategoryId('');
                                  setLeafExpenseCategoryId('');
                                }}
                                className={`${inputClass} appearance-none pr-10`}
                              >
                                <option value="">Select main category</option>
                                {expenseCategoryTree.map((c) => (
                                  <option key={c.id} value={c.id}>
                                    {c.name}
                                  </option>
                                ))}
                              </select>
                              <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                            </div>
                            {expenseSubOptions.length > 0 && (
                              <div className="relative mb-3">
                                <Label className={labelClass}>Sub category</Label>
                                <select
                                  value={subExpenseCategoryId}
                                  onChange={(e) => {
                                    setSubExpenseCategoryId(e.target.value);
                                    setLeafExpenseCategoryId('');
                                  }}
                                  className={`${inputClass} appearance-none pr-10`}
                                >
                                  <option value="">— {selectedExpenseMain?.name} (main)</option>
                                  {expenseSubOptions.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown className="absolute right-3 top-[2.4rem] -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                              </div>
                            )}
                            {expenseLeafOptions.length > 0 && (
                              <div className="relative mb-3">
                                <Label className={labelClass}>Detail category</Label>
                                <select
                                  value={leafExpenseCategoryId}
                                  onChange={(e) => setLeafExpenseCategoryId(e.target.value)}
                                  className={`${inputClass} appearance-none pr-10`}
                                >
                                  <option value="">— {selectedExpenseSub?.name ?? selectedExpenseMain?.name} (parent)</option>
                                  {expenseLeafOptions.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                                <ChevronDown className="absolute right-3 top-[2.4rem] -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                              </div>
                            )}
                            {isExpenseSalary && (
                              <>
                                <Label className={labelClass}>Employee / User</Label>
                                <div className="relative mb-4">
                                  <select
                                    value={expenseSalaryUserId}
                                    onChange={(e) => {
                                      const u = salaryUsers.find((x) => x.id === e.target.value);
                                      setExpenseSalaryUserId(e.target.value);
                                      setExpenseSalaryUserName(u?.full_name ?? '');
                                    }}
                                    className={`${inputClass} appearance-none pr-10`}
                                  >
                                    <option value="">Select employee</option>
                                    {salaryUsers.map((u) => (
                                      <option key={u.id} value={u.id}>
                                        {u.full_name}
                                      </option>
                                    ))}
                                  </select>
                                  <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" size={18} />
                                </div>
                                <div className="grid grid-cols-2 gap-3 mb-4">
                                  <div>
                                    <Label className={labelClass}>Bonus</Label>
                                    <Input type="number" min={0} step="0.01" value={expenseBonus || ''} onChange={(e) => setExpenseBonus(parseFloat(e.target.value) || 0)} className={inputClass} />
                                  </div>
                                  <div>
                                    <Label className={labelClass}>Deduction</Label>
                                    <Input type="number" min={0} step="0.01" value={expenseDeduction || ''} onChange={(e) => setExpenseDeduction(parseFloat(e.target.value) || 0)} className={inputClass} />
                                  </div>
                                </div>
                              </>
                            )}
                          </div>
                        )}

                        {/* Amount — prominent like UnifiedPaymentDialog */}
                        <div className={cardInnerClass}>
                          <Label className={labelClass}>
                            Amount <span className="text-red-400">*</span>
                          </Label>
                          <div className="relative">
                            <span className="absolute left-4 top-1/2 -translate-y-1/2 text-muted-foreground text-lg font-semibold">{currencyPrefix}</span>
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={amount === 0 ? '' : amount}
                              onChange={(e) => setAmount(parseFloat(e.target.value) || 0)}
                              placeholder="0.00"
                              className="w-full bg-card border-2 border-border rounded-lg pl-14 pr-4 py-3 text-foreground text-xl font-bold placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-colors"
                            />
                          </div>
                          {entryType === 'customer_receipt' &&
                            customerId &&
                            amount > 0 &&
                            (selectedPartyDue ?? 0) > 0 &&
                            amount <= (selectedPartyDue ?? 0) && (
                              <div className="flex items-center justify-between mt-2 text-xs">
                                <span className="text-muted-foreground">Remaining receivable (after this)</span>
                                <span className="text-[var(--erp-money-positive)] font-semibold">{formatCurrency(Math.max(0, (selectedPartyDue ?? 0) - amount))}</span>
                              </div>
                            )}
                        </div>

                        {(entryType === 'customer_receipt' ||
                          entryType === 'supplier_payment' ||
                          entryType === 'worker_payment' ||
                          entryType === 'expense_payment' ||
                          entryType === 'courier_payment') && (
                          <div className={cardInnerClass}>
                            <Label className={labelClass}>
                              Payment method <span className="text-red-400">*</span>
                            </Label>
                            <div className="grid grid-cols-3 gap-2">
                              {(['Cash', 'Bank', 'Mobile Wallet'] as const).map((m) => (
                                <button
                                  key={m}
                                  type="button"
                                  onClick={() => setPaymentMethod(m)}
                                  className={`flex flex-col items-center justify-center gap-1.5 p-2.5 rounded-lg border-2 transition-all ${
                                    paymentMethod === m ? 'border-blue-500 bg-blue-500/10' : 'border-border bg-muted/40 hover:border-gray-600'
                                  }`}
                                >
                                  {m === 'Cash' && <Wallet size={18} className={paymentMethod === m ? 'text-blue-400' : 'text-muted-foreground'} />}
                                  {m === 'Bank' && <Building2 size={18} className={paymentMethod === m ? 'text-blue-400' : 'text-muted-foreground'} />}
                                  {m === 'Mobile Wallet' && <CreditCard size={18} className={paymentMethod === m ? 'text-blue-400' : 'text-muted-foreground'} />}
                                  <span className={`text-xs font-medium ${paymentMethod === m ? 'text-blue-400' : 'text-muted-foreground'}`}>
                                    {m === 'Mobile Wallet' ? 'Wallet' : m}
                                  </span>
                                </button>
                              ))}
                            </div>
                          </div>
                        )}

                        {(entryType === 'customer_receipt' ||
                          entryType === 'supplier_payment' ||
                          entryType === 'worker_payment' ||
                          entryType === 'expense_payment' ||
                          entryType === 'courier_payment') && (
                          <div className={cardInnerClass}>
                            <AccountPickerFieldLabel
                              className={labelClass}
                              base="Payment account"
                              drCr={entryType === 'customer_receipt' ? 'Dr' : 'Cr'}
                              inOut={entryType === 'customer_receipt' ? 'IN' : 'OUT'}
                              required
                            />
                            <div>
                              <SearchableAccountSelect
                                accounts={paymentAccounts}
                                value={paymentAccountId}
                                onChange={setPaymentAccountId}
                                placeholder="Select payment account"
                                formatOptionLabel={(a) =>
                                  formatAccountSelectOptionLabel(a, {
                                    postingSide: entryType === 'customer_receipt' ? 'debit' : 'credit',
                                    balance: glBalanceByAccountId.get(a.id) ?? 0,
                                    formatBalance: formatCurrency,
                                    includeGlBalance: true,
                                  })
                                }
                              />
                            </div>
                            {paymentAccountId &&
                              (() => {
                                const bal = glBalanceByAccountId.get(paymentAccountId) ?? 0;
                                const acc = accounting.accounts.find((x) => x.id === paymentAccountId);
                                if (!acc) return null;
                                if (amount > bal && amount > 0) {
                                  return (
                                    <div className="space-y-2 mt-3">
                                      <div className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2">
                                        <span className="text-xs text-muted-foreground">Account balance (GL)</span>
                                        <span className="text-sm font-bold text-emerald-400 tabular-nums">{formatCurrency(bal)}</span>
                                      </div>
                                      <div className="flex items-center gap-2 text-orange-400 text-xs bg-orange-500/10 border border-orange-500/20 rounded-lg p-2">
                                        <AlertCircle size={14} />
                                        <span>Payment amount exceeds this account&apos;s GL (journal) balance.</span>
                                      </div>
                                    </div>
                                  );
                                }
                                return (
                                  <div className="mt-3 space-y-2">
                                    <div className="text-xs text-muted-foreground">
                                      Selected: <span className="text-foreground font-medium">{acc.name}</span>
                                    </div>
                                    <div className="flex items-center justify-between rounded-lg border border-emerald-500/20 bg-emerald-500/5 px-3 py-2">
                                      <span className="text-xs text-muted-foreground">Account balance (GL)</span>
                                      <span className="text-base font-bold text-emerald-400 tabular-nums">{formatCurrency(bal)}</span>
                                    </div>
                                  </div>
                                );
                              })()}
                          </div>
                        )}
                      </div>

                      {/* RIGHT — date, notes, preview */}
                      <div className="space-y-4">
                        <div className={cardInnerClass}>
                          <Label className={labelClass}>
                            Entry date &amp; time <span className="text-red-400">*</span>
                          </Label>
                          <DateTimePicker
                            value={entryDateTime}
                            onChange={(v) => setEntryDateTime(v || entryDateTime)}
                            required
                          />
                        </div>

                        {showEntryAttachments && (
                          <div className={cardInnerClass}>
                            <Label className={labelClass}>Attachments (Optional)</Label>
                            <div
                              tabIndex={0}
                              role="button"
                              className="outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg"
                              onPaste={(e) => {
                                handleAttachmentPaste(e, (files) => void mergeEntryAttachmentFiles(files), {
                                  maxBytes: ATTACHMENT_MAX_BYTES,
                                  imageRawCapBytes: RAW_IMAGE_PROCESS_CAP_BYTES,
                                });
                              }}
                              onDragOver={(e) => {
                                e.preventDefault();
                                e.currentTarget.classList.add('ring-2', 'ring-blue-500/50');
                              }}
                              onDragLeave={(e) => {
                                e.currentTarget.classList.remove('ring-2', 'ring-blue-500/50');
                              }}
                              onDrop={(e) => {
                                e.preventDefault();
                                e.currentTarget.classList.remove('ring-2', 'ring-blue-500/50');
                                const list = e.dataTransfer?.files;
                                if (list?.length) void mergeEntryAttachmentFiles(Array.from(list));
                              }}
                            >
                              <label className="block cursor-pointer">
                                <div className="border-2 border-dashed border-border rounded-lg p-4 hover:border-blue-500 hover:bg-muted/40 transition-all text-center">
                                  <Upload className="mx-auto mb-2 text-muted-foreground" size={24} />
                                  <p className="text-xs text-muted-foreground mb-0.5">
                                    <span className="text-blue-400 font-medium">Click to upload</span>, drag and drop, or paste image
                                  </p>
                                  <p className="text-xs text-muted-foreground">{isProcessingEntryAttachments ? 'Compressing…' : 'PDF, PNG, JPG up to 10MB · Paste (Ctrl+V)'}</p>
                                </div>
                                <input
                                  type="file"
                                  multiple
                                  className="hidden"
                                  accept=".pdf,.png,.jpg,.jpeg"
                                  onChange={(e) => {
                                    void (async () => {
                                      const list = e.target.files;
                                      if (!list?.length) return;
                                      await mergeEntryAttachmentFiles(Array.from(list));
                                      e.target.value = '';
                                    })();
                                  }}
                                />
                              </label>
                            </div>
                            {entryAttachmentFiles.length > 0 && (
                              <div className="mt-3 space-y-2">
                                {entryAttachmentFiles.map((file, index) => (
                                  <div
                                    key={`${file.name}-${index}`}
                                    className="flex items-center justify-between bg-card border border-border rounded-lg p-2"
                                  >
                                    <div className="flex items-center gap-2 flex-1 min-w-0">
                                      <FileText className="text-blue-400 flex-shrink-0" size={16} />
                                      <div className="min-w-0 flex-1">
                                        <p className="text-xs text-foreground font-medium truncate">{file.name}</p>
                                        <p className="text-xs text-muted-foreground">{(file.size / 1024).toFixed(1)} KB</p>
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => setEntryAttachmentFiles((prev) => prev.filter((_, i) => i !== index))}
                                      className="text-red-400 hover:text-red-300 p-1 hover:bg-red-500/10 rounded transition-colors flex-shrink-0"
                                      aria-label={`Remove ${file.name}`}
                                    >
                                      <Trash2 size={14} />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <div className={cardInnerClass}>
                          <Label className={labelClass}>Description / Notes</Label>
                          <Textarea
                            value={description}
                            onChange={(e) => setDescription(e.target.value)}
                            placeholder="Optional remarks…"
                            rows={5}
                            className="w-full bg-card border-2 border-border rounded-lg px-3 py-2 text-sm text-foreground placeholder-gray-600 focus:outline-none focus:border-blue-500 transition-colors resize-none min-h-[120px]"
                          />
                        </div>

                        <div className="bg-gradient-to-br from-blue-950/30 to-gray-900/50 border border-blue-900/30 rounded-xl p-4 flex items-start gap-3">
                          <Info className="w-5 h-5 text-blue-400 flex-shrink-0 mt-0.5" />
                          <div className="text-sm">
                            <p className="font-semibold text-foreground mb-1.5">Posting preview</p>
                            <ul className="text-muted-foreground space-y-1 text-xs">
                              <li className="flex items-center gap-2">
                                <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                                {preview.paymentRow ? 'Payments row (Roznamcha)' : 'No payments row'}
                              </li>
                              <li className="flex items-center gap-2">
                                <span className="w-1.5 h-1.5 rounded-full bg-blue-400" />
                                Journal entry
                              </li>
                              {preview.ledgerSync && (
                                <li className="flex items-center gap-2">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                  Sync → {preview.ledgerSync}
                                </li>
                              )}
                            </ul>
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 pt-5 mt-5 border-t border-border">
                      <div className="text-xs text-muted-foreground min-w-0">
                        {entryAttachmentFiles.length > 0 ? (
                          <span className="flex items-center gap-1.5">
                            <FileText size={12} />
                            {entryAttachmentFiles.length} new file{entryAttachmentFiles.length > 1 ? 's' : ''}
                          </span>
                        ) : (
                          <p className="text-muted-foreground hidden sm:block">Esc to close · double-entry enforced in service layer</p>
                        )}
                      </div>
                      <div className="flex gap-3 ml-auto shrink-0">
                        <Button variant="outline" className="border-border text-muted-foreground hover:bg-muted px-5" onClick={onClose} disabled={saving}>
                          Cancel
                        </Button>
                        <Button className="bg-blue-600 hover:bg-blue-500 text-white min-w-[140px] font-semibold" onClick={handleSubmit} disabled={saving || !canSave || Boolean(editLoadError)}>
                          {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Check className="w-4 h-4 mr-2" />}
                          {isEditMode ? 'Save changes' : 'Save entry'}
                        </Button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null;
}
