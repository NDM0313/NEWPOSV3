import React, { useState, useMemo, useCallback, useEffect } from 'react';
import { readSaleBillRef } from '@/app/utils/saleBillRef';
import { parseLocalDateInput } from '@/app/utils/localDate';
import { 
  Plus, ShoppingCart, DollarSign, TrendingUp, 
  MoreVertical, Eye, Edit, Trash2, FileText, Phone, MapPin,
  Package, Truck, CheckCircle, CheckCircle2, Clock, XCircle, AlertCircle,
  UserCheck, Receipt, Loader2, PackageCheck, PackageX, ChevronDown, ChevronUp,
  RotateCcw, Paperclip, X, Zap, Store, Printer, Download, Share2, Scissors
} from 'lucide-react';
import { Button } from "@/app/components/ui/button";
import { Badge } from "@/app/components/ui/badge";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/app/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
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
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/app/components/ui/dialog";
import { Input } from "@/app/components/ui/input";
import { Label } from "@/app/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/app/components/ui/select";
import { cn } from "@/app/components/ui/utils";
import { useNavigation } from '@/app/context/NavigationContext';
import { useSales, Sale, convertFromSupabaseSale } from '@/app/context/SalesContext';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useGlobalFilter } from '@/app/context/GlobalFilterContext';
import { getContactWhatsAppPhone, openWhatsAppShare } from '@/app/lib/phoneWhatsApp';
import { saleService } from '@/app/services/saleService';
import { supabase } from '@/lib/supabase';
import {
  safeSessionStorageGetItem,
  safeSessionStorageRemoveItem,
} from '@/app/lib/safeBrowserStorage';
import { branchService, Branch } from '@/app/services/branchService';
import { saleReturnService } from '@/app/services/saleReturnService';
import { shipmentService } from '@/app/services/shipmentService';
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
} from '@/app/components/ui/erp-surfaces';
import { formatLongDate, formatDateAndTime } from '@/app/components/ui/utils';
import { UnifiedPaymentDialog } from '@/app/components/shared/UnifiedPaymentDialog';
import { UnifiedLedgerView } from '@/app/components/shared/UnifiedLedgerView';
import { ViewSaleDetailsDrawer } from './ViewSaleDetailsDrawer';
import { ShipmentHistoryDrawer } from './ShipmentHistoryDrawer';
import { ShipmentModal } from './ShipmentModal';
import type { InvoiceTemplateType } from '@/app/types/invoiceDocument';
import { SaleReturnForm } from './SaleReturnForm';
import { StandaloneSaleReturnForm } from './StandaloneSaleReturnForm';
import { ReturnPaymentAdjustment } from './ReturnPaymentAdjustment';
import { ViewPaymentsModal, type InvoiceDetails, type Payment } from './ViewPaymentsModal';
import { AttachmentViewer } from '@/app/components/shared/AttachmentViewer';
import { SaleReturnPrintLayout } from '@/app/components/shared/SaleReturnPrintLayout';
import { toast } from 'sonner';
import { exportToCSV, exportToExcel, exportToPDF, isExportInProgress, type ExportData } from '@/app/utils/exportUtils';
import { useCheckPermission } from '@/app/hooks/useCheckPermission';
import { getEffectiveSaleStatus, getSaleStatusBadgeConfig, DEFAULT_SALE_BADGE, isPaymentClosedForSale, canAddPaymentToSale, saleLifecycleHidesPaymentColumns } from '@/app/utils/statusHelpers';
import { useFormatCurrency } from '@/app/hooks/useFormatCurrency';
import { AdaptiveCurrencyValue } from '@/app/components/shared/AdaptiveCurrencyValue';
import { getSaleDisplayNumber } from '@/app/lib/documentDisplayNumbers';
import { transitionSaleLifecycle, restoreSaleFromCancelled } from '@/app/lib/documentLifecycleActions';
import { SaleLifecycleMenuBlock, type SaleLifecycleAction } from '@/app/components/sales/SaleLifecycleMenuBlock';
import { dispatchDataInvalidated } from '@/app/lib/dataInvalidationBus';

/** Shipment / freight charged to customer (trigger-synced `shipment_charges` on sale). Matches ViewSaleDetailsDrawer. */
function getSaleShippingChargesAmount(sale: Sale): number {
  return Number(sale.shippingCharges ?? sale.expenses ?? (sale as { shipment_charges?: number }).shipment_charges) || 0;
}

/** Invoice amount before payments: product total + shipment to customer + studio (when applicable). */
function getSaleBillableAmount(sale: Sale): number {
  return (sale.total ?? 0) + getSaleShippingChargesAmount(sale) + (Number(sale.studioCharges ?? 0) || 0);
}

/** List search: invoice / customer / branch / notes (includes optional REF #) / stage numbers / line SKU or product name. */
// Mock data removed - using SalesContext which loads from Supabase

