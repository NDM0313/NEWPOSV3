import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { 
  Plus, ShoppingBag, DollarSign, AlertCircle, 
  MoreVertical, Eye, Edit, Trash2, FileText, Phone, MapPin,
  Package, CheckCircle, Clock, XCircle, Receipt, ChevronDown, ChevronUp,
  Paperclip, RotateCcw, Printer, Download, Barcode, Loader2
} from 'lucide-react';
import { Button } from "@/app/components/ui/button";
import { Badge } from "@/app/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/app/components/ui/dropdown-menu";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/app/components/ui/alert-dialog";
import { cn } from "@/app/components/ui/utils";
import { getFreightSettlement, purchaseSupplierDue } from '@/app/wholesale/wholesaleImportPurchase';
import {
  basePkrToForeign,
  isForeignImportCurrency,
  normalizeImportDocCurrency,
} from '@/app/lib/importFxHelpers';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/app/components/ui/popover";
import { useNavigation } from '@/app/context/NavigationContext';
import { usePurchases } from '@/app/context/PurchaseContext';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useAccounting } from '@/app/context/AccountingContext';
import { useGlobalFilter } from '@/app/context/GlobalFilterContext';
import { purchaseService } from '@/app/services/purchaseService';
import { branchService, Branch } from '@/app/services/branchService';
import { Pagination } from '@/app/components/ui/pagination';
import { ListToolbar } from '@/app/components/ui/list-toolbar';
import {
  ErpPage,
  ErpPageDescription,
  ErpPageHeader,
  ErpPageTitle,
  ErpDataGridBody,
  ErpDataGridCell,
  ErpDataGridHeader,
  ErpDataGridHeaderRow,
  ErpDataGridRow,
  ErpDataGridShell,
  ErpTable,
  ErpTableBody,
  ErpTableCell,
  ErpTableHead,
  ErpTableHeaderCell,
  ErpTableRow,
  ErpTableScroll,
} from '@/app/components/ui/erp-surfaces';
import { formatDateAndTime } from '@/app/components/ui/utils';
import { formatQty } from '@/app/utils/quantity';
import { UnifiedPaymentDialog } from '@/app/components/shared/UnifiedPaymentDialog';
import { UnifiedLedgerView } from '@/app/components/shared/UnifiedLedgerView';
import { ViewPurchaseDetailsDrawer } from './ViewPurchaseDetailsDrawer';
import { ViewPaymentsModal, type InvoiceDetails, type Payment } from '@/app/components/sales/ViewPaymentsModal';
import { AttachmentViewer } from '@/app/components/shared/AttachmentViewer';
import { PurchaseReturnPrintLayout } from '@/app/components/shared/PurchaseReturnPrintLayout';
import { purchaseReturnService } from '@/app/services/purchaseReturnService';
import { PurchaseReturnForm } from './PurchaseReturnForm';
import { StandalonePurchaseReturnForm } from './StandalonePurchaseReturnForm';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/app/components/ui/dialog';
import { toast } from 'sonner';
import { exportToCSV, exportToExcel, exportToPDF, isExportInProgress, type ExportData } from '@/app/utils/exportUtils';
import { useDatasetSeal } from '@/app/export/useDatasetSeal';
import { useCheckPermission } from '@/app/hooks/useCheckPermission';
import { useFormatCurrency } from '@/app/hooks/useFormatCurrency';
import { useSettings } from '@/app/context/SettingsContext';
import { ImportFxAgentWizard } from '@/app/components/purchases/ImportFxAgentWizard';
import { ImportFxCaseWorkspace } from '@/app/features/import-fx-case/ImportFxCaseWorkspace';
import { listImportFxCases } from '@/app/services/importFxCaseService';
import { AdaptiveCurrencyValue } from '@/app/components/shared/AdaptiveCurrencyValue';
import { getEffectivePurchaseStatus, getPurchaseStatusBadgeConfig, DEFAULT_PURCHASE_BADGE, isPaymentClosedForPurchase, canAddPaymentToPurchase } from '@/app/utils/statusHelpers';
import { getPurchaseDisplayNumber } from '@/app/lib/documentDisplayNumbers';
import {
  transitionPurchaseLifecycle,
  restorePurchaseFromCancelled,
  type PurchaseLifecycleTarget,
} from '@/app/lib/documentLifecycleActions';
import {
  PurchaseLifecycleMenuBlock,
  type PurchaseLifecycleAction,
} from '@/app/components/purchases/PurchaseLifecycleMenuBlock';
import { isPurchaseNonPostedCommercial } from '@/app/lib/postingStatusGate';
import { BarcodeLabelPrintDialog } from '@/app/components/products/BarcodeLabelPrintDialog';
import {
  aggregatePurchaseItemsForLabels,
  enrichLinesWithBarcodes,
  purchaseItemsToLabelInput,
} from '@/app/lib/barcodeLabelLines';
import {
  getBarcodeLabelSettings,
  DEFAULT_BARCODE_LABEL,
  type BarcodeLabelSettings,
} from '@/app/services/barcodeLabelSettingsService';
import type { LabelPrintLine } from '@/app/services/barcodeLabelPrint';
import { supabase } from '@/lib/supabase';
import {
  safeSessionStorageGetItem,
  safeSessionStorageRemoveItem,
} from '@/app/lib/safeBrowserStorage';

type PurchaseStatus = 'received' | 'ordered' | 'pending' | 'final' | 'draft' | 'cancelled';
type PaymentStatus = 'paid' | 'partial' | 'unpaid';

interface Purchase {
  id: number; // Display ID (index-based for UI compatibility)
  uuid: string; // Actual Supabase UUID for database operations
  /** Supplier contact UUID (for AP ledger, payments). */
  supplierId: string;
  poNo: string;
  supplier: string;
  supplierContact: string;
  date: string;
  reference: string;
  location: string;
  /** Branch UUID for resolving location when name embed was missing. */
  branchId?: string;
  items: number;
  grandTotal: number;
  paymentDue: number;
  /** Import FX — list display when document is CNY/USD */
  documentCurrency?: string | null;
  foreignTotal?: number | null;
  fxRateToBase?: number | null;
  freightSettlement?: 'supplier' | 'courier';
  status: PurchaseStatus;
  paymentStatus: PaymentStatus;
  addedBy: string;
  attachments?: { url: string; name: string }[] | null; // Purchase attachments
  hasReturn?: boolean;
  returnCount?: number;
}

// Mock data removed - using purchaseService which loads from Supabase

function resolveListPaymentDue(row: Record<string, unknown>): number {
  if (getFreightSettlement(row as any) === 'courier') {
    return purchaseSupplierDue(row as any);
  }
  return Number(row.due_amount ?? row.due ?? 0) || 0;
}

