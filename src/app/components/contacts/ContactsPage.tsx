import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { 
  Search, Filter, Download, Upload, Users, DollarSign, TrendingUp, 
  MoreVertical, Eye, Edit, Trash2, FileText, X, Phone, Mail, MapPin,
  Check, User, AlertCircle, Briefcase, CheckCircle, Clock, UserCheck, Loader2,
  Scale, BarChart3, Shield, HelpCircle,
} from 'lucide-react';
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Badge } from "@/app/components/ui/badge";
import { Avatar, AvatarFallback } from "@/app/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/app/components/ui/dropdown-menu";
import { cn } from "@/app/components/ui/utils";
import { useNavigation } from '@/app/context/NavigationContext';
import { useSupabase } from '@/app/context/SupabaseContext';
import { StatementLink } from '@/app/components/reports/statement-quick-view/StatementQuickViewProvider';
import { statementChoices } from '@/app/components/reports/statement-quick-view/statementQuickViewState';
import { contactService } from '@/app/services/contactService';
import { branchService, type Branch } from '@/app/services/branchService';
import { accountingReportsService } from '@/app/services/accountingReportsService';
import type { TrialBalanceRow } from '@/app/services/accountingReportsService';
import {
  getCompanyReconciliationSnapshot,
  type CompanyReconciliationSnapshot,
} from '@/app/services/contactBalanceReconciliationService';
import { UnifiedPaymentDialog } from '@/app/components/shared/UnifiedPaymentDialog';
import { AddEntryV2 } from '@/app/components/accounting/AddEntryV2';
import { ViewContactProfile } from './ViewContactProfile';
import { ImportContactsModal } from './ImportContactsModal';
import { toast } from 'sonner';
import { formatCurrency } from '@/app/utils/formatCurrency';
import { supabase } from '@/lib/supabase';
import { CONTACT_BALANCES_REFRESH_EVENT } from '@/app/lib/contactBalancesRefresh';
import { CONTACTS_PARTY_DRILLDOWN_KEY } from '@/app/lib/contactsPartyDrilldown';
import {
  safeSessionStorageGetItem,
  safeSessionStorageRemoveItem,
  safeSessionStorageSetItem,
} from '@/app/lib/safeBrowserStorage';
import {
  DATA_INVALIDATED_EVENT,
  type DataInvalidationDetail,
  shouldAcceptInvalidation,
} from '@/app/lib/dataInvalidationBus';
import { shouldRunFocusRefresh } from '@/app/lib/focusRefreshPolicy';
import { workerRoleCatalogService } from '@/app/services/workerRoleCatalogService';
import { getWorkerRoleLabel, type WorkerRoleOption } from '@/app/lib/workerRoles';
import { Pagination } from '@/app/components/ui/pagination';
import { CustomSelect } from '@/app/components/ui/custom-select';
import { BackgroundSyncBar } from '@/app/components/ui/BackgroundSyncBar';
import { useListBackgroundRefresh } from '@/app/hooks/useListBackgroundRefresh';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/app/components/ui/alert-dialog";

type ContactType = 'all' | 'customers' | 'suppliers' | 'workers';
type BalanceType = 'all' | 'due' | 'paid';
type StatusType = 'all' | 'active' | 'inactive' | 'onhold';

interface Contact {
  id: number;
  uuid: string; // Supabase UUID
  name: string;
  code: string;
  type: 'customer' | 'supplier' | 'worker' | 'both' | 'money_exchange';
  workerRole?: string;
  email: string;
  phone: string;
  receivables: number;
  payables: number;
  netBalance: number;
  status: 'active' | 'inactive' | 'onhold';
  /** contacts.branch_id — used for filter; must match branch filter option values (UUID). */
  branchId: string | null;
  /** Resolved display name from branches table (not raw UUID). */
  branch: string;
  address?: string;
  lastTransaction?: string;
  is_system_generated?: boolean;
  system_type?: string;
  is_default?: boolean;
  referralCode?: string | null;
  leadSource?: string | null;
  leadStatus?: string | null;
  createdFrom?: string | null;
}

function isPendingPublicLead(contact: Contact): boolean {
  return contact.createdFrom === 'public_form' && contact.leadStatus === 'New';
}

function getContactDisplayRef(contact: Contact): string {
  if (contact.code && contact.code !== '—') return contact.code;
  if (contact.referralCode?.trim()) return `Ref: ${contact.referralCode.trim()}`;
  return '—';
}

const builtinWorkerRoleLabels: Record<string, string> = {
  'tailor': 'Tailor',
  'stitching-master': 'Stitching Master',
  'cutter': 'Cutter',
  'hand-worker': 'Hand Worker',
  'dyer': 'Dyer',
  'helper': 'Helper / Labour',
  'embroidery': 'Embroidery',
};

/** GL row amount vs party-attributed GL slice consistency check for row badge. */
const OP_VS_PARTY_GL_TOL = 1.01;

/** Dev-only: set localStorage DEBUG_CONTACT_BALANCE_TRACE to a contact UUID to log balance source per load. */
function readDebugContactBalanceTraceId(): string | null {
  if (!import.meta.env?.DEV || typeof localStorage === 'undefined') return null;
  try {
    const v = localStorage.getItem('DEBUG_CONTACT_BALANCE_TRACE')?.trim();
    return v && v.length >= 32 ? v : null;
  } catch {
    return null;
  }
}

/** Dev: set localStorage DEBUG_CONTACTS_RECEIPT_EDIT=1 to trace receipt-edit / balance merge (Salar-focused). */
function debugContactsReceiptEditEnabled(): boolean {
  return Boolean(import.meta.env?.DEV && typeof localStorage !== 'undefined' && localStorage.getItem('DEBUG_CONTACTS_RECEIPT_EDIT') === '1');
}

function partyGlMismatchFlags(
  contact: Contact,
  gl: { glArReceivable: number; glApPayable: number; glWorkerPayable: number } | undefined
): { receivables: boolean; payables: boolean } {
  if (!gl) return { receivables: false, payables: false };
  let receivables = false;
  let payables = false;
  if (contact.type === 'customer' || contact.type === 'both') {
    receivables =
      Math.abs(Number(contact.receivables) - Math.max(0, Number(gl.glArReceivable) || 0)) >= OP_VS_PARTY_GL_TOL;
  }
  if (contact.type === 'supplier' || contact.type === 'both' || contact.type === 'money_exchange') {
    payables =
      Math.abs(Number(contact.payables) - Math.max(0, Number(gl.glApPayable) || 0)) >= OP_VS_PARTY_GL_TOL;
  }
  if (contact.type === 'worker') {
    payables =
      Math.abs(Number(contact.payables) - Math.max(0, Number(gl.glWorkerPayable) || 0)) >= OP_VS_PARTY_GL_TOL;
  }
  return { receivables, payables };
}

type ContactPartyGlRow = { glArReceivable: number; glApPayable: number; glWorkerPayable: number };

/** Signed party GL for secondary line / recon (not clamped — nets with credits on 1100/2000). */
function contactPartyGlReceivableSigned(
  contact: Contact,
  partyGlByContactId: Map<string, ContactPartyGlRow> | null
): number | null {
  if (!partyGlByContactId?.size) return null;
  if (contact.type !== 'customer' && contact.type !== 'both') return null;
  const gl = partyGlByContactId.get(String(contact.uuid));
  if (!gl) return null;
  return Number(gl.glArReceivable) || 0;
}

function contactPartyGlPayableSigned(
  contact: Contact,
  partyGlByContactId: Map<string, ContactPartyGlRow> | null
): number | null {
  if (!partyGlByContactId?.size) return null;
  const gl = partyGlByContactId.get(String(contact.uuid));
  if (!gl) return null;
  if (contact.type === 'worker') return Number(gl.glWorkerPayable) || 0;
  if (contact.type === 'supplier' || contact.type === 'both' || contact.type === 'money_exchange') {
    return Number(gl.glApPayable) || 0;
  }
  return null;
}