export const SalesPage = () => {
  const { openDrawer, openSaleIdForView, setOpenSaleIdForView } = useNavigation();
  const { canEditSale, canDeleteSale, canCancelSale, canCreateSale } = useCheckPermission();
  const { formatCurrency } = useFormatCurrency();
  const {
    sales,
    datasetStamp,
    datasetRequestId,
    deleteSale,
    updateSale,
    recordPayment,
    updateShippingStatus,
    refreshSales,
    loading,
    totalCount,
    page,
    pageSize: contextPageSize,
    setPage,
    setPageSize,
    setListSearch,
  } = useSales();
  const { companyId, branchId, user } = useSupabase();
  const globalFilter = useGlobalFilter();
  const { startDate, endDate, setCurrentModule } = globalFilter;

  useEffect(() => {
    setCurrentModule('sales');
  }, [setCurrentModule]);

  const [searchTerm, setSearchTerm] = useState('');
  // Debounce toolbar search into server-side listSearch (immediate clear).
  useEffect(() => {
    const trimmed = searchTerm.trim();
    if (!trimmed) {
      setListSearch('');
      return;
    }
    const t = window.setTimeout(() => setListSearch(trimmed), 300);
    return () => window.clearTimeout(t);
  }, [searchTerm, setListSearch]);
  const [filterOpen, setFilterOpen] = useState(false);
  const [hoveredRow, setHoveredRow] = useState<string | null>(null);
  const [statusPopoverSaleId, setStatusPopoverSaleId] = useState<string | null>(null);
  const [actionsMenuSaleId, setActionsMenuSaleId] = useState<string | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [branchMap, setBranchMap] = useState<Map<string, string>>(new Map());
  
  // Bulk selection removed - using single-row actions only
  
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
        console.log('[SALES PAGE] ✅ Branch map loaded:', map.size, 'branches');
      } catch (error) {
        console.error('[SALES PAGE] Error loading branches:', error);
      }
    };
    loadBranches();
  }, [companyId]);
  
  // Track which sales have returns
  const [salesWithReturns, setSalesWithReturns] = useState<Set<string>>(new Set());

  // Load sales with returns
  useEffect(() => {
    const loadSalesWithReturns = async () => {
      if (!companyId || sales.length === 0) return;
      try {
        const returns = await saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined);
        const saleIdsWithReturns = new Set<string>();
        returns.forEach((ret: any) => {
          if (ret.original_sale_id && String(ret.status).toLowerCase() === 'final') {
            saleIdsWithReturns.add(ret.original_sale_id);
          }
        });
        setSalesWithReturns(saleIdsWithReturns);
        console.log('[SALES PAGE] ✅ Sales with returns loaded:', saleIdsWithReturns.size, 'returns found');
        console.log('[SALES PAGE] Sale IDs with returns:', Array.from(saleIdsWithReturns));
        console.log('[SALES PAGE] Current sales IDs:', sales.map(s => s.id));
      } catch (error) {
        console.error('[SALES PAGE] Error loading sales with returns:', error);
      }
    };
    loadSalesWithReturns();
  }, [companyId, branchId]);

  // Refresh returns map on explicit sale lifecycle / returns events (not every sales.length change)
  useEffect(() => {
    if (!companyId) return;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void (async () => {
          try {
            const returns = await saleReturnService.getSaleReturns(
              companyId,
              branchId === 'all' ? undefined : branchId || undefined,
            );
            const saleIdsWithReturns = new Set<string>();
            returns.forEach((ret: any) => {
              if (ret.original_sale_id && String(ret.status).toLowerCase() === 'final') {
                saleIdsWithReturns.add(ret.original_sale_id);
              }
            });
            setSalesWithReturns(saleIdsWithReturns);
          } catch (error) {
            console.error('[SALES PAGE] Error loading sales with returns:', error);
          }
        })();
      }, 300);
    };
    const onSale = () => schedule();
    window.addEventListener('saleSaved', onSale);
    window.addEventListener('saleUpdated', onSale);
    window.addEventListener('saleReturnSaved', onSale);
    return () => {
      if (timer) clearTimeout(timer);
      window.removeEventListener('saleSaved', onSale);
      window.removeEventListener('saleUpdated', onSale);
      window.removeEventListener('saleReturnSaved', onSale);
    };
  }, [companyId, branchId]);

  
  // 🎯 Payment Dialog & Ledger states
  const [paymentDialogOpen, setPaymentDialogOpen] = useState(false);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [selectedSale, setSelectedSale] = useState<Sale | null>(null);
  const [viewDetailsOpen, setViewDetailsOpen] = useState(false);
  const [invoicePrintType, setInvoicePrintType] = useState<InvoiceTemplateType | null>(null);
  
  // 🎯 View Payments Modal state
  const [viewPaymentsOpen, setViewPaymentsOpen] = useState(false);
  // Edit payment: when set, UnifiedPaymentDialog opens in edit mode
  const [paymentToEdit, setPaymentToEdit] = useState<any>(null);
  
  // 🎯 NEW: Additional dialog states
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [shippingDialogOpen, setShippingDialogOpen] = useState(false);
  const [saleReturnFormOpen, setSaleReturnFormOpen] = useState(false);
  const [saleReturnSaleId, setSaleReturnSaleId] = useState<string | null>(null);
  /** When set, SaleReturnForm opens in edit mode for this return (draft only). */
  const [saleReturnEditId, setSaleReturnEditId] = useState<string | null>(null);
  /** Standalone sale return (no invoice) form */
  const [standaloneReturnFormOpen, setStandaloneReturnFormOpen] = useState(false);
  const [returnPaymentDialogOpen, setReturnPaymentDialogOpen] = useState(false);
  const [returnPaymentSaleId, setReturnPaymentSaleId] = useState<string | null>(null);
  const [cancelInvoiceDialogOpen, setCancelInvoiceDialogOpen] = useState(false);
  const [cancellingInvoice, setCancellingInvoice] = useState(false);
  const [cancelDeductShipping, setCancelDeductShipping] = useState(true);

  // Add Shipment modal (from row dropdown) – uses shared ShipmentModal (PART 3, PART 4)
  const [addShipmentSaleId, setAddShipmentSaleId] = useState<string | null>(null);
  
  // State for viewing sale returns
  const [viewReturnsDialogOpen, setViewReturnsDialogOpen] = useState(false);
  const [selectedSaleForReturns, setSelectedSaleForReturns] = useState<Sale | null>(null);
  const [saleReturns, setSaleReturns] = useState<any[]>([]);
  const [loadingReturns, setLoadingReturns] = useState(false);
  
  // State for viewing attachments
  const [attachmentsDialogList, setAttachmentsDialogList] = useState<{ url: string; name: string }[] | null>(null);
  
  // Invoice source sub-filter (only when main list = Sales). Returns list uses activeMainTab === 'returns'.
  const [activeTab, setActiveTab] = useState<'all' | 'pos' | 'regular' | 'order' | 'quotation' | 'final'>('all');
  /** Main list: invoices vs sale returns (same pattern as PurchasesPage). */
  const [activeMainTab, setActiveMainTab] = useState<'sales' | 'returns'>('sales');
  
  // Return details dialog state
  const [selectedReturn, setSelectedReturn] = useState<any | null>(null);
  const [viewReturnDetailsOpen, setViewReturnDetailsOpen] = useState(false);
  const [deleteReturnDialogOpen, setDeleteReturnDialogOpen] = useState(false);
  const [returnToDelete, setReturnToDelete] = useState<any | null>(null);
  const [voidReturnDialogOpen, setVoidReturnDialogOpen] = useState(false);
  const [returnToVoid, setReturnToVoid] = useState<any | null>(null);
  const [voidingReturn, setVoidingReturn] = useState(false);
  const [selectedReturnForPrint, setSelectedReturnForPrint] = useState<any | null>(null);
  const [printReturnOpen, setPrintReturnOpen] = useState(false);

  /** Returns tab column: English-only; refund / ledger actions (UI in English system-wide). */
  const renderReturnSettlementCell = useCallback(
    (ret: { status?: string; original_sale_id?: string | null }, originalSale: Sale | null | undefined) => {
      const st = String(ret?.status || '').toLowerCase();
      if (st === 'void') {
        return (
          <div className="text-xs text-muted-foreground leading-snug">
            Voided — stock and ledger reversals apply where posted.
          </div>
        );
      }
      if (st !== 'final') {
        return (
          <div className="text-xs text-muted-foreground leading-snug">
            Draft — finalize the return before settlement.
          </div>
        );
      }
      if (!ret.original_sale_id || !originalSale) {
        return (
          <div className="text-xs text-amber-200/90 leading-snug">
            Standalone return — no originating invoice.
          </div>
        );
      }
      const saleId = ret.original_sale_id as string;
      const returnDue = Number(originalSale.returnDue ?? 0) || 0;
      const due = Number(originalSale.due ?? 0) || 0;
      const paid = Number(originalSale.paid ?? 0) || 0;
      const ps = String(originalSale.paymentStatus || '').toLowerCase();
      const psLabel = ps === 'paid' ? 'Paid' : ps === 'partial' ? 'Partial' : 'Unpaid';
      const creditSettled = returnDue <= 0;

      return (
        <div className="space-y-1.5 text-left leading-snug" onClick={(e) => e.stopPropagation()}>
          <div className="text-[11px] text-muted-foreground">
            Invoice: <span className="text-gray-200 font-medium">{psLabel}</span>
            {paid > 0 && (
              <span className="text-muted-foreground">
                {' '}
                · Collected <span className="text-[var(--erp-money-positive)]/90 tabular-nums">{formatCurrency(paid)}</span>
              </span>
            )}
            {due > 0 && (
              <span className="text-red-300">
                {' '}
                · Outstanding <span className="tabular-nums">{formatCurrency(due)}</span>
              </span>
            )}
            {due <= 0 && ps === 'paid' && <span className="text-[var(--erp-money-positive)]/70"> · Invoice balance clear</span>}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {creditSettled ? (
              <Badge className="bg-emerald-500/15 text-emerald-300 border-emerald-500/30 text-[10px] font-medium gap-0.5">
                <CheckCircle2 size={10} className="shrink-0" />
                Credit settled / adjusted
              </Badge>
            ) : (
              <Badge className="bg-amber-500/15 text-amber-200 border-amber-500/35 text-[10px] font-medium">
                Refund owed: {formatCurrency(returnDue)}
              </Badge>
            )}
          </div>

          <div className="flex flex-wrap gap-1">
            <Button
              type="button"
              size="sm"
              variant={creditSettled ? 'outline' : 'default'}
              className={cn(
                'h-7 text-[11px] px-2',
                !creditSettled && 'bg-amber-600 hover:bg-amber-500 text-foreground border-amber-500'
              )}
              onClick={(e) => {
                e.stopPropagation();
                setReturnPaymentSaleId(saleId);
                setReturnPaymentDialogOpen(true);
              }}
            >
              <DollarSign size={12} className="mr-1" />
              Refund / adjustment
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-7 text-[11px] px-2 border-gray-600 text-gray-200"
              onClick={(e) => {
                e.stopPropagation();
                setSelectedSale(originalSale);
                setLedgerOpen(true);
              }}
            >
              <Receipt size={12} className="mr-1" />
              Ledger
            </Button>
          </div>

          <p className="text-[10px] text-muted-foreground">
            Final return: inventory &amp; GL posting completed (COGS / revenue path).
          </p>
        </div>
      );
    },
    [formatCurrency]
  );

  // Shipment History drawer (opened from shipping status icon)
  const [shipmentHistoryDrawerOpen, setShipmentHistoryDrawerOpen] = useState(false);
  const [shipmentHistoryShipmentId, setShipmentHistoryShipmentId] = useState<string | null>(null);
  const [shipmentHistoryInvoiceNo, setShipmentHistoryInvoiceNo] = useState<string>('');

  // Update Shipping modal: form state and loaded shipment
  const SHIPMENT_STATUS_OPTIONS = ['Booked', 'Picked', 'In Transit', 'Out for Delivery', 'Delivered', 'Returned', 'Cancelled'] as const;
  const [updateShippingForm, setUpdateShippingForm] = useState({ courierName: '', trackingId: '', shipmentStatus: 'Booked' as string });
  const [updateShippingSaving, setUpdateShippingSaving] = useState(false);
  const [updateShippingLoadedShipmentId, setUpdateShippingLoadedShipmentId] = useState<string | null>(null);

  // Filter states
  const [dateFilter, setDateFilter] = useState('all');
  const [customerFilter, setCustomerFilter] = useState('all');

  // Check for customer filter from ContactsPage
  useEffect(() => {
    const customerId = safeSessionStorageGetItem('salesFilter_customerId');
    const customerName = safeSessionStorageGetItem('salesFilter_customerName');
    if (customerId) {
      setCustomerFilter(customerId);
      safeSessionStorageRemoveItem('salesFilter_customerId');
      safeSessionStorageRemoveItem('salesFilter_customerName');
      if (customerName) {
        toast.info(`Filtering sales for ${customerName}`);
      }
    }
  }, []);

  // Load shipment when Update Shipping modal opens (populate Courier, Tracking, Status)
  useEffect(() => {
    if (!shippingDialogOpen || !selectedSale?.firstShipmentId) {
      if (!shippingDialogOpen) setUpdateShippingLoadedShipmentId(null);
      return;
    }
    const sid = selectedSale.firstShipmentId;
    if (updateShippingLoadedShipmentId === sid) return;
    shipmentService.getById(sid).then((row) => {
      if (row) {
        setUpdateShippingForm({
          courierName: row.courier_name ?? '',
          trackingId: row.tracking_id ?? '',
          shipmentStatus: row.shipment_status ?? 'Booked',
        });
        setUpdateShippingLoadedShipmentId(sid);
      }
    }).catch(() => setUpdateShippingLoadedShipmentId(null));
  }, [shippingDialogOpen, selectedSale?.firstShipmentId, updateShippingLoadedShipmentId]);

  // Open sale details drawer when navigated here with openSaleIdForView (e.g. after Generate Sale Invoice from Studio)
  // Refresh sales list first so the new SL invoice appears in the table, then open drawer
  useEffect(() => {
    if (!openSaleIdForView || !setOpenSaleIdForView) return;
    let cancelled = false;
    const run = async () => {
      await refreshSales();
      if (cancelled) return;
      try {
        const full = await saleService.getSaleById(openSaleIdForView);
        if (cancelled) return;
        const saleWithItems = convertFromSupabaseSale(full);
        setSelectedSale(saleWithItems);
        setViewDetailsOpen(true);
      } catch (_) {}
      if (!cancelled && setOpenSaleIdForView) setOpenSaleIdForView(null);
    };
    run();
    return () => { cancelled = true; };
  }, [openSaleIdForView, setOpenSaleIdForView, refreshSales]);

  /** Open a specific sale return from Accounting → “Open source” on a sale_return journal row. */
  useEffect(() => {
    if (typeof window === 'undefined' || !companyId) return;
    const pendingId = safeSessionStorageGetItem('pendingAccountingOpen_saleReturnId');
    if (!pendingId) return;
    safeSessionStorageRemoveItem('pendingAccountingOpen_saleReturnId');
    let cancelled = false;
    void (async () => {
      try {
        const full = await saleReturnService.getSaleReturnById(pendingId, companyId);
        if (cancelled || !full) return;
        setActiveMainTab('returns');
        setSelectedReturn(full);
        setViewReturnDetailsOpen(true);
        toast.info(`Opened return ${full.return_no || full.id?.slice(0, 8)} — manage void/cancel from here.`);
      } catch {
        toast.error('Could not open sale return from journal link.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [companyId]);
  const [paymentStatusFilter, setPaymentStatusFilter] = useState<'all' | PaymentStatus>('all');
  const [saleStatusFilter, setSaleStatusFilter] = useState<'all' | 'draft' | 'quotation' | 'order' | 'final' | 'cancelled'>('all');
  const [shippingStatusFilter, setShippingStatusFilter] = useState<'all' | ShippingStatus>('all');
  const [branchFilter, setBranchFilter] = useState('all');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState('all');
  
  // 🎯 UNIFIED ACTION HANDLER
  const handleSaleAction = async (action: string, sale: Sale) => {
    setSelectedSale(sale);
    
    switch (action) {
      case 'view_details':
        setViewDetailsOpen(true);
        break;
        
      case 'edit':
        // 🔒 LOCK CHECK: Prevent editing if sale has returns
        if (sale.hasReturn || salesWithReturns.has(sale.id)) {
          toast.error('Cannot edit sale: This sale has a return and is locked. Returns cannot be edited or deleted.');
          return;
        }
        // Fetch full sale with items so Edit form shows line items (not just payments)
        try {
          const full = await saleService.getSaleById(sale.id);
          // Double check: backend should also return hasReturn
          if (full.hasReturn) {
            toast.error('Cannot edit sale: This sale has a return and is locked.');
            return;
          }
          const saleWithItems = convertFromSupabaseSale(full);
          openDrawer('edit-sale', undefined, { sale: saleWithItems });
        } catch (e: any) {
          console.error('[SalesPage] Error loading sale for edit:', e);
          if (e.message?.includes('return') || e.message?.includes('locked')) {
            toast.error(e.message);
          } else {
            toast.error('Could not load sale details');
          }
        }
        break;
        
      case 'print_invoice':
      case 'print_a4':
        setSelectedSale(sale);
        setInvoicePrintType('A4');
        setViewDetailsOpen(true);
        saleService.logPrint(sale.id, 'A4', user?.id).catch(() => {});
        break;
      case 'print_thermal':
        setSelectedSale(sale);
        setInvoicePrintType('Thermal');
        setViewDetailsOpen(true);
        saleService.logPrint(sale.id, 'Thermal', user?.id).catch(() => {});
        break;
      case 'share_whatsapp': {
        const due = getEffectiveDue(sale);
        const total = getSaleBillableAmount(sale);
        const baseUrl = window.location.origin + (import.meta.env?.BASE_URL || '');
        const link = `${baseUrl}/sales?invoice=${encodeURIComponent(sale.id)}`;
        const text = [
          `Invoice: ${sale.invoiceNo}`,
          `Customer: ${sale.customerName || 'Walk-in'}`,
          `Total: Rs. ${total.toLocaleString()}`,
          `Balance Due: Rs. ${due.toLocaleString()}`,
          `View: ${link}`,
        ].join('\n');
        saleService.logShare(sale.id, 'whatsapp', user?.id).catch(() => {});
        saleService.logSaleAction(sale.id, 'share_whatsapp', user?.id).catch(() => {});
        openWhatsAppShare(getContactWhatsAppPhone({ contact_number: sale.contact_number }), text);
        toast.success('WhatsApp share opened');
        break;
      }
      case 'share_pdf':
        setSelectedSale(sale);
        setInvoicePrintType('A4');
        setViewDetailsOpen(true);
        saleService.logShare(sale.id, 'pdf', user?.id).catch(() => {});
        saleService.logSaleAction(sale.id, 'share_pdf', user?.id).catch(() => {});
        break;
      case 'download_pdf':
        setSelectedSale(sale);
        setInvoicePrintType('A4');
        setViewDetailsOpen(true);
        saleService.logSaleAction(sale.id, 'download_pdf', user?.id).catch(() => {});
        break;
        
      case 'view_payments':
        setViewPaymentsOpen(true);
        break;
        
      case 'receive_payment':
        if (!canAddPaymentToSale(sale, getEffectiveDue(sale))) {
          const effective = getEffectiveSaleStatus(sale);
          if (effective === 'cancelled') toast.error('Cannot add payment to a cancelled invoice.');
          else if (effective === 'returned') toast.error('Invoice is fully returned; no payment allowed.');
          else toast.error('Cannot add payment.');
          return;
        }
        setPaymentDialogOpen(true);
        break;
      
      case 'cancel_invoice': {
        // Fetch return info BEFORE opening dialog so it shows immediately
        const fetchAndOpenCancel = async () => {
          if (selectedSale && companyId) {
            const { data: rets } = await supabase.from('sale_returns').select('id, total, discount_amount, status')
              .eq('original_sale_id', selectedSale.id).neq('status', 'void');
            const returnTotal = (rets || []).reduce((s: number, r: any) => s + (Number(r.total) || 0), 0);
            const returnDiscount = (rets || []).reduce((s: number, r: any) => s + (Number(r.discount_amount) || 0), 0);
            setSelectedSale(prev => prev ? { ...prev, returnTotal, returnDiscount } as any : prev);
          }
          setCancelInvoiceDialogOpen(true);
        };
        fetchAndOpenCancel();
        break;
      }
        
      case 'view_ledger':
        setLedgerOpen(true);
        break;
        
      case 'create_return':
        setSaleReturnSaleId(sale.id);
        setSaleReturnEditId(null);
        setSaleReturnFormOpen(true);
        break;
        
      case 'return_payment':
        setReturnPaymentSaleId(sale.id);
        setReturnPaymentDialogOpen(true);
        break;
        
      case 'update_shipping':
        setShippingDialogOpen(true);
        break;

      case 'add_shipment':
        setAddShipmentSaleId(sale.id);
        break;

      case 'convert_to_final':
        if (sale.status === 'final') {
          toast.info('Sale is already final.');
          return;
        }
        if (getEffectiveSaleStatus(sale) === 'cancelled') {
          toast.error('Cannot finalize a cancelled sale.');
          return;
        }
        // Open sale form with draft data; on Save → new invoice is created and draft is deleted (correct flow)
        try {
          const full = await saleService.getSaleById(sale.id);
          if (full.hasReturn) {
            toast.error('Cannot convert: this sale has a return and is locked.');
            return;
          }
          const saleWithItems = convertFromSupabaseSale(full);
          openDrawer('edit-sale', undefined, { sale: saleWithItems, convertToFinal: true });
        } catch (e: any) {
          console.error('[SalesPage] Error loading sale for convert to final:', e);
          toast.error(e?.message || 'Could not open sale form');
        }
        break;
        
      case 'delete':
        setDeleteDialogOpen(true);
        break;
        
      default:
        console.warn('Unknown action:', action);
        toast.error('Unknown action');
    }
  };

  const runSaleLifecycleFromUi = async (sale: Sale, action: SaleLifecycleAction) => {
    if (action === 'restore_draft' || action === 'restore_quotation' || action === 'restore_order') {
      if (!companyId) {
        toast.error('No company selected');
        return;
      }
      const target =
        action === 'restore_draft' ? 'draft' : action === 'restore_quotation' ? 'quotation' : 'order';
      try {
        await restoreSaleFromCancelled(sale.id, target, companyId);
        toast.success('Sale restored — you can edit and convert to final when ready.');
        await refreshSales();
      } catch (e: unknown) {
        toast.error(e instanceof Error ? e.message : 'Restore failed');
      }
      return;
    }
    if (action === 'lifecycle_final') {
      await handleSaleAction('convert_to_final', sale);
      return;
    }
    if (action === 'lifecycle_cancel') {
      setSelectedSale(sale);
      setCancelInvoiceDialogOpen(true);
      return;
    }
    if (!companyId) {
      toast.error('No company selected');
      return;
    }
    const map: Partial<
      Record<SaleLifecycleAction, import('@/app/lib/documentLifecycleActions').SaleLifecycleTarget>
    > = {
      lifecycle_draft: 'draft',
      lifecycle_quotation: 'quotation',
      lifecycle_order: 'order',
    };
    const target = map[action];
    if (!target) return;
    try {
      await transitionSaleLifecycle(sale.id, target, companyId);
      toast.success('Sale status updated');
      await refreshSales();
    } catch (e: unknown) {
      toast.error(e instanceof Error ? e.message : 'Could not update status');
    }
  };
  
  // 🎯 DELETE HANDLER
  const handleDelete = async () => {
    if (!selectedSale) return;
    
    try {
      await deleteSale(selectedSale.id);
      toast.success(`Sale ${selectedSale.invoiceNo} deleted successfully`);
      setDeleteDialogOpen(false);
      setSelectedSale(null);
      await refreshSales();
    } catch (error: any) {
      console.error('Delete error:', error);
      toast.error(error.message || 'Failed to delete sale');
    }
  };

  // 🎯 CANCEL INVOICE HANDLER
  const handleCancelInvoice = async () => {
    if (!selectedSale) return;
    setCancellingInvoice(true);
    try {
      const shippingToDeduct = cancelDeductShipping ? (Number((selectedSale as any).shippingCharges) || 0) : 0;
      await saleService.cancelSale(selectedSale.id, { shippingDeduction: shippingToDeduct });
      toast.success(`Invoice ${selectedSale.invoiceNo} has been cancelled.${shippingToDeduct > 0 ? ` Shipping Rs.${shippingToDeduct.toLocaleString()} deducted from refund.` : ''}`);
      setCancelInvoiceDialogOpen(false);
      setCancelDeductShipping(true);
      setSelectedSale(null);
      setViewDetailsOpen(false);
      await refreshSales();
    } catch (error: any) {
      console.error('Cancel invoice error:', error);
      toast.error(error?.message || 'Failed to cancel invoice');
    } finally {
      setCancellingInvoice(false);
    }
  };
  
  // 🎯 UPDATE SHIPPING (sale_shipments + shipment_history)
  const handleUpdateShippingSubmit = async () => {
    if (!selectedSale?.firstShipmentId) return;
    setUpdateShippingSaving(true);
    try {
      await shipmentService.update(
        selectedSale.firstShipmentId,
        {
          courier_name: updateShippingForm.courierName || undefined,
          tracking_id: updateShippingForm.trackingId || undefined,
          shipment_status: updateShippingForm.shipmentStatus as any,
        },
        user?.id
      );
      toast.success('Shipping updated. History recorded.');
      setShippingDialogOpen(false);
      setSelectedSale(null);
      setUpdateShippingLoadedShipmentId(null);
      await refreshSales();
    } catch (error: any) {
      console.error('Update shipping error:', error);
      toast.error(error?.message || 'Failed to update shipping');
    } finally {
      setUpdateShippingSaving(false);
    }
  };

  // Column visibility state
  // REMOVED: contact and paymentMethod columns per UX requirements
  const [visibleColumns, setVisibleColumns] = useState({
    actions: true,
    date: true,
    deadline: true,
    invoiceNo: true,
    notes: true, // Reference / Notes
    type: true, // POS vs Regular (same as SalesListDesignTestPage)
    customer: true,
    contact: false, // REMOVED from default view
    location: true,
    saleStatus: true, // Show sale status (draft/quotation/order only, final hidden)
    paymentStatus: true,
    paymentMethod: false, // REMOVED from default view
    total: true,
    paid: true,
    due: true,
    returnDue: false,
    return: true, // New column for return icon
    shipping: true,
    items: true,
    createdBy: true, // User who created the sale (audit)
  });
  
  // Bulk selection and actions removed - using single-row actions only

  // Column order state - defines the order of columns
  // REMOVED: contact and paymentMethod from default order
  const [columnOrder, setColumnOrder] = useState([
    'actions', // Action column first for easier access
    'date',
    'deadline',
    'invoiceNo',
    'notes',
    'type', // POS vs Regular (same as SalesListDesignTestPage)
    'customer',
    'location',
    'saleStatus', // Sale status (draft/quotation/order only)
    'paymentStatus',
    'total',
    'paid',
    'due',
    'returnDue',
    'return', // New column for return icon
    'shipping',
    'items',
    'createdBy', // Created By (user full name)
  ]);

  // Columns configuration for Column Manager - ordered based on columnOrder
  const columns = columnOrder.map(key => {
    const labels: Record<string, string> = {
      actions: 'Actions',
      date: 'Date',
      deadline: 'Delivery',
      invoiceNo: 'Invoice No.',
      notes: 'Ref / Notes',
      type: 'Type',
      customer: 'Customer',
      contact: 'Contact',
      location: 'Location',
      saleStatus: 'Sale Status',
      paymentStatus: 'Payment Status',
      paymentMethod: 'Payment Method',
      total: 'Total Amount',
      paid: 'Paid',
      due: 'Due',
      returnDue: 'Return Due',
      return: 'Return',
      shipping: 'Shipping Status',
      items: 'Items',
      createdBy: 'Created By',
    };
    return { key, label: labels[key] };
  });

  const toggleColumn = (key: string) => {
    setVisibleColumns(prev => ({ ...prev, [key]: !prev[key as keyof typeof visibleColumns] }));
  };

  // Move column up in order
  const moveColumnUp = (key: string) => {
    const index = columnOrder.indexOf(key);
    if (index > 0) {
      const newOrder = [...columnOrder];
      [newOrder[index - 1], newOrder[index]] = [newOrder[index], newOrder[index - 1]];
      setColumnOrder(newOrder);
    }
  };

  // Move column down in order
  const moveColumnDown = (key: string) => {
    const index = columnOrder.indexOf(key);
    if (index < columnOrder.length - 1) {
      const newOrder = [...columnOrder];
      [newOrder[index], newOrder[index + 1]] = [newOrder[index + 1], newOrder[index]];
      setColumnOrder(newOrder);
    }
  };

  // Get column widths based on column key
  const getColumnWidth = (key: string): string => {
    const widths: Record<string, string> = {
      actions: '60px',
      date: '100px',
      deadline: '100px',
      invoiceNo: '110px',
      notes: '120px',
      type: '100px',
      customer: '200px',
      contact: '140px',
      location: '150px',
      saleStatus: '120px',
      paymentStatus: '130px',
      paymentMethod: '130px',
      total: '110px',
      paid: '110px',
      due: '110px',
      returnDue: '110px',
      return: '80px',
      shipping: '120px',
      items: '80px',
      createdBy: '120px',
    };
    return widths[key] || '100px';
  };

  // Column alignments - shared between header and data cells
  const alignments: Record<string, string> = {
    actions: 'text-center',
    date: 'text-left',
    deadline: 'text-left',
    invoiceNo: 'text-left',
    type: 'text-left',
    customer: 'text-left',
    contact: 'text-left',
    location: 'text-left',
    saleStatus: 'text-center',
    paymentStatus: 'text-center',
    paymentMethod: 'text-center',
    total: 'text-right',
    paid: 'text-right',
    due: 'text-right',
    returnDue: 'text-right',
    return: 'text-center',
    shipping: 'text-center',
    items: 'text-center',
    createdBy: 'text-center',
  };

  const gridCellAlign = (key: string): 'left' | 'center' | 'right' => {
    const a = alignments[key] || 'text-left';
    if (a === 'text-right') return 'right';
    if (a === 'text-center') return 'center';
    return 'left';
  };

  // Build grid template columns string based on column order
  const gridTemplateColumns = useMemo(() => {
    const columns = columnOrder
      .filter(key => visibleColumns[key as keyof typeof visibleColumns])
      .map(key => getColumnWidth(key))
      .join(' ');
    return columns.trim();
  }, [columnOrder, visibleColumns]);

  // Helper: POS = POS terminal checkout only (invoice prefix POS-)
  const isLikelyPOS = (sale: Sale): boolean => {
    return (sale.invoiceNo || '').trim().startsWith('POS-');
  };

  // Helper: Studio = invoice prefix STD- / ST- or is_studio or has studio charges
  const isStudioSale = (sale: Sale): boolean => {
    const inv = (sale.invoiceNo || '').trim();
    if (inv.startsWith('STD-') || inv.startsWith('ST-')) return true;
    if ((sale as any).is_studio === true) return true;
    if (Number(sale.studioCharges ?? 0) > 0) return true;
    return false;
  };

  const getSourceBadge = (sale: Sale) => {
    if (isLikelyPOS(sale)) {
      return (
        <Badge className="gap-1 h-6 px-2 text-xs font-medium bg-amber-500/20 text-amber-400 border border-amber-500/40">
          <Zap size={12} />
          POS
        </Badge>
      );
    }
    if (isStudioSale(sale)) {
      return (
        <Badge className="gap-1 h-6 px-2 text-xs font-medium bg-purple-500/20 text-purple-400 border border-purple-500/40">
          <Scissors size={12} />
          Studio
        </Badge>
      );
    }
    return (
      <Badge className="gap-1 h-6 px-2 text-xs font-medium bg-blue-500/20 text-blue-400 border border-blue-500/40">
        <Store size={12} />
        Regular
      </Badge>
    );
  };

  // Load sale returns for Returns tab
  const [saleReturnsList, setSaleReturnsList] = useState<any[]>([]);
  const [loadingReturnsList, setLoadingReturnsList] = useState(false);

  useEffect(() => {
    const loadSaleReturns = async () => {
      if (!companyId || activeMainTab !== 'returns') return;
      try {
        setLoadingReturnsList(true);
        const returns = await saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined);
        setSaleReturnsList(returns);
      } catch (error) {
        console.error('[SALES PAGE] Error loading sale returns:', error);
        toast.error('Failed to load sale returns');
      } finally {
        setLoadingReturnsList(false);
      }
    };
    loadSaleReturns();
  }, [companyId, branchId, activeMainTab]);

  // Filtered sales - Use real data from context (TASK 1 FIX - "All" means no filter)
  const filteredSales = useMemo(() => {
    // If Returns tab is active, return empty (returns are shown separately)
    if (activeMainTab === 'returns') return [];
    
    return sales.filter((sale: Sale) => {
      // Tab filter - POS vs Regular vs Order vs Quotation vs Final
      if (activeTab === 'pos') {
        if (!isLikelyPOS(sale)) return false;
      } else if (activeTab === 'regular') {
        if (isLikelyPOS(sale)) return false;
      } else if (activeTab === 'order') {
        if (getEffectiveSaleStatus(sale) !== 'order') return false;
      } else if (activeTab === 'quotation') {
        if (getEffectiveSaleStatus(sale) !== 'quotation') return false;
      } else if (activeTab === 'final') {
        if (getEffectiveSaleStatus(sale) !== 'final') return false;
      }
      // activeTab === 'all' shows all

      // Global filter date range (local calendar — inclusive end of day)
      if (startDate && endDate) {
        const saleDate = parseLocalDateInput(String(sale.date).slice(0, 10));
        const start = parseLocalDateInput(startDate);
        start.setHours(0, 0, 0, 0);
        const end = parseLocalDateInput(endDate);
        end.setHours(23, 59, 59, 999);
        if (saleDate < start || saleDate > end) return false;
      }
      // If no date range, show all (no filter applied)

      // Search is applied server-side via SalesContext.listSearch (cross-page). Do not
      // re-filter here when search is active — that would hide valid page-2+ matches.

      // Date filter (local filter - can be removed if using global date range only)
      if (dateFilter !== 'all') {
        // Add date filter logic here
      }

      // Customer filter
      if (customerFilter !== 'all' && sale.customer !== customerFilter) return false;

      // Payment status filter
      if (paymentStatusFilter !== 'all' && sale.paymentStatus !== paymentStatusFilter) return false;

      // Sale lifecycle status filter (draft / quotation / order / final / cancelled)
      if (saleStatusFilter !== 'all' && getEffectiveSaleStatus(sale) !== saleStatusFilter) return false;

      // Shipping status filter
      if (shippingStatusFilter !== 'all' && sale.shippingStatus !== shippingStatusFilter) return false;

      // Branch filter (value = branch UUID from loaded branches; fallback match display name)
      if (branchFilter !== 'all') {
        const saleBranchId = sale.branchId;
        if (saleBranchId) {
          if (saleBranchId !== branchFilter) return false;
        } else {
          const named = branches.find((b) => b.name === sale.location);
          if (named) {
            if (named.id !== branchFilter) return false;
          } else if (sale.location !== branchFilter) {
            return false;
          }
        }
      }

      // Payment method filter
      if (paymentMethodFilter !== 'all' && sale.paymentMethod !== paymentMethodFilter) return false;

      return true;
    });
  }, [
    sales,
    activeTab,
    activeMainTab,
    startDate,
    endDate,
    dateFilter,
    customerFilter,
    paymentStatusFilter,
    saleStatusFilter,
    shippingStatusFilter,
    branchFilter,
    paymentMethodFilter,
    branches,
  ]);

  // Sort state: default createdAt descending so newest-created sales appear first
  type SaleSortKey = 'date' | 'deadline' | 'createdAt' | 'invoiceNo' | 'customer' | 'location' | 'saleStatus' | 'paymentStatus' | 'total' | 'paid' | 'due' | 'returnDue' | 'return' | 'shipping' | 'items' | 'createdBy';
  const [sortKey, setSortKey] = useState<SaleSortKey>('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  const getSaleSortValue = (s: Sale, key: SaleSortKey): string | number => {
    if (key === 'date') return new Date(s.date).getTime();
    if (key === 'deadline') {
      const d = (s as any).deadline;
      return d ? new Date(d).getTime() : 0;
    }
    if (key === 'createdAt') return new Date((s as any).createdAt || s.date || 0).getTime();
    if (key === 'customer') return s.customerName || s.customer || '';
    if (key === 'shipping') return s.shippingStatus || '';
    if (key === 'items') return s.itemsCount ?? s.items?.length ?? 0;
    if (key === 'createdBy') return s.createdBy ?? '';
    if (key === 'total') return getSaleBillableAmount(s);
    const v = (s as any)[key];
    if (typeof v === 'number') return v;
    return String(v ?? '');
  };

  const sortedSales = useMemo(() => {
    return [...filteredSales].sort((a, b) => {
      const va = getSaleSortValue(a, sortKey);
      const vb = getSaleSortValue(b, sortKey);
      const cmp = typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), undefined, { numeric: true });
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [filteredSales, sortKey, sortDir]);

  const handleSort = (key: SaleSortKey) => {
    if (sortKey === key) {
      setSortDir(prev => prev === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('desc');
    }
    setCurrentPage(1);
  };

  // Effective due = billable invoice (product + shipment + studio) − paid
  const getEffectiveDue = useCallback((s: Sale) =>
    Math.max(0, getSaleBillableAmount(s) - (s.paid ?? 0)), []);

  // ERP golden rule: only FINAL (posted) sales affect totals
  const finalSalesForSummary = useMemo(
    () => sortedSales.filter((s) => (s as any).status === 'final'),
    [sortedSales]
  );
  const summary = useMemo(() => ({
    totalSales: finalSalesForSummary.reduce((sum, s) => sum + getSaleBillableAmount(s), 0),
    totalPaid: finalSalesForSummary.reduce((sum, s) => sum + s.paid, 0),
    totalDue: finalSalesForSummary.reduce((sum, s) => sum + getEffectiveDue(s), 0),
    invoiceCount: finalSalesForSummary.length,
  }), [finalSalesForSummary, getEffectiveDue]);

  // Server-paginated: context holds one page (or All); client filters/sorts within that page
  const pageSize = contextPageSize ?? 50;
  const isAllPageSize = pageSize < 0;
  const totalPages = isAllPageSize ? 1 : Math.max(1, Math.ceil(totalCount / pageSize));
  const currentPage = isAllPageSize ? 1 : Math.min(page + 1, totalPages);

  const paginatedSales = useMemo(() => sortedSales, [sortedSales]);

  // Paid amount from payment records (fixes wrong sales.paid_amount in table - same as ViewSaleDetailsDrawer)
  const [paidBySaleId, setPaidBySaleId] = useState<Map<string, number>>(new Map());
  useEffect(() => {
    if (paginatedSales.length === 0) {
      setPaidBySaleId(new Map());
      return;
    }
    let cancelled = false;
    const saleIds = paginatedSales.map((s) => s.id);
    saleService
      .getSalePaymentsBatch(saleIds)
      .then((paymentsBySale) => {
        if (cancelled) return;
        const map = new Map<string, number>();
        for (const id of saleIds) {
          const payments = paymentsBySale.get(id) || [];
          const sum = payments.reduce((s, p) => s + (Number(p.amount) || 0), 0);
          map.set(id, sum);
        }
        setPaidBySaleId(map);
      })
      .catch(() => {
        if (!cancelled) setPaidBySaleId(new Map());
      });
    return () => { cancelled = true; };
  }, [paginatedSales]);

  const getDisplayPaid = useCallback((sale: Sale) => paidBySaleId.get(sale.id) ?? sale.paid ?? 0, [paidBySaleId]);
  const getEffectiveDueForDisplay = useCallback(
    (sale: Sale) =>
      Math.max(
        0,
        getSaleBillableAmount(sale) - (paidBySaleId.get(sale.id) ?? sale.paid ?? 0)
      ),
    [paidBySaleId]
  );

  // Reset to page 0 when filters change
  React.useEffect(() => {
    setPage(0);
  }, [searchTerm, dateFilter, customerFilter, paymentStatusFilter, saleStatusFilter, shippingStatusFilter, branchFilter, paymentMethodFilter, setPage]);

  React.useEffect(() => {
    setPage(0);
  }, [startDate, endDate, branchId, setPage]);

  // Clamp page when total pages shrinks (e.g. filter leaves fewer pages)
  React.useEffect(() => {
    if (totalPages >= 1 && page >= totalPages) setPage(totalPages - 1);
  }, [totalPages, page, setPage]);

  const handlePageChange = (p: number) => {
    setPage(Math.max(0, p - 1));
  };

  const handlePageSizeChange = (size: number) => {
    // Footer All passes -1. Toolbar "All (N)" passes totalCount (not in 50/100/200/500).
    const fixedSizes = [50, 100, 200, 500];
    if (size === -1 || (totalCount > 0 && size === totalCount && !fixedSizes.includes(size))) {
      setPageSize(-1);
      return;
    }
    setPageSize(size);
  };

  const clearAllFilters = () => {
    setDateFilter('all');
    setCustomerFilter('all');
    setPaymentStatusFilter('all');
    setSaleStatusFilter('all');
    setShippingStatusFilter('all');
    setBranchFilter('all');
    setPaymentMethodFilter('all');
  };

  const activeFilterCount = [
    dateFilter !== 'all',
    customerFilter !== 'all',
    paymentStatusFilter !== 'all',
    saleStatusFilter !== 'all',
    shippingStatusFilter !== 'all',
    branchFilter !== 'all',
    paymentMethodFilter !== 'all',
  ].filter(Boolean).length;

  const getPaymentStatusBadge = (status: PaymentStatus) => {
    const config: Record<string, { bg: string; text: string; border: string; icon: typeof CheckCircle }> = {
      paid: { bg: 'bg-green-500/20', text: 'text-[var(--erp-money-positive)]', border: 'border-green-500/30', icon: CheckCircle },
      partial: { bg: 'bg-yellow-500/20', text: 'text-yellow-400', border: 'border-yellow-500/30', icon: Clock },
      unpaid: { bg: 'bg-red-500/20', text: 'text-red-400', border: 'border-red-500/30', icon: XCircle },
    };
    const c = config[status] ?? config.paid ?? { bg: 'bg-gray-500/20', text: 'text-muted-foreground', border: 'border-gray-500/30', icon: CheckCircle };
    const { bg, text, border, icon: Icon } = c;
    return (
      <Badge className={cn('text-xs font-medium capitalize gap-1 h-6 px-2', bg, text, border)}>
        <Icon size={12} />
        {status}
      </Badge>
    );
  };

  const getShippingStatusBadge = (status: string, options?: { iconOnly?: boolean }) => {
    const s = (status || '').toString();
    const config: Record<string, { bg: string; text: string; border: string; icon: string }> = {
      Booked: { bg: 'bg-amber-500/20', text: 'text-amber-400', border: 'border-amber-500/30', icon: '📦' },
      Picked: { bg: 'bg-blue-500/20', text: 'text-blue-400', border: 'border-blue-500/30', icon: '📦' },
      'In Transit': { bg: 'bg-blue-500/20', text: 'text-blue-400', border: 'border-blue-500/30', icon: '🚚' },
      'Out for Delivery': { bg: 'bg-indigo-500/20', text: 'text-indigo-400', border: 'border-indigo-500/30', icon: '🚚' },
      Delivered: { bg: 'bg-green-500/20', text: 'text-[var(--erp-money-positive)]', border: 'border-green-500/30', icon: '✅' },
      delivered: { bg: 'bg-green-500/20', text: 'text-[var(--erp-money-positive)]', border: 'border-green-500/30', icon: '✅' },
      Returned: { bg: 'bg-orange-500/20', text: 'text-orange-400', border: 'border-orange-500/30', icon: '↩️' },
      Cancelled: { bg: 'bg-red-500/20', text: 'text-red-400', border: 'border-red-500/30', icon: '❌' },
      cancelled: { bg: 'bg-red-500/20', text: 'text-red-400', border: 'border-red-500/30', icon: '❌' },
      Dispatched: { bg: 'bg-blue-500/20', text: 'text-blue-400', border: 'border-blue-500/30', icon: '🚚' },
      processing: { bg: 'bg-blue-500/20', text: 'text-blue-400', border: 'border-blue-500/30', icon: '🚚' },
      pending: { bg: 'bg-yellow-500/20', text: 'text-yellow-400', border: 'border-yellow-500/30', icon: '📦' },
      Pending: { bg: 'bg-yellow-500/20', text: 'text-yellow-400', border: 'border-yellow-500/30', icon: '📦' },
    };
    const c = config[s] ?? { bg: 'bg-gray-500/20', text: 'text-muted-foreground', border: 'border-gray-500/30', icon: '📦' };
    const { bg, text, border, icon } = c;
    const label = s.charAt(0).toUpperCase() + s.slice(1).toLowerCase();
    return (
      <Badge className={cn('text-xs font-medium h-6 px-2 flex items-center gap-1', bg, text, border)}>
        {!options?.iconOnly && <span>{icon}</span>}
        {label}
      </Badge>
    );
  };

  // Sale status badge from centralized effective status (draft/final/cancelled/returned/partially_returned)
  const getSaleStatusBadgeFromSale = (sale: Sale) => {
    const config = getSaleStatusBadgeConfig(sale) ?? DEFAULT_SALE_BADGE;
    return (
      <Badge className={cn('text-xs font-medium h-6 px-2 flex items-center gap-1', config.bg, config.text, config.border)}>
        {config.label}
      </Badge>
    );
  };

  // Render column cell based on column key (try/catch prevents "Cannot destructure property 'bg'" in production)
  const renderColumnCell = (columnKey: string, sale: Sale) => {
    try {
      if (columnKey === 'actions') return null;
      switch (columnKey) {
      case 'date':
        // Show date on one line, time on next line (smaller)
        // Use sale.date (the actual sale date) instead of sale.createdAt (database timestamp)
        const dateTime = formatDateAndTime(sale.date || sale.createdAt);
        return (
          <div className="flex flex-col text-sm text-muted-foreground">
            <span>{dateTime.date}</span>
            <span className="text-xs text-muted-foreground/80">{dateTime.time}</span>
          </div>
        );

      case 'deadline': {
        const delivery = (sale as any).deadline as string | undefined;
        if (!delivery) {
          return <span className="text-sm text-muted-foreground/50">—</span>;
        }
        try {
          return (
            <span className="text-sm text-cyan-300/90">
              {new Date(delivery).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })}
            </span>
          );
        } catch {
          return <span className="text-sm text-muted-foreground">{delivery}</span>;
        }
      }
      
      case 'invoiceNo': {
        const displayNo =
          getSaleDisplayNumber({
            status: sale.status,
            invoice_no: sale.invoiceNo,
            draft_no: sale.draftNo,
            quotation_no: sale.quotationNo,
            order_no: sale.orderNo,
          }) || sale.invoiceNo;
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleSaleAction('view_details', sale);
            }}
            className="text-sm text-blue-400 font-mono font-semibold hover:underline text-left"
          >
            {displayNo}
            {sale.customerBillRef ? <span className="block text-xs text-muted-foreground">Bill: {sale.customerBillRef}</span> : null}
          </button>
        );
      }

      case 'notes': {
        const billRef = readSaleBillRef(sale as Record<string, unknown>, {
          isStudio: !!(sale as any).is_studio || !!(sale as any).isStudioSale,
        });
        const display = billRef || (sale as any).notes || '-';
        const title = [billRef && `Bill: ${billRef}`, (sale as any).notes].filter(Boolean).join(' · ');
        return (
          <div className="text-sm text-muted-foreground truncate max-w-[120px]" title={title || ''}>
            {display}
          </div>
        );
      }

      case 'type':
        return getSourceBadge(sale);

      case 'customer':
        // Customer column: Name + Phone (if exists)
        // Same UX pattern as Supplier list
        return (
          <div className="min-w-0">
            <div className="text-sm font-medium text-foreground truncate leading-[1.3]">
              {sale.customerName || 'Walk-in Customer'}
            </div>
            {/* Show phone number if exists - no placeholder/icon/dash if empty */}
            {sale.contactNumber && sale.contactNumber.trim() && (
              <div className="flex items-center gap-1 text-xs text-muted-foreground mt-0.5">
                <Phone size={10} className="text-muted-foreground/70" />
                <span className="truncate">{sale.contactNumber}</span>
              </div>
            )}
          </div>
        );
      
      case 'contact':
        // Legacy column - kept for backwards compatibility but hidden by default
        return (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Phone size={12} className="text-muted-foreground/70" />
            <span className="truncate">{sale.contactNumber || '—'}</span>
          </div>
        );
      
      case 'location':
        // UI Rule: Show branch NAME only (not code, never UUID)
        // sale.location now contains branch name from context (or empty)
        // Fallback to branchMap for old data that might still have UUID or empty location
        let locationText = sale.location || '';
        
        // CRITICAL FIX: If location is empty, try to resolve using branch_id from salesBranchIdMap
        if (!locationText && branchMap.size > 0 && sale.branchId) {
          if (branchMap.has(sale.branchId)) {
            locationText = branchMap.get(sale.branchId) || '';
          }
        }
        
        // If it looks like a UUID, try branchMap fallback
        const isUUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(locationText);
        if (isUUID && branchMap.size > 0) {
          const resolved = branchMap.get(locationText);
          // Extract just the name if branchMap returns "BR-001 | Name" format
          if (resolved && resolved.includes('|')) {
            locationText = resolved.split('|').pop()?.trim() || '';
          } else {
            locationText = resolved || locationText; // Keep UUID if not found (shouldn't happen)
          }
        }
        // If it contains '|' (old format), extract just the name
        if (locationText.includes('|')) {
          locationText = locationText.split('|').pop()?.trim() || '';
        }
        
        return (
          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <MapPin size={12} className="text-muted-foreground/70" />
            <span className="truncate">{locationText || '—'}</span>
          </div>
        );
      
      case 'saleStatus':
        // Enhanced Status Column: Badge from effective status + Return Icon + Attachment Icon
        const statusBadge = getSaleStatusBadgeFromSale(sale);
        const hasReturn = sale.status === 'final' && salesWithReturns.has(sale.id);
        const hasAttachments = sale.attachments && Array.isArray(sale.attachments) && sale.attachments.length > 0;
        
        return (
          <div className={cn("flex items-center gap-2", alignments['saleStatus'])}>
            <Popover
              open={statusPopoverSaleId === sale.id}
              onOpenChange={(open) => setStatusPopoverSaleId(open ? sale.id : null)}
            >
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className="p-0 h-auto bg-transparent border-0 cursor-pointer hover:opacity-90"
                  onClick={(e) => e.stopPropagation()}
                >
                  {statusBadge || <span className="text-xs text-muted-foreground">—</span>}
                </button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                className="w-auto p-0 border-border bg-popover text-popover-foreground"
                onClick={(e) => e.stopPropagation()}
              >
                <SaleLifecycleMenuBlock
                  sale={sale}
                  onPick={(a) => void runSaleLifecycleFromUi(sale, a)}
                  onAfterPick={() => setStatusPopoverSaleId(null)}
                />
              </PopoverContent>
            </Popover>
            {hasReturn && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedSaleForReturns(sale);
                  setViewReturnsDialogOpen(true);
                  // Load returns for this sale
                  const loadReturns = async () => {
                    if (!companyId) return;
                    setLoadingReturns(true);
                    try {
                      const allReturns = await saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined);
                      const saleReturns = allReturns.filter(r => r.original_sale_id === sale.id);
                      setSaleReturns(saleReturns);
                    } catch (error: any) {
                      toast.error(error.message || 'Failed to load returns');
                    } finally {
                      setLoadingReturns(false);
                    }
                  };
                  loadReturns();
                }}
                className="p-0.5 hover:bg-purple-500/20 rounded transition-colors"
                title="View sale returns"
              >
                <RotateCcw 
                  size={14} 
                  className="text-purple-400" 
                />
              </button>
            )}
            {hasAttachments && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  const attachments: { url: string; name: string }[] = [];
                  sale.attachments?.forEach((att: any) => {
                    const url = typeof att === 'string' ? att : (att?.url || att?.fileUrl || '');
                    const name = typeof att === 'object' && att?.name ? att.name : (typeof att === 'object' && (att?.fileName || att?.file_name) ? (att.fileName || att.file_name) : 'Attachment');
                    if (url) attachments.push({ url: String(url), name: name || 'Attachment' });
                  });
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
      
      case 'paymentStatus': {
        const effectiveStatus = getEffectiveSaleStatus(sale);
        if (saleLifecycleHidesPaymentColumns(sale)) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        const paymentClosed = isPaymentClosedForSale(sale);
        const isCancelled = effectiveStatus === 'cancelled';
        if (paymentClosed || isCancelled) {
          return (
            <span
              className="cursor-default opacity-70 inline-block pointer-events-none"
              title={isCancelled ? 'Invoice is cancelled' : 'Closed'}
            >
              {getPaymentStatusBadge(sale.paymentStatus)}
            </span>
          );
        }
        return (
          <button
            onClick={(e) => {
              e.stopPropagation();
              setSelectedSale(sale);
              setViewPaymentsOpen(true);
            }}
            className="cursor-pointer hover:scale-105 transition-transform"
            title="Click to view payments"
          >
            {getPaymentStatusBadge(sale.paymentStatus)}
          </button>
        );
      }
      
      case 'paymentMethod': {
        const st = getEffectiveSaleStatus(sale);
        if (saleLifecycleHidesPaymentColumns(sale)) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        return (
          <span className="text-xs text-muted-foreground">{sale.paymentMethod}</span>
        );
      }
      
      case 'total':
        return (
          <div className="text-sm font-semibold text-foreground tabular-nums">
            {formatCurrency(getSaleBillableAmount(sale))}
          </div>
        );
      
      case 'paid': {
        const effectiveStatusPaid = getEffectiveSaleStatus(sale);
        if (saleLifecycleHidesPaymentColumns(sale)) {
          return <span className="text-sm text-muted-foreground">—</span>;
        }
        return (
          <div className="text-sm font-semibold text-[var(--erp-money-positive)] tabular-nums">
            {formatCurrency(getDisplayPaid(sale))}
          </div>
        );
      }
      
      case 'due': {
        const effectiveStatusDue = getEffectiveSaleStatus(sale);
        if (saleLifecycleHidesPaymentColumns(sale)) {
          return <span className="text-sm text-muted-foreground">—</span>;
        }
        const effectiveDue = getEffectiveDueForDisplay(sale);
        const paymentClosed = isPaymentClosedForSale(sale);
        const canPay = canAddPaymentToSale(sale, effectiveDue);
        if (paymentClosed) {
          return (
            <span
              className="text-sm text-muted-foreground tabular-nums cursor-default"
              title={effectiveStatusDue === 'cancelled' ? 'Invoice is cancelled' : 'Closed'}
            >
              Closed
            </span>
          );
        }
        if (effectiveDue > 0 && canPay) {
          return (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handleSaleAction('receive_payment', sale);
              }}
              className="text-sm font-semibold text-red-400 tabular-nums hover:text-red-300 hover:underline cursor-pointer text-right w-full"
            >
              {formatCurrency(effectiveDue)}
            </button>
          );
        }
        return (
          effectiveDue > 0 ? (
            <div className="text-sm font-semibold text-red-400 tabular-nums">{formatCurrency(effectiveDue)}</div>
          ) : (
            <div className="text-sm text-muted-foreground">-</div>
          )
        );
      }
      
      case 'returnDue':
        return (
          sale.returnDue > 0 ? (
            <div className="text-sm font-semibold text-orange-400 tabular-nums">
              {formatCurrency(sale.returnDue)}
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">-</div>
          )
        );
      
      case 'return':
        // Show return icon if sale has returns AND sale is final (only final sales can have returns)
        const saleHasReturn = sale.status === 'final' && salesWithReturns.has(sale.id);
        return (
          saleHasReturn ? (
            <RotateCcw 
              size={16} 
              className="text-purple-400" 
              title="This sale has returns"
            />
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          )
        );
      
      case 'shipping':
        // If no shipment, show "—". If shipment exists, show status badge; click opens Shipment History drawer.
        if (!sale.hasShipment || !sale.firstShipmentId) {
          return <span className="text-xs text-muted-foreground">—</span>;
        }
        return (
          <button
            type="button"
            className="cursor-pointer hover:opacity-90 transition-opacity flex items-center gap-1"
            title="View shipment history"
            onClick={(e) => {
              e.stopPropagation();
              setShipmentHistoryShipmentId(sale.firstShipmentId ?? null);
              setShipmentHistoryInvoiceNo(sale.invoiceNo ?? '');
              setShipmentHistoryDrawerOpen(true);
            }}
          >
            {getShippingStatusBadge(sale.shippingStatus as string)}
          </button>
        );
      
      case 'items':
        // Handle both array and number types for items
        const itemsCount = Array.isArray(sale.items) ? sale.items.length : (sale.itemsCount || sale.items || 0);
        return (
          <div className="flex items-center gap-1 text-foreground">
            <Package size={12} className="text-muted-foreground" />
            <span className="text-sm font-medium">{itemsCount}</span>
          </div>
        );
      
      case 'createdBy':
        return (
          <span className="text-xs text-muted-foreground truncate" title={sale.createdBy || '—'}>
            {sale.createdBy || '—'}
          </span>
        );
      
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
            <ErpPageTitle>Sales</ErpPageTitle>
            <ErpPageDescription>Manage your sales and customer invoices</ErpPageDescription>
          </div>
          <div className="flex items-center gap-2">
            {canCreateSale && activeMainTab === 'sales' && (
              <Button
                onClick={() => openDrawer('addSale')}
                className="bg-blue-600 hover:bg-blue-500 text-white h-10 gap-2"
              >
                <Plus size={16} />
                Add Sale
              </Button>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1 mt-4 p-1 bg-muted border border-border rounded-lg inline-flex w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setActiveMainTab('sales')}
            className={cn(
              'px-4 py-2 rounded-md text-sm font-medium transition-all',
              activeMainTab === 'sales' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:text-foreground hover:bg-accent'
            )}
          >
            Sales
          </button>
          <button
            type="button"
            onClick={() => setActiveMainTab('returns')}
            className={cn(
              'px-4 py-2 rounded-md text-sm font-medium transition-all flex items-center gap-2',
              activeMainTab === 'returns' ? 'bg-blue-600 text-white' : 'text-muted-foreground hover:text-foreground hover:bg-accent'
            )}
          >
            <RotateCcw size={14} />
            Returns
          </button>
        </div>
      </ErpPageHeader>

      {activeMainTab === 'sales' && (
      <>
      {/* Summary Cards - Fixed (compact so more grid rows fit) */}
      <div className="shrink-0 px-6 py-2 border-b border-border">
        <div className="grid grid-cols-4 gap-3">
          {/* Total Sales */}
          <div className="bg-card border border-border rounded-xl p-3 min-w-0">
            <div className="flex items-start justify-between mb-1">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Total Sales</p>
                <AdaptiveCurrencyValue value={summary.totalSales} className="text-lg font-bold text-foreground mt-0.5" as="p" />
                <p className="text-xs text-muted-foreground mt-0.5">All invoices</p>
              </div>
              <div className="w-9 h-9 rounded-full bg-blue-500/10 flex items-center justify-center shrink-0">
                <ShoppingCart size={18} className="text-blue-500" />
              </div>
            </div>
          </div>

          {/* Total Paid */}
          <div className="bg-card border border-border rounded-xl p-3 min-w-0">
            <div className="flex items-start justify-between mb-1">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Total Paid</p>
                <AdaptiveCurrencyValue value={summary.totalPaid} className="text-lg font-bold text-[var(--erp-money-positive)] mt-0.5" as="p" />
                <p className="text-xs text-muted-foreground mt-0.5">Received amount</p>
              </div>
              <div className="w-9 h-9 rounded-full bg-green-500/10 flex items-center justify-center shrink-0">
                <DollarSign size={18} className="text-green-500" />
              </div>
            </div>
          </div>

          {/* Total Due */}
          <div className="bg-card border border-border rounded-xl p-3 min-w-0">
            <div className="flex items-start justify-between mb-1">
              <div className="min-w-0">
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Total Due</p>
                <AdaptiveCurrencyValue value={summary.totalDue} className="text-lg font-bold text-red-400 mt-0.5" as="p" />
                <p className="text-xs text-muted-foreground mt-0.5">Pending payments</p>
                <p className="text-[10px] text-muted-foreground mt-1 leading-snug">
                  Listed final sales: effective due (product + shipment to customer + studio − paid). Not Contacts operational receivables or GL AR 1100 — use Contacts reconciliation or Financial reports to tie out.
                </p>
              </div>
              <div className="w-9 h-9 rounded-full bg-red-500/10 flex items-center justify-center shrink-0">
                <AlertCircle size={18} className="text-red-500" />
              </div>
            </div>
          </div>

          {/* Invoices */}
          <div className="bg-card border border-border rounded-xl p-3">
            <div className="flex items-start justify-between mb-1">
              <div>
                <p className="text-xs text-muted-foreground uppercase tracking-wide font-semibold">Total Invoices</p>
                <p className="text-lg font-bold text-foreground mt-0.5">{summary.invoiceCount}</p>
                <p className="text-xs text-muted-foreground mt-0.5">Active orders</p>
              </div>
              <div className="w-9 h-9 rounded-full bg-purple-500/10 flex items-center justify-center shrink-0">
                <FileText size={18} className="text-purple-500" />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Global List Toolbar */}
      <ListToolbar
        search={{
          value: searchTerm,
          onChange: setSearchTerm,
          placeholder: "Search invoice #, customer, REF (in notes), draft/quote/order #, SKU, product, branch..."
        }}
        rowsSelector={{
          value: isAllPageSize ? totalCount : pageSize,
          onChange: handlePageSizeChange,
          totalItems: totalCount,
          options: [50, 100, 200, 500],
          showAllOption: true,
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
            <div className="absolute right-0 top-12 bg-popover border border-border rounded-lg shadow-2xl p-4 z-50">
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
                          className="w-4 h-4 bg-muted border-border"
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
                      { value: 'unpaid', label: 'Unpaid' },
                    ].map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="paymentStatus"
                          checked={paymentStatusFilter === opt.value}
                          onChange={() => setPaymentStatusFilter(opt.value as any)}
                          className="w-4 h-4 bg-muted border-border"
                        />
                        <span className="text-sm text-muted-foreground">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Sale Status (Lifecycle) Filter */}
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block font-medium">Sale Status</label>
                  <div className="space-y-2">
                    {[
                      { value: 'all', label: 'All' },
                      { value: 'draft', label: 'Draft' },
                      { value: 'quotation', label: 'Quotation' },
                      { value: 'order', label: 'Sales Order' },
                      { value: 'final', label: 'Final Invoice' },
                      { value: 'cancelled', label: 'Cancelled' },
                    ].map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="saleStatus"
                          checked={saleStatusFilter === opt.value}
                          onChange={() => setSaleStatusFilter(opt.value as any)}
                          className="w-4 h-4 bg-muted border-border"
                        />
                        <span className="text-sm text-muted-foreground">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Shipping Status Filter */}
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block font-medium">Shipping Status</label>
                  <div className="space-y-2">
                    {[
                      { value: 'all', label: 'All Status' },
                      { value: 'delivered', label: 'Delivered' },
                      { value: 'processing', label: 'Processing' },
                      { value: 'pending', label: 'Pending' },
                      { value: 'cancelled', label: 'Cancelled' },
                    ].map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="shippingStatus"
                          checked={shippingStatusFilter === opt.value}
                          onChange={() => setShippingStatusFilter(opt.value as any)}
                          className="w-4 h-4 bg-muted border-border"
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
                    {[{ value: 'all' as const, label: 'All Branches' }, ...branches.map((b) => ({ value: b.id, label: b.name }))].map((opt) => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="branch"
                          checked={branchFilter === opt.value}
                          onChange={() => setBranchFilter(opt.value)}
                          className="w-4 h-4 bg-muted border-border"
                        />
                        <span className="text-sm text-muted-foreground">{opt.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                {/* Payment Method Filter */}
                <div>
                  <label className="text-xs text-muted-foreground mb-2 block font-medium">Payment Method</label>
                  <div className="space-y-2">
                    {[
                      { value: 'all', label: 'All Methods' },
                      { value: 'Cash', label: 'Cash' },
                      { value: 'Card', label: 'Card' },
                      { value: 'Bank Transfer', label: 'Bank Transfer' },
                      { value: 'Credit', label: 'Credit' },
                    ].map(opt => (
                      <label key={opt.value} className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="radio"
                          name="paymentMethod"
                          checked={paymentMethodFilter === opt.value}
                          onChange={() => setPaymentMethodFilter(opt.value)}
                          className="w-4 h-4 bg-muted border-border"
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
          onImport: () => toast.info('Sales import coming soon. Use Add Sale to create invoices.')
        }}
        exportConfig={{
          onExportCSV: () => {
            const data: ExportData = {
              headers: ['Invoice #', 'Date', 'Customer', 'Contact', 'Location', 'Items', 'Subtotal', 'Total', 'Paid', 'Due', 'Payment Status', 'Payment Method'],
              rows: sortedSales.map(s => [s.invoiceNo, s.date, s.customerName, s.contactNumber || '', s.location || '', s.itemsCount, s.subtotal, getSaleBillableAmount(s), s.paid, s.due, s.paymentStatus, s.paymentMethod || '']),
              title: 'Sales',
              scope: datasetStamp && datasetRequestId ? {
                stamp: datasetStamp,
                live: {
                  companyId,
                  branchId: !branchId || branchId === 'all' ? null : branchId,
                  allBranches: !branchId || branchId === 'all',
                  currentRequestId: datasetRequestId,
                },
              } : undefined,
            };
            void exportToCSV(data, 'sales').then(() => toast.success('Sales CSV file downloaded')).catch((e) => { if (!isExportInProgress(e)) toast.error('Export failed'); });
          },
          onExportExcel: () => {
            const data: ExportData = {
              headers: ['Invoice #', 'Date', 'Customer', 'Contact', 'Location', 'Items', 'Subtotal', 'Total', 'Paid', 'Due', 'Payment Status', 'Payment Method'],
              rows: sortedSales.map(s => [s.invoiceNo, s.date, s.customerName, s.contactNumber || '', s.location || '', s.itemsCount, s.subtotal, getSaleBillableAmount(s), s.paid, s.due, s.paymentStatus, s.paymentMethod || '']),
              title: 'Sales',
              scope: datasetStamp && datasetRequestId ? {
                stamp: datasetStamp,
                live: {
                  companyId,
                  branchId: !branchId || branchId === 'all' ? null : branchId,
                  allBranches: !branchId || branchId === 'all',
                  currentRequestId: datasetRequestId,
                },
              } : undefined,
            };
            void exportToExcel(data, 'sales').then(() => toast.success('Sales Excel file downloaded (.xlsx)')).catch((e) => { if (!isExportInProgress(e)) toast.error('Export failed'); });
          },
          onExportPDF: () => {
            const data: ExportData = {
              headers: ['Invoice #', 'Date', 'Customer', 'Contact', 'Location', 'Items', 'Subtotal', 'Total', 'Paid', 'Due', 'Payment Status', 'Payment Method'],
              rows: sortedSales.map(s => [s.invoiceNo, s.date, s.customerName, s.contactNumber || '', s.location || '', s.itemsCount, s.subtotal, getSaleBillableAmount(s), s.paid, s.due, s.paymentStatus, s.paymentMethod || '']),
              title: 'Sales',
              orientation: 'landscape',
              scope: datasetStamp && datasetRequestId ? {
                stamp: datasetStamp,
                live: {
                  companyId,
                  branchId: !branchId || branchId === 'all' ? null : branchId,
                  allBranches: !branchId || branchId === 'all',
                  currentRequestId: datasetRequestId,
                },
              } : undefined,
            };
            void exportToPDF(data, 'sales').then(() => toast.success('Sales PDF file downloaded')).catch((e) => { if (!isExportInProgress(e)) toast.error('Export failed'); });
          }
        }}
      />

      {/* Source: invoice channel / lifecycle (not sale returns — use Sales | Returns above). */}
      <div className="shrink-0 px-6 py-3 border-b border-border bg-muted/40">
        <p className="text-xs text-muted-foreground uppercase tracking-wider mb-2 font-medium">Source</p>
        <div className="flex gap-2 flex-wrap items-center">
          {[
            { id: 'all' as const, label: 'All', icon: ShoppingCart },
            { id: 'pos' as const, label: 'POS', icon: Zap },
            { id: 'regular' as const, label: 'Regular', icon: Store },
            { id: 'order' as const, label: 'Order', icon: Package },
            { id: 'quotation' as const, label: 'Quotation', icon: FileText },
            { id: 'final' as const, label: 'Final', icon: CheckCircle2 },
          ].map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={cn(
                'flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all border',
                activeTab === id
                  ? 'bg-primary text-primary-foreground border-primary shadow-lg shadow-primary/20'
                  : 'bg-card text-muted-foreground border-border hover:bg-accent hover:text-foreground'
              )}
            >
              <Icon size={16} />
              {label}
            </button>
          ))}
        </div>
      </div>
      </>
      )}

      {/* Sales invoices table or Sale Returns list */}
      <div className="flex-1 overflow-auto px-6 py-4">
        {activeMainTab === 'returns' && (
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-lg font-semibold text-foreground">Sale Returns</h2>
            <Button
              size="sm"
              variant="outline"
              className="border-amber-500/50 text-amber-400 hover:bg-amber-500/10 hover:text-amber-300"
              onClick={() => setStandaloneReturnFormOpen(true)}
            >
              <PackageCheck size={16} className="mr-1.5" />
              Return without invoice
            </Button>
          </div>
        )}
        <ErpDataGridShell minWidth={activeMainTab === 'returns' ? '1580px' : '1400px'}>
          <ErpDataGridHeader minWidth={activeMainTab === 'returns' ? '1580px' : '1400px'}>
            {activeMainTab === 'returns' ? (
              <ErpDataGridHeaderRow style={{ gridTemplateColumns: '60px 120px 130px 180px 150px 150px 130px 240px 120px 100px 150px' }}>
                    <div className="text-center">Actions</div>
                    <div className="text-left">Date & Time</div>
                    <div className="text-left">Return No</div>
                    <div className="text-left">Customer</div>
                    <div className="text-left">Original Invoice</div>
                    <div className="text-left">Location</div>
                    <div className="text-center">Status</div>
                    <div className="text-left normal-case tracking-normal text-[11px] text-muted-foreground font-medium">
                      Payment / credit / ledger
                    </div>
                    <div className="text-right">Total</div>
                    <div className="text-right">Items</div>
                    <div className="text-left">Reason</div>
              </ErpDataGridHeaderRow>
            ) : (
              <ErpDataGridHeaderRow style={{ gridTemplateColumns: gridTemplateColumns }}>
                    {columnOrder.map(key => {
                      if (!visibleColumns[key as keyof typeof visibleColumns]) return null;
                      if (key === 'actions') {
                        return <div key="actions" className="text-center">Actions</div>;
                      }
                      const labels: Record<string, string> = {
                        date: 'Date',
                        deadline: 'Delivery',
                        invoiceNo: 'Invoice No.',
                        type: 'Type',
                        customer: 'Customer',
                        contact: 'Contact',
                        location: 'Location',
                        saleStatus: 'Status',
                        paymentStatus: 'Payment',
                        paymentMethod: 'Method',
                        total: 'Total',
                        paid: 'Paid',
                        due: 'Due',
                        returnDue: 'Return Due',
                        return: 'Return',
                        shipping: 'Shipping',
                        items: 'Items',
                        createdBy: 'Created By',
                      };
                      const isSortable = (['date', 'deadline', 'invoiceNo', 'customer', 'location', 'saleStatus', 'paymentStatus', 'total', 'paid', 'due', 'returnDue', 'return', 'shipping', 'items', 'createdBy'] as SaleSortKey[]).includes(key as SaleSortKey);
                      const isActive = sortKey === key;
                      
                      return (
                        <div
                          key={key}
                          className={cn(
                            alignments[key],
                            isSortable && 'cursor-pointer select-none hover:text-foreground',
                            // Use flex for all sortable headers to align icon consistently
                            isSortable && 'flex items-center gap-0.5',
                            // For right-aligned, use justify-end to keep text right
                            alignments[key] === 'text-right' && 'justify-end',
                            // For center-aligned, use justify-center
                            alignments[key] === 'text-center' && 'justify-center',
                            // For left-aligned, use justify-start (default)
                            alignments[key] === 'text-left' && 'justify-start'
                          )}
                          onClick={() => isSortable && handleSort(key as SaleSortKey)}
                        >
                          {labels[key]}
                          {isSortable && isActive && (sortDir === 'asc' ? <ChevronUp size={12} /> : <ChevronDown size={12} />)}
                        </div>
                      );
                    })}
              </ErpDataGridHeaderRow>
            )}
          </ErpDataGridHeader>

          <ErpDataGridBody className={activeMainTab === 'returns' ? 'min-w-[1580px]' : 'min-w-[1400px]'}>
                {activeMainTab === 'returns' ? (
                  // Returns Tab - Show Sale Returns List
                  loadingReturnsList ? (
                    <div className="py-12 text-center">
                      <Loader2 size={48} className="mx-auto text-blue-500 mb-3 animate-spin" />
                      <p className="text-muted-foreground text-sm">Loading returns...</p>
                    </div>
                  ) : saleReturnsList.length === 0 ? (
                    <div className="py-12 text-center">
                      <RotateCcw size={48} className="mx-auto text-muted-foreground mb-3" />
                      <p className="text-muted-foreground text-sm">No returns found</p>
                      <p className="text-muted-foreground text-xs mt-1">Create a return from a sale invoice or use &quot;Return without invoice&quot;</p>
                    </div>
                  ) : (
                      saleReturnsList.map((ret: any) => {
                        const originalSale = ret.original_sale_id ? sales.find(s => s.id === ret.original_sale_id) : null;
                        const dateTime = formatDateAndTime(ret.return_date || ret.created_at);
                        return (
                          <ErpDataGridRow
                            key={ret.id}
                            onClick={() => {
                              setSelectedReturn(ret);
                              setViewReturnDetailsOpen(true);
                            }}
                            className="cursor-pointer min-w-[1580px] h-auto min-h-[60px] py-3"
                            style={{ gridTemplateColumns: '60px 120px 130px 180px 150px 150px 130px 240px 120px 100px 150px' }}
                          >
                            <ErpDataGridCell align="center" onClick={(e) => e.stopPropagation()}>
                              <DropdownMenu>
                                <DropdownMenuTrigger asChild>
                                  <button className="w-8 h-8 rounded-lg bg-muted/50 hover:bg-accent transition-all flex items-center justify-center text-muted-foreground hover:text-foreground">
                                    <MoreVertical size={16} />
                                  </button>
                                </DropdownMenuTrigger>
                                <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground w-56">
                                  <DropdownMenuItem 
                                    onClick={() => { setSelectedReturn(ret); setViewReturnDetailsOpen(true); }}
                                    className="hover:bg-accent cursor-pointer"
                                  >
                                    <Eye size={14} className="mr-2 text-blue-400" />
                                    View Return Details
                                  </DropdownMenuItem>
                                  {ret.original_sale_id && originalSale && (
                                    <DropdownMenuItem 
                                      onClick={() => { setSelectedSale(originalSale); setViewDetailsOpen(true); }}
                                      className="hover:bg-accent cursor-pointer"
                                    >
                                      <FileText size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                      View Original Sale
                                    </DropdownMenuItem>
                                  )}
                                  {String(ret?.status).toLowerCase() !== 'final' &&
                                    String(ret?.status).toLowerCase() !== 'void' && (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem 
                                        onClick={() => {
                                          if (!ret.original_sale_id) {
                                            toast.info('Standalone return (no invoice) cannot be edited. Delete and create a new return if needed.');
                                            return;
                                          }
                                          setSaleReturnSaleId(ret.original_sale_id);
                                          setSaleReturnEditId(ret.id);
                                          setSaleReturnFormOpen(true);
                                        }}
                                        className="hover:bg-accent cursor-pointer"
                                      >
                                        <Edit size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                        Edit Sale Return
                                      </DropdownMenuItem>
                                      <DropdownMenuItem 
                                        onClick={() => { setReturnToDelete(ret); setDeleteReturnDialogOpen(true); }}
                                        className="hover:bg-accent cursor-pointer text-red-400"
                                      >
                                        <Trash2 size={14} className="mr-2" />
                                        Delete Return
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                  {String(ret?.status).toLowerCase() === 'final' && (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem 
                                        onClick={() => { setReturnToVoid(ret); setVoidReturnDialogOpen(true); }}
                                        className="hover:bg-accent cursor-pointer text-amber-400"
                                      >
                                        <RotateCcw size={14} className="mr-2" />
                                        Void / Cancel Return
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                  {String(ret?.status).toLowerCase() === 'void' && (
                                    <>
                                      <DropdownMenuSeparator />
                                      <DropdownMenuItem disabled className="opacity-60 cursor-not-allowed text-muted-foreground">
                                        Voided — locked (audit only). Create a new return to process stock again.
                                      </DropdownMenuItem>
                                    </>
                                  )}
                                  <DropdownMenuSeparator />
                                  <DropdownMenuItem 
                                    onClick={async () => {
                                      if (!companyId) return;
                                      try {
                                        const fullReturn = await saleReturnService.getSaleReturnById(ret.id, companyId);
                                        setSelectedReturnForPrint(fullReturn);
                                        setPrintReturnOpen(true);
                                      } catch (error: any) {
                                        console.error('[SalesPage] Error loading return for print:', error);
                                        toast.error('Could not load return details for printing');
                                      }
                                    }}
                                    className="hover:bg-accent cursor-pointer"
                                  >
                                    <Printer size={14} className="mr-2 text-purple-400" />
                                    Print Return
                                  </DropdownMenuItem>
                                  <DropdownMenuItem 
                                    onClick={() => { toast.info('Export return functionality coming soon'); }}
                                    className="hover:bg-accent cursor-pointer"
                                  >
                                    <Download size={14} className="mr-2 text-blue-400" />
                                    Export Return
                                  </DropdownMenuItem>
                                </DropdownMenuContent>
                              </DropdownMenu>
                            </ErpDataGridCell>
                            <ErpDataGridCell align="left">
                              <div className="text-sm text-foreground font-medium">{dateTime.date}</div>
                              <div className="text-xs text-muted-foreground">{dateTime.time}</div>
                            </ErpDataGridCell>
                            <ErpDataGridCell align="left" className="font-mono text-purple-400 font-semibold">{ret.return_no || `RET-${ret.id?.slice(0, 8).toUpperCase()}`}</ErpDataGridCell>
                            <ErpDataGridCell align="left" className="font-medium">{ret.customer_name}</ErpDataGridCell>
                            <ErpDataGridCell align="left" className="font-mono text-primary">
                              {originalSale ? (
                                <span className="hover:text-blue-300 hover:underline" onClick={(e) => {
                                  e.stopPropagation();
                                  setSelectedSale(originalSale);
                                  setViewDetailsOpen(true);
                                }}>
                                  {originalSale.invoiceNo}
                                </span>
                              ) : ret.original_sale_id ? (
                                <span className="text-muted-foreground">Sale ID: {ret.original_sale_id.slice(0, 8)}</span>
                              ) : (
                                <span className="text-amber-400/90 text-xs">No invoice</span>
                              )}
                            </ErpDataGridCell>
                            <ErpDataGridCell align="left" className="text-muted-foreground">{branchMap.get(ret.branch_id) || '—'}</ErpDataGridCell>
                            <ErpDataGridCell align="center">
                              <Badge className={
                                String(ret?.status).toLowerCase() === 'void'
                                  ? 'bg-gray-500/20 text-muted-foreground border-gray-500/30'
                                  : ret.status === 'final'
                                    ? 'bg-green-500/20 text-[var(--erp-money-positive)] border-green-500/30'
                                    : 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30'
                              }>
                                {String(ret?.status).toLowerCase() === 'void'
                                  ? 'VOID / LOCKED'
                                  : ret.status === 'final'
                                    ? 'FINAL / LOCKED'
                                    : 'Draft'}
                              </Badge>
                            </ErpDataGridCell>
                            <ErpDataGridCell align="left" className="min-w-0 self-center py-0.5">
                              {renderReturnSettlementCell(ret, originalSale ?? undefined)}
                            </ErpDataGridCell>
                            <ErpDataGridCell align="right">
                              <div className="text-sm font-semibold text-destructive tabular-nums">-Rs. {ret.total?.toLocaleString() || '0'}</div>
                            </ErpDataGridCell>
                            <ErpDataGridCell align="right" className="text-muted-foreground">{ret.items_count || ret.items?.length || 0} items</ErpDataGridCell>
                            <ErpDataGridCell align="left" className="truncate" title={ret.reason || ''}>{ret.reason || '—'}</ErpDataGridCell>
                          </ErpDataGridRow>
                        );
                      })
                  )
                ) : loading ? (
                  <div className="py-12 text-center">
                    <Loader2 size={48} className="mx-auto text-blue-500 mb-3 animate-spin" />
                    <p className="text-muted-foreground text-sm">Loading sales...</p>
                  </div>
                ) : paginatedSales.length === 0 ? (
                  <div className="py-12 text-center px-4">
                    <ShoppingCart size={48} className="mx-auto text-muted-foreground mb-3" />
                    <p className="text-muted-foreground text-sm">No sales found</p>
                    {branchId && branchId !== 'all' && sales.length === 0 ? (
                      <p className="text-amber-400/90 text-xs mt-2 max-w-lg mx-auto">
                        Filtered by the header branch. Switch the header branch to All (or the sale&apos;s branch)
                        to see sales from other locations.
                      </p>
                    ) : sales.length > 0 ? (
                      <p className="text-muted-foreground text-xs mt-2 max-w-lg mx-auto">
                        {sortedSales.length === 0
                          ? 'This company has sales, but none match the current filters. Widen the header date range, set branch to All where applicable, or clear search and column filters.'
                          : 'Try another page or adjust filters.'}
                      </p>
                    ) : (
                      <p className="text-muted-foreground text-xs mt-1 max-w-lg mx-auto">
                        Try adjusting search or filters. If you use another browser or an embedded preview, check the{' '}
                        <span className="text-muted-foreground">header date range</span> — it is saved per browser profile.
                      </p>
                    )}
                  </div>
                ) : (
                  paginatedSales.map((sale) => (
                    <ErpDataGridRow
                      key={sale.id}
                      className="relative h-11 min-w-[1400px]"
                      style={{ minHeight: '2.75rem', gridTemplateColumns: gridTemplateColumns }}
                      onMouseEnter={() => setHoveredRow(sale.id || sale.invoiceNo)}
                      onMouseLeave={() => setHoveredRow(null)}
                    >
                      {columnOrder.map(key => {
                        if (!visibleColumns[key as keyof typeof visibleColumns]) return null;
                        if (key === 'actions') {
                          return (
                            <ErpDataGridCell key="actions" align="center">
                              <div className="flex justify-center">
                              <DropdownMenu
                                open={actionsMenuSaleId === sale.id}
                                onOpenChange={(open) => setActionsMenuSaleId(open ? sale.id : null)}
                              >
                          <DropdownMenuTrigger asChild>
                            <button 
                              className={cn(
                                "w-8 h-8 rounded-lg bg-muted/50 hover:bg-accent transition-all flex items-center justify-center text-muted-foreground hover:text-foreground",
                                hoveredRow === (sale.id || sale.invoiceNo) ? "opacity-100" : "opacity-0"
                              )}
                            >
                              <MoreVertical size={16} />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-popover border-border text-popover-foreground w-52">
                            <DropdownMenuItem 
                              className="hover:bg-accent cursor-pointer"
                              onClick={() => handleSaleAction('view_details', sale)}
                            >
                              <Eye size={14} className="mr-2 text-blue-400" />
                              View Details
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className="bg-muted" />
                            <div className="px-0 py-1">
                              <SaleLifecycleMenuBlock
                                variant="menu"
                                sale={sale}
                                onPick={(a) => void runSaleLifecycleFromUi(sale, a)}
                                onAfterPick={() => setActionsMenuSaleId(null)}
                              />
                            </div>
                            <DropdownMenuSeparator className="bg-muted" />
                            {/* Edit: requires canEditSale (role_permissions sales.edit) and no return lock. RLS allows UPDATE only when created_by = auth.uid() for salesman. */}
                            {canEditSale && !(sale.hasReturn || salesWithReturns.has(sale.id)) && (
                              <DropdownMenuItem 
                                className="hover:bg-accent cursor-pointer"
                                onClick={() => {
                                  if (import.meta.env?.DEV) {
                                    console.log('[SalesPage] Edit clicked:', { canEditSale, saleId: sale.id, createdBy: (sale as any).created_by, note: 'RLS allows update only when sales.created_by = auth.uid() for salesman' });
                                  }
                                  handleSaleAction('edit', sale);
                                }}
                              >
                                <Edit size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                Edit Sale
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuItem 
                              className="hover:bg-accent cursor-pointer"
                              onClick={() => handleSaleAction('view_payments', sale)}
                            >
                              <Receipt size={14} className="mr-2 text-blue-400" />
                              View Payments
                            </DropdownMenuItem>
                            <DropdownMenuItem 
                              className="hover:bg-accent cursor-pointer"
                              onClick={() => handleSaleAction('view_ledger', sale)}
                            >
                              <Receipt size={14} className="mr-2 text-blue-400" />
                              View Ledger
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className="bg-muted" />
                            {/* Share */}
                            <DropdownMenuSub>
                              <DropdownMenuSubTrigger className="hover:bg-accent cursor-pointer text-popover-foreground">
                                <Share2 size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                Share
                              </DropdownMenuSubTrigger>
                              <DropdownMenuSubContent className="bg-popover border-border text-popover-foreground">
                                <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => handleSaleAction('share_whatsapp', sale)}>
                                  Share via WhatsApp
                                </DropdownMenuItem>
                                <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => handleSaleAction('share_pdf', sale)}>
                                  Share PDF
                                </DropdownMenuItem>
                              </DropdownMenuSubContent>
                            </DropdownMenuSub>
                            {/* Print */}
                            <DropdownMenuSub>
                              <DropdownMenuSubTrigger className="hover:bg-accent cursor-pointer text-popover-foreground">
                                <Printer size={14} className="mr-2 text-purple-400" />
                                Print
                              </DropdownMenuSubTrigger>
                              <DropdownMenuSubContent className="bg-popover border-border text-popover-foreground">
                                <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => handleSaleAction('print_a4', sale)}>
                                  Print A4 (Regular)
                                </DropdownMenuItem>
                                <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => handleSaleAction('print_thermal', sale)}>
                                  Print Thermal (80mm / 58mm)
                                </DropdownMenuItem>
                              </DropdownMenuSubContent>
                            </DropdownMenuSub>
                            <DropdownMenuItem className="hover:bg-accent cursor-pointer" onClick={() => handleSaleAction('download_pdf', sale)}>
                              <Download size={14} className="mr-2 text-blue-400" />
                              Download PDF
                            </DropdownMenuItem>
                            <DropdownMenuSeparator className="bg-muted" />
                            {/* 🎯 RECEIVE PAYMENT - Show when payment allowed */}
                            {canAddPaymentToSale(sale, getEffectiveDue(sale)) && (
                              <DropdownMenuItem 
                                className="hover:bg-accent cursor-pointer"
                                onClick={() => handleSaleAction('receive_payment', sale)}
                              >
                                <DollarSign size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                Add Payment
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator className="bg-muted" />
                            {/* 🎯 SALE RETURN: Only when final and not cancelled */}
                            {sale.status === 'final' && getEffectiveSaleStatus(sale) !== 'cancelled' && (
                              <>
                                {salesWithReturns.has(sale.id) || sale.hasReturn ? (
                                  <DropdownMenuItem 
                                    className="hover:bg-accent cursor-pointer"
                                    onClick={(e) => {
                                      e.preventDefault();
                                      setSelectedSaleForReturns(sale);
                                      setViewReturnsDialogOpen(true);
                                      setLoadingReturns(true);
                                      saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined)
                                        .then((allReturns) => {
                                          const forSale = allReturns.filter((r: any) => r.original_sale_id === sale.id);
                                          setSaleReturns(forSale);
                                        })
                                        .catch((err: any) => toast.error(err.message || 'Failed to load returns'))
                                        .finally(() => setLoadingReturns(false));
                                    }}
                                  >
                                    <RotateCcw size={14} className="mr-2 text-purple-400" />
                                    View Sale Returns
                                  </DropdownMenuItem>
                                ) : (
                                  <DropdownMenuItem 
                                    className="hover:bg-accent cursor-pointer"
                                    onClick={() => handleSaleAction('create_return', sale)}
                                  >
                                    <RotateCcw size={14} className="mr-2 text-purple-400" />
                                    Create Sale Return
                                  </DropdownMenuItem>
                                )}
                                {/* 🎯 RETURN PAYMENT / ADJUSTMENT - Only if sale has returns */}
                                {(salesWithReturns.has(sale.id) || sale.hasReturn) && (
                                  <DropdownMenuItem 
                                    className="hover:bg-accent cursor-pointer"
                                    onClick={() => handleSaleAction('return_payment', sale)}
                                  >
                                    <DollarSign size={14} className="mr-2 text-[var(--erp-money-positive)]" />
                                    Return Payment / Adjustment
                                  </DropdownMenuItem>
                                )}
                              </>
                            )}
                            {sale.hasShipment ? (
                              <DropdownMenuItem 
                                className="hover:bg-accent cursor-pointer"
                                onClick={() => handleSaleAction('update_shipping', sale)}
                              >
                                <Truck size={14} className="mr-2 text-orange-400" />
                                Update Shipping
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem 
                                className="hover:bg-accent cursor-pointer"
                                onClick={() => handleSaleAction('add_shipment', sale)}
                              >
                                <Truck size={14} className="mr-2 text-blue-400" />
                                Add Shipment
                              </DropdownMenuItem>
                            )}
                            <DropdownMenuSeparator className="bg-muted" />
                            {canCancelSale && sale.status === 'final' && getEffectiveSaleStatus(sale) !== 'cancelled' && (
                              <DropdownMenuItem 
                                className="hover:bg-accent cursor-pointer text-amber-400"
                                onClick={() => handleSaleAction('cancel_invoice', sale)}
                              >
                                <XCircle size={14} className="mr-2" />
                                Cancel Invoice
                              </DropdownMenuItem>
                            )}
                            {canDeleteSale && getEffectiveSaleStatus(sale) !== 'cancelled' && (
                              <DropdownMenuItem 
                                className="hover:bg-accent cursor-pointer text-red-400"
                                onClick={() => handleSaleAction('delete', sale)}
                              >
                                <Trash2 size={14} className="mr-2" />
                                Delete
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
                            {renderColumnCell(key, sale)}
                          </ErpDataGridCell>
                        );
                      })}
                    </ErpDataGridRow>
                  ))
                )}
          </ErpDataGridBody>
        </ErpDataGridShell>
      </div>

      {/* Pagination Footer - Fixed (sales list only) */}
      {activeMainTab === 'sales' && (
      <Pagination
        currentPage={currentPage}
        totalPages={totalPages}
        pageSize={pageSize}
        totalItems={totalCount}
        onPageChange={handlePageChange}
        onPageSizeChange={handlePageSizeChange}
        pageSizeOptions={[50, 100, 200, 500]}
        showAllOption
      />
      )}

      {/* 🎯 VIEW PAYMENTS MODAL */}
      {selectedSale && (
        <ViewPaymentsModal
          isOpen={viewPaymentsOpen}
          onClose={() => {
            setViewPaymentsOpen(false);
            setSelectedSale(null);
          }}
          invoice={{
            id: selectedSale.id,
            invoiceNo: selectedSale.invoiceNo,
            date: selectedSale.date,
            customerName: selectedSale.customerName,
            customerId: selectedSale.customer,
            total: getSaleBillableAmount(selectedSale),
            paid: selectedSale.paid,
            due: getEffectiveDue(selectedSale),
            paymentStatus: selectedSale.paymentStatus,
            payments: [], // Will be fetched dynamically in modal
            referenceType: 'sale',
            // When user can add payment (e.g. opened via Unpaid/Partial badge), ensure Add Payment shows in modal
            status: selectedSale.status,
          }}
          onAddPayment={() => {
            setViewPaymentsOpen(false);
            setPaymentDialogOpen(true);
          }}
          onEditPayment={(payment) => {
            setPaymentToEdit(payment);
            setViewPaymentsOpen(false);
            setPaymentDialogOpen(true);
          }}
          onDeletePayment={async (paymentId: string) => {
            if (!selectedSale || !paymentId) {
              throw new Error('Sale or Payment ID not found');
            }
            
            try {
              const { saleService } = await import('@/app/services/saleService');
              
              // CRITICAL FIX: Increased timeout to 30 seconds for complex delete operations
              // Delete involves: payment deletion, journal entry reversal, activity logging, balance updates
              const deletePromise = saleService.deletePayment(paymentId, selectedSale.id);
              const timeoutPromise = new Promise((_, reject) => 
                setTimeout(() => reject(new Error('Payment deletion is taking longer than expected. Please wait or try again.')), 30000)
              );
              
              await Promise.race([deletePromise, timeoutPromise]);
              
              // Refresh sales list to get updated totals
              await refreshSales();
              
              // Trigger reload in ViewSaleDetailsDrawer if open
              window.dispatchEvent(new CustomEvent('paymentAdded'));
              
              // Success message already shown in ViewPaymentsModal
            } catch (error: any) {
              console.error('[SALES PAGE] Error deleting payment:', error);
              throw new Error(error?.message || 'Failed to delete payment. Please try again.');
            }
          }}
          onRefresh={async () => {
            await refreshSales();
          }}
        />
      )}

      {/* 🎯 UNIFIED PAYMENT DIALOG (Receive Payment from Customer) */}
      {selectedSale && (
        <UnifiedPaymentDialog
          isOpen={paymentDialogOpen}
          onClose={() => {
            setPaymentDialogOpen(false);
            setPaymentToEdit(null);
            if (!viewPaymentsOpen) setViewPaymentsOpen(true);
          }}
          context="customer"
          entityName={selectedSale.customerName}
          entityId={selectedSale.customer}
          outstandingAmount={getEffectiveDue(selectedSale)}
          totalAmount={getSaleBillableAmount(selectedSale)}
          paidAmount={selectedSale.paid}
          previousPayments={(selectedSale as any).payments || []}
          referenceNo={selectedSale.invoiceNo}
          referenceId={selectedSale.id}
          customerBillRef={readSaleBillRef(selectedSale as Record<string, unknown>)}
          editMode={!!paymentToEdit}
          paymentToEdit={paymentToEdit ? {
            id: paymentToEdit.id,
            amount: paymentToEdit.amount,
            method: paymentToEdit.method,
            accountId: paymentToEdit.accountId,
            date: paymentToEdit.date,
            createdAt: paymentToEdit.createdAt,
            referenceNumber: paymentToEdit.referenceNo,
            notes: paymentToEdit.notes,
            attachments: paymentToEdit.attachments,
            parentPaymentId: (paymentToEdit as { parentPaymentId?: string }).parentPaymentId,
          } : undefined}
          onSuccess={async () => {
            toast.success(paymentToEdit ? 'Payment updated successfully' : 'Payment recorded successfully');
            await refreshSales();
            setPaymentDialogOpen(false);
            setPaymentToEdit(null);
            if (companyId && selectedSale?.id) {
              const bid = branchId === 'all' ? null : branchId ?? null;
              dispatchDataInvalidated({
                domain: 'sales',
                companyId,
                branchId: bid,
                entityId: selectedSale.id,
                reason: 'payment-recorded',
              });
            }
            window.dispatchEvent(new CustomEvent('paymentAdded'));
            const customerId = selectedSale?.customer;
            if (customerId) {
              window.dispatchEvent(new CustomEvent('ledgerUpdated', { detail: { ledgerType: 'customer', entityId: customerId } }));
            }
            if (!viewDetailsOpen) setViewPaymentsOpen(true);
          }}
        />
      )}

      {/* 🎯 UNIFIED LEDGER VIEW (includes Shipment Accounting when sale has shipments) */}
      {selectedSale && (
        <UnifiedLedgerView
          isOpen={ledgerOpen}
          onClose={() => {
            setLedgerOpen(false);
            setSelectedSale(null);
          }}
          entityType="customer"
          entityName={selectedSale.customerName}
          entityId={selectedSale.customer}
          saleId={selectedSale.id}
        />
      )}

      {/* 🎯 SHIPMENT HISTORY DRAWER */}
      <ShipmentHistoryDrawer
        isOpen={shipmentHistoryDrawerOpen}
        onClose={() => {
          setShipmentHistoryDrawerOpen(false);
          setShipmentHistoryShipmentId(null);
          setShipmentHistoryInvoiceNo('');
        }}
        shipmentId={shipmentHistoryShipmentId}
        invoiceNo={shipmentHistoryInvoiceNo}
      />
      
      {/* 🎯 DELETE CONFIRMATION DIALOG */}
      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent className="bg-background border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">Delete Sale</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              {selectedSale && (
                <>
                  Are you sure you want to delete sale <span className="font-semibold text-foreground">{selectedSale.invoiceNo}</span>?
                  <br />
                  This action cannot be undone.
                </>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-muted hover:bg-accent text-foreground border-border">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-red-600 hover:bg-red-500 text-foreground"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 🎯 CANCEL INVOICE CONFIRMATION DIALOG */}
      <AlertDialog open={cancelInvoiceDialogOpen} onOpenChange={(open) => { setCancelInvoiceDialogOpen(open); if (!open) setCancelDeductShipping(true); }}>
        <AlertDialogContent className="bg-background border-border">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-foreground">Cancel Invoice</AlertDialogTitle>
            <AlertDialogDescription asChild>
              <div className="text-muted-foreground space-y-3">
                {selectedSale && (
                  <>
                    <p>
                      Are you sure you want to cancel invoice <span className="font-semibold text-foreground">{selectedSale.invoiceNo}</span>?
                      A reversal entry will be created.
                    </p>
                    <p className="text-amber-400/90 text-sm">
                      Any linked work orders will also be cancelled (fabric/dress stock reversed, tailor production JE voided).
                    </p>
                    {(() => {
                      const saleTotal = Number(selectedSale.total) || 0;
                      const alreadyPaid = Number(selectedSale.paid) || 0;
                      const shipping = Number((selectedSale as any).shippingCharges) || 0;
                      const discount = Number((selectedSale as any).discountAmount) || 0;
                      const returnTotal = Number((selectedSale as any).returnTotal) || 0;
                      const returnDiscount = Number((selectedSale as any).returnDiscount) || 0;
                      const netCancelAmount = Math.max(0, saleTotal - returnTotal);
                      const customerRefund = Math.max(0, alreadyPaid - returnTotal - shipping);
                      return (
                        <div className="rounded-lg border border-border bg-muted/30 p-3 space-y-1.5 text-sm">
                          <div className="flex justify-between"><span>Sale Total:</span><span className="text-foreground">Rs. {saleTotal.toLocaleString()}</span></div>
                          {discount > 0 && (
                            <div className="flex justify-between"><span>Discount Given:</span><span className="text-purple-400">Rs. {discount.toLocaleString()}</span></div>
                          )}
                          <div className="flex justify-between"><span>Already Paid:</span><span className="text-foreground">Rs. {alreadyPaid.toLocaleString()}</span></div>
                          {shipping > 0 && (
                            <div className="flex justify-between"><span>Shipping Charged:</span><span className="text-amber-400">Rs. {shipping.toLocaleString()} <span className="text-xs text-muted-foreground">(non-refundable)</span></span></div>
                          )}
                          {returnTotal > 0 && (
                            <>
                              <div className="border-t border-border my-2" />
                              <div className="flex justify-between"><span>Already Returned:</span><span className="text-orange-400">Rs. {returnTotal.toLocaleString()}</span></div>
                              {returnDiscount > 0 && (
                                <div className="flex justify-between text-xs"><span className="text-muted-foreground">Return Discount Reversed:</span><span className="text-muted-foreground">Rs. {returnDiscount.toLocaleString()}</span></div>
                              )}
                            </>
                          )}
                          <div className="border-t border-border my-2" />
                          <div className="flex justify-between"><span>Net Cancel Amount:</span><span className="text-foreground">Rs. {netCancelAmount.toLocaleString()}</span></div>
                          {shipping > 0 && (
                            <div className="flex justify-between text-xs"><span className="text-muted-foreground">Less Shipping (non-refundable):</span><span className="text-muted-foreground">- Rs. {shipping.toLocaleString()}</span></div>
                          )}
                          <div className="flex justify-between font-semibold text-base pt-1">
                            <span>Customer Refund Due:</span>
                            <span className="text-emerald-400 bg-emerald-500/10 px-2 py-0.5 rounded">Rs. {customerRefund.toLocaleString()}</span>
                          </div>
                        </div>
                      );
                    })()}
                  </>
                )}
              </div>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-muted hover:bg-accent text-foreground border-border" disabled={cancellingInvoice}>
              Keep Invoice
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={handleCancelInvoice}
              disabled={cancellingInvoice}
              className="bg-amber-600 hover:bg-amber-500 text-foreground"
            >
              {cancellingInvoice ? 'Cancelling...' : 'Cancel Invoice & Process Refund'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      
      {/* 🎯 VIEW SALE DETAILS DRAWER */}
      {selectedSale && (
        <ViewSaleDetailsDrawer
          isOpen={viewDetailsOpen}
          onClose={() => {
            setViewDetailsOpen(false);
            setSelectedSale(null);
            setInvoicePrintType(null);
          }}
          saleId={selectedSale.id}
          initialPrintType={invoicePrintType}
          onEdit={() => {
            setViewDetailsOpen(false);
            handleSaleAction('edit', selectedSale);
          }}
          onDelete={() => {
            setViewDetailsOpen(false);
            handleSaleAction('delete', selectedSale);
          }}
          onAddPayment={() => {
            setViewDetailsOpen(false);
            handleSaleAction('receive_payment', selectedSale);
          }}
        />
      )}

      {/* 🎯 ADD SHIPMENT – same ShipmentModal as SaleForm (PART 3, PART 4) */}
      {addShipmentSaleId && selectedSale?.id === addShipmentSaleId && companyId && (() => {
        const shipmentSale = sales.find((s) => s.id === addShipmentSaleId);
        const branchIdForShipment =
          shipmentSale?.branchId ?? (branchId !== 'all' ? branchId : branches[0]?.id);
        if (!branchIdForShipment) return null;
        return (
          <ShipmentModal
            open={true}
            onClose={() => setAddShipmentSaleId(null)}
            saleId={addShipmentSaleId}
            companyId={companyId}
            branchId={branchIdForShipment}
            invoiceNo={selectedSale.invoiceNo}
            onSaved={async () => {
              await refreshSales();
              setAddShipmentSaleId(null);
            }}
            performedBy={user?.id}
          />
        );
      })()}

      {/* 🎯 SALE RETURN FORM (create: saleId only; edit: saleId + returnId for draft) */}
      {saleReturnFormOpen && saleReturnSaleId && (
        <SaleReturnForm
          saleId={saleReturnSaleId}
          returnId={saleReturnEditId}
          onClose={() => {
            setSaleReturnFormOpen(false);
            setSaleReturnSaleId(null);
            setSaleReturnEditId(null);
          }}
          onSuccess={async () => {
            await refreshSales();
            setSaleReturnEditId(null);
            if (companyId) {
              try {
                const returns = await saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined);
                const saleIdsWithReturns = new Set<string>();
                returns.forEach((ret: any) => {
                  if (ret.original_sale_id && String(ret.status).toLowerCase() === 'final') saleIdsWithReturns.add(ret.original_sale_id);
                });
                setSalesWithReturns(saleIdsWithReturns);
                setSaleReturnsList(returns);
              } catch (error) {
                console.error('[SALES PAGE] Error reloading sales with returns:', error);
              }
            }
          }}
        />
      )}

      {/* 🎯 STANDALONE SALE RETURN (no invoice) */}
      {standaloneReturnFormOpen && (
        <StandaloneSaleReturnForm
          open={standaloneReturnFormOpen}
          onClose={() => setStandaloneReturnFormOpen(false)}
          onSuccess={async () => {
            await refreshSales();
            if (companyId) {
              try {
                const returns = await saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined);
                const saleIdsWithReturns = new Set<string>();
                returns.forEach((ret: any) => {
                  if (ret.original_sale_id && String(ret.status).toLowerCase() === 'final') saleIdsWithReturns.add(ret.original_sale_id);
                });
                setSalesWithReturns(saleIdsWithReturns);
                setSaleReturnsList(returns);
              } catch (error) {
                console.error('[SALES PAGE] Error reloading returns:', error);
              }
            }
          }}
        />
      )}

      {/* 🎯 RETURN PAYMENT / ADJUSTMENT DIALOG */}
      {returnPaymentDialogOpen && returnPaymentSaleId && (
        <ReturnPaymentAdjustment
          saleId={returnPaymentSaleId}
          isOpen={returnPaymentDialogOpen}
          onClose={() => {
            setReturnPaymentDialogOpen(false);
            setReturnPaymentSaleId(null);
          }}
          onSuccess={async () => {
            await refreshSales();
            await loadSalesWithReturns();
          }}
        />
      )}

      {/* 🎯 UPDATE SHIPPING DIALOG — Courier, Tracking, Status; saves to sale_shipments + shipment_history */}
      <Dialog open={shippingDialogOpen} onOpenChange={(open) => { setShippingDialogOpen(open); if (!open) setUpdateShippingLoadedShipmentId(null); }}>
        <DialogContent className="bg-popover border-border text-popover-foreground">
          <DialogHeader>
            <DialogTitle>Update Shipping</DialogTitle>
          </DialogHeader>
          {selectedSale && (
            <div className="space-y-4">
              <div className="text-sm text-muted-foreground">
                Invoice: <span className="font-semibold text-blue-400">{selectedSale.invoiceNo}</span>
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium">Courier</Label>
                <Input
                  className="bg-muted border-border text-foreground"
                  value={updateShippingForm.courierName}
                  onChange={(e) => setUpdateShippingForm((f) => ({ ...f, courierName: e.target.value }))}
                  placeholder="Courier name"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium">Tracking Number</Label>
                <Input
                  className="bg-muted border-border text-foreground"
                  value={updateShippingForm.trackingId}
                  onChange={(e) => setUpdateShippingForm((f) => ({ ...f, trackingId: e.target.value }))}
                  placeholder="Tracking ID"
                />
              </div>
              <div className="space-y-2">
                <Label className="text-sm font-medium">Shipment Status</Label>
                <Select
                  value={updateShippingForm.shipmentStatus}
                  onValueChange={(v) => setUpdateShippingForm((f) => ({ ...f, shipmentStatus: v }))}
                >
                  <SelectTrigger className="bg-muted border-border text-foreground">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-background border-border">
                    {SHIPMENT_STATUS_OPTIONS.map((opt) => (
                      <SelectItem key={opt} value={opt} className="text-foreground focus:bg-accent">
                        {opt}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setShippingDialogOpen(false)}
              className="bg-muted hover:bg-accent text-foreground border-border"
            >
              Cancel
            </Button>
            <Button
              onClick={handleUpdateShippingSubmit}
              disabled={updateShippingSaving || !selectedSale?.firstShipmentId}
              className="bg-indigo-600 hover:bg-indigo-500 text-foreground"
            >
              {updateShippingSaving ? 'Saving…' : 'Save'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 🎯 VIEW SALE RETURNS DIALOG */}
      <Dialog open={viewReturnsDialogOpen} onOpenChange={setViewReturnsDialogOpen}>
        <DialogContent className="bg-popover border-border text-popover-foreground max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <RotateCcw size={20} className="text-purple-400" />
              Sale Returns for {selectedSaleForReturns?.invoiceNo}
            </DialogTitle>
          </DialogHeader>
          {loadingReturns ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="animate-spin text-blue-400" size={24} />
            </div>
          ) : saleReturns.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              No returns found for this sale.
            </div>
          ) : (
            <div className="space-y-4">
              {saleReturns.map((ret: any) => (
                <div key={ret.id} className="bg-muted/30 border border-border rounded-lg p-4">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-foreground">Return #{ret.return_no || ret.id?.slice(0, 8)}</span>
                        <Badge
                          className={
                            String(ret?.status).toLowerCase() === 'void'
                              ? 'bg-gray-500/20 text-muted-foreground border-gray-500/30'
                              : ret.status === 'final'
                                ? 'bg-green-500/20 text-[var(--erp-money-positive)] border-green-500/30'
                                : 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30'
                          }
                        >
                          {String(ret?.status).toLowerCase() === 'void'
                            ? 'VOID / LOCKED'
                            : ret.status === 'final'
                              ? 'FINAL / LOCKED'
                              : ret.status || 'Draft'}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        Date: {(() => {
                          const dt = formatDateAndTime(ret.return_date || ret.created_at);
                          return `${dt.date} ${dt.time}`;
                        })()}
                      </p>
                    </div>
                    <div className="text-right">
                      <p className="text-sm font-semibold text-red-400">-Rs. {ret.total?.toLocaleString() || '0'}</p>
                    </div>
                  </div>
                  {ret.items && ret.items.length > 0 && (
                    <div className="mt-3 pt-3 border-t border-border">
                      <p className="text-xs text-muted-foreground mb-2">Returned Items:</p>
                      <div className="space-y-1">
                        {ret.items.map((item: any, idx: number) => (
                          <div key={idx} className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">{item.product_name} {item.sku ? `(${item.sku})` : ''}</span>
                            <span className="text-muted-foreground">Qty: {item.quantity} × Rs. {item.unit_price?.toLocaleString() || '0'}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  {ret.reason && (
                    <div className="mt-2 pt-2 border-t border-border">
                      <p className="text-xs text-muted-foreground">Reason:</p>
                      <p className="text-sm text-muted-foreground">{ret.reason}</p>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setViewReturnsDialogOpen(false)}
              className="bg-muted hover:bg-accent text-foreground border-border"
            >
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 🎯 ATTACHMENTS VIEWER - Shared Component */}
      {attachmentsDialogList && (
        <AttachmentViewer
          attachments={attachmentsDialogList}
          isOpen={!!attachmentsDialogList}
          onClose={() => setAttachmentsDialogList(null)}
        />
      )}

      {/* View Return Details Dialog */}
      {selectedReturn && (
        <Dialog open={viewReturnDetailsOpen} onOpenChange={setViewReturnDetailsOpen}>
          <DialogContent className="bg-background border-border text-foreground !w-[800px] !max-w-[800px] sm:!max-w-[800px] max-h-[90vh] overflow-y-auto">
            <DialogHeader className="border-b border-border pb-4">
              <DialogTitle className="text-2xl font-bold text-foreground flex items-center gap-2">
                <div className="w-10 h-10 rounded-lg bg-purple-500/20 flex items-center justify-center">
                  <RotateCcw size={20} className="text-purple-400" />
                </div>
                <div>
                  <div>Return Details</div>
                  <div className="text-sm font-mono text-purple-400 font-normal">{selectedReturn.return_no || `RET-${selectedReturn.id?.slice(0, 8).toUpperCase()}`}</div>
                </div>
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-6 mt-4">
              {/* Return Header Info */}
              <div className="grid grid-cols-2 gap-4 p-4 bg-muted/40 rounded-lg border border-border">
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Return Date</p>
                  <p className="text-sm text-foreground font-medium">{formatDateAndTime(selectedReturn.return_date || selectedReturn.created_at).date} {formatDateAndTime(selectedReturn.return_date || selectedReturn.created_at).time}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Status</p>
                  <Badge className={selectedReturn.status === 'final' ? 'bg-green-500/20 text-[var(--erp-money-positive)] border-green-500/30' : 'bg-yellow-500/20 text-yellow-400 border-yellow-500/30'}>
                    {selectedReturn.status === 'final' ? 'FINAL / LOCKED' : 'Draft'}
                  </Badge>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Customer</p>
                  <p className="text-sm text-foreground font-medium">{selectedReturn.customer_name}</p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground uppercase mb-1">Location</p>
                  <p className="text-sm text-foreground">{branchMap.get(selectedReturn.branch_id) || '—'}</p>
                </div>
                {selectedReturn.original_sale_id && (
                  <div>
                    <p className="text-xs text-muted-foreground uppercase mb-1">Original Sale</p>
                    <button
                      onClick={() => {
                        const sale = sales.find(s => s.id === selectedReturn.original_sale_id);
                        if (sale) {
                          setViewReturnDetailsOpen(false);
                          setSelectedSale(sale);
                          setViewDetailsOpen(true);
                        }
                      }}
                      className="text-sm text-blue-400 hover:text-blue-300 hover:underline font-mono"
                    >
                      {sales.find(s => s.id === selectedReturn.original_sale_id)?.invoiceNo || `Sale ID: ${selectedReturn.original_sale_id.slice(0, 8)}`}
                    </button>
                  </div>
                )}
                {selectedReturn.reason && (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground uppercase mb-1">Reason</p>
                    <p className="text-sm text-foreground">{selectedReturn.reason}</p>
                  </div>
                )}
                {selectedReturn.notes && (
                  <div className="col-span-2">
                    <p className="text-xs text-muted-foreground uppercase mb-1">Notes</p>
                    <p className="text-sm text-muted-foreground">{selectedReturn.notes}</p>
                  </div>
                )}
              </div>

              {/* Return Items */}
              <div>
                <h3 className="text-lg font-semibold text-foreground mb-3">Return Items</h3>
                {selectedReturn.items && selectedReturn.items.length > 0 ? (
                  <div className="bg-muted/40 border border-border rounded-lg overflow-hidden">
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
                        {selectedReturn.items.map((item: any, idx: number) => (
                          <tr key={idx} className="hover:bg-secondary transition-colors">
                            <td className="px-4 py-3 text-sm text-foreground">{item.product_name}</td>
                            <td className="px-4 py-3 text-sm text-muted-foreground font-mono">{item.sku}</td>
                            <td className="px-4 py-3 text-sm text-muted-foreground text-center">{item.quantity}</td>
                            <td className="px-4 py-3 text-sm text-muted-foreground text-right tabular-nums">Rs. {item.unit_price?.toLocaleString() || '0'}</td>
                            <td className="px-4 py-3 text-sm font-semibold text-red-400 text-right tabular-nums">-Rs. {item.total?.toLocaleString() || '0'}</td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot className="bg-secondary border-t border-border">
                        <tr>
                          <td colSpan={4} className="px-4 py-3 text-sm font-semibold text-muted-foreground text-right">Total Return Amount:</td>
                          <td className="px-4 py-3 text-lg font-bold text-red-400 text-right tabular-nums">-Rs. {selectedReturn.total?.toLocaleString() || '0'}</td>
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
            <DialogFooter className="mt-6 border-t border-border pt-4">
              <Button
                variant="outline"
                onClick={() => setViewReturnDetailsOpen(false)}
                className="border-border text-muted-foreground hover:text-foreground hover:bg-accent"
              >
                Close
              </Button>
              <Button
                onClick={async () => {
                  if (!selectedSale) return;
                  try {
                    const returns = await saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined);
                    const saleReturns = returns.filter(r => r.original_sale_id === selectedSale.id);
                    if (saleReturns.length > 0) {
                      const fullReturn = await saleReturnService.getSaleReturnById(saleReturns[0].id, companyId);
                      setSelectedReturnForPrint(fullReturn);
                      setPrintReturnOpen(true);
                    } else {
                      toast.error('No returns found for this sale');
                    }
                  } catch (error: any) {
                    console.error('[SalesPage] Error loading return for print:', error);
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

      {/* Delete Return Confirmation Dialog */}
      <AlertDialog open={deleteReturnDialogOpen} onOpenChange={setDeleteReturnDialogOpen}>
        <AlertDialogContent className="bg-popover border-border text-popover-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Return?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              Are you sure you want to delete return <span className="font-semibold text-foreground">{returnToDelete?.return_no || `RET-${returnToDelete?.id?.slice(0, 8).toUpperCase()}`}</span>?
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-border text-muted-foreground hover:text-foreground hover:bg-accent">
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (!returnToDelete || !companyId) return;
                try {
                  await saleReturnService.deleteSaleReturn(returnToDelete.id, companyId);
                  toast.success('Return deleted successfully');
                  setDeleteReturnDialogOpen(false);
                  setReturnToDelete(null);
                  const returns = await saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined);
                  setSaleReturnsList(returns);
                  const saleIdsWithReturns = new Set<string>();
                  returns.forEach((r: any) => {
                    if (r.original_sale_id && String(r.status).toLowerCase() === 'final') saleIdsWithReturns.add(r.original_sale_id);
                  });
                  setSalesWithReturns(saleIdsWithReturns);
                } catch (error: any) {
                  toast.error(error.message || 'Failed to delete return');
                }
              }}
              className="bg-red-600 hover:bg-red-700 text-foreground"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Void Return Confirmation Dialog — standard method when return was saved by mistake */}
      <AlertDialog open={voidReturnDialogOpen} onOpenChange={(open) => { setVoidReturnDialogOpen(open); if (!open) setReturnToVoid(null); }}>
        <AlertDialogContent className="bg-popover border-border text-popover-foreground">
          <AlertDialogHeader>
            <AlertDialogTitle>Void / Cancel Return?</AlertDialogTitle>
            <AlertDialogDescription className="text-muted-foreground">
              This will <span className="font-semibold text-amber-400">void / cancel</span> return{' '}
              <span className="font-semibold text-foreground">{returnToVoid?.return_no || `RET-${returnToVoid?.id?.slice(0, 8).toUpperCase()}`}</span>
              — same idea as purchase returns: stock is reversed (goods go back out as if the return did not land), settlement is reversed in the ledger where posted, and the document is marked{' '}
              <span className="font-semibold text-gray-200">void</span> and <span className="font-semibold text-gray-200">locked</span> (no edit / no delete; audit trail kept). Continue?
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="border-border text-muted-foreground hover:text-foreground hover:bg-accent" disabled={voidingReturn}>
              Cancel
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={async () => {
                if (!returnToVoid || !companyId) return;
                setVoidingReturn(true);
                try {
                  const vr = await saleReturnService.voidSaleReturn(
                    returnToVoid.id,
                    companyId,
                    branchId === 'all' ? undefined : branchId,
                    undefined
                  );
                  if (vr.alreadyVoided) {
                    toast.message('Return already cancelled — no further action applied.');
                  } else {
                    toast.success('Return voided successfully. Stock reversed and settlement posted to the ledger.');
                  }
                  setVoidReturnDialogOpen(false);
                  setReturnToVoid(null);
                  const returns = await saleReturnService.getSaleReturns(companyId, branchId === 'all' ? undefined : branchId || undefined);
                  setSaleReturnsList(returns);
                  const saleIdsWithReturns = new Set<string>();
                  returns.forEach((r: any) => {
                    if (r.original_sale_id && String(r.status).toLowerCase() === 'final') saleIdsWithReturns.add(r.original_sale_id);
                  });
                  setSalesWithReturns(saleIdsWithReturns);
                } catch (error: any) {
                  toast.error(error.message || 'Failed to void return');
                } finally {
                  setVoidingReturn(false);
                }
              }}
              className="bg-amber-600 hover:bg-amber-700 text-foreground"
            >
              {voidingReturn ? 'Voiding…' : 'Void Return'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Sale Return Print Dialog */}
      {selectedReturnForPrint && printReturnOpen && (
        <SaleReturnPrintLayout
          saleReturn={selectedReturnForPrint}
          onClose={() => {
            setPrintReturnOpen(false);
            setSelectedReturnForPrint(null);
          }}
        />
      )}
    </ErpPage>
  );
};