export const PurchasesPage = () => {
  const { openDrawer } = useNavigation();
  const { companyId, branchId, user } = useSupabase();
  const dataset = useDatasetSeal({
    companyId,
    branchId,
    allBranches: !branchId || branchId === 'all',
  });
  const accounting = useAccounting();
  const { canDeletePurchase } = useCheckPermission();
  const { formatCurrency } = useFormatCurrency();
  const { accountingSettings } = useSettings();
  const multiCurrencyEnabled = accountingSettings?.multiCurrencyEnabled === true;
  const [importFxWizardOpen, setImportFxWizardOpen] = useState(false);
  const [importFxCaseOpen, setImportFxCaseOpen] = useState(false);
  const [importFxHistoryAvailable, setImportFxHistoryAvailable] = useState(false);
  const globalFilter = useGlobalFilter();
  const { startDate, endDate, setCurrentModule } = globalFilter;

  useEffect(() => {
    setCurrentModule('purchases');
  }, [setCurrentModule]);

  // When Multi Currency is OFF, surface Import FX history only if cases exist.
  useEffect(() => {
    if (!companyId || multiCurrencyEnabled) {
      setImportFxHistoryAvailable(false);
      return;
    }
    let cancelled = false;
    void listImportFxCases({
      companyId,
      branchId: branchId && branchId !== 'all' ? branchId : null,
      limit: 1,
    })
      .then(({ total }) => {
        if (!cancelled) setImportFxHistoryAvailable(total > 0);
      })
      .catch(() => {
        if (!cancelled) setImportFxHistoryAvailable(false);
      });
    return () => {
      cancelled = true;
    };
  }, [companyId, branchId, multiCurrencyEnabled]);

  const { purchases: contextPurchases, loading: contextLoading, listEpoch, refreshPurchases, deletePurchase } = usePurchases();
  /** Stable key so sync effect re-runs when list content or a fresh fetch epoch changes. */
  const contextPurchasesSyncKey = useMemo(() => {
    return `${listEpoch}:${contextLoading ? '1' : '0'}:${contextPurchases.length}:${contextPurchases
      .map((p: any) =>
        [
          p.id,
          p.status ?? '',
          p.total ?? '',
          p.paid ?? '',
          p.due ?? '',
          p.paymentStatus ?? '',
          p.purchaseNo ?? '',
          p.draftNo ?? '',
          p.orderNo ?? '',
          p.itemsCount ?? '',
          p.updatedAt ?? '',
        ].join(':'),
      )
      .join('|')}`;
  }, [contextPurchases, contextLoading, listEpoch]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [hoveredRow, setHoveredRow] = useState<number | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchMap, setBranchMap] = useState<Map<string, string>>(new Map());
  const [labelDialogOpen, setLabelDialogOpen] = useState(false);
  const [labelLines, setLabelLines] = useState<LabelPrintLine[]>([]);
  const [labelSettings, setLabelSettings] = useState<BarcodeLabelSettings>(DEFAULT_BARCODE_LABEL);
  const [labelCompanyName, setLabelCompanyName] = useState('');
  const [labelLoading, setLabelLoading] = useState(false);

  useEffect(() => {
    if (!companyId) return;
    void getBarcodeLabelSettings(companyId).then(setLabelSettings);
    void supabase
      .from('companies')
      .select('name')
      .eq('id', companyId)
      .maybeSingle()
      .then(({ data }) => setLabelCompanyName((data?.name as string) || 'Company'));
  }, [companyId]);

  const canPrintPurchaseLabels = useCallback((purchase: Purchase) => {
    if (purchase.items <= 0) return false;
    const eff = getEffectivePurchaseStatus(purchase as any);
    return eff === 'received' || eff === 'final';
  }, []);

  const openPurchaseLabels = useCallback(
    async (purchaseUuid: string) => {
      if (!companyId) return;
      setLabelLoading(true);
      try {
        const row = await purchaseService.getPurchase(purchaseUuid);
        const items = purchaseItemsToLabelInput((row as any)?.items || []);
        if (items.length === 0) {
          toast.error('No items on this purchase to print.');
          return;
        }
        let lines = aggregatePurchaseItemsForLabels(items, labelSettings);
        lines = await enrichLinesWithBarcodes(companyId, lines);
        setLabelLines(lines);
        setLabelDialogOpen(true);
      } catch (e: any) {
        toast.error(e?.message || 'Could not load purchase items.');
      } finally {
        setLabelLoading(false);
      }
    },
    [companyId, labelSettings],
  );

  const labelBranchName =
    branchId && branchId !== 'all' ? branchMap.get(branchId) ?? '' : '';

  // Realtime refresh: WebRealtimeBridge + PurchaseContext invalidation (avoid duplicate channels that double-fetch).

  // Load branches for location display
  useEffect(() => {
    const loadBranches = async () => {
      if (!companyId) return;
      try {
        const branchesData = await branchService.getAllBranches(companyId);
        setBranches(branchesData);
        // Create mapping from branch_id to branch NAME only (UI rule: no code, no UUID)
        const map = new Map<string, string>();
        branchesData.forEach(branch => {
          map.set(branch.id, branch.name);
        });
        setBranchMap(map);
      } catch (error) {
        console.error('[PURCHASES PAGE] Error loading branches:', error);
      }
    };
    loadBranches();
  }, [companyId]);
  
  // Filter states
  const [dateFilter, setDateFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('all');

  // Check for supplier filter from ContactsPage
  useEffect(() => {
    const supplierId = safeSessionStorageGetItem('purchasesFilter_supplierId');
    const supplierName = safeSessionStorageGetItem('purchasesFilter_supplierName');
    if (supplierId) {
      setSupplierFilter(supplierId);
      safeSessionStorageRemoveItem('purchasesFilter_supplierId');
      safeSessionStorageRemoveItem('purchasesFilter_supplierName');
      if (supplierName) {
        toast.info(`Filtering purchases for ${supplierName}`);
      }
    }
  }, []);

  /** Open a specific purchase return from Accounting → “Open source” on a purchase_return journal row. */
  useEffect(() => {
    if (typeof window === 'undefined' || !companyId) return;
    const pendingId = safeSessionStorageGetItem('pendingAccountingOpen_purchaseReturnId');
    if (!pendingId) return;
    safeSessionStorageRemoveItem('pendingAccountingOpen_purchaseReturnId');
    let cancelled = false;
    void (async () => {
      try {
        const full = await purchaseReturnService.getPurchaseReturnById(pendingId, companyId);
        if (cancelled || !full) return;
        setSelectedPurchaseReturn(full);
        setViewPurchaseReturnDetailsOpen(true);
        toast.info(`Opened purchase return ${full.return_no || full.id?.slice(0, 8)} — manage void/cancel from here.`);
      } catch {
        toast.error('Could not open purchase return from journal link.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId]);
  const [statusFilter, setStatusFilter] = useState<'all' | PurchaseStatus>('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | PaymentStatus>('all');
  const [branchFilter, setBranchFilter] = useState('all');

  // ✅ Action States for Unified Components
  const [selectedPurchase, setSelectedPurchase] = useState<Purchase | null>(null);
  const [isPaymentDialogOpen, setIsPaymentDialogOpen] = useState(false);
  const [isLedgerOpen, setIsLedgerOpen] = useState(false);
  const [viewDetailsOpen, setViewDetailsOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [cancelPurchaseDialogOpen, setCancelPurchaseDialogOpen] = useState(false);
  const [cancellingPurchase, setCancellingPurchase] = useState(false);
  
  // STEP 2 FIX: View Payments Modal state (like Sale module)
  const [viewPaymentsOpen, setViewPaymentsOpen] = useState(false);
  /** When set, UnifiedPaymentDialog opens in edit mode (parity with Sales payment history) */
  const [purchasePaymentToEdit, setPurchasePaymentToEdit] = useState<any>(null);
  
  // State for viewing attachments
  const [attachmentsDialogList, setAttachmentsDialogList] = useState<{ url: string; name: string }[] | null>(null);
  // Purchase Returns list
  const [purchaseReturnsList, setPurchaseReturnsList] = useState<any[]>([]);
  const [purchaseReturnsDialogOpen, setPurchaseReturnsDialogOpen] = useState(false);
  const [loadingPurchaseReturns, setLoadingPurchaseReturns] = useState(false);
  const [selectedPurchaseReturn, setSelectedPurchaseReturn] = useState<any | null>(null);
  const [viewPurchaseReturnDetailsOpen, setViewPurchaseReturnDetailsOpen] = useState(false);
  const [purchaseReturnToDelete, setPurchaseReturnToDelete] = useState<any | null>(null);
  const [deletePurchaseReturnDialogOpen, setDeletePurchaseReturnDialogOpen] = useState(false);
  const [voidPurchaseReturnDialogOpen, setVoidPurchaseReturnDialogOpen] = useState(false);
  const [returnToVoidPurchase, setReturnToVoidPurchase] = useState<any | null>(null);
  const [voidingPurchaseReturn, setVoidingPurchaseReturn] = useState(false);
  const [restorePurchaseReturnDialogOpen, setRestorePurchaseReturnDialogOpen] = useState(false);
  const [returnToRestoreDraft, setReturnToRestoreDraft] = useState<any | null>(null);
  const [restoringPurchaseReturn, setRestoringPurchaseReturn] = useState(false);
  const [finalizeDraftReturnBusyId, setFinalizeDraftReturnBusyId] = useState<string | null>(null);
  const [selectedReturnForPrint, setSelectedReturnForPrint] = useState<any | null>(null);
  const [printReturnOpen, setPrintReturnOpen] = useState(false);

  // Purchase Return Form (from invoice)
  const [purchaseReturnFormOpen, setPurchaseReturnFormOpen] = useState(false);
  const [selectedPurchaseForReturn, setSelectedPurchaseForReturn] = useState<Purchase | null>(null);
  const [purchasesWithReturns, setPurchasesWithReturns] = useState<Set<string>>(new Set());
  /** Sum of purchase return document totals (replaces former mock card value). */
  const [purchaseReturnsTotalAmount, setPurchaseReturnsTotalAmount] = useState(0);
  /** Standalone purchase return (no invoice) form */
  const [standalonePurchaseReturnFormOpen, setStandalonePurchaseReturnFormOpen] = useState(false);

  /** Main tab: Purchases (with status sub-tabs) | Returns */
  const [activeMainTab, setActiveMainTab] = useState<'purchases' | 'returns'>('purchases');
  /** When set, open View Purchase drawer for this ID (e.g. from "View Original Purchase" on a return) */
  const [originalPurchaseIdToView, setOriginalPurchaseIdToView] = useState<string | null>(null);

  // Column visibility state
  const [visibleColumns, setVisibleColumns] = useState({
    actions: true,
    date: true,
    poNo: true,
    reference: true,
    supplier: true,
    location: true,
    status: true,
    items: true,
    grandTotal: true,
    paymentDue: true,
    paymentStatus: true,
    addedBy: true,
  });

  // ✅ Action Handlers
  // STEP 2 FIX: Payment click handler - show ViewPaymentsModal first (like Sale module)
  const handleMakePayment = (purchase: Purchase) => {
    if (!canAddPaymentToPurchase(purchase, purchase.paymentDue ?? 0)) {
      const effective = getEffectivePurchaseStatus(purchase);
      if (effective === 'cancelled') toast.error('Cannot add payment to a cancelled purchase order.');
      else if (effective === 'returned') toast.error('Purchase is fully returned; no payment allowed.');
      else toast.error('Cannot add payment.');
      return;
    }
    setSelectedPurchase(purchase);
    setViewPaymentsOpen(true);
  };

  /** View payment history (Paid/Partial/Unpaid) — does not require open due. */
  const handleViewPayments = (purchase: Purchase) => {
    setSelectedPurchase(purchase);
    setViewPaymentsOpen(true);
  };

  // Handle Add Payment from ViewPaymentsModal
  const handleAddPaymentFromModal = () => {
    setViewPaymentsOpen(false);
    setPurchasePaymentToEdit(null);
    setIsPaymentDialogOpen(true);
  };

  const handleViewLedger = (purchase: Purchase) => {
    setSelectedPurchase(purchase);
    setIsLedgerOpen(true);
  };

  const handlePaymentComplete = async () => {
    setIsPaymentDialogOpen(false);
    setSelectedPurchase(null);
    await refreshPurchases();
  };

  const handlePrintPO = (purchase: Purchase) => {
    // Open view details drawer which has print layout
    setSelectedPurchase(purchase);
    setViewDetailsOpen(true);
    toast.info(`Opening PO ${purchase.poNo} for printing`);
  };

  const handleDelete = (purchase: Purchase) => {
    setSelectedPurchase(purchase);
    setDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (!selectedPurchase || !selectedPurchase.uuid) {
      toast.error('Purchase ID not found');
      return;
    }
    
    try {
      // Use context delete which handles state refresh
      await deletePurchase(selectedPurchase.uuid);
      toast.success(`Purchase ${selectedPurchase.poNo} deleted successfully`);
      setDeleteDialogOpen(false);
      setSelectedPurchase(null);
      
      await refreshPurchases();
    } catch (error: any) {
      console.error('[PURCHASES PAGE] Error deleting purchase:', error);
      toast.error('Failed to delete purchase: ' + (error.message || 'Unknown error'));
      await refreshPurchases();
    }
  };

  const handleCancelPurchase = async () => {
    if (!selectedPurchase || !selectedPurchase.uuid) return;
    setCancellingPurchase(true);
    try {
      await purchaseService.updatePurchaseStatus(selectedPurchase.uuid, 'cancelled');
      toast.success(`PO ${selectedPurchase.poNo} has been cancelled. Reversed entry created.`);
      setCancelPurchaseDialogOpen(false);
      setSelectedPurchase(null);
      setViewDetailsOpen(false);
      await refreshPurchases();
    } catch (error: any) {
      toast.error(error?.message || 'Failed to cancel purchase order');
    } finally {
      setCancellingPurchase(false);
    }
  };

  const handleViewDetails = (purchase: Purchase) => {
    setSelectedPurchase(purchase);
    setViewDetailsOpen(true);
  };

  const runPurchaseLifecycleFromUi = async (purchase: Purchase, action: PurchaseLifecycleAction) => {
    if (action === 'restore_draft' || action === 'restore_ordered') {
      if (!companyId) {
        toast.error('No company selected');
        return;
      }
      const t = action === 'restore_draft' ? 'draft' : 'ordered';
      try {
        await restorePurchaseFromCancelled(purchase.uuid, t, companyId);
        toast.success('Purchase restored — you can edit and post when ready.');
        await refreshPurchases();
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : 'Restore failed');
      }
      return;
    }
    if (action === 'lifecycle_cancel') {
      setSelectedPurchase(purchase);
      setCancelPurchaseDialogOpen(true);
      return;
    }
    if (!companyId) {
      toast.error('No company selected');
      return;
    }
    const map: Partial<Record<PurchaseLifecycleAction, PurchaseLifecycleTarget>> = {
      lifecycle_draft: 'draft',
      lifecycle_ordered: 'ordered',
      lifecycle_received: 'received',
    };
    const target = map[action];
    if (!target) return;
    try {
      await transitionPurchaseLifecycle(purchase.uuid, target, companyId);
      toast.success('Purchase status updated');
      await refreshPurchases();
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : 'Could not update status';
      toast.error(msg);
    }
  };

  // Handle purchase actions (edit, delete, make_payment)
  const handlePurchaseAction = (action: 'edit' | 'delete' | 'make_payment', purchase: Purchase) => {
    setSelectedPurchase(purchase);
    switch (action) {
      case 'edit':
        openDrawer('edit-purchase', undefined, { purchase });
        break;
      case 'delete':
        setDeleteDialogOpen(true);
        break;
      case 'make_payment':
        setIsPaymentDialogOpen(true);
        break;
    }
  };

  const handleEdit = (purchase: Purchase) => {
    openDrawer('edit-purchase', undefined, { purchase });
  };

  // Load purchases from Supabase
  const loadPurchases = useCallback(async () => {
    const ticket = dataset.beginFetch();
    if (!companyId) return;
    
    try {
      setLoading(true);
      const data = await purchaseService.getAllPurchases(companyId, branchId === 'all' ? undefined : branchId || undefined);
      
      // Convert Supabase format to app format
      const convertedPurchases: Purchase[] = data.map((p: any, index: number) => {
        // Resolve branch NAME from branch embed or branchMap (never leave UUID as display text)
        let location = '';
        if (p.branch?.name) {
          location = p.branch.name;
        } else if (p.branch_id) {
          const resolved = branchMap.get(p.branch_id);
          if (resolved) {
            location = resolved.includes('|') ? resolved.split('|').pop()?.trim() || '' : resolved;
          }
        }
        
        const displayPo =
          getPurchaseDisplayNumber({
            status: p.status,
            po_no: p.po_no ?? null,
            draft_no: p.draft_no ?? null,
            order_no: p.order_no ?? null,
          }) || (p.po_no || `PO-${String(index + 1).padStart(3, '0')}`);
        const itemCount =
          (Array.isArray(p.items) && p.items.length > 0
            ? p.items.length
            : Number(p.items_count) || 0) || 0;
        return {
          id: index + 1,
          uuid: p.id,
          supplierId: (p.supplier_id || p.supplier?.id || '') as string,
          poNo: displayPo,
          supplier: p.supplier?.name || p.supplier_name || 'Unknown Supplier',
          supplierContact: p.supplier?.phone || '',
          date: p.po_date || new Date().toISOString().split('T')[0],
          reference: p.reference || p.notes || '',
          location: location,
          branchId: p.branch_id || p.branch?.id || undefined,
          items: itemCount,
          grandTotal: p.total || 0,
          paymentDue: resolveListPaymentDue(p as Record<string, unknown>),
          documentCurrency: p.document_currency ?? null,
          foreignTotal:
            p.foreign_total != null && Number.isFinite(Number(p.foreign_total))
              ? Number(p.foreign_total)
              : null,
          fxRateToBase:
            p.fx_rate_to_base != null && Number.isFinite(Number(p.fx_rate_to_base))
              ? Number(p.fx_rate_to_base)
              : null,
          freightSettlement: (p.freight_settlement === 'courier' ? 'courier' : 'supplier') as 'supplier' | 'courier',
          status: (p.status === 'final' ? 'final' : 
                   p.status === 'received' ? 'received' : 
                   p.status === 'ordered' ? 'ordered' : 
                   p.status === 'draft' ? 'draft' : 
                   p.status === 'cancelled' ? 'cancelled' : 
                   'draft') as PurchaseStatus,
          paymentStatus: p.payment_status || 'unpaid',
          addedBy: p.created_by_user?.full_name || p.created_by_user?.email || (p as any).createdBy || 'System',
          attachments: p.attachments || null,
          hasReturn: p.hasReturn || false,
          returnCount: p.returnCount || 0,
        };
      });
      
      if (!ticket.isCurrent()) return;
      setPurchases(convertedPurchases);
      ticket.commit();
    } catch (error: any) {
      console.error('[PURCHASES PAGE] Error loading purchases:', error);
      toast.error('Failed to load purchases: ' + (error.message || 'Unknown error'));
      setPurchases([]);
    } finally {
      setLoading(false);
    }
  }, [companyId, branchId, branchMap, dataset.beginFetch]);

  // Sync context purchases to local state for filtering (TASK 1 FIX - Ensure data loads on mount)
  useEffect(() => {
    if (contextPurchases.length > 0) {
      const convertedPurchases: Purchase[] = contextPurchases.map((p: any, index: number) => {
        // UI Rule: Show branch NAME only (never UUID, never code)
        let locationDisplay = p.location || '';

        // Empty location: resolve from branchId via branchMap (Sales pattern)
        if (!locationDisplay && branchMap.size > 0 && p.branchId) {
          const resolved = branchMap.get(p.branchId);
          if (resolved) {
            locationDisplay = resolved.includes('|') ? resolved.split('|').pop()?.trim() || '' : resolved;
          }
        }
        
        // Safety check: if somehow UUID got through, try to resolve it
        const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(locationDisplay);
        if (isUUID) {
          const resolved = branchMap.get(locationDisplay);
          if (resolved && resolved.includes('|')) {
            locationDisplay = resolved.split('|').pop()?.trim() || '';
          } else {
            locationDisplay = resolved || '';
          }
        }
        if (locationDisplay.includes('|')) {
          locationDisplay = locationDisplay.split('|').pop()?.trim() || '';
        }
        
        const displayPoCtx =
          getPurchaseDisplayNumber({
            status: p.status,
            po_no:
              p.status === 'final' || p.status === 'received' || p.status === 'completed'
                ? p.purchaseNo
                : null,
            draft_no: p.draftNo ?? null,
            order_no: p.orderNo ?? null,
          }) || p.purchaseNo || `PO-${String(index + 1).padStart(3, '0')}`;
        return {
          id: index + 1,
          uuid: p.id,
          supplierId: (p.supplier || '') as string,
          poNo: displayPoCtx,
          supplier: p.supplierName || 'Unknown Supplier',
          supplierContact: p.contactNumber || '',
          date: p.date || new Date().toISOString().split('T')[0],
          reference: p.notes || '',
          location: locationDisplay,
          branchId: p.branchId || undefined,
          items: p.itemsCount ?? p.items?.length ?? 0,
          grandTotal: p.total || 0,
          paymentDue: resolveListPaymentDue(p as Record<string, unknown>),
          documentCurrency: p.documentCurrency ?? null,
          foreignTotal:
            p.foreignTotal != null && Number.isFinite(Number(p.foreignTotal))
              ? Number(p.foreignTotal)
              : null,
          fxRateToBase:
            p.fxRateToBase != null && Number.isFinite(Number(p.fxRateToBase))
              ? Number(p.fxRateToBase)
              : null,
          freightSettlement: (p.freightSettlement === 'courier' ? 'courier' : 'supplier') as 'supplier' | 'courier',
          status: (p.status === 'final' ? 'final' : 
                   p.status === 'received' ? 'received' : 
                   p.status === 'ordered' ? 'ordered' : 
                   p.status === 'draft' ? 'draft' : 
                   p.status === 'cancelled' ? 'cancelled' : 
                   'draft') as PurchaseStatus,
          paymentStatus: p.paymentStatus || 'unpaid',
          addedBy: (p as any).createdBy || p.created_by_user?.full_name || p.created_by_user?.email || 'System',
          attachments: p.attachments || null,
        };
      });
      setPurchases(convertedPurchases);
      setLoading(contextLoading);
    } else if (!contextLoading && companyId) {
      // Fallback: load directly if context is empty (TASK 1 FIX)
      loadPurchases();
    } else {
      setLoading(contextLoading);
    }
  }, [contextPurchasesSyncKey, contextLoading, companyId, loadPurchases, branchMap]);

  // Legacy paymentAdded — purchases/accounting invalidation usually covers this; keep as safety net.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const scheduleRefresh = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void refreshPurchases();
      }, 220);
    };
    const handlePaymentAdded = () => scheduleRefresh();
    window.addEventListener('paymentAdded', handlePaymentAdded);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('paymentAdded', handlePaymentAdded);
    };
  }, [refreshPurchases]);

  // DATA_INVALIDATED reload owned by PurchaseContext (single flight). Do not duplicate here.  
  // Load purchase returns list when Returns tab is active
  useEffect(() => {
    if (activeMainTab === 'returns' && companyId) {
      setLoadingPurchaseReturns(true);
      purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId)
        .then((list) => {
          setPurchaseReturnsList(list);
          setPurchaseReturnsTotalAmount((list || []).reduce((s, r: any) => s + (Number(r.total) || 0), 0));
          setLoadingPurchaseReturns(false);
        })
        .catch(() => setLoadingPurchaseReturns(false));
    }
  }, [activeMainTab, companyId, branchId]);

  // Load purchases with returns
  useEffect(() => {
    const loadPurchasesWithReturns = async () => {
      if (!companyId) return;
      try {
        const returns = await purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId);
        const returnPurchaseIds = new Set(returns.map((r: any) => r.original_purchase_id).filter(Boolean));
        setPurchasesWithReturns(returnPurchaseIds);
        const sumReturns = (returns || []).reduce((s, r: any) => s + (Number(r.total) || 0), 0);
        setPurchaseReturnsTotalAmount(sumReturns);
      } catch (error) {
        console.error('[PURCHASES PAGE] Error loading purchase returns:', error);
        setPurchaseReturnsTotalAmount(0);
      }
    };
    loadPurchasesWithReturns();
  }, [companyId, branchId]);

  useEffect(() => {
    const onReturnsChanged = () => {
      if (!companyId) return;
      void (async () => {
        try {
          const returns = await purchaseReturnService.getPurchaseReturns(
            companyId,
            branchId === 'all' ? undefined : branchId
          );
          const returnPurchaseIds = new Set(returns.map((r: any) => r.original_purchase_id).filter(Boolean));
          setPurchasesWithReturns(returnPurchaseIds);
          setPurchaseReturnsTotalAmount((returns || []).reduce((s, r: any) => s + (Number(r.total) || 0), 0));
        } catch {
          /* ignore */
        }
      })();
    };
    window.addEventListener('purchaseReturnsChanged', onReturnsChanged);
    return () => window.removeEventListener('purchaseReturnsChanged', onReturnsChanged);
  }, [companyId, branchId]);

  const reloadPurchaseReturnsTable = useCallback(async () => {
    if (!companyId) return;
    const list = await purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId);
    setPurchaseReturnsList(list);
    setPurchaseReturnsTotalAmount((list || []).reduce((s, r: any) => s + (Number(r.total) || 0), 0));
    const returnPurchaseIds = new Set(list.map((r: any) => r.original_purchase_id).filter(Boolean));
    setPurchasesWithReturns(returnPurchaseIds);
  }, [companyId, branchId]);

  /** Draft return (e.g. after restore from void): stock finalize + optional GL, same as PurchaseReturnForm. */
  const finalizeDraftPurchaseReturn = useCallback(
    async (ret: any) => {
      if (!companyId || !ret?.id) return;
      setFinalizeDraftReturnBusyId(ret.id);
      try {
        const full = await purchaseReturnService.getPurchaseReturnById(ret.id, companyId);
        await purchaseReturnService.finalizePurchaseReturn(
          full.id!,
          companyId,
          branchId === 'all' ? undefined : branchId,
          user?.id
        );
        // finalizePurchaseReturn already posts the GL entry (DR AP / CR Inventory)
        toast.success(`Return ${full.return_no || full.id} finalized.`);
        await reloadPurchaseReturnsTable();
        await refreshPurchases();
        const updated = await purchaseReturnService.getPurchaseReturnById(ret.id, companyId);
        setSelectedPurchaseReturn((prev: any) => (prev?.id === ret.id ? updated : prev));
      } catch (e: any) {
        toast.error(e?.message || 'Finalize failed');
      } finally {
        setFinalizeDraftReturnBusyId(null);
      }
    },
    [companyId, branchId, user?.id, accounting, reloadPurchaseReturnsTable, refreshPurchases]
  );

  // Re-resolve locations when branchMap is updated (UUID or empty + branchId)
  useEffect(() => {
    if (branchMap.size > 0 && purchases.length > 0) {
      const updatedPurchases = purchases.map(p => {
        let locationText = p.location || '';
        if (!locationText && p.branchId && branchMap.has(p.branchId)) {
          const resolved = branchMap.get(p.branchId) || '';
          locationText = resolved.includes('|') ? resolved.split('|').pop()?.trim() || '' : resolved;
        }
        const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(locationText);
        if (isUUID) {
          const resolved = branchMap.get(locationText);
          if (resolved) {
            locationText = resolved.includes('|') ? resolved.split('|').pop()?.trim() || '' : resolved;
          }
        }
        if (locationText.includes('|')) {
          locationText = locationText.split('|').pop()?.trim() || '';
        }
        if (locationText !== p.location) {
          return { ...p, location: locationText };
        }
        return p;
      });
      const hasChanges = updatedPurchases.some((p, i) => p.location !== purchases[i].location);
      if (hasChanges) {
        setPurchases(updatedPurchases);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branchMap]); // Only depend on branchMap, not purchases (to avoid infinite loop)

  // Column alignments - shared between header and data cells
  const alignments: Record<string, string> = {
    actions: 'text-center',
    date: 'text-left',
    poNo: 'text-left',
    reference: 'text-left',
    supplier: 'text-left',
    location: 'text-left',
    status: 'text-center',
    items: 'text-center',
    grandTotal: 'text-right',
    paymentDue: 'text-right',
    paymentStatus: 'text-center',
    addedBy: 'text-left',
  };

  const gridCellAlign = (key: string): 'left' | 'center' | 'right' => {
    const a = alignments[key] || 'text-left';
    if (a === 'text-right') return 'right';
    if (a === 'text-center') return 'center';
    return 'left';
  };

  // Column order state - defines order of columns (same as Sale/Products; reorder in Columns dropdown)
  const [columnOrder, setColumnOrder] = useState([
    'actions',
    'date', 'poNo', 'reference', 'supplier', 'location', 'status', 'items',
    'grandTotal', 'paymentDue', 'paymentStatus', 'addedBy',
  ]);

  // Columns configuration for Column Manager - ordered by columnOrder (reorder via Move Up/Down)
  const columnLabels: Record<string, string> = {
    actions: 'Actions',
    date: 'Date',
    poNo: 'PO Number',
    reference: 'Reference',
    supplier: 'Supplier',
    location: 'Location',
    status: 'Purchase Status',
    items: 'Items',
    grandTotal: 'Grand Total',
    paymentDue: 'Payment Due',
    paymentStatus: 'Payment Status',
    addedBy: 'Added By',
  };
  const columns = columnOrder.map(key => ({ key, label: columnLabels[key] || key }));

  const toggleColumn = (key: string) => {
    setVisibleColumns(prev => ({ ...prev, [key]: !prev[key as keyof typeof visibleColumns] }));
  };

  const moveColumnUp = (key: string) => {
    const index = columnOrder.indexOf(key);
    if (index > 0) {
      const newOrder = [...columnOrder];
      [newOrder[index - 1], newOrder[index]] = [newOrder[index], newOrder[index - 1]];
      setColumnOrder(newOrder);
    }
  };

  const moveColumnDown = (key: string) => {
    const index = columnOrder.indexOf(key);
    if (index < columnOrder.length - 1) {
      const newOrder = [...columnOrder];
      [newOrder[index], newOrder[index + 1]] = [newOrder[index + 1], newOrder[index]];
      setColumnOrder(newOrder);
    }
  };

  const getColumnWidth = (key: string): string => {
    const widths: Record<string, string> = {
      actions: '60px',
      date: '100px', poNo: '110px', reference: '110px', supplier: '200px', location: '150px',
      status: '130px', items: '80px', grandTotal: '120px', paymentDue: '120px',
      paymentStatus: '130px', addedBy: '130px',
    };
    return widths[key] || '100px';
  };

  const gridTemplateColumns = useMemo(() => {
    const parts = columnOrder
      .filter(key => visibleColumns[key as keyof typeof visibleColumns])
      .map(key => getColumnWidth(key));
    return parts.join(' ').trim();
  }, [columnOrder, visibleColumns]);

  // Filter data by date range (TASK 1 FIX - "All" means no date filter)
  const filterByDateRange = useCallback((dateStr: string | undefined): boolean => {
    // TASK 1 FIX - If no date range selected, show all (no filter)
    if (!startDate && !endDate) return true;
    if (!dateStr) return false;
    
    const date = new Date(dateStr);
    if (startDate && date < new Date(startDate)) return false;
    if (endDate && date > new Date(endDate + 'T23:59:59')) return false;
    return true;
  }, [startDate, endDate]);

  // Filtered purchases
  const filteredPurchases = useMemo(() => {
    return purchases.filter(purchase => {
      // Date range filter (from global date range context)
      if (!filterByDateRange(purchase.date)) return false;

      // Search filter
      if (searchTerm) {
        const search = searchTerm.toLowerCase();
        const matchesSearch = 
          purchase.poNo.toLowerCase().includes(search) ||
          purchase.supplier.toLowerCase().includes(search) ||
          purchase.reference.toLowerCase().includes(search) ||
          purchase.location.toLowerCase().includes(search);
        if (!matchesSearch) return false;
      }

      // Date filter (local filter - can be removed if using global date range only)
      if (dateFilter !== 'all') {
        // Add date filter logic here
      }

      // Supplier filter (TASK 2 FIX - "all" means no filter)
      if (supplierFilter !== 'all' && purchase.supplier !== supplierFilter && purchase.uuid !== supplierFilter) return false;

      // Status filter
      if (statusFilter !== 'all' && purchase.status !== statusFilter) return false;

      // Payment status filter
      if (paymentStatusFilter !== 'all' && purchase.paymentStatus !== paymentStatusFilter) return false;

      // Branch filter
      if (branchFilter !== 'all' && purchase.location !== branchFilter) return false;

      return true;
    });
  }, [purchases, searchTerm, dateFilter, supplierFilter, statusFilter, paymentStatusFilter, branchFilter, filterByDateRange]);

  // Sort state: default date descending (latest first)
  type PurchaseSortKey = keyof Purchase;
  const [sortKey, setSortKey] = useState<PurchaseSortKey>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const getPurchaseSortValue = (p: Purchase, key: PurchaseSortKey): string | number => {
    const v = (p as any)[key];
    if (key === 'date' && typeof v === 'string') return new Date(v).getTime();
    if (typeof v === 'number') return v;
    return String(v ?? '');
  };

  const sortedPurchases = useMemo(() => {
    return [...filteredPurchases].sort((a, b) => {
      const va = getPurchaseSortValue(a, sortKey);
      const vb = getPurchaseSortValue(b, sortKey);
      const cmp = typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filteredPurchases, sortKey, sortDir]);

  const handleSort = (key: PurchaseSortKey) => {
    if (sortKey === key) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
    setCurrentPage(1);
  };

  // Calculate summary
  const summary = useMemo(() => ({
    totalPurchase: sortedPurchases.reduce((sum, p) => sum + p.grandTotal, 0),
    totalDue: sortedPurchases.reduce(
      (sum, p) => sum + (isPurchaseNonPostedCommercial(p.status) ? 0 : p.paymentDue),
      0
    ),
    returns: purchaseReturnsTotalAmount,
    orderCount: sortedPurchases.length,
  }), [sortedPurchases, purchaseReturnsTotalAmount]);

  // Pagination state
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  
  // Paginated purchases (from sorted list)
  const paginatedPurchases = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    const endIndex = startIndex + pageSize;
    return sortedPurchases.slice(startIndex, endIndex);
  }, [sortedPurchases, currentPage, pageSize]);

  const totalPages = Math.ceil(sortedPurchases.length / pageSize);

  // Reset to page 1 when filters change
  React.useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, dateFilter, supplierFilter, statusFilter, paymentStatusFilter, branchFilter]);

  const handlePageChange = (page: number) => {
    setCurrentPage(page);
  };

  const handlePageSizeChange = (size: number) => {
    setPageSize(size);
    setCurrentPage(1);
  };

  const clearAllFilters = () => {
    setDateFilter('all');
    setSupplierFilter('all');
    setStatusFilter('all');
    setPaymentStatusFilter('all');
    setBranchFilter('all');
  };

  const activeFilterCount = [
    dateFilter !== 'all',
    supplierFilter !== 'all',
    statusFilter !== 'all',
    paymentStatusFilter !== 'all',
    branchFilter !== 'all',
  ].filter(Boolean).length;

  // Status badge from centralized effective status (draft/ordered/received/final/cancelled/returned/partially_returned)
  const getPurchaseStatusBadgeFromPurchase = (purchase: Purchase) => {
    const config = getPurchaseStatusBadgeConfig(purchase) ?? DEFAULT_PURCHASE_BADGE;
    return (
      <Badge className={cn('text-xs font-medium h-6 px-2 flex items-center gap-1', config.bg, config.text, config.border)}>
        {config.label}
      </Badge>
    );
  };

  const getPaymentStatusBadge = (status: PaymentStatus) => {
    const config: Record<string, { bg: string; text: string; border: string }> = {
      paid: { bg: 'bg-green-500/20', text: 'text-[var(--erp-money-positive)]', border: 'border-green-500/30' },
      partial: { bg: 'bg-yellow-500/20', text: 'text-yellow-400', border: 'border-yellow-500/30' },
      unpaid: { bg: 'bg-red-500/20', text: 'text-red-400', border: 'border-red-500/30' },
    };
    const c = config[status] ?? config.paid;
    const { bg, text, border } = c;
    return (
      <Badge className={cn('text-xs font-medium capitalize h-6 px-2', bg, text, border)}>
        {status}
      </Badge>
    );
  };

  const renderPurchaseCell = (purchase: Purchase, key: string): React.ReactNode => {
    if (key === 'actions') return null;
    try {
      switch (key) {
      case 'date': {
        const dateTime = formatDateAndTime(purchase.date);
        return (
          <div className="flex flex-col text-sm text-muted-foreground">
            <span>{dateTime.date}</span>
            <span className="text-xs text-muted-foreground/80">{dateTime.time}</span>
          </div>
        );
      }
      case 'poNo':
        return (
          <div className="flex flex-col gap-0.5 items-start">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleViewDetails(purchase);
              }}
              className="text-sm text-orange-400 font-mono font-semibold hover:underline text-left"
            >
              {purchase.poNo}
            </button>
            {purchase.freightSettlement === 'courier' && (
              <Badge variant="outline" className="text-[10px] px-1.5 py-0 border-amber-500/40 text-amber-400/90">
                Import clearance
              </Badge>
            )}
          </div>
        );
      case 'reference':
        return <div className="text-sm text-muted-foreground">{purchase.reference || '-'}</div>;
      case 'supplier':
        return (
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground truncate leading-[1.3]">{purchase.supplier}</div>
            <div className="flex items-center gap-1 text-xs text-muted-foreground leading-[1.3] mt-0.5">
              <Phone size={10} className="text-muted-foreground/70" />
              <span>{purchase.supplierContact}</span>
            </div>
          </div>
        );
      case 'location': {
        // UI Rule: Show branch NAME only (not code, never UUID)
        let locationText = purchase.location || '';

        if (!locationText && branchMap.size > 0 && purchase.branchId) {
          if (branchMap.has(purchase.branchId)) {
            const resolved = branchMap.get(purchase.branchId) || '';
            locationText = resolved.includes('|') ? resolved.split('|').pop()?.trim() || '' : resolved;
          }
        }
        
        const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(locationText);
        if (isUUID) {
          const resolved = branchMap.get(locationText);
          if (resolved && resolved.includes('|')) {
            locationText = resolved.split('|').pop()?.trim() || '';
          } else {
            locationText = resolved || '';
          }
        }
        if (locationText.includes('|')) {
          locationText = locationText.split('|').pop()?.trim() || '';
        }
        
        return (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MapPin size={12} className="text-muted-foreground/70" />
            <span className="truncate">{locationText || '—'}</span>
          </div>
        );
      }
      case 'status': {
        // Enhanced Status Column: Badge from effective status + Return Icon + Attachment Icon
        const statusBadge = getPurchaseStatusBadgeFromPurchase(purchase);
        const hasReturn = (purchase.status === 'final' || purchase.status === 'received') && purchasesWithReturns.has(purchase.uuid);
        // Check for attachments - handle both array and object formats
        const hasAttachments = purchase.attachments && (
          (Array.isArray(purchase.attachments) && purchase.attachments.length > 0) ||
          (typeof purchase.attachments === 'object' && Object.keys(purchase.attachments).length > 0)
        );
        
        return (
          <div className="flex items-center gap-2">
            <Popover>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="p-0 h-auto bg-transparent border-0 cursor-pointer hover:opacity-90"
                  onClick={(e) => e.stopPropagation()}
                >
                  {statusBadge}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="w-auto p-0 border-border bg-popover text-popover-foreground"
                onClick={(e) => e.stopPropagation()}
              >
                <PurchaseLifecycleMenuBlock
                  purchase={purchase}
                  onPick={(a) => void runPurchaseLifecycleFromUi(purchase, a)}
                />
              </PopoverContent>
            </Popover>
            {hasReturn && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setPurchaseReturnsDialogOpen(true);
                  if (companyId) {
                    setLoadingPurchaseReturns(true);
                    purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId)
                      .then((list) => {
                        setPurchaseReturnsList(list);
                        setPurchaseReturnsTotalAmount((list || []).reduce((s, r: any) => s + (Number(r.total) || 0), 0));
                        setLoadingPurchaseReturns(false);
                      })
                      .catch(() => setLoadingPurchaseReturns(false));
                  }
                }}
                className="text-purple-400 hover:text-purple-300 transition-colors"
                title="View Purchase Returns"
              >
                <RotateCcw size={16} />
              </button>
            )}
            {hasAttachments && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const attachments: { url: string; name: string }[] = [];
                  
                  // Handle different attachment formats
                  if (Array.isArray(purchase.attachments)) {
                    purchase.attachments.forEach((att: any) => {
                      const url = typeof att === 'string' ? att : (att?.url || att?.fileUrl || '');
                      const name = typeof att === 'object' && att?.name ? att.name : (typeof att === 'object' && (att?.fileName || att?.file_name) ? (att.fileName || att.file_name) : 'Attachment');
                      if (url) attachments.push({ url: String(url), name: name || 'Attachment' });
                    });
                  } else if (typeof purchase.attachments === 'object' && purchase.attachments !== null) {
                    // Handle object format
                    Object.entries(purchase.attachments).forEach(([key, att]: [string, any]) => {
                      const url = typeof att === 'string' ? att : (att?.url || att?.fileUrl || key);
                      const name = typeof att === 'object' && att?.name ? att.name : (typeof att === 'object' && (att?.fileName || att?.file_name) ? (att.fileName || att.file_name) : key);
                      if (url) attachments.push({ url: String(url), name: name || 'Attachment' });
                    });
                  }
                  
                  if (attachments.length) setAttachmentsDialogList(attachments);
                }}
                className="p-0.5 hover:bg-amber-500/20 rounded transition-colors"
                title="View attachment"
              >
                <Paperclip 
                  size={14} 
                  className="text-amber-400" 
                />
              </button>
            )}
          </div>
        );
      }
      case 'items':
        return (
          <div className="flex items-center justify-center gap-1 text-foreground">
            <Package size={12} className="text-muted-foreground" />
            <span className="text-sm font-medium">{purchase.items}</span>
          </div>
        );
      case 'grandTotal': {
        const docCur = normalizeImportDocCurrency(purchase.documentCurrency);
        const fx = isForeignImportCurrency(docCur) && purchase.foreignTotal != null;
        return (
          <div className="text-sm font-semibold text-foreground tabular-nums text-right">
            <div>
              {fx
                ? formatCurrency(Number(purchase.foreignTotal), docCur)
                : formatCurrency(purchase.grandTotal)}
            </div>
            {fx ? (
              <div className="text-[10px] text-muted-foreground font-normal">
                ≈ {formatCurrency(purchase.grandTotal)}
              </div>
            ) : null}
          </div>
        );
      }
      case 'paymentDue': {
        if (isPurchaseNonPostedCommercial(purchase.status)) {
          return <span className="text-sm text-muted-foreground tabular-nums">—</span>;
        }
        const paymentClosed = isPaymentClosedForPurchase(purchase);
        const canPay = canAddPaymentToPurchase(purchase, purchase.paymentDue ?? 0);
        const docCur = normalizeImportDocCurrency(purchase.documentCurrency);
        const fx = isForeignImportCurrency(docCur) && purchase.foreignTotal != null;
        const rate = Number(purchase.fxRateToBase) || 0;
        const dueFc =
          fx && rate > 0
            ? (() => {
                const paidFc = basePkrToForeign(
                  Math.max(0, (purchase.grandTotal || 0) - (purchase.paymentDue || 0)),
                  rate,
                );
                if (paidFc == null || purchase.foreignTotal == null) return null;
                return Math.round((Number(purchase.foreignTotal) - paidFc) * 100) / 100;
              })()
            : null;
        const dueLabel =
          dueFc != null
            ? formatCurrency(dueFc, docCur)
            : formatCurrency(purchase.paymentDue);
        if (paymentClosed) {
          return (
            <span
              className="text-sm text-muted-foreground tabular-nums cursor-default"
              title={getEffectivePurchaseStatus(purchase) === 'cancelled' ? 'Purchase order is cancelled' : 'Closed'}
            >
              Closed
            </span>
          );
        }
        if (purchase.paymentDue > 0 && canPay) {
          return (
            <button onClick={() => handleMakePayment(purchase)} className="text-sm font-semibold text-red-400 tabular-nums hover:text-red-300 hover:underline cursor-pointer transition-colors text-right" title="Click to make payment">
              <span className="block">{dueLabel}</span>
              {dueFc != null ? (
                <span className="block text-[10px] text-muted-foreground font-normal">
                  ≈ {formatCurrency(purchase.paymentDue)}
                </span>
              ) : null}
            </button>
          );
        }
        return (
          purchase.paymentDue > 0 ? (
            <div className="text-sm font-semibold text-red-400 tabular-nums text-right">
              <div>{dueLabel}</div>
              {dueFc != null ? (
                <div className="text-[10px] text-muted-foreground font-normal">
                  ≈ {formatCurrency(purchase.paymentDue)}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">-</div>
          )
        );
      }
      case 'paymentStatus': {
        if (isPurchaseNonPostedCommercial(purchase.status)) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        const paymentClosed = isPaymentClosedForPurchase(purchase);
        const isCancelled = getEffectivePurchaseStatus(purchase) === 'cancelled';
        if (paymentClosed || isCancelled) {
          return (
            <span
              className="cursor-default opacity-70 inline-block pointer-events-none"
              title={isCancelled ? 'Purchase order is cancelled' : 'Closed'}
            >
              {getPaymentStatusBadge(purchase.paymentStatus)}
            </span>
          );
        }
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleViewPayments(purchase);
            }}
            className="cursor-pointer hover:scale-105 transition-transform"
            title="Click to view payments"
          >
            {getPaymentStatusBadge(purchase.paymentStatus)}
          </button>
        );
      }
      case 'addedBy':
        return <div className="text-xs text-muted-foreground">{purchase.addedBy}</div>;
      default:
        return null;
    }
    } catch (_) {
      return <span className="text-muted-foreground text-xs">—</span>;
    }
  };

  return (
    <ErpPage className="h-screen">
      <ErpPageHeader className="flex-col items-stretch gap-0">
        <div className="flex items-center justify-between w-full">
          <div>
            <ErpPageTitle>Purchases</ErpPageTitle>
            <ErpPageDescription>Manage purchase orders and supplier transactions</ErpPageDescription>
          </div>
          <div className="flex gap-2">
            {activeMainTab === 'purchases' && multiCurrencyEnabled && (
              <>
                <Button
                  variant="outline"
                  onClick={() => setImportFxCaseOpen(true)}
                  className="h-10 gap-2 border-sky-600/50 text-sky-700 dark:text-sky-300"
                >
                  Import FX Cases
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setImportFxWizardOpen(true)}
                  className="h-10 gap-2 border-amber-600/50 text-amber-700 dark:text-amber-300"
                >
                  Agent FX
                </Button>
              </>
            )}
            {activeMainTab === 'purchases' && !multiCurrencyEnabled && importFxHistoryAvailable && (
              <Button
                variant="outline"
                onClick={() => setImportFxCaseOpen(true)}
                className="h-10 gap-2 border-sky-600/50 text-sky-700 dark:text-sky-300"
              >
                Import FX Cases — Read Only
              </Button>
            )}
            {activeMainTab === 'purchases' && (
              <Button
                onClick={() => openDrawer('addPurchase')}
                className="bg-orange-600 hover:bg-orange-500 text-foreground h-10 gap-2"
              >
                <Plus size={16} />
                Add Purchase
              </Button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 mt-4 p-1 bg-muted border border-border rounded-lg inline-flex w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setActiveMainTab('purchases')}
            className={cn(
              'px-4 py-2 rounded-md text-sm font-medium transition-all',
              activeMainTab === 'purchases' ? 'bg-orange-600 text-white' : 'text-muted-foreground hover:text-foreground hover:bg-accent'
            )}
          >
            Purchases
          </button>
          <button
            type="button"
            onClick={() => setActiveMainTab('returns')}
            className={cn(
              'px-4 py-2 rounded-md text-sm font-medium transition-all flex items-center gap-2',
              activeMainTab === 'returns' ? 'bg-orange-600 text-white' : 'text-muted-foreground hover:text-foreground hover:bg-accent'
            )}
          >
            <RotateCcw size={14} />
            Returns
          </button>
        </div>
      </ErpPageHeader>

      {/* Returns tab content */}
      {activeMainTab === 'returns' && (
        <div className="flex-1 flex flex-col overflow-hidden px-6 py-4">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-foreground">Purchase Returns</h2>
            <Button
              onClick={() => setStandalonePurchaseReturnFormOpen(true)}
              className="bg-orange-600 hover:bg-orange-500 text-foreground h-10 gap-2"
            >
              <Plus size={16} />
              Create new return
            </Button>
          </div>
          <div className="flex-1 overflow-x-auto overflow-y-auto">
            <ErpDataGridShell minWidth="600px" className="h-full">
            {loadingPurchaseReturns ? (
              <div className="py-12 text-center text-muted-foreground">Loading...</div>
            ) : purchaseReturnsList.length === 0 ? (
              <div className="py-12 text-center text-muted-foreground">No purchase returns. Click &quot;Create new return&quot; to add one.</div>
            ) : (
              <ErpTableScroll>
              <ErpTable className="min-w-[600px]">
                <ErpTableHead className="sticky top-0">
                  <tr>
                    <ErpTableHeaderCell>Date</ErpTableHeaderCell>
                    <ErpTableHeaderCell>Return #</ErpTableHeaderCell>
                    <ErpTableHeaderCell>Supplier</ErpTableHeaderCell>
                    <ErpTableHeaderCell>Invoice</ErpTableHeaderCell>
                    <ErpTableHeaderCell align="center">Status</ErpTableHeaderCell>
                    <ErpTableHeaderCell align="right">Total</ErpTableHeaderCell>
                    <ErpTableHeaderCell align="right">Actions</ErpTableHeaderCell>
                  </tr>
                </ErpTableHead>
                <ErpTableBody>
                  {purchaseReturnsList.map((ret: any) => (
                    <ErpTableRow key={ret.id}>
                      <ErpTableCell>{formatDateAndTime(ret.return_date).date}</ErpTableCell>
                      <ErpTableCell className="font-mono text-purple-400">{ret.return_no || `PRET-${ret.id?.slice(0, 8)}`}</ErpTableCell>
                      <ErpTableCell>{ret.supplier_name}</ErpTableCell>
                      <ErpTableCell className="text-muted-foreground">{ret.original_purchase_id ? ret.original_purchase_id.slice(0, 8) : '—'}</ErpTableCell>
                      <ErpTableCell align="center">
                        <Badge className={
                          String(ret?.status).toLowerCase() === 'void'
                            ? 'bg-gray-500/20 text-muted-foreground border-gray-500/30'
                            : ret.status === 'final'
                              ? 'bg-green-500/20 text-[var(--erp-money-positive)] border-green-500/30'
                              : 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30'
                        }>
                          {String(ret?.status).toLowerCase() === 'void' ? 'Voided' : ret.status === 'final' ? 'Final' : 'Draft'}
                        </Badge>
                      </ErpTableCell>
                      <ErpTableCell align="right" className="font-semibold text-destructive">{formatCurrency(ret.total ?? 0)}</ErpTableCell>
                      <ErpTableCell align="right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="sm" className="h-8 w-8 p-0"><MoreVertical size={14} /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground w-56">
                            <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => { setSelectedPurchaseReturn(ret); setViewPurchaseReturnDetailsOpen(true); }}>
                              <Eye size={14} className="mr-2 text-blue-400" />
                              View Return Details
                            </DropdownMenuItem>
                            {ret.original_purchase_id && (
                              <DropdownMenuItem
                                className="hover:bg-accent cursor-pointer"
                                onClick={() => {
                                  setOriginalPurchaseIdToView(ret.original_purchase_id);
                                  setViewDetailsOpen(true);
                                }}
                              >
                                <FileText size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                View Original Purchase
                              </DropdownMenuItem>
                            )}
                            {String(ret?.status).toLowerCase() !== 'final' && String(ret?.status).toLowerCase() !== 'void' && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem className="hover:bg-accent text-red-400 cursor-pointer" onClick={() => { setPurchaseReturnToDelete(ret); setDeletePurchaseReturnDialogOpen(true); }}>
                                  <Trash2 size={14} className="mr-2" /> Delete Return
                                </DropdownMenuItem>
                              </>
                            )}
                            {String(ret?.status).toLowerCase() === 'final' && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="hover:bg-accent text-amber-400 cursor-pointer"
                                  onClick={() => { setReturnToVoidPurchase(ret); setVoidPurchaseReturnDialogOpen(true); }}
                                >
                                  <RotateCcw size={14} className="mr-2" />
                                  Void / Cancel Return
                                </DropdownMenuItem>
                              </>
                            )}
                            {String(ret?.status).toLowerCase() === 'void' && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="hover:bg-accent text-cyan-400 cursor-pointer"
                                  onClick={() => {
                                    setReturnToRestoreDraft(ret);
                                    setRestorePurchaseReturnDialogOpen(true);
                                  }}
                                >
                                  <RotateCcw size={14} className="mr-2" />
                                  Restore to draft (retry)
                                </DropdownMenuItem>
                              </>
                            )}
                            {String(ret?.status).toLowerCase() === 'draft' && (
                              <>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem
                                  className="hover:bg-accent text-emerald-400 cursor-pointer"
                                  disabled={finalizeDraftReturnBusyId === ret.id}
                                  onClick={() => finalizeDraftPurchaseReturn(ret)}
                                >
                                  <CheckCircle size={14} className="mr-2" />
                                  {finalizeDraftReturnBusyId === ret.id ? 'Finalizing…' : 'Finalize & post (stock + GL)'}
                                </DropdownMenuItem>
                              </>
                            )}
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              className="hover:bg-accent cursor-pointer"
                              onClick={async () => {
                                if (!companyId) return;
                                try {
                                  const fullReturn = await purchaseReturnService.getPurchaseReturnById(ret.id, companyId);
                                  setSelectedReturnForPrint(fullReturn);
                                  setPrintReturnOpen(true);
                                } catch (e: any) {
                                  toast.error(e?.message || 'Could not load return');
                                }
                              }}
                            >
                              <Printer size={14} className="mr-2 text-purple-400" />
                              Print Return
                            </DropdownMenuItem>
                            <DropdownMenuItem
                              className="hover:bg-accent cursor-pointer"
                              onClick={() => toast.info('Export return functionality coming soon')}
                            >
                              <Download size={14} className="mr-2 text-blue-400" />
                              Export Return
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </ErpTableCell>
                    </ErpTableRow>
                  ))}
                </ErpTableBody>
              </ErpTable>
              </ErpTableScroll>
            )}
            </ErpDataGridShell>
          </div>
        </div>
      )}

      {/* Purchases tab: Summary Cards + Status tabs + Table */}
      {activeMainTab === 'purchases' && (
        <>
      {/* Summary Cards - Fixed */}
      <div className="shrink-0 px-6 py-4 border-b border-border">
        <div className="grid grid-cols-4 gap-4">
          {/* Total Purchase */}
          <div className="bg-card border border-border rounded-xl p-4 min-w-0">
            <div className="flex items-start justify-between mb-3">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Total Purchase</p>
                <AdaptiveCurrencyValue value={summary.totalPurchase} className="text-2xl font-bold text-foreground mt-1" as="p" />
                <p className="text-xs text-muted-foreground mt-1">This month</p>
              </div>
              <div className="w-12 h-12 rounded-full bg-orange-500/10 flex items-center justify-center">
                <ShoppingBag size={24} className="text-orange-500" />
              </div>
            </div>
          </div>

          {/* Amount Due */}
          <div className="bg-card border border-border rounded-xl p-4 min-w-0">
            <div className="flex items-start justify-between mb-3">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Amount Due</p>
                <AdaptiveCurrencyValue value={summary.totalDue} className="text-2xl font-bold text-red-400 mt-1" as="p" />
                <p className="text-xs text-muted-foreground mt-1">Pending payments</p>
                <p className="text-[10px] text-muted-foreground mt-2 leading-snug">
                  Listed POs: supplier document due. Not Contacts mixed payables or GL AP 2000 alone — use supplier-only operational vs AP 2000 on Contacts reconciliation.
                </p>
              </div>
              <div className="w-12 h-12 rounded-full bg-red-500/10 flex items-center justify-center">
                <DollarSign size={24} className="text-red-500" />
              </div>
            </div>
          </div>

          {/* Returns */}
          <div className="bg-card border border-border rounded-xl p-4 min-w-0">
            <div className="flex items-start justify-between mb-3">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Returns</p>
                <AdaptiveCurrencyValue value={summary.returns} className="text-2xl font-bold text-yellow-400 mt-1" as="p" />
                <p className="text-xs text-muted-foreground mt-1">2 items returned</p>
              </div>
              <div className="w-12 h-12 rounded-full bg-yellow-500/10 flex items-center justify-center">
                <Package size={24} className="text-yellow-500" />
              </div>
            </div>
          </div>

          {/* Purchase Orders */}
          <div className="bg-card border border-border rounded-xl p-4">
            <div className="flex items-start justify-between mb-3">
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Purchase Orders</p>
                <p className="text-2xl font-bold text-blue-400 mt-1">{summary.orderCount}</p>
                <p className="text-xs text-muted-foreground mt-1">In list</p>
              </div>
              <div className="w-12 h-12 rounded-full bg-blue-500/10 flex items-center justify-center">
                <FileText size={24} className="text-blue-500" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Status tabs: All | Draft | Ordered | Received | Final */}
      <div className="shrink-0 px-6 pt-2 pb-1 flex items-center gap-1 border-b border-border/50">
        {[
          { value: 'all' as const, label: 'All' },
          { value: 'draft' as const, label: 'Draft' },
          { value: 'ordered' as const, label: 'Ordered' },
          { value: 'received' as const, label: 'Received' },
          { value: 'final' as const, label: 'Final' },
        ].map((tab) => (
          <button
            key={tab.value}
            type="button"
            onClick={() => setStatusFilter(tab.value)}
            className={cn(
              'px-3 py-2 rounded-t-md text-sm font-medium transition-all',
              statusFilter === tab.value ? 'bg-muted text-foreground border-t border-x border-border -mb-px' : 'text-muted-foreground hover:text-foreground hover:bg-accent/50'
            )}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Global List Toolbar */}
      <ListToolbar
        search={{
          value: searchTerm,
          onChange: setSearchTerm,
          placeholder: "Search by PO #, supplier, branch, reference..."
        }}
        rowsSelector={{
          value: pageSize,
          onChange: handlePageSizeChange,
          totalItems: filteredPurchases.length
        }}
        columnsManager={{
          columns,
          visibleColumns,
          onToggle: toggleColumn,
          onShowAll: () => {
            const allVisible = Object.keys(visibleColumns).reduce((acc, key) => {
              acc[key as keyof typeof visibleColumns] = true;
              return acc;
            }, {} as typeof visibleColumns);
            setVisibleColumns(allVisible);
          },
          onMoveUp: moveColumnUp,
          onMoveDown: moveColumnDown,
        }}
        filter={{
          isOpen: filterOpen,
          onToggle: () => setFilterOpen(!filterOpen),
          activeCount: activeFilterCount,
          renderPanel: () => (
            <div className="absolute right-0 top-12 w-80 bg-card border border-border rounded-lg shadow-2xl p-4 z-50">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-sm font-semibold text-foreground">Advanced Filters</h3>
                <button
                  onClick={clearAllFilters}
                  className="text-xs text-blue-400 hover:text-blue-300 transition-colors"
                >
                  Clear All
                </button>
              </div>

              <div className="space-y-4 max-h-[500px] overflow-y-auto">
                {/* Date Filter */}
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block font-medium">Date Range</label>
                  <div className="space-y-2">
                    {[
                      { value: 'all', label: 'All Dates' },
                      { value: 'today', label: 'Today' },
                      { value: 'yesterday', label: 'Yesterday' },
                      { value: 'thisWeek', label: 'This Week' },
                      { value: 'thisMonth', label: 'This Month' },
                      { value: 'custom', label: 'Custom Range' },
                    ].map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="date"
                          checked={dateFilter === opt.value}
                          onChange={() => setDateFilter(opt.value)}
                          className="w-4 h-4 bg-input-background border-border"
                        />
                        <span className="text-sm text-muted-foreground">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Supplier Filter */}
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block font-medium">Supplier</label>
                  <div className="space-y-2">
                    {[
                      { value: 'all', label: 'All Suppliers' },
                      { value: 'Bilal Fabrics', label: 'Bilal Fabrics' },
                      { value: 'ChenOne', label: 'ChenOne' },
                      { value: 'Sapphire Mills', label: 'Sapphire Mills' },
                      { value: 'Premium Fabrics Ltd', label: 'Premium Fabrics Ltd' },
                    ].map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="supplier"
                          checked={supplierFilter === opt.value}
                          onChange={() => setSupplierFilter(opt.value)}
                          className="w-4 h-4 bg-input-background border-border"
                        />
                        <span className="text-sm text-muted-foreground">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Purchase Status Filter */}
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block font-medium">Purchase Status</label>
                  <div className="space-y-2">
                    {[
                      { value: 'all', label: 'All Status' },
                      { value: 'draft', label: 'Draft' },
                      { value: 'ordered', label: 'Ordered' },
                      { value: 'received', label: 'Received' },
                      { value: 'final', label: 'Final' },
                      { value: 'cancelled', label: 'Cancelled' },
                    ].map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="status"
                          checked={statusFilter === opt.value}
                          onChange={() => setStatusFilter(opt.value as any)}
                          className="w-4 h-4 bg-input-background border-border"
                        />
                        <span className="text-sm text-muted-foreground">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Payment Status Filter */}
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block font-medium">Payment Status</label>
                  <div className="space-y-2">
                    {[
                      { value: 'all', label: 'All Status' },
                      { value: 'paid', label: 'Paid' },
                      { value: 'partial', label: 'Partial' },
                      { value: 'unpaid', label: 'Unpaid / Due' },
                    ].map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="paymentStatus"
                          checked={paymentStatusFilter === opt.value}
                          onChange={() => setPaymentStatusFilter(opt.value as any)}
                          className="w-4 h-4 bg-input-background border-border"
                        />
                        <span className="text-sm text-muted-foreground">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Branch Filter */}
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block font-medium">Branch</label>
                  <div className="space-y-2">
                    {[
                      { value: 'all', label: 'All Branches' },
                      { value: 'Main Branch (HQ)', label: 'Main Branch (HQ)' },
                      { value: 'Mall Outlet', label: 'Mall Outlet' },
                      { value: 'Warehouse', label: 'Warehouse' },
                    ].map(opt => (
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
              </div>
            </div>
          )
        }}
        importConfig={{
          onImport: () => toast.info('Purchases import coming soon. Use Add Purchase to create orders.')
        }}
        exportConfig={{
          onExportCSV: () => {
            const data: ExportData = {
              headers: ['PO #', 'Date', 'Supplier', 'Contact', 'Reference', 'Location', 'Items', 'Grand Total', 'Payment Due', 'Status', 'Payment Status'],
              rows: sortedPurchases.map(p => [p.poNo, p.date, p.supplier, p.supplierContact || '', p.reference || '', p.location, p.items, p.grandTotal, p.paymentDue, p.status, p.paymentStatus]),
              title: 'Purchases',
              scope: dataset.scope,
            };
            void exportToCSV(data, 'purchases').then(() => toast.success('Purchases CSV file downloaded')).catch((e) => { if (!isExportInProgress(e)) toast.error('Export failed'); });
          },
          onExportExcel: () => {
            const data: ExportData = {
              headers: ['PO #', 'Date', 'Supplier', 'Contact', 'Reference', 'Location', 'Items', 'Grand Total', 'Payment Due', 'Status', 'Payment Status'],
              rows: sortedPurchases.map(p => [p.poNo, p.date, p.supplier, p.supplierContact || '', p.reference || '', p.location, p.items, p.grandTotal, p.paymentDue, p.status, p.paymentStatus]),
              title: 'Purchases',
              scope: dataset.scope,
            };
            void exportToExcel(data, 'purchases').then(() => toast.success('Purchases Excel file downloaded (.xlsx)')).catch((e) => { if (!isExportInProgress(e)) toast.error('Export failed'); });
          },
          onExportPDF: () => {
            const data: ExportData = {
              headers: ['PO #', 'Date', 'Supplier', 'Contact', 'Reference', 'Location', 'Items', 'Grand Total', 'Payment Due', 'Status', 'Payment Status'],
              rows: sortedPurchases.map(p => [p.poNo, p.date, p.supplier, p.supplierContact || '', p.reference || '', p.location, p.items, p.grandTotal, p.paymentDue, p.status, p.paymentStatus]),
              title: 'Purchases',
              scope: dataset.scope,
            };
            void exportToPDF(data, 'purchases').then(() => toast.success('Purchases PDF file downloaded')).catch((e) => { if (!isExportInProgress(e)) toast.error('Export failed'); });
          }
        }}
      />

      {/* Purchases Table - Scrollable */}
      <div className="flex-1 overflow-auto px-6 py-4">
        <ErpDataGridShell minWidth="1400px">
          <ErpDataGridHeader minWidth="1400px">
            <ErpDataGridHeaderRow style={{ gridTemplateColumns: gridTemplateColumns }}>
              {columnOrder.map(key => {
                if (!visibleColumns[key as keyof typeof visibleColumns]) return null;
                if (key === 'actions') {
                  return <div key="actions" className="text-center">Actions</div>;
                }
                const isSortable = columnLabels[key] != null;
                const isActive = sortKey === key;
                return (
                  <div
                    key={key}
                    className={cn(
                      alignments[key] || 'text-left',
                      isSortable && 'cursor-pointer select-none hover:text-foreground',
                      isSortable && 'flex items-center gap-0.5',
                      alignments[key] === 'text-right' && 'justify-end',
                      alignments[key] === 'text-center' && 'justify-center',
                      alignments[key] === 'text-left' && 'justify-start'
                    )}
                    onClick={() => isSortable && handleSort(key as PurchaseSortKey)}
                  >
                    {columnLabels[key]}
                    {isSortable && isActive && (sortDir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />)}
                  </div>
                );
              })}
            </ErpDataGridHeaderRow>
          </ErpDataGridHeader>

          <ErpDataGridBody className="min-w-[1400px]">
            {paginatedPurchases.length === 0 ? (
              <div className="py-12 text-center">
                <ShoppingBag size={48} className="mx-auto text-muted-foreground mb-3" />
                <p className="text-muted-foreground text-sm">No purchases found</p>
                <p className="text-muted-foreground/70 text-xs mt-1">Try adjusting your search or filters</p>
              </div>
            ) : (
              paginatedPurchases.map((purchase) => (
                <ErpDataGridRow
                  key={purchase.id}
                  className="h-16 min-w-[1400px]"
                  style={{ gridTemplateColumns: gridTemplateColumns }}
                  onMouseEnter={() => setHoveredRow(purchase.id)}
                  onMouseLeave={() => setHoveredRow(null)}
                >
                  {columnOrder.map(key => {
                    if (!visibleColumns[key as keyof typeof visibleColumns]) return null;
                    if (key === 'actions') {
                      return (
                        <ErpDataGridCell key="actions" align="center">
                          <div className="flex items-center justify-center gap-1">
                            <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <button 
                              className={cn(
                                "w-8 h-8 rounded-lg bg-muted/50 hover:bg-accent transition-all flex items-center justify-center text-muted-foreground hover:text-foreground",
                                hoveredRow === purchase.id ? "opacity-100" : "opacity-0"
                              )}
                            >
                              <MoreVertical size={16} />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground w-52">
                            <DropdownMenuItem 
                              onClick={() => handleViewDetails(purchase)}
                              className="hover:bg-accent cursor-pointer"
                            >
                              <Eye size={14} className="mr-2 text-blue-400" />
                              View Details
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className="bg-muted" />
                            <div className="px-0 py-1">
                              <PurchaseLifecycleMenuBlock
                                variant="menu"
                                purchase={purchase}
                                onPick={(a) => void runPurchaseLifecycleFromUi(purchase, a)}
                              />
                            </div>
                            <DropdownMenuSeparator className="bg-muted" />
                            {getEffectivePurchaseStatus(purchase) !== 'cancelled' && (
                            <DropdownMenuItem 
                              onClick={() => handleEdit(purchase)}
                              className="hover:bg-accent cursor-pointer"
                            >
                              <Edit size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                              Edit Purchase
                            </DropdownMenuItem>
                            )}
                            <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => handlePrintPO(purchase)}>
                              <FileText size={14} className="mr-2 text-purple-400" />
                              Print PO
                            </DropdownMenuItem>
                            {canPrintPurchaseLabels(purchase) && (
                              <DropdownMenuItem
                                className="hover:bg-accent cursor-pointer"
                                disabled={labelLoading}
                                onClick={() => void openPurchaseLabels(purchase.uuid)}
                              >
                                {labelLoading ? (
                                  <Loader2 size={14} className="mr-2 text-purple-400 animate-spin" />
                                ) : (
                                  <Barcode size={14} className="mr-2 text-purple-400" />
                                )}
                                Print barcode labels
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator className="bg-muted" />
                            
                            {/* 🎯 MAKE PAYMENT - When payment allowed by effective status */}
                            {canAddPaymentToPurchase(purchase, purchase.paymentDue ?? 0) && (
                              <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => handleMakePayment(purchase)}>
                                <DollarSign size={14} className="mr-2 text-yellow-400" />
                                Make Payment
                              </DropdownMenuItem>
                            )}
                            
                            {/* 🎯 CANCEL PO - Only for final; hidden when already cancelled */}
                            {purchase.status === 'final' && getEffectivePurchaseStatus(purchase) !== 'cancelled' && (
                              <DropdownMenuItem className="hover:bg-accent cursor-pointer text-amber-400" onClick={() => { setSelectedPurchase(purchase); setCancelPurchaseDialogOpen(true); }}>
                                <XCircle size={14} className="mr-2" />
                                Cancel PO
                              </DropdownMenuItem>
                            )}
                            
                            {/* 🎯 VIEW LEDGER */}
                            <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => handleViewLedger(purchase)}>
                              <Receipt size={14} className="mr-2 text-blue-400" />
                              View Ledger
                            </DropdownMenuItem>
                            
                            {/* 🎯 CREATE PURCHASE RETURN - Only for final/received (not cancelled) without existing returns */}
                            {(purchase.status === 'final' || purchase.status === 'received') && getEffectivePurchaseStatus(purchase) !== 'cancelled' &&
                             !(purchase.hasReturn || purchasesWithReturns.has(purchase.uuid)) && (
                              <DropdownMenuItem 
                                className="hover:bg-accent cursor-pointer" 
                                onClick={() => {
                                  setSelectedPurchaseForReturn(purchase);
                                  setPurchaseReturnFormOpen(true);
                                }}
                              >
                                <RotateCcw size={14} className="mr-2 text-purple-400" />
                                Create Purchase Return
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                          </div>
                        </ErpDataGridCell>
                      );
                    }
                    return (
                      <ErpDataGridCell key={key} align={gridCellAlign(key)}>
                        {renderPurchaseCell(purchase, key)}
                      </ErpDataGridCell>
                    );
                  })}
                </ErpDataGridRow>
              ))
            )}
          </ErpDataGridBody>
        </ErpDataGridShell>
      </div>

      {/* Pagination Footer - Fixed */}
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        pageSize={pageSize}
        totalItems={filteredPurchases.length}
        onPageChange={handlePageChange}
        onPageSizeChange={handlePageSizeChange}
      />
        </>
      )}

      {/* STEP 2 FIX: View Payments Modal (like Sale module) */}
      {selectedPurchase && (
        <ViewPaymentsModal
          isOpen={viewPaymentsOpen}
          onClose={() => {
            setViewPaymentsOpen(false);
            setSelectedPurchase(null);
          }}
          invoice={{
            id: selectedPurchase.uuid,
            invoiceNo: selectedPurchase.poNo,
            date: selectedPurchase.date,
            customerName: selectedPurchase.supplier,
            customerId: selectedPurchase.supplierId || undefined,
            total: selectedPurchase.grandTotal,
            paid: selectedPurchase.grandTotal - selectedPurchase.paymentDue,
            due: selectedPurchase.paymentDue,
            paymentStatus: selectedPurchase.paymentStatus,
            referenceType: 'purchase', // 🔒 UUID ARCHITECTURE: Explicit entity type (no pattern matching)
          }}
          onAddPayment={handleAddPaymentFromModal}
          onEditPayment={(payment) => {
            setPurchasePaymentToEdit(payment);
            setViewPaymentsOpen(false);
            setIsPaymentDialogOpen(true);
          }}
          onDeletePayment={async (paymentId: string) => {
            if (!selectedPurchase?.uuid || !paymentId) {
              throw new Error('Purchase or Payment ID not found');
            }
            try {
              await purchaseService.deletePayment(paymentId, selectedPurchase.uuid);
              await refreshPurchases();
              window.dispatchEvent(new CustomEvent('paymentAdded'));
            } catch (error: any) {
              console.error('[PURCHASES PAGE] Error deleting payment:', error);
              throw new Error(error?.message || 'Failed to delete payment. Please try again.');
            }
          }}
          onRefresh={async () => {
            await refreshPurchases();
          }}
        />
      )}

      {/* Unified Payment Dialog */}
      {selectedPurchase && (
        <UnifiedPaymentDialog
          isOpen={isPaymentDialogOpen}
          onClose={() => {
            setIsPaymentDialogOpen(false);
            setPurchasePaymentToEdit(null);
            // Re-open View Payments modal after payment is cancelled (like Sale module)
            if (!viewPaymentsOpen) {
              setViewPaymentsOpen(true);
            }
          }}
          context="supplier"
          entityName={selectedPurchase.supplier}
          entityId={selectedPurchase.uuid}
          outstandingAmount={selectedPurchase.paymentDue}
          totalAmount={selectedPurchase.grandTotal}
          paidAmount={selectedPurchase.grandTotal - selectedPurchase.paymentDue}
          referenceNo={selectedPurchase.poNo}
          referenceId={selectedPurchase.uuid}
          editMode={!!purchasePaymentToEdit}
          paymentToEdit={
            purchasePaymentToEdit
              ? {
                  id: purchasePaymentToEdit.id,
                  amount: purchasePaymentToEdit.amount,
                  method: purchasePaymentToEdit.method,
                  accountId: purchasePaymentToEdit.accountId,
                  date: purchasePaymentToEdit.date,
                  createdAt: purchasePaymentToEdit.createdAt,
                  referenceNumber: purchasePaymentToEdit.referenceNo,
                  notes: purchasePaymentToEdit.notes,
                  attachments: purchasePaymentToEdit.attachments,
                  parentPaymentId: (purchasePaymentToEdit as { parentPaymentId?: string }).parentPaymentId,
                }
              : undefined
          }
          onSuccess={async () => {
            toast.success(purchasePaymentToEdit ? 'Payment updated successfully' : 'Payment recorded successfully');
            
            // CRITICAL FIX: Reload specific purchase from database to get updated paid_amount/due_amount
            if (selectedPurchase?.uuid) {
              try {
                const purchaseData = await purchaseService.getPurchase(selectedPurchase.uuid);
                if (purchaseData) {
                  // Get branch name from branchMap or purchaseData
                  let location = selectedPurchase.location;
                  if (purchaseData.branch?.name) {
                    location = purchaseData.branch.name;
                  } else if (purchaseData.branch_id && branchMap.size > 0) {
                    location = branchMap.get(purchaseData.branch_id) || selectedPurchase.location;
                  }
                  
                  const convertedPurchase: Purchase = {
                    id: selectedPurchase.id, // Keep same ID
                    uuid: purchaseData.id,
                    poNo: purchaseData.po_no || selectedPurchase.poNo,
                    date: purchaseData.po_date || selectedPurchase.date,
                    supplier: purchaseData.supplier?.name || purchaseData.supplier_name || selectedPurchase.supplier,
                    supplierContact: purchaseData.supplier?.phone || selectedPurchase.supplierContact,
                    reference: purchaseData.reference || purchaseData.notes || selectedPurchase.reference,
                    location: location,
                    items: purchaseData.items?.length || selectedPurchase.items,
                    grandTotal: purchaseData.total || selectedPurchase.grandTotal,
                    paymentDue: purchaseData.due_amount || 0, // CRITICAL: Get updated due_amount from database (trigger updated it)
                    status: (purchaseData.status === 'final' ? 'final' : 
                             purchaseData.status === 'received' ? 'received' : 
                             purchaseData.status === 'ordered' ? 'ordered' : 
                             purchaseData.status === 'draft' ? 'draft' : 
                             purchaseData.status === 'cancelled' ? 'cancelled' : 
                             'draft') as PurchaseStatus,
                    paymentStatus: purchaseData.payment_status || 'unpaid',
                    addedBy: purchaseData.created_by_user?.full_name || purchaseData.created_by_user?.email || selectedPurchase.addedBy || 'System',
                  };
                  setSelectedPurchase(convertedPurchase);
                }
              } catch (error: any) {
                console.error('[PURCHASES PAGE] Error reloading purchase after payment:', error);
              }
            }
            
            await refreshPurchases();
            setIsPaymentDialogOpen(false);
            setPurchasePaymentToEdit(null);

            // Re-open View Payments modal to show updated data
            setViewPaymentsOpen(true);
          }}
        />
      )}

      {/* View Purchase Details Drawer (from list or from "View Original Purchase" on return) */}
      {(selectedPurchase || originalPurchaseIdToView) && (
        <ViewPurchaseDetailsDrawer
          isOpen={viewDetailsOpen || !!originalPurchaseIdToView}
          onClose={() => {
            setViewDetailsOpen(false);
            setSelectedPurchase(null);
            setOriginalPurchaseIdToView(null);
          }}
          purchaseId={selectedPurchase?.uuid ?? originalPurchaseIdToView ?? ''}
          onEdit={() => {
            setViewDetailsOpen(false);
            if (selectedPurchase) handlePurchaseAction('edit', selectedPurchase);
            setOriginalPurchaseIdToView(null);
          }}
          onDelete={() => {
            setViewDetailsOpen(false);
            if (selectedPurchase) handlePurchaseAction('delete', selectedPurchase);
            setOriginalPurchaseIdToView(null);
          }}
          onAddPayment={() => {
            setViewDetailsOpen(false);
            if (selectedPurchase) handlePurchaseAction('make_payment', selectedPurchase);
            setOriginalPurchaseIdToView(null);
          }}
          onOpenReturn={() => {
            if (selectedPurchase) setSelectedPurchaseForReturn(selectedPurchase);
            setPurchaseReturnFormOpen(true);
            setViewDetailsOpen(false);
            setOriginalPurchaseIdToView(null);
          }}
          onPrintBarcodeLabels={(id) => void openPurchaseLabels(id)}
          canDelete={canDeletePurchase}
        />
      )}

      {/* Unified Ledger View */}
      {selectedPurchase && (
        <UnifiedLedgerView
          isOpen={isLedgerOpen}
          onClose={() => {
            setIsLedgerOpen(false);
            setSelectedPurchase(null);
          }}
          entityType="supplier"
          entityName={selectedPurchase.supplier}
          entityId={selectedPurchase.supplierId || undefined}
        />
      )}

      {/* Delete Confirmation Dialog */}
      {selectedPurchase && (
        <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
          <AlertDialogContent className="bg-popover border-border text-popover-foreground max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-red-400 flex items-center gap-2">
                <AlertCircle size={20} />
                Delete Purchase Order
              </AlertDialogTitle>
              <AlertDialogDescription className="text-muted-foreground space-y-3 mt-4">
                <p>
                  Are you sure you want to permanently delete <strong className="text-foreground">{selectedPurchase.poNo}</strong>?
                </p>
                <div className="bg-red-500/10 border border-red-500/30 rounded-lg p-3 space-y-2">
                  <p className="text-sm font-semibold text-red-400">⚠️ This will permanently delete:</p>
                  <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside ml-2">
                    <li>Purchase record and all items</li>
                    <li>All payments (cash/bank) and accounting entries</li>
                    <li>Stock movements (stock will be reversed)</li>
                    <li>Supplier ledger entries</li>
                    <li>All related activity logs</li>
                  </ul>
                </div>
                <p className="text-sm text-red-400 font-semibold">
                  This action cannot be undone.
                </p>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="bg-muted border-border text-foreground hover:bg-accent">
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={confirmDelete}
                className="bg-red-600 hover:bg-red-700 text-foreground"
              >
                Yes, Delete Purchase
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* Cancel Purchase Order Confirmation Dialog */}
      {selectedPurchase && (
        <AlertDialog open={cancelPurchaseDialogOpen} onOpenChange={setCancelPurchaseDialogOpen}>
          <AlertDialogContent className="bg-popover border-border text-popover-foreground max-w-md">
            <AlertDialogHeader>
              <AlertDialogTitle className="text-amber-400 flex items-center gap-2">
                <XCircle size={20} />
                Cancel Purchase Order
              </AlertDialogTitle>
              <AlertDialogDescription className="text-muted-foreground space-y-3 mt-4">
                <p>
                  Are you sure you want to cancel <strong className="text-foreground">{selectedPurchase.poNo}</strong>?
                </p>
                <p className="text-sm text-amber-300/90">A reversal entry will be created. This action cannot be undone.</p>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel className="bg-muted border-border text-foreground hover:bg-accent" disabled={cancellingPurchase}>
                Cancel
              </AlertDialogCancel>
              <AlertDialogAction
                onClick={handleCancelPurchase}
                disabled={cancellingPurchase}
                className="bg-amber-600 hover:bg-amber-500 text-foreground"
              >
                {cancellingPurchase ? 'Cancelling...' : 'Cancel PO'}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}

      {/* 🎯 ATTACHMENTS VIEWER - Shared Component */}
      {attachmentsDialogList && (
        <AttachmentViewer
          attachments={attachmentsDialogList}
          isOpen={!!attachmentsDialogList}
          onClose={() => setAttachmentsDialogList(null)}
        />
      )}

      {/* Purchase Returns List Dialog */}
      <Dialog open={purchaseReturnsDialogOpen} onOpenChange={setPurchaseReturnsDialogOpen}>
        <DialogContent className="bg-background border-border text-foreground max-w-4xl max-h-[85vh] overflow-hidden flex flex-col">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <RotateCcw size={20} className="text-purple-400" />
              Purchase Returns
            </DialogTitle>
          </DialogHeader>
          <div className="overflow-y-auto flex-1 min-h-0">
            {loadingPurchaseReturns ? (
              <div className="py-12 text-center text-muted-foreground">Loading...</div>
            ) : purchaseReturnsList.length === 0 ? (
              <div className="py-12 text-center text-muted-foreground">No purchase returns found.</div>
            ) : (
              <table className="w-full">
                <thead className="bg-muted/40 border-b border-border">
                  <tr>
                    <th className="px-4 py-2 text-left text-xs text-muted-foreground uppercase">Date</th>
                    <th className="px-4 py-2 text-left text-xs text-muted-foreground uppercase">Return #</th>
                    <th className="px-4 py-2 text-left text-xs text-muted-foreground uppercase">Supplier</th>
                    <th className="px-4 py-2 text-left text-xs text-muted-foreground uppercase">Original PO</th>
                    <th className="px-4 py-2 text-center text-xs text-muted-foreground uppercase">Status</th>
                    <th className="px-4 py-2 text-right text-xs text-muted-foreground uppercase">Total</th>
                    <th className="px-4 py-2 text-right text-xs text-muted-foreground uppercase">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {purchaseReturnsList.map((ret: any) => (
                    <tr key={ret.id} className="hover:bg-accent/30">
                      <td className="px-4 py-2 text-sm text-muted-foreground">{formatDateAndTime(ret.return_date).date}</td>
                      <td className="px-4 py-2 text-sm font-mono text-purple-400">{ret.return_no || `PRET-${ret.id?.slice(0, 8)}`}</td>
                      <td className="px-4 py-2 text-sm text-foreground">{ret.supplier_name}</td>
                      <td className="px-4 py-2 text-sm text-muted-foreground">{ret.original_purchase_id?.slice(0, 8)}</td>
                      <td className="px-4 py-2 text-center">
                        <Badge className={
                          String(ret?.status).toLowerCase() === 'void'
                            ? 'bg-gray-500/20 text-muted-foreground border-gray-500/30'
                            : ret.status === 'final'
                              ? 'bg-green-500/20 text-[var(--erp-money-positive)] border-green-500/30'
                              : 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30'
                        }>
                          {String(ret?.status).toLowerCase() === 'void' ? 'Voided' : ret.status === 'final' ? 'FINAL / LOCKED' : 'Draft'}
                        </Badge>
                      </td>
                      <td className="px-4 py-2 text-right text-sm font-semibold text-red-400">{formatCurrency(ret.total ?? 0)}</td>
                      <td className="px-4 py-2 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button variant="ghost" size="sm" className="h-8 w-8 p-0"><MoreVertical size={14} /></Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground w-56">
                            <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => { setPurchaseReturnsDialogOpen(false); setSelectedPurchaseReturn(ret); setViewPurchaseReturnDetailsOpen(true); }}>
                              <Eye size={14} className="mr-2 text-blue-400" />
                              View Return Details
                            </DropdownMenuItem>
                            {ret.original_purchase_id && (
                              <DropdownMenuItem
                                className="hover:bg-accent cursor-pointer"
                                onClick={() => {
                                  setPurchaseReturnsDialogOpen(false);
                                  setOriginalPurchaseIdToView(ret.original_purchase_id);
                                  setViewDetailsOpen(true);
                                }}
                              >
                                <FileText size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                View Original Purchase
                              </DropdownMenuItem>
                            )}
                            {String(ret?.status).toLowerCase() !== 'final' && String(ret?.status).toLowerCase() !== 'void' && (
                              <DropdownMenuItem className="hover:bg-accent text-red-400 cursor-pointer" onClick={() => { setPurchaseReturnToDelete(ret); setDeletePurchaseReturnDialogOpen(true); }}>
                                <Trash2 size={14} className="mr-2" /> Delete Return
                              </DropdownMenuItem>
                            )}
                            {String(ret?.status).toLowerCase() === 'final' && (
                              <DropdownMenuItem className="hover:bg-accent text-amber-400 cursor-pointer" onClick={() => { setReturnToVoidPurchase(ret); setVoidPurchaseReturnDialogOpen(true); }}>
                                <RotateCcw size={14} className="mr-2" /> Void / Cancel Return
                              </DropdownMenuItem>
                            )}
                            {String(ret?.status).toLowerCase() === 'void' && (
                              <DropdownMenuItem
                                className="hover:bg-accent text-cyan-400 cursor-pointer"
                                onClick={() => {
                                  setPurchaseReturnsDialogOpen(false);
                                  setReturnToRestoreDraft(ret);
                                  setRestorePurchaseReturnDialogOpen(true);
                                }}
                              >
                                <RotateCcw size={14} className="mr-2" /> Restore to draft (retry)
                              </DropdownMenuItem>
                            )}
                            {String(ret?.status).toLowerCase() === 'draft' && (
                              <DropdownMenuItem
                                className="hover:bg-accent text-emerald-400 cursor-pointer"
                                disabled={finalizeDraftReturnBusyId === ret.id}
                                onClick={() => {
                                  setPurchaseReturnsDialogOpen(false);
                                  finalizeDraftPurchaseReturn(ret);
                                }}
                              >
                                <CheckCircle size={14} className="mr-2" />
                                {finalizeDraftReturnBusyId === ret.id ? 'Finalizing…' : 'Finalize & post (stock + GL)'}
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator className="bg-muted" />
                            <DropdownMenuItem
                              className="hover:bg-accent cursor-pointer"
                              onClick={async () => {
                                if (!companyId) return;
                                try {
                                  const fullReturn = await purchaseReturnService.getPurchaseReturnById(ret.id, companyId);
                                  setSelectedReturnForPrint(fullReturn);
                                  setPrintReturnOpen(true);
                                } catch (e: any) {
                                  toast.error(e?.message || 'Could not load return');
                                }
                              }}
                            >
                              <Printer size={14} className="mr-2 text-purple-400" />
                              Print Return
                            </DropdownMenuItem>
                            <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => toast.info('Export return functionality coming soon')}>
                              <Download size={14} className="mr-2 text-blue-400" />
                              Export Return
                            </DropdownMenuItem>
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* View Purchase Return Details — same layout as Sale Return View */}
      {selectedPurchaseReturn && (
        <Dialog open={viewPurchaseReturnDetailsOpen} onOpenChange={setViewPurchaseReturnDetailsOpen}>
          <DialogContent className="bg-background border-border text-foreground !w-[800px] !max-w-[800px] sm:!max-w-[800px] max-h-[90vh] overflow-y-auto">
            <DialogHeader className="border-b border-border pb-4">
              <DialogTitle className="text-2xl font-bold text-foreground flex items-center gap-2">
                <div className="w-10 h-10 rounded-lg bg-purple-500/20 flex items-center justify-center">
                  <RotateCcw size={20} className="text-purple-400" />
                </div>
                <div>
                  <div>Return Details</div>
                  <div className="text-sm font-mono text-purple-400 font-normal">{selectedPurchaseReturn.return_no || `PR-${selectedPurchaseReturn.id?.slice(0, 8).toUpperCase()}`}</div>
                </div>
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-6 mt-4">
              {/* Return Header Info */}
              <div className="grid grid-cols-2 gap-4 p-4 bg-muted/30 rounded-lg border border-border">
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Return Date</p>
                  <p className="text-sm text-foreground font-medium">{formatDateAndTime(selectedPurchaseReturn.return_date || selectedPurchaseReturn.created_at).date} {formatDateAndTime(selectedPurchaseReturn.return_date || selectedPurchaseReturn.created_at).time}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Status</p>
                  <Badge className={
                    String(selectedPurchaseReturn.status).toLowerCase() === 'void' ? 'bg-gray-500/20 text-muted-foreground border-gray-500/30' :
                    selectedPurchaseReturn.status === 'final' ? 'bg-green-500/20 text-[var(--erp-money-positive)] border-green-500/30' : 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30'
                  }>
                    {String(selectedPurchaseReturn.status).toLowerCase() === 'void' ? 'Voided' : selectedPurchaseReturn.status === 'final' ? 'FINAL / LOCKED' : 'Draft'}
                  </Badge>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Supplier</p>
                  <p className="text-sm text-foreground font-medium">{selectedPurchaseReturn.supplier_name}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Location</p>
                  <p className="text-sm text-foreground">{branchMap.get(selectedPurchaseReturn.branch_id) || '—'}</p>
                </div>
                {selectedPurchaseReturn.original_purchase_id && (
                  <div>
                    <p className="text-xs text-muted-foreground uppercase mb-1">Original Purchase</p>
                    <button
                      type="button"
                      onClick={() => {
                        setViewPurchaseReturnDetailsOpen(false);
                        setOriginalPurchaseIdToView(selectedPurchaseReturn.original_purchase_id);
                        setViewDetailsOpen(true);
                      }}
                      className="text-sm text-blue-400 hover:text-blue-300 hover:underline font-mono"
                    >
                      {purchases.find(p => p.uuid === selectedPurchaseReturn.original_purchase_id)?.poNo || `PO: ${selectedPurchaseReturn.original_purchase_id?.slice(0, 8)}`}
                    </button>
                  </div>
                )}
                {selectedPurchaseReturn.reason && (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground uppercase mb-1">Reason</p>
                    <p className="text-sm text-foreground">{selectedPurchaseReturn.reason}</p>
                  </div>
                )}
                {selectedPurchaseReturn.notes && (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground uppercase mb-1">Notes</p>
                    <p className="text-sm text-muted-foreground">{selectedPurchaseReturn.notes}</p>
                  </div>
                )}
              </div>

              {/* Return Items */}
              <div>
                <h3 className="text-lg font-semibold text-foreground mb-3">Return Items</h3>
                {selectedPurchaseReturn.items && selectedPurchaseReturn.items.length > 0 ? (
                  <div className="bg-muted/30 border border-border rounded-lg overflow-hidden">
                    <table className="w-full">
                      <thead className="bg-secondary border-b border-border">
                        <tr>
                          <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">Product</th>
                          <th className="px-4 py-3 text-left text-xs font-medium text-muted-foreground uppercase">SKU</th>
                          <th className="px-4 py-3 text-center text-xs font-medium text-muted-foreground uppercase">Qty</th>
                          <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground uppercase">Unit Price</th>
                          <th className="px-4 py-3 text-right text-xs font-medium text-muted-foreground uppercase">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {selectedPurchaseReturn.items.map((item: any, idx: number) => (
                          <tr key={idx} className="hover:bg-secondary transition-colors">
                            <td className="px-4 py-3 text-sm text-foreground">{item.product_name}</td>
                            <td className="px-4 py-3 text-sm text-muted-foreground font-mono">{item.sku}</td>
                            <td className="px-4 py-3 text-sm text-muted-foreground text-center tabular-nums">{formatQty(item.quantity)}</td>
                            <td className="px-4 py-3 text-sm text-muted-foreground text-right tabular-nums">{formatCurrency(item.unit_price ?? 0)}</td>
                            <td className="px-4 py-3 text-sm font-semibold text-red-400 text-right tabular-nums">-{formatCurrency(item.total ?? 0)}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-secondary border-t border-border">
                        <tr>
                          <td colSpan={4} className="px-4 py-3 text-sm font-semibold text-muted-foreground text-right">Total Return Amount:</td>
                          <td className="px-4 py-3 text-lg font-bold text-red-400 text-right tabular-nums">-{formatCurrency(selectedPurchaseReturn.total ?? 0)}</td>
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                ) : (
                  <div className="text-center py-8 text-muted-foreground">
                    <Package size={48} className="mx-auto mb-3 text-muted-foreground" />
                    <p>No items found in this return</p>
                  </div>
                )}
              </div>
            </div>
            <DialogFooter className="mt-6 border-t border-border pt-4 flex flex-wrap gap-2 justify-end">
              {selectedPurchaseReturn && String(selectedPurchaseReturn.status).toLowerCase() === 'void' && (
                <Button
                  variant="outline"
                  className="border-cyan-700 text-cyan-300 hover:bg-cyan-950"
                  onClick={() => {
                    setReturnToRestoreDraft(selectedPurchaseReturn);
                    setRestorePurchaseReturnDialogOpen(true);
                  }}
                >
                  <RotateCcw size={16} className="mr-2" />
                  Restore to draft (retry)
                </Button>
              )}
              {selectedPurchaseReturn && String(selectedPurchaseReturn.status).toLowerCase() === 'draft' && (
                <Button
                  className="bg-emerald-600 hover:bg-emerald-700 text-foreground"
                  disabled={finalizeDraftReturnBusyId === selectedPurchaseReturn.id}
                  onClick={() => finalizeDraftPurchaseReturn(selectedPurchaseReturn)}
                >
                  <CheckCircle size={16} className="mr-2" />
                  {finalizeDraftReturnBusyId === selectedPurchaseReturn.id ? 'Finalizing…' : 'Finalize & post'}
                </Button>
              )}
              <Button
                variant="outline"
                onClick={() => setViewPurchaseReturnDetailsOpen(false)}
                className="border-border text-muted-foreground hover:text-foreground hover:bg-accent"
              >
                Close
              </Button>
              <Button
                onClick={async () => {
                  if (!selectedPurchaseReturn?.id || !companyId) return;
                  try {
                    const fullReturn = await purchaseReturnService.getPurchaseReturnById(selectedPurchaseReturn.id, companyId);
                    setSelectedReturnForPrint(fullReturn);
                    setPrintReturnOpen(true);
                  } catch (error: any) {
                    console.error('[PurchasesPage] Error loading return for print:', error);
                    toast.error('Could not load return details for printing');
                  }
                }}
                className="bg-blue-600 hover:bg-blue-700 text-white"
              >
                <Printer size={16} className="mr-2" />
                Print Return
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* Standalone Purchase Return (no invoice) */}
      {standalonePurchaseReturnFormOpen && (
        <StandalonePurchaseReturnForm
          open={standalonePurchaseReturnFormOpen}
          onClose={() => setStandalonePurchaseReturnFormOpen(false)}
          onSuccess={async () => {
            if (companyId) {
              try {
                const list = await purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId);
                setPurchaseReturnsList(list);
                const returnPurchaseIds = new Set(list.map((r: any) => r.original_purchase_id).filter(Boolean));
                setPurchasesWithReturns(returnPurchaseIds);
              } catch (error) {
                console.error('[PURCHASES PAGE] Error reloading purchase returns:', error);
              }
            }
          }}
        />
      )}

      {/* Purchase Return Form (from invoice) */}
      {selectedPurchaseForReturn && purchaseReturnFormOpen && (
        <PurchaseReturnForm
          purchaseId={selectedPurchaseForReturn.uuid}
          onClose={() => {
            setPurchaseReturnFormOpen(false);
            setSelectedPurchaseForReturn(null);
            void refreshPurchases();
            // Reload purchase returns list
            if (companyId) {
              purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId)
                .then((list) => {
                  setPurchaseReturnsList(list);
                  // Update purchasesWithReturns set
                  const returnPurchaseIds = new Set(list.map((r: any) => r.original_purchase_id));
                  setPurchasesWithReturns(returnPurchaseIds);
                })
                .catch(() => {});
            }
          }}
          onSuccess={() => {
            void refreshPurchases();
            if (companyId) {
              purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId)
                .then((list) => {
                  setPurchaseReturnsList(list);
                  const returnPurchaseIds = new Set(list.map((r: any) => r.original_purchase_id));
                  setPurchasesWithReturns(returnPurchaseIds);
                })
                .catch(() => {});
            }
          }}
        />
      )}

      {/* Delete Purchase Return (draft only) */}
      <AlertDialog open={deletePurchaseReturnDialogOpen} onOpenChange={setDeletePurchaseReturnDialogOpen}>
        <AlertDialogContent className="bg-popover border-border text-popover-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Purchase Return?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              Only draft returns can be deleted. Delete return {purchaseReturnToDelete?.return_no || purchaseReturnToDelete?.id?.slice(0, 8)}?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-border">Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-red-600 hover:bg-red-700"
              onClick={async () => {
                if (!purchaseReturnToDelete || !companyId) return;
                try {
                  await purchaseReturnService.deletePurchaseReturn(purchaseReturnToDelete.id, companyId);
                  toast.success('Return deleted');
                  setDeletePurchaseReturnDialogOpen(false);
                  setPurchaseReturnToDelete(null);
                  const list = await purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId);
                  setPurchaseReturnsList(list);
                } catch (e: any) {
                  toast.error(e.message || 'Delete failed');
                }
              }}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Void Purchase Return (final only) — same as Sale Return */}
      <AlertDialog open={voidPurchaseReturnDialogOpen} onOpenChange={(open) => { setVoidPurchaseReturnDialogOpen(open); if (!open) setReturnToVoidPurchase(null); }}>
        <AlertDialogContent className="bg-popover border-border text-popover-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Void / Cancel Return?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              This will <span className="font-semibold text-amber-400">void</span> return <span className="font-semibold text-foreground">{returnToVoidPurchase?.return_no || `PR-${returnToVoidPurchase?.id?.slice(0, 8)}`}</span>.
              Stock will be reversed (returned items will be added back to inventory). Supplier payable will be increased again. The return will be marked as void and kept for audit. Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-border text-muted-foreground hover:bg-accent" disabled={voidingPurchaseReturn}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-amber-600 hover:bg-amber-700"
              disabled={voidingPurchaseReturn}
              onClick={async () => {
                if (!returnToVoidPurchase || !companyId) return;
                setVoidingPurchaseReturn(true);
                try {
                  const pr = await purchaseReturnService.voidPurchaseReturn(
                    returnToVoidPurchase.id,
                    companyId,
                    branchId === 'all' ? undefined : branchId,
                    undefined
                  );
                  if (pr.alreadyVoided) {
                    toast.message('Return already cancelled — no further action applied.');
                  } else {
                    toast.success('Return voided successfully. Stock reversed and GL settlement reversed.');
                  }
                  setVoidPurchaseReturnDialogOpen(false);
                  setReturnToVoidPurchase(null);
                  const list = await purchaseReturnService.getPurchaseReturns(companyId, branchId === 'all' ? undefined : branchId);
                  setPurchaseReturnsList(list);
                } catch (e: any) {
                  toast.error(e?.message || 'Failed to void return');
                } finally {
                  setVoidingPurchaseReturn(false);
                }
              }}
            >
              {voidingPurchaseReturn ? 'Voiding…' : 'Void Return'}
            </AlertDialogAction>
            </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Restore voided purchase return → draft (clear stock rows so finalize can run again) */}
      <AlertDialog open={restorePurchaseReturnDialogOpen} onOpenChange={(open) => { setRestorePurchaseReturnDialogOpen(open); if (!open) setReturnToRestoreDraft(null); }}>
        <AlertDialogContent className="bg-popover border-border text-popover-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Restore return to draft?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              <span className="font-semibold text-cyan-400">{returnToRestoreDraft?.return_no || returnToRestoreDraft?.id?.slice(0, 8)}</span>
              {' '}will become <strong>draft</strong>. Stock movements for this return (original + void reversal) will be removed so you can run <strong>Finalize &amp; post</strong> again without double stock.
              <br /><br />
              <span className="text-amber-300/90 text-sm">If a journal entry was already posted for this return, void or reverse that JE in Accounting before re-finalizing, or you may duplicate GL.</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-border text-muted-foreground hover:bg-accent" disabled={restoringPurchaseReturn}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              className="bg-cyan-600 hover:bg-cyan-700"
              disabled={restoringPurchaseReturn}
              onClick={async () => {
                if (!returnToRestoreDraft?.id || !companyId) return;
                setRestoringPurchaseReturn(true);
                try {
                  await purchaseReturnService.restoreVoidedPurchaseReturnToDraft(returnToRestoreDraft.id, companyId);
                  toast.success('Return restored to draft. Use “Finalize & post” to run stock + GL again.');
                  setRestorePurchaseReturnDialogOpen(false);
                  const rid = returnToRestoreDraft.id;
                  setReturnToRestoreDraft(null);
                  await reloadPurchaseReturnsTable();
                  await refreshPurchases();
                  try {
                    const refreshed = await purchaseReturnService.getPurchaseReturnById(rid, companyId);
                    setSelectedPurchaseReturn((prev) => (prev?.id === rid ? refreshed : prev));
                  } catch {
                    /* ignore */
                  }
                } catch (e: any) {
                  toast.error(e?.message || 'Restore failed');
                } finally {
                  setRestoringPurchaseReturn(false);
                }
              }}
            >
              {restoringPurchaseReturn ? 'Restoring…' : 'Restore to draft'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Purchase Return Print Dialog */}
      {selectedReturnForPrint && printReturnOpen && (
        <PurchaseReturnPrintLayout
          purchaseReturn={selectedReturnForPrint}
          onClose={() => {
            setPrintReturnOpen(false);
            setSelectedReturnForPrint(null);
          }}
        />
      )}

      <BarcodeLabelPrintDialog
        open={labelDialogOpen}
        onClose={() => setLabelDialogOpen(false)}
        title={
          labelLines.length <= 1
            ? 'Print barcode labels'
            : `Print barcode labels (${labelLines.length} products)`
        }
        lines={labelLines}
        labelSettings={labelSettings}
        companyName={labelCompanyName}
        branchName={labelBranchName}
      />

      {(multiCurrencyEnabled || importFxHistoryAvailable) && (
        <ImportFxCaseWorkspace open={importFxCaseOpen} onOpenChange={setImportFxCaseOpen} />
      )}
      {multiCurrencyEnabled && (
        <ImportFxAgentWizard open={importFxWizardOpen} onOpenChange={setImportFxWizardOpen} />
      )}
    </ErpPage>
  );
};