export const ContactsPage = () => {
  const { openDrawer, setCurrentView, createdContactId, setCreatedContactId, openPartyLedger, openLedgerStatementV2 } = useNavigation();
  const { companyId, branchId, userRole } = useSupabase();
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [mergedWorkerRoles, setMergedWorkerRoles] = useState<WorkerRoleOption[]>([]);
  /** True until first contact list is ready to show (before / without balance RPC). */
  const [listLoading, setListLoading] = useState(false);
  /** True while RPC or sales/purchase merge updates receivables/payables. */
  const [balancesLoading, setBalancesLoading] = useState(false);
  /** GL snapshot for AR/AP vs subledger reconciliation (journal, life-to-date). */
  const [glArAp, setGlArAp] = useState<{
    ar: TrialBalanceRow | null;
    ap: TrialBalanceRow | null;
    apNetCredit: number | null;
    wp: TrialBalanceRow | null;
    wpNetCredit: number | null;
    cashBankNetDrMinusCr: number | null;
  } | null>(null);
  const [reconSnapshot, setReconSnapshot] = useState<CompanyReconciliationSnapshot | null>(null);
  /** GL-only row amounts from get_contact_party_gl_balances. */
  const [operationalEngine, setOperationalEngine] = useState<'gl' | null>(null);
  const [operationalReasonTag, setOperationalReasonTag] = useState<'ok' | 'rpc_missing' | 'rpc_empty' | null>(null);
  /** Party-attributed GL slice per contact (optional compare-only; does not drive row numbers). */
  const [partyGlByContactId, setPartyGlByContactId] = useState<Map<
    string,
    { glArReceivable: number; glApPayable: number; glWorkerPayable: number }
  > | null>(null);
  /** Balance phase timed out — do not show opening-only/partial numbers as final. */
  const [balancesStale, setBalancesStale] = useState(false);
  const [activeTab, setActiveTab] = useState<ContactType>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  
  // Action states
  const [selectedContact, setSelectedContact] = useState<Contact | null>(null);
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  /** Customer receipt vs supplier payment when opening Add Entry V2 from this page (incl. `both` contacts). */
  const [paymentFlowMode, setPaymentFlowMode] = useState<'customer_receipt' | 'supplier_payment' | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  /** Row-level delete in progress (UUID) — avoids full-table skeleton on delete refresh. */
  const [deletingContactUuid, setDeletingContactUuid] = useState<string | null>(null);
  const [editContactOpen, setEditContactOpen] = useState(false);
  const [viewProfileOpen, setViewProfileOpen] = useState(false);
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [leadFilter, setLeadFilter] = useState<'all' | 'pending'>('all');
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [approvingLead, setApprovingLead] = useState(false);
  const [assigningReferenceId, setAssigningReferenceId] = useState<string | null>(null);
  const filterRef = useRef<HTMLDivElement>(null);
  const filterTriggerRef = useRef<HTMLButtonElement>(null);
  /** Throttle accounting-domain invalidations (journal storms) so Contacts does not refetch on every JE reload. */
  const lastAccountingContactsInvalidationRef = useRef(0);
  const loadContactsInProgressRef = useRef(false);
  const queuedReloadRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** If refresh is requested while a load runs, run one more load when the current one finishes. */
  const pendingContactsBalanceRefreshRef = useRef(false);
  /** Incremented on each loadContacts start; stale async RPC/fallback must not call setContacts after a newer load began. */
  const loadContactsGenerationRef = useRef(0);
  const loadContactsRef = useRef<() => Promise<void>>(async () => {});
  const [filterPosition, setFilterPosition] = useState({ top: 0, left: 0 });
  const [companyBranches, setCompanyBranches] = useState<Branch[]>([]);
  const {
    beginFetch: beginContactsFetch,
    markInitialComplete: markContactsInitialComplete,
    reset: resetContactsListRefresh,
    isBackgroundRefreshing: contactsBackgroundRefreshing,
  } = useListBackgroundRefresh();

  const queueSmartReload = useCallback(() => {
    if (!companyId) return;
    if (queuedReloadRef.current) return;
    queuedReloadRef.current = setTimeout(() => {
      queuedReloadRef.current = null;
      void loadContactsRef.current();
    }, 1100);
  }, [companyId]);

  useEffect(() => {
    if (!companyId) {
      setCompanyBranches([]);
      return;
    }
    branchService.getBranchesCached(companyId).then(setCompanyBranches).catch(() => setCompanyBranches([]));
  }, [companyId]);

  useEffect(() => {
    resetContactsListRefresh();
  }, [companyId, resetContactsListRefresh]);

  const getBranchLabel = useCallback(
    (bid: string | null | undefined) => {
      if (!bid) return 'Unassigned';
      const b = companyBranches.find((x) => x.id === bid);
      return (b?.name && String(b.name).trim()) || `Branch ${String(bid).slice(0, 8)}…`;
    },
    [companyBranches]
  );

  const getBranchLabelRef = useRef(getBranchLabel);
  getBranchLabelRef.current = getBranchLabel;

  // Convert Supabase contact to app format. Phase-1 keeps operational amounts neutral (0/0)
  // until canonical RPC balances load; this avoids showing fallback/test math as final balances.
  const convertFromSupabaseContact = useCallback(
    (
      supabaseContact: any,
      index: number,
      _sales: any[],
      _purchases: any[],
      /** Same id as contact (type=worker); studio stores payables on workers + worker_ledger */
      workerBalanceByContactId?: Map<string, number>
    ): Contact => {
    // Determine contact type (worker | supplier | customer | both)
    const isWorker = supabaseContact.type === 'worker';
      const isSupplier = supabaseContact.type === 'supplier' || supabaseContact.type === 'both' || supabaseContact.type === 'money_exchange';
      const contactType: 'customer' | 'supplier' | 'worker' | 'both' | 'money_exchange' =
        supabaseContact.type === 'money_exchange'
          ? 'money_exchange'
          : supabaseContact.type === 'both'
            ? 'both'
            : isWorker
              ? 'worker'
              : isSupplier
                ? 'supplier'
                : 'customer';

    const receivables = 0;

    // Payables in phase-1 are also neutral (0/0) until RPC load completes.
    let payables = 0;
    if (isWorker && workerBalanceByContactId?.has(String(supabaseContact.id))) {
      payables = 0;
    }

    // Use DB code only (global sequence); no frontend-generated CUS-001
    const code = supabaseContact.code != null && String(supabaseContact.code).trim() !== ''
      ? String(supabaseContact.code).trim()
      : '—';

    // Map status
    let status: 'active' | 'inactive' | 'onhold' = 'active';
    if (!supabaseContact.is_active) {
      status = 'inactive';
    } else if (supabaseContact.status === 'onhold') {
      status = 'onhold';
    }

    return {
      id: index + 1, // Display ID
      uuid: String(supabaseContact.id ?? ''), // Supabase UUID (normalized)
      name: supabaseContact.name || '',
      code,
      type: contactType,
      workerRole: supabaseContact.worker_role as string | undefined,
      email: supabaseContact.email || '-',
      phone: supabaseContact.phone || supabaseContact.mobile || '-',
      receivables,
      payables,
      netBalance: receivables - payables,
      status,
      branchId: supabaseContact.branch_id ? String(supabaseContact.branch_id) : null,
      branch: getBranchLabelRef.current(supabaseContact.branch_id),
      address: supabaseContact.address,
      lastTransaction: supabaseContact.updated_at ? new Date(supabaseContact.updated_at).toISOString().split('T')[0] : undefined,
      is_system_generated: supabaseContact.is_system_generated || false,
      system_type: supabaseContact.system_type || undefined,
      referralCode: (supabaseContact.referral_code as string) || null,
      leadSource: (supabaseContact.lead_source as string) || null,
      leadStatus: (supabaseContact.lead_status as string) || null,
      createdFrom: (supabaseContact.created_from as string) || null,
    };
  }, []);

  const canApproveLeads = ['admin', 'manager', 'accountant'].includes(String(userRole || '').toLowerCase());

  const pendingLeadCount = useMemo(
    () => contacts.filter(isPendingPublicLead).length,
    [contacts]
  );

  const handleApproveLead = async () => {
    if (!selectedContact?.uuid) return;
    setApprovingLead(true);
    try {
      const result = await contactService.approvePublicLead(selectedContact.uuid);
      if (result.success) {
        toast.success(result.code ? `Lead approved — ${result.code}` : 'Lead approved');
        setApproveDialogOpen(false);
        setViewProfileOpen(false);
        setSelectedContact(null);
        await refreshContacts();
      } else {
        toast.error(result.error || 'Could not approve lead');
      }
    } catch (e: unknown) {
      toast.error((e as { message?: string })?.message || 'Could not approve lead');
    } finally {
      setApprovingLead(false);
    }
  };

  const handleAssignReference = async (contact: Contact) => {
    const contactUuid = contact.uuid || String(contact.id);
    if (!contactUuid || contactUuid === 'undefined') return;
    setAssigningReferenceId(contactUuid);
    try {
      const result = await contactService.assignContactReferenceNumber(contactUuid);
      if (result.success) {
        toast.success(
          result.alreadyAssigned
            ? `Reference already set — ${result.code}`
            : `Reference assigned — ${result.code}`,
        );
        await refreshContacts();
      } else {
        toast.error(result.error || 'Could not assign reference number');
      }
    } catch (e: unknown) {
      toast.error((e as { message?: string })?.message || 'Could not assign reference number');
    } finally {
      setAssigningReferenceId(null);
    }
  };

  /**
   * When branch names load after contacts, refresh labels only — never during list/balance fetch
   * (avoids interleaving with phase1/phase2 and looking like a stale operational overwrite).
   */
  useEffect(() => {
    if (!companyBranches.length || listLoading || balancesLoading) return;
    setContacts((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((c) => {
        const nb = getBranchLabel(c.branchId);
        if (nb === c.branch) return c;
        changed = true;
        return { ...c, branch: nb };
      });
      return changed ? next : prev;
    });
  }, [companyBranches, getBranchLabel, listLoading, balancesLoading]);

  // Load contacts in two phases: (1) contacts list fast, (2) receivables/payables from RPC or merged sales/purchases
  const loadContacts = useCallback(async () => {
    if (!companyId) {
      setListLoading(false);
      setBalancesLoading(false);
      return;
    }
    if (loadContactsInProgressRef.current) {
      pendingContactsBalanceRefreshRef.current = true;
      return;
    }
    loadContactsInProgressRef.current = true;
    const myGen = ++loadContactsGenerationRef.current;
    const debugTraceId = readDebugContactBalanceTraceId();

    const timeoutMs = 25000;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error('Request timed out')), timeoutMs);
    });
    const clearBalanceTimeout = () => {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    };

    try {
      const fetchMode = beginContactsFetch();
      if (fetchMode.mode === 'initial') {
        setListLoading(true);
      }
      setBalancesLoading(false);
      setBalancesStale(false);
      setOperationalEngine(null);
      setOperationalReasonTag(null);
      setPartyGlByContactId(null);

      const [, contactsData] = await Promise.all([
        contactService.ensureDefaultWalkingCustomerForCompany(companyId),
        contactService.getAllContacts(companyId),
      ]);
      if (!contactsData?.length) {
        setContacts([]);
        setListLoading(false);
        setBalancesLoading(false);
        clearBalanceTimeout();
        return;
      }

      // P1-3: workers.current_balance is no longer maintained — derive from GL ledger.
      // Matches getWorkersWithStats() pendingAmount: sum of worker_ledger_entries where status != 'paid'.
      const { data: ledgerRows } = await supabase
        .from('worker_ledger_entries')
        .select('worker_id, amount, status')
        .eq('company_id', companyId)
        .or('status.neq.paid,status.is.null');
      const workerBalMap = new Map<string, number>();
      (ledgerRows || []).forEach((row: { worker_id: string; amount?: number | null }) => {
        const prev = workerBalMap.get(String(row.worker_id)) || 0;
        workerBalMap.set(String(row.worker_id), prev + (Number(row.amount) || 0));
      });

      if (myGen !== loadContactsGenerationRef.current) {
        clearBalanceTimeout();
        return;
      }

      // Phase 1: show contacts immediately with opening-only numbers; balance columns stay skeleton until phase 2
      const phase1Contacts: Contact[] = contactsData.map((c: any, index: number) =>
        convertFromSupabaseContact(c, index, [], [], workerBalMap)
      );
      if (debugTraceId) {
        const row = phase1Contacts.find((c) => c.uuid === debugTraceId);
        if (row) {
          console.log('[CONTACTS BALANCE TRACE]', {
            contactId: debugTraceId,
            source: 'phase1_opening_workers_table',
            row: { r: row.receivables, p: row.payables },
          });
        }
      }
      setContacts(phase1Contacts);
      setListLoading(false);
      setBalancesLoading(true);

      if (debugContactsReceiptEditEnabled()) {
        const sal = phase1Contacts.find((c) => c.name?.toLowerCase() === 'salar');
        console.debug('[CONTACTS receipt-edit trace] phase1', {
          companyId,
          branchId,
          myGen,
          salar: sal ? { uuid: sal.uuid, r: sal.receivables, p: sal.payables } : null,
        });
      }

      // Phase 2: GL-only balances from party GL RPC.
      const loadBalances = async () => {
        try {
          const partyMap = await contactService.getContactPartyGlBalancesMap(
            companyId,
            branchId === 'all' ? null : branchId
          );
          if (myGen !== loadContactsGenerationRef.current) return;

          if (!partyMap) {
            if (import.meta.env?.DEV) {
              console.warn('[CONTACTS PAGE] get_contact_party_gl_balances returned null');
            }
            toast.error('Contact balances unavailable: get_contact_party_gl_balances failed');
            setOperationalEngine(null);
            setOperationalReasonTag('rpc_missing');
            setBalancesStale(true);
            return;
          }

          setOperationalEngine('gl');
          setOperationalReasonTag(partyMap.size > 0 ? 'ok' : 'rpc_empty');
          if (partyMap.size === 0 && phase1Contacts.length > 0 && import.meta.env?.DEV) {
            console.warn(
              '[CONTACTS PAGE] get_contact_party_gl_balances returned zero rows but contacts exist.'
            );
          }
          setPartyGlByContactId(partyMap);
          // Overlay supplier Business Net (AP-2000 + linked legacy) for supplier roles only.
          // Official AP (RPC glApPayable) remains available via diagnostics; display uses Business.
          let businessMap: Map<
            string,
            { businessNet: number; officialApNet: number }
          > | null = null;
          try {
            const { loadSupplierBusinessGlBalancesMap } = await import(
              '@/app/lib/supplierBusinessGl'
            );
            businessMap = await loadSupplierBusinessGlBalancesMap({
              companyId,
              branchId: branchId === 'all' ? null : branchId,
              endDate: null,
            });
          } catch (bhErr) {
            if (import.meta.env?.DEV) {
              console.warn('[CONTACTS PAGE] supplier business GL overlay failed', bhErr);
            }
          }
          const withBalances: Contact[] = phase1Contacts.map((contact) => {
            const uuid = contact.uuid;
            const bal = uuid ? partyMap.get(String(uuid)) : undefined;
            const biz = uuid && businessMap ? businessMap.get(String(uuid)) : undefined;
            const isSupplierRole =
              contact.type === 'supplier' ||
              contact.type === 'both' ||
              String(contact.type || '').toLowerCase().includes('supplier') ||
              String(contact.type || '').toLowerCase() === 'money_exchange';
            const isWorkerOrCourier =
              contact.type === 'worker' ||
              String(contact.type || '').toLowerCase().includes('worker') ||
              contact.type === 'courier' ||
              String(contact.type || '').toLowerCase().includes('courier');
            let glAp = Number(bal?.glApPayable ?? 0) || 0;
            if (biz && isSupplierRole && !isWorkerOrCourier) {
              glAp = Number(biz.businessNet) || 0;
            }
            const r = Math.max(0, Number(bal?.glArReceivable ?? 0) || 0);
            const p = Math.max(
              0,
              glAp + (Number(bal?.glWorkerPayable ?? 0) || 0),
            );
            // Supplier advance (Business Net negative): surface as receivable-side for Contacts GL card.
            const rAdj =
              biz && isSupplierRole && !isWorkerOrCourier && glAp < 0
                ? r + Math.abs(glAp)
                : r;
            const pAdj =
              biz && isSupplierRole && !isWorkerOrCourier && glAp < 0 ? 0 : p;
            if (debugTraceId && uuid === debugTraceId) {
              console.log('[CONTACTS BALANCE TRACE]', {
                contactId: uuid,
                source: 'party_gl_rpc+supplier_business_overlay',
                before: { r: contact.receivables, p: contact.payables },
                after: { r: rAdj, p: pAdj },
                officialAp: bal?.glApPayable,
                businessNet: biz?.businessNet,
              });
            }
            return { ...contact, receivables: rAdj, payables: pAdj, netBalance: rAdj - pAdj };
          });
          // Keep partyGlByContactId with Business overlay for supplier GL column reads.
          if (businessMap && businessMap.size > 0) {
            const overlaid = new Map(partyMap);
            for (const [cid, slice] of businessMap) {
              const cur = overlaid.get(cid) ?? {
                glArReceivable: 0,
                glApPayable: 0,
                glWorkerPayable: 0,
              };
              overlaid.set(cid, {
                ...cur,
                glApPayable: Number(slice.businessNet) || 0,
              });
            }
            setPartyGlByContactId(overlaid);
          }
          if (myGen !== loadContactsGenerationRef.current) return;
          if (debugContactsReceiptEditEnabled()) {
            const sal = withBalances.find((c) => c.name?.toLowerCase() === 'salar');
            const salRpc = sal ? partyMap.get(String(sal.uuid)) : undefined;
            console.debug('[CONTACTS receipt-edit trace] phase2 rpc merge', {
              companyId,
              branchId,
              myGen,
              salarRpc: salRpc,
              salarRow: sal ? { r: sal.receivables, p: sal.payables } : null,
            });
          }
          setBalancesStale(false);
          setContacts(withBalances);
        } finally {
          clearBalanceTimeout();
        }
      };

      await Promise.race([loadBalances(), timeoutPromise]);
    } catch (error: any) {
      console.error('[CONTACTS PAGE] Error loading contacts:', error);
      clearBalanceTimeout();
      const msg = error?.message || '';
      if (msg === 'Request timed out') {
        setBalancesStale(true);
        setOperationalEngine(null);
        setOperationalReasonTag('rpc_missing');
        toast.error('Due balances timed out; refresh the page or try again — row amounts are hidden until operational load completes.');
      } else {
        setBalancesStale(false);
        toast.error('Failed to load contacts: ' + (msg || 'Unknown error'));
        setContacts([]);
      }
    } finally {
      clearBalanceTimeout();
      setListLoading(false);
      setBalancesLoading(false);
      markContactsInitialComplete();
      loadContactsInProgressRef.current = false;
      if (pendingContactsBalanceRefreshRef.current) {
        pendingContactsBalanceRefreshRef.current = false;
        queueMicrotask(() => {
          void loadContactsRef.current();
        });
      }
    }
  }, [companyId, branchId, convertFromSupabaseContact, beginContactsFetch, markContactsInitialComplete]);

  useEffect(() => {
    loadContactsRef.current = loadContacts;
  }, [loadContacts]);

  // Load contacts as soon as companyId is available (no click needed)
  useEffect(() => {
    if (companyId) {
      loadContacts();
    } else {
      setListLoading(false);
      setBalancesLoading(false);
    }
  }, [companyId, loadContacts]);

  const balanceColumnsPending = balancesLoading || balancesStale;

  /** Party GL map is populated inside loadContacts phase-2; avoid a second duplicate RPC on every settle. */
  useEffect(() => {
    if (listLoading || contacts.length === 0) return;
    let raw: string | null = null;
    try {
      raw = safeSessionStorageGetItem(CONTACTS_PARTY_DRILLDOWN_KEY);
    } catch {
      return;
    }
    if (!raw) return;
    let payload: { contactId?: string; tabHint?: string };
    try {
      payload = JSON.parse(raw);
    } catch {
      safeSessionStorageRemoveItem(CONTACTS_PARTY_DRILLDOWN_KEY);
      return;
    }
    const id = payload.contactId;
    if (!id) {
      safeSessionStorageRemoveItem(CONTACTS_PARTY_DRILLDOWN_KEY);
      return;
    }
    const row = contacts.find((c) => String(c.uuid) === String(id));
    if (!row) {
      safeSessionStorageRemoveItem(CONTACTS_PARTY_DRILLDOWN_KEY);
      toast.error('Contact not found for drill-down');
      return;
    }
    safeSessionStorageRemoveItem(CONTACTS_PARTY_DRILLDOWN_KEY);
    if (payload.tabHint === 'customers') setActiveTab('customers');
    else if (payload.tabHint === 'suppliers') setActiveTab('suppliers');
    else if (payload.tabHint === 'workers') setActiveTab('workers');
    setSelectedContact(row);
    setLedgerOpen(true);
  }, [listLoading, contacts]);

  useEffect(() => {
    if (!companyId) {
      setMergedWorkerRoles([]);
      return;
    }
    let cancelled = false;
    workerRoleCatalogService.loadMergedRoles(companyId).then((roles) => {
      if (!cancelled) setMergedWorkerRoles(roles);
    });
    return () => {
      cancelled = true;
    };
  }, [companyId]);

  const workerRoleFilterOptions = useMemo(
    () =>
      mergedWorkerRoles.map((r) => ({
        value: r.value,
        label: r.label,
      })),
    [mergedWorkerRoles],
  );

  const resolveWorkerRoleText = useCallback(
    (role: string | undefined) => {
      if (!role) return '';
      const formatted = getWorkerRoleLabel(role, mergedWorkerRoles);
      const parts = formatted.split(' → ');
      return parts.length > 1 ? parts[parts.length - 1] : formatted;
    },
    [mergedWorkerRoles],
  );

  // GL AR/AP from journal (life-to-date, same branch scope as contact balance RPC)
  useEffect(() => {
    if (!companyId) {
      setGlArAp(null);
      return;
    }
    if (balancesLoading || balancesStale) return;
    let cancelled = false;
    const b = branchId === 'all' || !branchId ? undefined : branchId;
    accountingReportsService
      .getArApGlSnapshot(companyId, new Date().toISOString().slice(0, 10), b)
      .then((snap) => {
        if (!cancelled) setGlArAp(snap);
      })
      .catch(() => {
        if (!cancelled) setGlArAp(null);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, branchId, balancesLoading, balancesStale]);

  // Refetch list when a new contact is created (e.g. Add Worker) so it shows without refresh
  useEffect(() => {
    if (createdContactId) {
      loadContacts();
      setCreatedContactId?.(null);
    }
  }, [createdContactId, loadContacts, setCreatedContactId]);

  // Refetch when page gains focus so receivables/payables stay updated (e.g. after payment or ledger)
  useEffect(() => {
    const onFocus = () => {
      if (!shouldRunFocusRefresh(`contacts:${companyId ?? 'none'}`, 8000)) return;
      if (debugContactsReceiptEditEnabled()) {
        console.debug('[CONTACTS receipt-edit trace] event', 'window focus', { companyId });
      }
      if (companyId && document.visibilityState === 'visible') queueSmartReload();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [companyId, queueSmartReload]);

  // After Add Entry / manual receipt saves — refresh operational balances + reconciliation snapshot inputs
  useEffect(() => {
    const onBalancesRefresh = (e: Event) => {
      if (debugContactsReceiptEditEnabled()) {
        console.debug('[CONTACTS receipt-edit trace] event', CONTACT_BALANCES_REFRESH_EVENT, {
          companyId,
          detail: (e as CustomEvent<{ companyId?: string }>).detail,
        });
      }
      const d = (e as CustomEvent<{ companyId?: string }>).detail;
      if (d?.companyId && d.companyId !== companyId) return;
      queueSmartReload();
    };
    window.addEventListener(CONTACT_BALANCES_REFRESH_EVENT, onBalancesRefresh as EventListener);
    return () => window.removeEventListener(CONTACT_BALANCES_REFRESH_EVENT, onBalancesRefresh as EventListener);
  }, [companyId, queueSmartReload]);

  /** Catch-all for sale/purchase flows that dispatch paymentAdded without contactBalancesRefresh (Phase 8 sync). */
  useEffect(() => {
    const onPaymentAdded = () => {
      if (debugContactsReceiptEditEnabled()) {
        console.debug('[CONTACTS receipt-edit trace] event', 'paymentAdded', { companyId });
      }
      if (companyId && document.visibilityState === 'visible') queueSmartReload();
    };
    window.addEventListener('paymentAdded', onPaymentAdded);
    return () => window.removeEventListener('paymentAdded', onPaymentAdded);
  }, [companyId, queueSmartReload]);

  /** Journal / manual entry changes: reload operational RPC rows + GL strip inputs without full reload. */
  useEffect(() => {
    const onAccountingChanged = () => {
      if (debugContactsReceiptEditEnabled()) {
        console.debug('[CONTACTS receipt-edit trace] event', 'accountingEntriesChanged', { companyId });
      }
      if (companyId && document.visibilityState === 'visible') queueSmartReload();
    };
    window.addEventListener('accountingEntriesChanged', onAccountingChanged);
    return () => window.removeEventListener('accountingEntriesChanged', onAccountingChanged);
  }, [companyId, queueSmartReload]);

  /** Sale/purchase/Add Entry paths dispatch ledgerUpdated; keep Contacts rows/cards in sync without relying only on paymentAdded. */
  useEffect(() => {
    const onLedgerUpdated = (ev: Event) => {
      if (debugContactsReceiptEditEnabled()) {
        console.debug('[CONTACTS receipt-edit trace] event', 'ledgerUpdated', {
          companyId,
          detail: (ev as CustomEvent<{ ledgerType?: string; entityId?: string }>).detail,
        });
      }
      if (companyId && document.visibilityState === 'visible') queueSmartReload();
    };
    window.addEventListener('ledgerUpdated', onLedgerUpdated);
    return () => window.removeEventListener('ledgerUpdated', onLedgerUpdated);
  }, [companyId, queueSmartReload]);

  useEffect(() => {
    const onInvalidated = (ev: Event) => {
      const detail = (ev as CustomEvent<DataInvalidationDetail>).detail;
      if (detail?.domain === 'accounting') {
        const now = Date.now();
        if (now - lastAccountingContactsInvalidationRef.current < 3500) return;
        lastAccountingContactsInvalidationRef.current = now;
      }
      if (
        !shouldAcceptInvalidation(detail, {
          domain: ['contacts', 'sales', 'purchases', 'accounting'],
          companyId,
          branchId: branchId === 'all' ? null : branchId ?? null,
        })
      ) {
        return;
      }
      if (document.visibilityState !== 'visible') return;
      queueSmartReload();
    };
    window.addEventListener(DATA_INVALIDATED_EVENT, onInvalidated as EventListener);
    return () => window.removeEventListener(DATA_INVALIDATED_EVENT, onInvalidated as EventListener);
  }, [branchId, companyId, queueSmartReload]);

  useEffect(() => {
    return () => {
      if (queuedReloadRef.current) clearTimeout(queuedReloadRef.current);
    };
  }, []);

  // Position filter dropdown when open (for portal)
  useEffect(() => {
    if (filterOpen && filterTriggerRef.current) {
      const rect = filterTriggerRef.current.getBoundingClientRect();
      setFilterPosition({ top: rect.bottom + 4, left: Math.max(8, rect.right - 320) });
    }
  }, [filterOpen]);
  
  // Filter states
  const [typeFilter, setTypeFilter] = useState<string[]>([]);
  const [workerRoleFilter, setWorkerRoleFilter] = useState<string[]>([]);
  const [statusFilter, setStatusFilter] = useState<StatusType>('all');
  const [balanceFilter, setBalanceFilter] = useState<BalanceType>('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [phoneFilter, setPhoneFilter] = useState<'all' | 'has' | 'no'>('all');

  // Filtered contacts (type 'both' appears in both Customer and Supplier tabs)
  const filteredContacts = useMemo(() => {
    return contacts.filter(contact => {
      // Tab filter: customers tab = customer | both, suppliers tab = supplier | both, workers tab = worker only
      if (activeTab !== 'all') {
        const tabType = activeTab.slice(0, -1);
        if (tabType === 'customer' && contact.type !== 'customer' && contact.type !== 'both') return false;
        if (tabType === 'supplier' && contact.type !== 'supplier' && contact.type !== 'both' && contact.type !== 'money_exchange') return false;
        if (tabType === 'worker' && contact.type !== 'worker') return false;
      }

      // Search filter
      if (searchTerm) {
        const search = searchTerm.toLowerCase();
        const matchesSearch = 
          contact.name.toLowerCase().includes(search) ||
          contact.code.toLowerCase().includes(search) ||
          (contact.referralCode?.toLowerCase().includes(search) ?? false) ||
          (contact.leadSource?.toLowerCase().includes(search) ?? false) ||
          contact.email.toLowerCase().includes(search) ||
          contact.phone.toLowerCase().includes(search) ||
          contact.branch.toLowerCase().includes(search) ||
          (contact.workerRole && (
            resolveWorkerRoleText(contact.workerRole).toLowerCase().includes(search)
            || getWorkerRoleLabel(contact.workerRole, mergedWorkerRoles).toLowerCase().includes(search)
            || (builtinWorkerRoleLabels[contact.workerRole]?.toLowerCase().includes(search) ?? false)
          ));
        if (!matchesSearch) return false;
      }

      // Type filter (for advanced filters): 'customer' filter includes 'both', 'supplier' filter includes 'both'
      if (typeFilter.length > 0) {
        const matchesType = typeFilter.some(t =>
          t === contact.type || (t === 'customer' && contact.type === 'both') || (t === 'supplier' && contact.type === 'both')
        );
        if (!matchesType) return false;
      }
      
      // Worker role filter
      if (workerRoleFilter.length > 0 && contact.type === 'worker' && contact.workerRole && !workerRoleFilter.includes(contact.workerRole)) return false;
      
      // Status filter
      if (statusFilter !== 'all' && contact.status !== statusFilter) return false;
      
      // Balance filter
      if (balanceFilter === 'due' && contact.netBalance === 0) return false;
      if (balanceFilter === 'paid' && contact.netBalance !== 0) return false;
      
      // Branch filter (UUID from branches table — must match contact.branchId, not display label)
      if (branchFilter !== 'all' && String(contact.branchId || '') !== branchFilter) return false;

      // Phone filter
      if (phoneFilter === 'has' && (contact.phone === '-' || !contact.phone)) return false;
      if (phoneFilter === 'no' && contact.phone !== '-' && contact.phone) return false;

      if (leadFilter === 'pending' && !isPendingPublicLead(contact)) return false;
      
      return true;
    });
  }, [
    contacts,
    activeTab,
    searchTerm,
    typeFilter,
    workerRoleFilter,
    mergedWorkerRoles,
    resolveWorkerRoleText,
    statusFilter,
    balanceFilter,
    branchFilter,
    phoneFilter,
    leadFilter,
  ]);

  /** Split operational RPC totals by contact type — GL AR/AP controls are supplier/customer party; workers use WP. */
  const operationalSplitByType = useMemo(() => {
    let customerRecv = 0;
    let supplierPay = 0;
    let workerPay = 0;
    for (const c of contacts) {
      const r = Number(c.receivables) || 0;
      const p = Number(c.payables) || 0;
      if (c.type === 'customer' || c.type === 'both') customerRecv += r;
      if (c.type === 'supplier' || c.type === 'both') supplierPay += p;
      if (c.type === 'worker') workerPay += p;
    }
    return { customerRecv, supplierPay, workerPay };
  }, [contacts]);

  // Header RECV/PAY cards = sum of visible table rows (same RPC-backed numbers as rows), not a separate reducer.
  const { summaryOperational, summaryPartyGlSigned, summaryMeta } = useMemo(() => {
    const visible = filteredContacts;
    const activeCount = visible.filter((c) => c.status === 'active').length;
    const totalCount = visible.length;
    const operational = {
      totalReceivables: visible.reduce((sum, c) => sum + c.receivables, 0),
      totalPayables: visible.reduce((sum, c) => sum + c.payables, 0),
      activeCount,
      totalCount,
    };
    let partyRecvSigned = 0;
    let partyPaySigned = 0;
    if (partyGlByContactId?.size) {
      for (const c of visible) {
        const gl = partyGlByContactId.get(String(c.uuid));
        if (!gl) continue;
        if (c.type === 'customer' || c.type === 'both') partyRecvSigned += Number(gl.glArReceivable) || 0;
        if (c.type === 'supplier' || c.type === 'both') partyPaySigned += Number(gl.glApPayable) || 0;
        if (c.type === 'worker') partyPaySigned += Number(gl.glWorkerPayable) || 0;
      }
    }
    return {
      summaryOperational: operational,
      summaryPartyGlSigned:
        partyGlByContactId?.size && visible.length > 0
          ? { receivables: partyRecvSigned, payables: partyPaySigned }
          : null,
      summaryMeta: { activeCount, totalCount },
    };
  }, [filteredContacts, partyGlByContactId]);

  /** Contacts subledger vs GL (Trial Balance) — customer recv vs AR 1100; supplier pay vs AP 2000 (excludes worker pay). */
  const subledgerVsGl = useMemo(() => {
    if (!glArAp) return null;
    const ar =
      glArAp.ar != null
        ? {
            label: `${glArAp.ar.account_code || '—'} ${glArAp.ar.account_name}`.trim(),
            contactsTotal: operationalSplitByType.customerRecv,
            glNetDrMinusCr: glArAp.ar.balance,
            variance: operationalSplitByType.customerRecv - glArAp.ar.balance,
            assetNegative: glArAp.ar.balance < -0.01,
          }
        : null;
    const ap =
      glArAp.ap != null && glArAp.apNetCredit != null
        ? {
            label: `${glArAp.ap.account_code || '—'} ${glArAp.ap.account_name}`.trim(),
            contactsTotal: operationalSplitByType.supplierPay,
            workerPayablesOperational: operationalSplitByType.workerPay,
            glNetCredit: glArAp.apNetCredit,
            variance: operationalSplitByType.supplierPay - glArAp.apNetCredit,
          }
        : null;
    return { ar, ap };
  }, [glArAp, operationalSplitByType.customerRecv, operationalSplitByType.supplierPay, operationalSplitByType.workerPay]);

  // Journal vs operational (tab-scoped operational totals from summary)
  useEffect(() => {
    if (!companyId || balancesLoading || balancesStale) {
      setReconSnapshot(null);
      return;
    }
    let cancelled = false;
    getCompanyReconciliationSnapshot(companyId, branchId, undefined, {
      // Do not pass tab/filter-scoped card totals here — they mixed with full-list split totals and skewed variance vs GL.
      operationalCustomerReceivablesTotal: operationalSplitByType.customerRecv,
      operationalSupplierPayablesTotal: operationalSplitByType.supplierPay,
      operationalWorkerPayablesTotal: operationalSplitByType.workerPay,
    })
      .then((snap) => {
        if (!cancelled) setReconSnapshot(snap);
      })
      .catch(() => {
        if (!cancelled) setReconSnapshot(null);
      });
    return () => {
      cancelled = true;
    };
  }, [
    companyId,
    branchId,
    balancesLoading,
    balancesStale,
    operationalSplitByType.customerRecv,
    operationalSplitByType.supplierPay,
    operationalSplitByType.workerPay,
  ]);

  // Calculate tab counts (type 'both' counts in both Customer and Supplier)
  const tabCounts = useMemo(() => ({
    all: contacts.length,
    customers: contacts.filter(c => c.type === 'customer' || c.type === 'both').length,
    suppliers: contacts.filter(c => c.type === 'supplier' || c.type === 'both').length,
    workers: contacts.filter(c => c.type === 'worker').length,
  }), [contacts]);

  const getInitials = (name: string) => {
    return name.split(' ').map(n => n[0]).join('').toUpperCase().slice(0, 2);
  };

  const getAvatarColor = (type: string) => {
    switch (type) {
      case 'customer': return 'bg-blue-600';
      case 'supplier': return 'bg-purple-600';
      case 'worker': return 'bg-orange-600';
      case 'both': return 'bg-cyan-600';
      default: return 'bg-gray-600';
    }
  };

  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'active': return <CheckCircle size={14} className="text-green-500" />;
      case 'inactive': return <Clock size={14} className="text-muted-foreground" />;
      case 'onhold': return <AlertCircle size={14} className="text-yellow-500" />;
      default: return null;
    }
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'active': return 'bg-green-500/20 text-[var(--erp-money-positive)] border-green-500/30';
      case 'inactive': return 'bg-gray-500/20 text-muted-foreground border-gray-500/30';
      case 'onhold': return 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30';
      default: return 'bg-gray-500/20 text-muted-foreground border-gray-500/30';
    }
  };

  const clearAllFilters = () => {
    setTypeFilter([]);
    setWorkerRoleFilter([]);
    setStatusFilter('all');
    setBalanceFilter('all');
    setBranchFilter('all');
    setPhoneFilter('all');
    setLeadFilter('all');
  };

  const activeFilterCount = [
    typeFilter.length > 0,
    workerRoleFilter.length > 0,
    statusFilter !== 'all',
    balanceFilter !== 'all',
    branchFilter !== 'all',
    phoneFilter !== 'all',
    leadFilter !== 'all',
  ].filter(Boolean).length;

  const toggleTypeFilter = (type: string) => {
    setTypeFilter(prev => 
      prev.includes(type) ? prev.filter(t => t !== type) : [...prev, type]
    );
  };

  const toggleWorkerRoleFilter = (role: string) => {
    setWorkerRoleFilter(prev => 
      prev.includes(role) ? prev.filter(r => r !== role) : [...prev, role]
    );
  };

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  
  // Paginated contacts
  const paginatedContacts = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    return filteredContacts.slice(startIndex, endIndex);
  }, [filteredContacts, currentPage, pageSize]);

  const totalPages = Math.ceil(filteredContacts.length / pageSize);

  // Reset to page 1 when filters change
  React.useEffect(() => {
    setCurrentPage(1);
  }, [activeTab, searchTerm, typeFilter, workerRoleFilter, statusFilter, balanceFilter, branchFilter, phoneFilter, leadFilter]);

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };

  const handlePageSizeChange = (size: number) => {
    setPageSize(size);
    setCurrentPage(1);
  };

  // Action handlers
  const handleDeleteContact = async () => {
    if (!selectedContact) return;
    const id = selectedContact.uuid;
    try {
      setDeletingContactUuid(id);
      await contactService.deleteContact(id);
      toast.success('Contact deleted successfully');
      setDeleteDialogOpen(false);
      setSelectedContact(null);
      await loadContacts();
    } catch (error: any) {
      toast.error('Failed to delete contact: ' + (error.message || 'Unknown error'));
    } finally {
      setDeletingContactUuid(null);
    }
  };

  const refreshContacts = async () => {
    await loadContacts();
  };

  return (
    <div className="h-screen flex flex-col bg-secondary">
      {/* Sticky top section: header + summary + toolbar - prevents overlap with content */}
      <div className="shrink-0 sticky top-0 z-20 bg-secondary flex flex-col">
      <BackgroundSyncBar active={contactsBackgroundRefreshing} label="Updating contacts and balances…" />
      {canApproveLeads && pendingLeadCount > 0 && (
        <div className="mx-6 mt-3 flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-amber-900 dark:text-amber-100">
            <span className="font-semibold">{pendingLeadCount}</span> registration
            {pendingLeadCount === 1 ? '' : 's'} waiting for approval (public link).
          </p>
          <Button
            type="button"
            size="sm"
            className="bg-amber-600 hover:bg-amber-500 text-foreground shrink-0"
            onClick={() => setLeadFilter('pending')}
          >
            Review pending leads
          </Button>
        </div>
      )}
      {/* Page Header */}
      <div className="px-6 py-3 border-b border-border">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <h1 className="text-xl font-bold text-foreground sm:text-2xl">Contacts</h1>
            <p className="text-xs text-muted-foreground mt-0.5 sm:text-sm">Manage your suppliers, customers, and workers</p>
            <details className="mt-2 text-xs text-muted-foreground max-w-3xl group">
              <summary
                className="cursor-pointer text-muted-foreground hover:text-muted-foreground list-none flex items-center gap-1 [&::-webkit-details-marker]:hidden"
                title="GL-only balances: get_contact_party_gl_balances on AR/AP subtree."
              >
                <span className="underline-offset-2 group-open:underline">Balance &amp; GL notes</span>
              </summary>
              <p className="mt-2 leading-relaxed pl-0 border-l-2 border-border pl-3">
                <strong className="text-muted-foreground">Primary amounts</strong> are GL-derived from{' '}
                <code className="text-muted-foreground text-[10px]">get_contact_party_gl_balances</code>
                {operationalEngine === 'gl' && ' (RPC). '}
                {operationalEngine === null && !listLoading && contacts.length > 0 && <span> (resolving…). </span>}
                {balancesStale && contacts.length > 0 && (
                  <span className="text-amber-400/90"> (RPC failed — refresh or check grants / party GL migration). </span>
                )}
                Signed GL strip below uses the same basis (1100 / 2000 / worker). Contacts, Accounting cards, and AR/AP
                reconciliation should now match this same GL engine.
              </p>
            </details>
          </div>
          <Button
            onClick={() => openDrawer('addContact')}
            className="bg-blue-600 hover:bg-blue-500 text-white h-9 gap-2 shrink-0 sm:h-10 w-full sm:w-auto"
          >
            <Users size={16} />
            Add Contact
          </Button>
        </div>
        {!listLoading && contacts.length > 0 && operationalReasonTag !== 'ok' && (
          <div className="mt-3 rounded-md border border-amber-700/60 bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-200">
            Balance engine warning: {operationalReasonTag === 'rpc_missing' ? 'rpc_missing' : 'rpc_empty'}.
            {' '}GL balance unavailable/empty hai — branch scope, RPC grants, ya posting gap verify karein.
          </div>
        )}

        {/* Tabs */}
        <div className="flex flex-wrap items-center gap-1.5 mt-3 sm:gap-2">
          {[
            { key: 'all', label: 'All Contacts', count: tabCounts.all },
            { key: 'customers', label: 'Customers', count: tabCounts.customers },
            { key: 'suppliers', label: 'Suppliers', count: tabCounts.suppliers },
            { key: 'workers', label: 'Workers', count: tabCounts.workers },
          ].map(tab => (
            <button
              key={tab.key}
              onClick={() => setActiveTab(tab.key as ContactType)}
              className={cn(
                "px-3 py-1.5 rounded-lg text-xs font-medium transition-all sm:px-4 sm:py-2 sm:text-sm",
                activeTab === tab.key
                  ? "bg-blue-600 text-white"
                  : "bg-muted text-muted-foreground hover:bg-gray-750 hover:text-foreground"
              )}
            >
              {tab.label} <span className="ml-1.5 opacity-75">({tab.count})</span>
            </button>
          ))}
          {pendingLeadCount > 0 && (
            <button
              type="button"
              onClick={() => setLeadFilter(leadFilter === 'pending' ? 'all' : 'pending')}
              className={cn(
                'px-4 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap',
                leadFilter === 'pending'
                  ? 'bg-amber-600 text-white'
                  : 'bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25'
              )}
            >
              Pending leads ({pendingLeadCount})
            </button>
          )}
        </div>
      </div>

      {/* Summary totals + search / tools — two columns on xl to free vertical space for the list */}
      <div className="px-6 py-3 bg-muted/40 border-b border-border">
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 xl:items-start">
          <div className="grid grid-cols-3 gap-2 min-w-0 sm:gap-3">
          {/* Total Receivables */}
          <div className="bg-card border border-border rounded-lg p-2.5 sm:rounded-xl sm:p-3">
            <div className="flex items-start justify-between gap-1">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide font-semibold sm:text-xs">Recv.</p>
                <p className={cn('text-base font-bold text-[var(--erp-money-positive)] mt-0.5 tabular-nums sm:text-lg', balanceColumnsPending && 'animate-pulse')}>
                  {balanceColumnsPending ? '—' : formatCurrency(summaryOperational.totalReceivables)}
                </p>
                <p className="text-[9px] text-muted-foreground mt-0.5 hidden sm:block">
                  GL-derived · <code className="text-muted-foreground">get_contact_party_gl_balances</code>
                </p>
                <p className="text-[9px] text-slate-500 mt-0.5 hidden lg:block leading-snug">
                  Scoped to this tab’s contacts (and branch). Sales <span className="text-slate-400">Total Due</span> is all final invoices company-wide — not the same roll-up.
                </p>
                {!balanceColumnsPending && summaryPartyGlSigned && (
                  <p className="text-[9px] text-violet-300/90 mt-0.5 leading-snug hidden sm:block">
                    Party GL (1100, signed, this tab): {formatCurrency(summaryPartyGlSigned.receivables)}
                  </p>
                )}
                {balancesStale && (
                  <p className="text-[9px] text-amber-400/95 mt-0.5">Incomplete</p>
                )}
                {balancesLoading && !balancesStale && (
                  <p className="text-[9px] text-blue-400/90 mt-0.5 flex items-center gap-1">
                    <Loader2 size={9} className="animate-spin shrink-0" />
                    Sync…
                  </p>
                )}
              </div>
              <div className="w-8 h-8 rounded-full bg-green-500/10 flex items-center justify-center shrink-0 sm:w-9 sm:h-9">
                <DollarSign size={16} className="text-green-500" />
              </div>
            </div>
          </div>

          {/* Total Payables */}
          <div className="bg-card border border-border rounded-lg p-2.5 sm:rounded-xl sm:p-3">
            <div className="flex items-start justify-between gap-1">
              <div className="min-w-0 flex-1">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide font-semibold sm:text-xs">Pay.</p>
                <p className={cn('text-base font-bold text-red-400 mt-0.5 tabular-nums sm:text-lg', balanceColumnsPending && 'animate-pulse')}>
                  {balanceColumnsPending ? '—' : formatCurrency(summaryOperational.totalPayables)}
                </p>
                <p className="text-[9px] text-muted-foreground mt-0.5 hidden sm:block">
                  GL-derived · <code className="text-muted-foreground">get_contact_party_gl_balances</code>
                </p>
                {!balanceColumnsPending && summaryPartyGlSigned && (
                  <p className="text-[9px] text-violet-300/90 mt-0.5 leading-snug hidden sm:block">
                    Party GL (2000 / worker, signed, this tab): {formatCurrency(summaryPartyGlSigned.payables)}
                  </p>
                )}
                {balancesLoading && !balancesStale && (
                  <p className="text-[9px] text-blue-400/90 mt-0.5 flex items-center gap-1">
                    <Loader2 size={9} className="animate-spin shrink-0" />
                    Sync…
                  </p>
                )}
              </div>
              <div className="w-8 h-8 rounded-full bg-red-500/10 flex items-center justify-center shrink-0 sm:w-9 sm:h-9">
                <DollarSign size={16} className="text-red-500" />
              </div>
            </div>
          </div>

          {/* Active Contacts */}
          <div className="bg-card border border-border rounded-lg p-2.5 sm:rounded-xl sm:p-3">
            <div className="flex items-start justify-between gap-1">
              <div className="min-w-0">
                <p className="text-[10px] text-muted-foreground uppercase tracking-wide font-semibold sm:text-xs leading-tight">Active</p>
                <p className="text-base font-bold text-foreground mt-0.5 sm:text-lg">{summaryMeta.activeCount}</p>
                <p className="text-[9px] text-muted-foreground mt-0.5">/ {summaryMeta.totalCount}</p>
              </div>
              <div className="w-8 h-8 rounded-full bg-blue-500/10 flex items-center justify-center shrink-0 sm:w-9 sm:h-9">
                <UserCheck size={16} className="text-blue-500" />
              </div>
            </div>
          </div>
        </div>

        {/* Column 2: search + page size + actions (same row on sm+) */}
        <div className="flex flex-col gap-2 min-w-0 xl:min-h-0">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
            <div className="flex-1 min-w-[min(100%,200px)] relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" size={16} />
              <Input
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search name, code, phone…"
                className="pl-9 bg-card border-border text-foreground h-9 sm:h-10 text-sm"
              />
              {searchTerm && (
                <button
                  type="button"
                  onClick={() => setSearchTerm('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-1"
                  aria-label="Clear search"
                >
                  <X size={14} />
                </button>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <CustomSelect
                value={pageSize}
                onChange={handlePageSizeChange}
                options={[
                  { value: 25, label: '25' },
                  { value: 50, label: '50' },
                  { value: 100, label: '100' },
                  { value: 500, label: '500' },
                  { value: 1000, label: '1000' },
                  { value: filteredContacts.length, label: `All (${filteredContacts.length})` },
                ]}
              />
              <div ref={filterRef} className="relative">
                <Button
                  ref={filterTriggerRef}
                  variant="outline"
                  onClick={() => setFilterOpen(!filterOpen)}
                  className={cn(
                    'h-9 gap-1.5 bg-card border-border sm:h-10 sm:gap-2',
                    activeFilterCount > 0 && 'border-blue-500 text-blue-400'
                  )}
                >
                  <Filter size={16} />
                  <span className="hidden sm:inline">Filter</span>
                  {activeFilterCount > 0 && (
                    <Badge className="ml-0.5 bg-blue-600 text-white text-xs px-1.5 py-0 h-5 flex items-center justify-center min-w-[20px]">
                      {activeFilterCount}
                    </Badge>
                  )}
                </Button>
                {filterOpen && typeof document !== 'undefined' && createPortal(
                  <>
                    <div
                      className="fixed inset-0 z-[9998]"
                      onClick={() => setFilterOpen(false)}
                      aria-hidden
                    />
                    <div
                      className="fixed w-80 max-w-[calc(100vw-2rem)] bg-card border border-border rounded-lg shadow-2xl p-4 z-[9999]"
                      style={{ top: filterPosition.top, left: filterPosition.left }}
                    >
                      <div className="flex items-center justify-between mb-4">
                        <h3 className="text-sm font-semibold text-foreground">Advanced Filters</h3>
                        <button
                          type="button"
                          onClick={clearAllFilters}
                          className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
                        >
                          Clear All
                        </button>
                      </div>

                      <div className="space-y-4 max-h-[min(500px,70vh)] overflow-y-auto">
                        <div>
                          <label className="text-xs text-muted-foreground mb-2 block font-medium">Contact Type</label>
                          <div className="space-y-2">
                            {[
                              { value: 'customer', label: 'Customer' },
                              { value: 'supplier', label: 'Supplier' },
                              { value: 'worker', label: 'Worker' },
                            ].map(opt => (
                              <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={typeFilter.includes(opt.value)}
                                  onChange={() => toggleTypeFilter(opt.value)}
                                  className="w-4 h-4 rounded bg-input-background border-border"
                                />
                                <span className="text-sm text-muted-foreground">{opt.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>

                        {(typeFilter.includes('worker') || activeTab === 'workers') && (
                          <div>
                            <label className="text-xs text-muted-foreground mb-2 block font-medium">Worker Role</label>
                            <div className="space-y-2">
                              {workerRoleFilterOptions.map((opt) => (
                                <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={workerRoleFilter.includes(opt.value)}
                                    onChange={() => toggleWorkerRoleFilter(opt.value)}
                                    className="w-4 h-4 rounded bg-input-background border-border"
                                  />
                                  <span className="text-sm text-muted-foreground">{opt.label}</span>
                                </label>
                              ))}
                            </div>
                          </div>
                        )}

                        <div>
                          <label className="text-xs text-muted-foreground mb-2 block font-medium">Registration leads</label>
                          <div className="space-y-2">
                            {[
                              { value: 'all', label: 'All contacts' },
                              { value: 'pending', label: 'Pending public registration only' },
                            ].map((opt) => (
                              <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="radio"
                                  name="leadFilter"
                                  checked={leadFilter === opt.value}
                                  onChange={() => setLeadFilter(opt.value as 'all' | 'pending')}
                                  className="w-4 h-4 bg-input-background border-border"
                                />
                                <span className="text-sm text-muted-foreground">{opt.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="text-xs text-muted-foreground mb-2 block font-medium">Status</label>
                          <div className="space-y-2">
                            {[
                              { value: 'all', label: 'All Status' },
                              { value: 'active', label: 'Active' },
                              { value: 'onhold', label: 'On Hold' },
                              { value: 'inactive', label: 'Inactive' },
                            ].map(opt => (
                              <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="radio"
                                  name="status"
                                  checked={statusFilter === opt.value}
                                  onChange={() => setStatusFilter(opt.value as StatusType)}
                                  className="w-4 h-4 bg-input-background border-border"
                                />
                                <span className="text-sm text-muted-foreground">{opt.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="text-xs text-muted-foreground mb-2 block font-medium">Payment Status</label>
                          <div className="space-y-2">
                            {[
                              { value: 'all', label: 'All Balances' },
                              { value: 'due', label: 'Due (Has Balance)' },
                              { value: 'paid', label: 'Paid (Zero Balance)' },
                            ].map(opt => (
                              <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="radio"
                                  name="balance"
                                  checked={balanceFilter === opt.value}
                                  onChange={() => setBalanceFilter(opt.value as BalanceType)}
                                  className="w-4 h-4 bg-input-background border-border"
                                />
                                <span className="text-sm text-muted-foreground">{opt.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="text-xs text-muted-foreground mb-2 block font-medium">Branch</label>
                          <div className="space-y-2">
                            {[
                              { value: 'all', label: 'All Branches' },
                              ...companyBranches.map((b) => ({
                                value: b.id,
                                label: (b.name && String(b.name).trim()) || b.id,
                              })),
                            ].map((opt) => (
                              <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="radio"
                                  name="branch"
                                  checked={branchFilter === opt.value}
                                  onChange={() => setBranchFilter(opt.value)}
                                  className="w-4 h-4 bg-input-background border-border"
                                />
                                <span className="text-sm text-muted-foreground">{opt.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="text-xs text-muted-foreground mb-2 block font-medium">Phone Number</label>
                          <div className="space-y-2">
                            {[
                              { value: 'all', label: 'All Contacts' },
                              { value: 'has', label: 'Has Phone Number' },
                              { value: 'no', label: 'No Phone Number' },
                            ].map(opt => (
                              <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                                <input
                                  type="radio"
                                  name="phone"
                                  checked={phoneFilter === opt.value}
                                  onChange={() => setPhoneFilter(opt.value as 'all' | 'has' | 'no')}
                                  className="w-4 h-4 bg-input-background border-border"
                                />
                                <span className="text-sm text-muted-foreground">{opt.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                  </>,
                  document.body
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                className="h-9 gap-1.5 bg-card border-border relative z-10 sm:h-10 sm:gap-2"
                onClick={(e) => {
                  e.stopPropagation();
                  setImportModalOpen(true);
                }}
              >
                <Upload size={16} />
                Import
              </Button>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" className="h-9 gap-1.5 bg-card border-border sm:h-10 sm:gap-2">
                    <Download size={16} />
                    Export
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="bg-card border-border text-foreground">
                  <DropdownMenuItem className="hover:bg-muted cursor-pointer">
                    <FileText size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                    Export as Excel
                  </DropdownMenuItem>
                  <DropdownMenuItem className="hover:bg-muted cursor-pointer">
                    <FileText size={14} className="mr-2 text-blue-400" />
                    Export as CSV
                  </DropdownMenuItem>
                  <DropdownMenuSeparator className="bg-muted" />
                  <DropdownMenuItem className="hover:bg-muted cursor-pointer">
                    <Download size={14} className="mr-2 text-purple-400" />
                    Download Sample Template
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </div>
        </div>
        </div>

        {!listLoading && reconSnapshot && (
          <details className="mt-3 rounded-xl border border-primary/25 bg-primary/5 group">
            <summary className="cursor-pointer list-none px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-sm font-medium text-foreground hover:bg-primary/10 rounded-xl [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-blue-400 shrink-0" />
                Reconciliation · tab vs GL
              </span>
              <span className="text-xs text-muted-foreground font-normal">Expand</span>
            </summary>
          <div className="px-3 pb-3 pt-0 space-y-3 border-t border-blue-500/15">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2">
                <Scale className="w-5 h-5 text-blue-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-foreground">Reconciliation · this tab vs GL control</p>
                  <p className="text-xs text-muted-foreground mt-0.5 max-w-3xl">{reconSnapshot.message}</p>
                  <p className="text-[11px] text-amber-400/90 mt-1 font-medium">
                    Per-contact GL-aligned balance: pending journal mapping (no party_contact_id on lines yet).
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap gap-2 shrink-0">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-indigo-500/40 text-indigo-200 hover:bg-indigo-950/40 gap-1.5"
                  onClick={() => setCurrentView('ar-ap-reconciliation-center')}
                >
                  <Shield size={14} />
                  Reconciliation Center
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-primary/40 text-primary hover:bg-primary/10 gap-1.5"
                  onClick={() => setCurrentView('reports')}
                >
                  <BarChart3 size={14} />
                  Trial Balance
                </Button>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {/* 1 · Customer operational vs GL AR (1100) */}
              <div className="rounded-lg bg-input-background/60 border border-emerald-500/25 p-3 text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[10px] uppercase font-bold text-emerald-400/95 tracking-wide leading-tight">
                    1 · Customer operational vs GL AR
                  </p>
                  <span
                    className="text-muted-foreground shrink-0"
                    title="GL: party AR on 1100 subtree (control + linked party sub-accounts), Dr−Cr net from get_contact_party_gl_balances."
                  >
                    <HelpCircle size={14} />
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-muted-foreground">GL (party)</p>
                    <p className="text-[var(--erp-money-positive)] font-semibold tabular-nums">
                      {reconSnapshot.customerReceivablesOperational != null
                        ? formatCurrency(reconSnapshot.customerReceivablesOperational)
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">GL AR (Dr−Cr)</p>
                    <p className="text-foreground font-semibold tabular-nums">
                      {reconSnapshot.glArNetDrMinusCr != null ? formatCurrency(reconSnapshot.glArNetDrMinusCr) : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Variance / Recon</p>
                    <p
                      className={cn(
                        'font-semibold tabular-nums',
                        reconSnapshot.varianceCustomerReceivablesVsAr != null &&
                          Math.abs(reconSnapshot.varianceCustomerReceivablesVsAr) >= 1
                          ? 'text-amber-400'
                          : 'text-muted-foreground'
                      )}
                    >
                      {reconSnapshot.varianceCustomerReceivablesVsAr != null
                        ? formatCurrency(reconSnapshot.varianceCustomerReceivablesVsAr)
                        : '—'}
                    </p>
                  </div>
                </div>
                <p className="text-[10px] text-muted-foreground border-t border-border/80 pt-2">
                  Unmapped AR journal entries (heuristic):{' '}
                  <Badge className="bg-amber-500/20 text-amber-800 dark:text-amber-200 border-amber-500/40 tabular-nums">
                    {reconSnapshot.unmappedArJournalCount}
                  </Badge>
                </p>
              </div>

              {/* 2 · Supplier operational vs GL AP (2000) — not mixed with workers */}
              <div className="rounded-lg bg-input-background/60 border border-rose-500/25 p-3 text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[10px] uppercase font-bold text-rose-300/95 tracking-wide leading-tight">
                    2 · Supplier operational vs GL AP
                  </p>
                  <span
                    className="text-muted-foreground shrink-0"
                    title="GL: AP control 2000 net Cr−Dr. Worker payables are shown separately on WP 2010."
                  >
                    <HelpCircle size={14} />
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-muted-foreground">GL (party)</p>
                    <p className="text-red-400 font-semibold tabular-nums">
                      {reconSnapshot.supplierPayablesOperational != null
                        ? formatCurrency(reconSnapshot.supplierPayablesOperational)
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">GL AP (Cr−Dr)</p>
                    <p className="text-foreground font-semibold tabular-nums">
                      {reconSnapshot.glApNetCredit != null ? formatCurrency(reconSnapshot.glApNetCredit) : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Variance / Recon</p>
                    <p
                      className={cn(
                        'font-semibold tabular-nums',
                        reconSnapshot.varianceSupplierPayablesVsAp != null &&
                          Math.abs(reconSnapshot.varianceSupplierPayablesVsAp) >= 1
                          ? 'text-amber-400'
                          : 'text-muted-foreground'
                      )}
                    >
                      {reconSnapshot.varianceSupplierPayablesVsAp != null
                        ? formatCurrency(reconSnapshot.varianceSupplierPayablesVsAp)
                        : '—'}
                    </p>
                  </div>
                </div>
                <p className="text-[10px] text-muted-foreground border-t border-border/80 pt-2">
                  Unmapped AP journal entries (heuristic):{' '}
                  <Badge className="bg-amber-500/20 text-amber-800 dark:text-amber-200 border-amber-500/40 tabular-nums">
                    {reconSnapshot.unmappedApJournalCount}
                  </Badge>
                </p>
              </div>

              {/* 3 · Worker operational vs GL Worker Payable (2010) */}
              <div className="rounded-lg bg-input-background/60 border border-violet-500/25 p-3 text-xs space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[10px] uppercase font-bold text-violet-300/95 tracking-wide leading-tight">
                    3 · Worker operational vs GL WP
                  </p>
                  <span
                    className="text-muted-foreground shrink-0"
                    title="GL: Worker Payable 2010 net Cr−Dr. Not comparable to AP 2000."
                  >
                    <HelpCircle size={14} />
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-muted-foreground">GL (party)</p>
                    <p className="text-orange-300 font-semibold tabular-nums">
                      {reconSnapshot.workerPayablesOperational != null
                        ? formatCurrency(reconSnapshot.workerPayablesOperational)
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">GL WP (Cr−Dr)</p>
                    <p className="text-foreground font-semibold tabular-nums">
                      {reconSnapshot.glWorkerPayableNetCredit != null
                        ? formatCurrency(reconSnapshot.glWorkerPayableNetCredit)
                        : '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-muted-foreground">Variance / Recon</p>
                    <p
                      className={cn(
                        'font-semibold tabular-nums',
                        reconSnapshot.varianceWorkerPayablesVsWp != null &&
                          Math.abs(reconSnapshot.varianceWorkerPayablesVsWp) >= 1
                          ? 'text-amber-400'
                          : 'text-muted-foreground'
                      )}
                    >
                      {reconSnapshot.varianceWorkerPayablesVsWp != null
                        ? formatCurrency(reconSnapshot.varianceWorkerPayablesVsWp)
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* 4 · Total variance summary — explicit non-mixing */}
            <div className="rounded-lg border border-slate-600/50 bg-slate-950/40 p-3 text-xs space-y-2">
              <div className="flex items-start justify-between gap-2">
                <p className="text-[10px] uppercase font-bold text-slate-400 tracking-wide">4 · Total variance summary</p>
                <span
                  className="text-muted-foreground shrink-0"
                  title="Three independent reconciliations: customer vs AR, supplier vs AP, worker vs WP. Summing supplier + worker operational and comparing only to AP 2000 is invalid."
                >
                  <HelpCircle size={14} />
                </span>
              </div>
              <ul className="text-[11px] text-muted-foreground space-y-1 list-disc list-inside leading-relaxed">
                <li>
                  <span className="text-muted-foreground">AR strip:</span>{' '}
                  {reconSnapshot.varianceCustomerReceivablesVsAr != null
                    ? formatCurrency(reconSnapshot.varianceCustomerReceivablesVsAr)
                    : '—'}{' '}
                  <span className="text-muted-foreground">(customer+both vs 1100)</span>
                </li>
                <li>
                  <span className="text-muted-foreground">AP strip:</span>{' '}
                  {reconSnapshot.varianceSupplierPayablesVsAp != null
                    ? formatCurrency(reconSnapshot.varianceSupplierPayablesVsAp)
                    : '—'}{' '}
                  <span className="text-muted-foreground">(supplier+both vs 2000)</span>
                </li>
                <li>
                  <span className="text-muted-foreground">Worker strip:</span>{' '}
                  {reconSnapshot.varianceWorkerPayablesVsWp != null
                    ? formatCurrency(reconSnapshot.varianceWorkerPayablesVsWp)
                    : '—'}{' '}
                  <span className="text-muted-foreground">(worker op vs 2010)</span>
                </li>
              </ul>
              <p className="text-[10px] text-amber-800/80 dark:text-amber-200/80 border-t border-border pt-2">
                Mixed tab operational payables (supplier + worker + both){' '}
                <span className="tabular-nums text-muted-foreground">
                  {formatCurrency(reconSnapshot.operationalPayablesTotal)}
                </span>{' '}
                must not be compared to AP 2000 alone — use tiles 2 and 3.
              </p>
            </div>
          </div>
          </details>
        )}

        {!listLoading && subledgerVsGl && (subledgerVsGl.ar || subledgerVsGl.ap) && (
          <details className="mt-3 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] text-xs text-muted-foreground group">
            <summary className="cursor-pointer list-none px-3 py-2.5 flex items-center justify-between gap-2 text-sm font-medium text-amber-900 dark:text-amber-100 hover:bg-amber-500/10 rounded-xl [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-2">
                <AlertCircle size={16} className="text-amber-400 shrink-0" />
                Contacts vs GL (same branch)
              </span>
              <span className="text-xs text-muted-foreground font-normal">Expand</span>
            </summary>
          <div className="px-3 pb-3 pt-0 space-y-3 border-t border-amber-500/20">
            <div className="flex items-start gap-2 text-amber-800 dark:text-amber-200 pt-2">
              <AlertCircle size={16} className="shrink-0 mt-0.5" />
              <div>
                <p className="font-semibold text-amber-100">Contacts vs general ledger (same branch)</p>
                <p className="text-muted-foreground mt-1 leading-relaxed">
                  <strong>Contacts (this tab)</strong> = GL roll-up (<code className="text-amber-400/80">get_contact_party_gl_balances</code>) — same basis as the green/red card totals.
                  <strong className="ml-1">Trial Balance</strong> = net on AR/AP control accounts from journal (life-to-date). A gap usually means
                  manual journals, on-account receipts, or legacy data. For party-attributed GL sums (signed), use the violet line on the cards or Control breakdown on Accounts.
                </p>
              </div>
            </div>
            {subledgerVsGl.ar && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg bg-muted/40 border border-border/80 p-3">
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">Customer + both (operational)</p>
                  <p className="text-sm font-bold text-[var(--erp-money-positive)] tabular-nums">{formatCurrency(subledgerVsGl.ar.contactsTotal)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">GL {subledgerVsGl.ar.label}</p>
                  <p className="text-sm font-bold text-foreground tabular-nums">Dr−Cr = {formatCurrency(subledgerVsGl.ar.glNetDrMinusCr)}</p>
                  {subledgerVsGl.ar.assetNegative && (
                    <p className="text-[10px] text-red-400 mt-1">Credit-heavy asset — review postings to this account.</p>
                  )}
                </div>
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">Variance (contacts − GL net)</p>
                  <p
                    className={cn(
                      'text-sm font-bold tabular-nums',
                      Math.abs(subledgerVsGl.ar.variance) < 1 ? 'text-muted-foreground' : 'text-amber-400'
                    )}
                  >
                    {formatCurrency(subledgerVsGl.ar.variance)}
                  </p>
                </div>
              </div>
            )}
            {subledgerVsGl.ap && (
              <div className="space-y-2 rounded-lg bg-muted/40 border border-border/80 p-3">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">Supplier + both (operational)</p>
                  <p className="text-sm font-bold text-red-400 tabular-nums">{formatCurrency(subledgerVsGl.ap.contactsTotal)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">GL {subledgerVsGl.ap.label}</p>
                  <p className="text-sm font-bold text-foreground tabular-nums">Cr−Dr = {formatCurrency(subledgerVsGl.ap.glNetCredit)}</p>
                </div>
                <div>
                  <p className="text-[10px] uppercase text-muted-foreground font-semibold">Variance (supplier op − GL)</p>
                  <p
                    className={cn(
                      'text-sm font-bold tabular-nums',
                      Math.abs(subledgerVsGl.ap.variance) < 1 ? 'text-muted-foreground' : 'text-amber-400'
                    )}
                  >
                    {formatCurrency(subledgerVsGl.ap.variance)}
                  </p>
                </div>
              </div>
              {subledgerVsGl.ap.workerPayablesOperational != null && subledgerVsGl.ap.workerPayablesOperational > 0.01 && (
                <p className="text-[11px] text-slate-500 border-t border-border/60 pt-2">
                  Worker GL payables {formatCurrency(subledgerVsGl.ap.workerPayablesOperational)} — compare to WP 2010 / party GL, not AP 2000.
                </p>
              )}
              </div>
            )}
          </div>
          </details>
        )}
      </div>
      </div>

      {/* Contacts Table - Scrollable (min-h-0 lets flex-1 shrink so overflow works) */}
      <div className="flex-1 min-h-0 overflow-auto px-6 py-3">
        <div className="bg-card border border-border rounded-xl overflow-hidden min-h-[200px]">
          {listLoading && contacts.length === 0 ? (
            <div className="p-4 md:p-5">
              <div className="grid grid-cols-2 gap-3 max-w-md mx-auto mb-4">
                <div className="rounded-lg border border-border bg-card p-3 animate-pulse">
                  <div className="h-2.5 w-20 bg-muted rounded mb-2" />
                  <div className="h-7 w-24 bg-green-900/40 rounded mb-1" />
                  <p className="text-[10px] text-muted-foreground">Receivables</p>
                </div>
                <div className="rounded-lg border border-border bg-card p-3 animate-pulse">
                  <div className="h-2.5 w-20 bg-muted rounded mb-2" />
                  <div className="h-7 w-24 bg-red-900/40 rounded mb-1" />
                  <p className="text-[10px] text-muted-foreground">Payables</p>
                </div>
              </div>
              <div className="space-y-1.5 max-w-4xl mx-auto mb-4">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-11 rounded-md bg-muted/35 border border-border/60 animate-pulse"
                    style={{ animationDelay: `${i * 35}ms` }}
                  />
                ))}
              </div>
              <div className="text-center space-y-2">
                <p className="text-xs text-muted-foreground flex items-center justify-center gap-2">
                  <Loader2 size={16} className="text-blue-500 animate-spin" />
                  Loading contacts &amp; due balances…
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="border-gray-600 text-muted-foreground hover:bg-muted"
                  onClick={() => openDrawer('addContact')}
                >
                  <Users size={14} className="mr-2" />
                  Add Contact
                </Button>
              </div>
            </div>
          ) : (
            <>
              {/* Wrapper for horizontal scroll */}
              <div className="overflow-x-auto">
                <div className="min-w-[1000px]">
                  {/* Table Header - Fixed within scroll container */}
                  <div className="sticky top-0 bg-input-background/95 backdrop-blur-sm z-10 border-b border-border">
                    <div className="grid grid-cols-[40px_1fr_120px_160px_112px_112px_110px_60px] gap-3 px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                      <div className="text-left">#</div>
                      <div className="text-left">Name</div>
                      <div className="text-left">Type</div>
                      <div className="text-left">Contact Info</div>
                      <div className="text-right leading-tight">
                        <span className="block text-[9px] normal-case text-muted-foreground font-medium tracking-normal">Operational</span>
                        <span className="block">Recv.</span>
                      </div>
                      <div className="text-right leading-tight">
                        <span className="block text-[9px] normal-case text-muted-foreground font-medium tracking-normal">Operational</span>
                        <span className="block">Pay.</span>
                      </div>
                      <div className="text-center">Status</div>
                      <div className="text-center">Actions</div>
                    </div>
                  </div>

                  {/* Table Body */}
                  <div>
                    {paginatedContacts.length === 0 ? (
                  <div className="py-12 text-center">
                    <Users size={48} className="mx-auto text-muted-foreground mb-3" />
                    <p className="text-muted-foreground text-sm">No contacts found</p>
                    <p className="text-muted-foreground text-xs mt-1">Try adjusting your search or filters</p>
                    <Button
                      variant="outline"
                      className="mt-4 border-gray-600 text-muted-foreground hover:bg-muted"
                      onClick={() => openDrawer('addContact')}
                    >
                      <Users size={16} className="mr-2" />
                      Add Contact
                    </Button>
                  </div>
                ) : (
                  paginatedContacts.map((contact, index) => (
                    <div
                      key={contact.id}
                      onMouseEnter={() => setHoveredRow(contact.id)}
                      onMouseLeave={() => setHoveredRow(null)}
                      className="grid grid-cols-[40px_1fr_120px_160px_112px_112px_110px_60px] gap-3 px-4 min-h-14 py-1 hover:bg-accent/30 transition-colors items-center border-b border-border last:border-b-0"
                    >
                      {/* # */}
                      <div className="text-sm text-muted-foreground font-medium">{index + 1}</div>

                      {/* Name */}
                      <div className="flex items-center gap-2.5 min-w-0">
                        <Avatar className={cn("w-9 h-9 shrink-0", getAvatarColor(contact.type))}>
                          <AvatarFallback className="text-foreground text-xs font-semibold">
                            {getInitials(contact.name)}
                          </AvatarFallback>
                        </Avatar>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <div className="text-sm font-medium text-foreground truncate leading-[1.3]">{contact.name}</div>
                            {statementChoices(
                              contact.type === 'worker' || contact.type === 'supplier' || contact.type === 'both' || contact.type === 'customer'
                                ? contact.type
                                : 'customer',
                              'both',
                            ).map((role) => (
                              <StatementLink key={role} entityId={contact.id} role={role} label={contact.name} />
                            ))}
                            {(contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer')) && (
                              <Badge className="bg-muted/50 text-muted-foreground border-gray-600 text-[10px] px-1.5 py-0 h-4">
                                System
                              </Badge>
                            )}
                            {isPendingPublicLead(contact) && (
                              <Badge className="bg-amber-500/20 text-amber-300 border-amber-500/40 text-[10px] px-1.5 py-0 h-4">
                                Pending lead
                              </Badge>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground font-mono leading-[1.3] mt-0.5">{getContactDisplayRef(contact)}</div>
                        </div>
                      </div>

                      {/* Type */}
                      <div className="flex flex-col gap-0.5">
                        <Badge className={cn(
                          "text-xs font-medium capitalize w-fit px-2 py-0.5 h-5",
                          contact.type === 'customer' && "bg-blue-500/20 text-blue-400 border-blue-500/30",
                          contact.type === 'supplier' && "bg-purple-500/20 text-purple-400 border-purple-500/30",
                          contact.type === 'worker' && "bg-orange-500/20 text-orange-400 border-orange-500/30",
                          contact.type === 'both' && "bg-cyan-500/20 text-cyan-400 border-cyan-500/30"
                        )}>
                          {contact.type === 'both' ? 'Customer + Supplier' : contact.type}
                        </Badge>
                        {contact.type === 'worker' && contact.workerRole && (
                          <span className="text-[10px] text-muted-foreground leading-[1.2]">
                            {resolveWorkerRoleText(contact.workerRole)}
                          </span>
                        )}
                      </div>

                      {/* Contact Info */}
                      <div className="text-xs text-muted-foreground space-y-0.5 min-w-0">
                        <div className="flex items-center gap-1.5 truncate leading-[1.4]">
                          <Phone size={10} className="text-muted-foreground shrink-0" />
                          <span className="truncate">{contact.phone}</span>
                        </div>
                        <div className="flex items-center gap-1.5 truncate leading-[1.4]">
                          <Mail size={10} className="text-muted-foreground shrink-0" />
                          <span className="truncate">{contact.email}</span>
                        </div>
                      </div>

                      {/* Receivables — operational primary; signed party GL subline when map loaded */}
                      <div className="text-right">
                        {balanceColumnsPending ? (
                          <div
                            className="h-5 w-[4.25rem] ml-auto rounded bg-muted/60 border border-border animate-pulse"
                            title={
                              balancesStale
                                ? 'Operational balances did not finish loading — refresh'
                                : 'Loading open invoice balance…'
                            }
                          />
                        ) : (
                          <div className="flex flex-col items-end gap-0.5">
                            <div className="flex items-center justify-end gap-1">
                              {partyGlByContactId &&
                                partyGlMismatchFlags(contact, partyGlByContactId.get(String(contact.uuid))).receivables && (
                                  <span
                                    className="inline-flex shrink-0"
                                    title={`GL receivable variance [${operationalReasonTag || 'posting_gap'}] — check Customer ledger GL tab / journals`}
                                  >
                                    <AlertCircle size={14} className="text-amber-400 shrink-0" />
                                  </span>
                                )}
                              <div
                                className={cn(
                                  'text-sm font-semibold tabular-nums leading-[1.4]',
                                  contact.receivables > 0 ? 'text-[var(--erp-money-positive)]' : 'text-muted-foreground'
                                )}
                                title="GL receivable — get_contact_party_gl_balances (1100 subtree)"
                              >
                                {formatCurrency(contact.receivables)}
                              </div>
                            </div>
                            {(() => {
                              const gl = contactPartyGlReceivableSigned(contact, partyGlByContactId);
                              if (gl == null) return null;
                              return (
                                <div
                                  className={cn(
                                    'text-[10px] tabular-nums text-violet-300/90',
                                    gl < -0.005 && 'text-amber-800 dark:text-amber-200'
                                  )}
                                  title="Party AR (1100 subtree, get_contact_party_gl_balances) — not mixed into operational"
                                >
                                  GL {formatCurrency(gl)}
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </div>

                      {/* Payables — operational primary; signed party GL subline when map loaded */}
                      <div className="text-right">
                        {balanceColumnsPending ? (
                          <div
                            className="h-5 w-[4.25rem] ml-auto rounded bg-muted/60 border border-border animate-pulse"
                            title={
                              balancesStale
                                ? 'Operational balances did not finish loading — refresh'
                                : 'Loading open bill / worker balance…'
                            }
                          />
                        ) : (
                          <div className="flex flex-col items-end gap-0.5">
                            <div className="flex items-center justify-end gap-1">
                              {partyGlByContactId &&
                                partyGlMismatchFlags(contact, partyGlByContactId.get(String(contact.uuid))).payables && (
                                  <span
                                    className="inline-flex shrink-0"
                                    title={`GL payable variance [${operationalReasonTag || 'posting_gap'}] — check party statement GL tab`}
                                  >
                                    <AlertCircle size={14} className="text-amber-400 shrink-0" />
                                  </span>
                                )}
                              <div
                                className={cn(
                                  'text-sm font-semibold tabular-nums leading-[1.4]',
                                  contact.payables > 0 ? 'text-red-400' : 'text-muted-foreground'
                                )}
                                title="GL payable — get_contact_party_gl_balances (AP / worker subtree)"
                              >
                                {formatCurrency(contact.payables)}
                              </div>
                            </div>
                            {(() => {
                              const gl = contactPartyGlPayableSigned(contact, partyGlByContactId);
                              if (gl == null) return null;
                              return (
                                <div
                                  className={cn(
                                    'text-[10px] tabular-nums text-violet-300/90',
                                    gl < -0.005 && 'text-amber-800 dark:text-amber-200'
                                  )}
                                  title="Signed party AP / worker payable (get_contact_party_gl_balances)"
                                >
                                  GL {formatCurrency(gl)}
                                </div>
                              );
                            })()}
                          </div>
                        )}
                      </div>

                      {/* Status */}
                      <div className="flex justify-center">
                        <Badge className={cn(
                          "text-xs font-medium capitalize gap-1 h-6 px-2",
                          getStatusColor(contact.status)
                        )}>
                          {getStatusIcon(contact.status)}
                          <span className="leading-none">
                            {contact.status === 'onhold' ? 'On Hold' : contact.status}
                          </span>
                        </Badge>
                      </div>

                      {/* Actions - Show only on hover */}
                      <div className="flex justify-center items-center min-h-[32px]">
                        {deletingContactUuid === contact.uuid ? (
                          <Loader2 size={18} className="text-sky-400 animate-spin" aria-label="Deleting" />
                        ) : (
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button 
                              className={cn(
                                "w-8 h-8 rounded-lg bg-muted/50 hover:bg-muted transition-all flex items-center justify-center text-muted-foreground hover:text-foreground",
                                hoveredRow === contact.id ? "opacity-100" : "opacity-0"
                              )}
                            >
                              <MoreVertical size={16} />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-card border-border text-foreground w-52">
                            {canApproveLeads && isPendingPublicLead(contact) && (
                              <>
                                <DropdownMenuItem
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setApproveDialogOpen(true);
                                  }}
                                  className="hover:bg-muted cursor-pointer text-amber-300"
                                >
                                  <UserCheck size={14} className="mr-2" />
                                  Approve lead
                                </DropdownMenuItem>
                                <DropdownMenuSeparator className="bg-muted" />
                              </>
                            )}
                            {getContactDisplayRef(contact) === '—' &&
                              !(contact.is_system_generated && contact.system_type === 'walking_customer') && (
                              <>
                                <DropdownMenuItem
                                  disabled={assigningReferenceId === (contact.uuid || String(contact.id))}
                                  onClick={() => void handleAssignReference(contact)}
                                  className="hover:bg-muted cursor-pointer text-violet-300"
                                >
                                  <FileText size={14} className="mr-2" />
                                  {assigningReferenceId === (contact.uuid || String(contact.id))
                                    ? 'Assigning reference…'
                                    : 'Assign reference'}
                                </DropdownMenuItem>
                                <DropdownMenuSeparator className="bg-muted" />
                              </>
                            )}
                            {/* Customer Actions (customer or both) */}
                            {(contact.type === 'customer' || contact.type === 'both') && (
                              <>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setViewProfileOpen(true);
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <Eye size={14} className="mr-2 text-muted-foreground" />
                                  View Profile
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setCurrentView('sales');
                                    // CRITICAL FIX: Use contact.uuid (database UUID) not contact.id (number)
                                    // sale.customer_id matches contacts.id (UUID) in database
                                    safeSessionStorageSetItem('salesFilter_customerId', contact.uuid || contact.id?.toString() || '');
                                    safeSessionStorageSetItem('salesFilter_customerName', contact.name || '');
                                    toast.info(`Filtering sales for ${contact.name}`);
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <FileText size={14} className="mr-2 text-blue-400" />
                                  View Sales
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setPaymentFlowMode('customer_receipt');
                                    setPaymentDialogOpen(true);
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <DollarSign size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                  Receive Payment
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    openPartyLedger?.({ contactId: contact.uuid || contact.id?.toString(), contactName: contact.name, contactType: 'customer' });
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <BarChart3 size={14} className="mr-2 text-indigo-400" />
                                  View Ledger
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    const contactId = contact.uuid || contact.id?.toString();
                                    if (!contactId) return;
                                    openLedgerStatementV2?.({
                                      entityId: contactId,
                                      statementType: 'customer',
                                      entityLabel: contact.name,
                                    });
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <FileText size={14} className="mr-2 text-blue-400" />
                                  GL Statement
                                </DropdownMenuItem>
                                <DropdownMenuSeparator className="bg-muted" />
                                <DropdownMenuItem 
                                  onClick={() => openDrawer('addContact', undefined, { contact, prefillName: contact.name, prefillPhone: contact.phone })}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <Edit size={14} className="mr-2 text-muted-foreground" />
                                  Edit Contact
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setDeleteDialogOpen(true);
                                  }}
                                  disabled={(contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer'))}
                                  className={cn(
                                    "hover:bg-muted cursor-pointer text-red-400",
                                    (contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer')) && "opacity-50 cursor-not-allowed"
                                  )}
                                  title={(contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer')) ? 'Default Walk-in Customer cannot be deleted' : ''}
                                >
                                  <Trash2 size={14} className="mr-2" />
                                  Delete
                                </DropdownMenuItem>
                              </>
                            )}

                            {/* Supplier Actions (supplier or both) */}
                            {(contact.type === 'supplier' || contact.type === 'both') && (
                              <>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setViewProfileOpen(true);
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <Eye size={14} className="mr-2 text-muted-foreground" />
                                  View Profile
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setCurrentView('purchases');
                                    // Store supplier filter in sessionStorage for PurchasesPage to read
                                    safeSessionStorageSetItem('purchasesFilter_supplierId', contact.uuid || '');
                                    safeSessionStorageSetItem('purchasesFilter_supplierName', contact.name || '');
                                    toast.info(`Filtering purchases for ${contact.name}`);
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <FileText size={14} className="mr-2 text-purple-400" />
                                  View Purchases
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setPaymentFlowMode('supplier_payment');
                                    setPaymentDialogOpen(true);
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <DollarSign size={14} className="mr-2 text-red-400" />
                                  Make Payment
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    openPartyLedger?.({ contactId: contact.uuid || contact.id?.toString(), contactName: contact.name, contactType: 'supplier' });
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <BarChart3 size={14} className="mr-2 text-indigo-400" />
                                  View Ledger
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    const contactId = contact.uuid || contact.id?.toString();
                                    if (!contactId) return;
                                    openLedgerStatementV2?.({
                                      entityId: contactId,
                                      statementType: 'supplier',
                                      entityLabel: contact.name,
                                    });
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <FileText size={14} className="mr-2 text-blue-400" />
                                  GL Statement
                                </DropdownMenuItem>
                                <DropdownMenuSeparator className="bg-muted" />
                                <DropdownMenuItem 
                                  onClick={() => openDrawer('addContact', undefined, { contact, prefillName: contact.name, prefillPhone: contact.phone })}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <Edit size={14} className="mr-2 text-muted-foreground" />
                                  Edit Contact
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setDeleteDialogOpen(true);
                                  }}
                                  disabled={(contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer'))}
                                  className={cn(
                                    "hover:bg-muted cursor-pointer text-red-400",
                                    (contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer')) && "opacity-50 cursor-not-allowed"
                                  )}
                                  title={(contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer')) ? 'Default Walk-in Customer cannot be deleted' : ''}
                                >
                                  <Trash2 size={14} className="mr-2" />
                                  Delete
                                </DropdownMenuItem>
                              </>
                            )}

                            {/* Worker Actions */}
                            {contact.type === 'worker' && (
                              <>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setViewProfileOpen(true);
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <Eye size={14} className="mr-2 text-muted-foreground" />
                                  View Profile
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setCurrentView('studio-workflow');
                                    // TODO: Filter by worker
                                    toast.info('Work history for worker');
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <FileText size={14} className="mr-2 text-orange-400" />
                                  Work History
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setCurrentView('studio-workflow');
                                    toast.info('Assign job to worker');
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <Users size={14} className="mr-2 text-blue-400" />
                                  Assign Job
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setPaymentFlowMode(null);
                                    setPaymentDialogOpen(true);
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <DollarSign size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                  Payments
                                </DropdownMenuItem>
                                <DropdownMenuItem
                                  onClick={() => {
                                    const contactId = contact.uuid || contact.id?.toString();
                                    if (!contactId) return;
                                    openLedgerStatementV2?.({
                                      entityId: contactId,
                                      statementType: 'worker',
                                      entityLabel: contact.name,
                                    });
                                  }}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <FileText size={14} className="mr-2 text-violet-400" />
                                  GL Statement
                                </DropdownMenuItem>
                                <DropdownMenuSeparator className="bg-muted" />
                                <DropdownMenuItem 
                                  onClick={() => openDrawer('addContact', undefined, { contact, prefillName: contact.name, prefillPhone: contact.phone })}
                                  className="hover:bg-muted cursor-pointer"
                                >
                                  <Edit size={14} className="mr-2 text-muted-foreground" />
                                  Edit Contact
                                </DropdownMenuItem>
                                <DropdownMenuItem 
                                  onClick={() => {
                                    setSelectedContact(contact);
                                    setDeleteDialogOpen(true);
                                  }}
                                  disabled={(contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer'))}
                                  className={cn(
                                    "hover:bg-muted cursor-pointer text-red-400",
                                    (contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer')) && "opacity-50 cursor-not-allowed"
                                  )}
                                  title={(contact.is_default === true || (contact.is_system_generated && contact.system_type === 'walking_customer')) ? 'Default Walk-in Customer cannot be deleted' : ''}
                                >
                                  <Trash2 size={14} className="mr-2" />
                                  Delete
                                </DropdownMenuItem>
                              </>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
            </>
          )}
        </div>
      </div>

      {/* Pagination Footer - Fixed */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        pageSize={pageSize}
        totalItems={filteredContacts.length}
        onPageChange={handlePageChange}
        onPageSizeChange={handlePageSizeChange}
      />

      {/* Customer / supplier payment: Add Entry V2 (includes contacts with type `both` in the right list). Worker: legacy unified dialog. */}
      {selectedContact && paymentDialogOpen && paymentFlowMode && selectedContact.type !== 'worker' && (
        <AddEntryV2
          key={selectedContact.uuid ?? String(selectedContact.id)}
          onClose={() => {
            setPaymentDialogOpen(false);
            setSelectedContact(null);
            setPaymentFlowMode(null);
          }}
          initialEntryType={paymentFlowMode}
          initialCustomerContactId={
            paymentFlowMode === 'customer_receipt'
              ? selectedContact.uuid || selectedContact.id?.toString() || undefined
              : undefined
          }
          initialSupplierContactId={
            paymentFlowMode === 'supplier_payment'
              ? selectedContact.uuid || selectedContact.id?.toString() || undefined
              : undefined
          }
          initialAmount={
            paymentFlowMode === 'customer_receipt'
              ? Number(selectedContact.receivables) || 0
              : Number(selectedContact.payables) || 0
          }
          onRecorded={() => {
            refreshContacts();
          }}
        />
      )}

      {selectedContact && paymentDialogOpen && selectedContact.type === 'worker' && (
        <UnifiedPaymentDialog
          isOpen={paymentDialogOpen}
          onClose={() => {
            setPaymentDialogOpen(false);
            setSelectedContact(null);
            setPaymentFlowMode(null);
          }}
          context="worker"
          entityName={selectedContact.name}
          entityId={selectedContact.uuid ?? selectedContact.id?.toString() ?? ''}
          outstandingAmount={selectedContact.payables}
          referenceNo={selectedContact.code}
          onSuccess={async () => {
            toast.success('Payment recorded successfully');
            setPaymentDialogOpen(false);
            setSelectedContact(null);
            setPaymentFlowMode(null);
            refreshContacts();
          }}
        />
      )}

      {/* View Contact Profile */}
      {selectedContact && (
        <ViewContactProfile
          isOpen={viewProfileOpen}
          onClose={() => {
            setViewProfileOpen(false);
            setSelectedContact(null);
          }}
          contact={selectedContact}
          canApproveLead={canApproveLeads && isPendingPublicLead(selectedContact)}
          onApproveLead={() => setApproveDialogOpen(true)}
        />
      )}

      {selectedContact && (
        <AlertDialog open={approveDialogOpen} onOpenChange={setApproveDialogOpen}>
          <AlertDialogContent className="bg-card border-border text-foreground">
            <AlertDialogHeader>
              <AlertDialogTitle>Approve registration lead</AlertDialogTitle>
              <AlertDialogDescription className="text-muted-foreground">
                Assign an official contact reference (CUS/SUP/WRK) to {selectedContact.name}?
                {selectedContact.referralCode ? (
                  <span className="block mt-2 font-mono text-amber-800 dark:text-amber-200">
                    Link referral: {selectedContact.referralCode}
                  </span>
                ) : null}
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel
                disabled={approvingLead}
                className="bg-muted border-border text-foreground hover:bg-muted"
              >
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                disabled={approvingLead}
                onClick={(e) => {
                  e.preventDefault();
                  void handleApproveLead();
                }}
                className="bg-amber-600 hover:bg-amber-500"
              >
                {approvingLead ? 'Approving…' : 'Approve'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* Delete Confirmation Dialog */}
      {selectedContact && (
        <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <AlertDialogContent className="bg-card border-border text-foreground">
            <AlertDialogHeader>
              <AlertDialogTitle>Delete Contact</AlertDialogTitle>
              <AlertDialogDescription className="text-muted-foreground">
                Are you sure you want to delete {selectedContact.name}? This action cannot be undone.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setDeleteDialogOpen(false);
                  setSelectedContact(null);
                }}
                className="bg-muted border-border text-foreground hover:bg-muted"
              >
                Cancel
              </Button>
              <Button
                variant="destructive"
                onClick={handleDeleteContact}
                className="bg-red-600 hover:bg-red-700"
              >
                Delete
              </Button>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      <ImportContactsModal
        isOpen={importModalOpen}
        onClose={() => setImportModalOpen(false)}
        onSuccess={() => { setImportModalOpen(false); loadContacts(); }}
      />
    </div>
  );
};