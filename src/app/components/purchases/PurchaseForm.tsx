import React, { useState, useRef, useEffect, useMemo } from 'react';
import { 
  X, 
  Search, 
  Plus, 
  Trash2, 
  Calendar as CalendarIcon, 
  Save, 
  CreditCard, 
  Banknote,
  FileText,
  User,
  Package,
  ArrowRight,
  Check, 
  ChevronsUpDown,
  Box,
  Layers,
  Ruler,
  Wallet,
  ArrowDownCircle,
  AlertCircle,
  ShoppingBag,
  DollarSign,
  Truck,
  Percent,
  UserCheck,
  Printer,
  Paperclip,
  Upload,
  Palette,
  Scissors,
  Sparkles,
  Lock,
  Hash
} from 'lucide-react';
import { cn, formatDateWithTimezone } from "../ui/utils";
import { Button } from "../ui/button";
import { Input } from "../ui/input";
import { Label } from "../ui/label";
import { Separator } from "../ui/separator";
import { Badge } from "../ui/badge";
import { DateTimePicker, dateToDateTimePickerValue, dateTimePickerValueToDate } from "../ui/DateTimePicker";
import { SearchableSelect } from "../ui/searchable-select";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../ui/select";
import {
    Command,
    CommandEmpty,
    CommandGroup,
    CommandInput,
    CommandItem,
    CommandList,
  } from "../ui/command";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../ui/dropdown-menu";
import {
    Popover,
    PopoverContent,
    PopoverTrigger,
} from "../ui/popover";
import { PackingDetails } from '../transactions/PackingEntryModal';
import { toast } from "sonner";
import { BranchSelector } from '@/app/components/layout/BranchSelector';
import { PurchaseItemsSection } from './PurchaseItemsSection';
import { PaymentAttachments, PaymentAttachment } from '../payments/PaymentAttachments';
import { useSupabase } from '@/app/context/SupabaseContext';
import { useCheckPermission } from '@/app/hooks/useCheckPermission';
import { useSettings } from '@/app/context/SettingsContext';
import { formatCurrency } from '@/app/utils/formatCurrency';
import {
    basePkrToForeign,
    foreignToBasePkr,
    isForeignImportCurrency,
    labelForImportCurrency,
    normalizeImportDocCurrency,
    resolveActiveImportCurrencies,
    type ImportDocCurrency,
} from '@/app/lib/importFxHelpers';
import { rankProductSearchHit, preferExactSkuHits, PRODUCT_SEARCH_RESULT_CAP } from '@/app/utils/productSearchRank';
import { contactService } from '@/app/services/contactService';
import { productService } from '@/app/services/productService';
import { branchService } from '@/app/services/branchService';
import { purchaseService } from '@/app/services/purchaseService';
import { inventoryService } from '@/app/services/inventoryService';
import { usePurchases } from '@/app/context/PurchaseContext';
import { useNavigation } from '@/app/context/NavigationContext';
import { useDocumentNumbering } from '@/app/hooks/useDocumentNumbering';
import { documentNumberService } from '@/app/services/documentNumberService';
import { Loader2 } from 'lucide-react';
import { format, parseISO } from "date-fns";
import {
    AlertDialog,
    AlertDialogContent,
    AlertDialogDescription,
    AlertDialogFooter,
    AlertDialogHeader,
    AlertDialogTitle,
    AlertDialogCancel,
} from "@/app/components/ui/alert-dialog";
import { UnifiedPaymentDialog } from '@/app/components/shared/UnifiedPaymentDialog';
import { prepareAttachmentFilesForUpload, RAW_IMAGE_PROCESS_CAP_BYTES } from '@/app/utils/imageCompression';
import { handleAttachmentPaste } from '@/app/utils/pasteAttachmentFiles';
import { uploadPurchaseAttachments, MAX_FILE_SIZE_BYTES as ATTACHMENT_MAX_BYTES } from '@/app/utils/uploadTransactionAttachments';

interface PurchaseItem {
    id: number;
    productId: number | string;
    name: string;
    sku: string;
    price: number;
    /** Foreign unit price when document currency is FC (currency-first entry). */
    foreignUnitPrice?: number;
    qty: number;
    receivedQty?: number;
    // Standard Variation Fields
    size?: string;
    color?: string;
    variationId?: string; // Variation UUID for database
    // Standard Packing Fields (Wholesale)
    thaans?: number;
    meters?: number;
    packingDetails?: PackingDetails;
    // Stock and Purchase Info
    stock?: number;
    lastPurchasePrice?: number;
    lastSupplier?: string;
    // UI State
    showVariations?: boolean; // Flag to show variation selector inline
    selectedVariationId?: string; // Currently selected variation ID
}

interface PartialPayment {
    id: string;
    method: 'cash' | 'bank' | 'Mobile Wallet';
    amount: number;
    reference?: string;
    notes?: string;
    attachments?: PaymentAttachment[];
}

interface ExtraExpense {
    id: string;
    type: 'freight' | 'loading' | 'unloading' | 'customs' | 'other';
    amount: number;
    notes?: string;
}

interface PurchaseFormProps {
  purchase?: any; // Purchase data for edit mode
  onClose: () => void;
}

const PURCHASE_FORM_BOOTSTRAP_TTL_MS = 45_000;
const purchaseFormBootstrapCache = new Map<
  string,
  {
    ts: number;
    suppliers: any[];
    products: any[];
  }
>();

export const PurchaseForm = ({ purchase: initialPurchase, onClose }: PurchaseFormProps) => {
    // Supabase & Context
    const { companyId, branchId: contextBranchId, supabaseClient, requiresBranchSelection } = useSupabase();
    const { inventorySettings, company, accountingSettings } = useSettings();
    const multiCurrencyEnabled = accountingSettings?.multiCurrencyEnabled === true;
    const activeCurrencies = useMemo(
      () => resolveActiveImportCurrencies(accountingSettings),
      [accountingSettings]
    );
    const { canManageSettings } = useCheckPermission();
    const enablePacking = inventorySettings.enablePacking;
    // Permission-based: settings access allows branch selection (was role === 'admin')
    const isAdmin = canManageSettings;
    const { createPurchase, updatePurchase, refreshPurchases } = usePurchases();
    const { openDrawer, activeDrawer, createdContactId, createdContactType, setCreatedContactId, createdProduct, setCreatedProduct, openPackingModal } = useNavigation();
    const { generateDocumentNumber } = useDocumentNumbering();
    const dataLoadedRef = useRef(false);

    useEffect(() => {
        dataLoadedRef.current = false;
    }, [companyId]);
    
    // STEP 1: Detect edit mode - check for purchase ID in multiple possible fields
    // CRITICAL FIX: Database uses UUID, but frontend might pass numeric id
    // Priority: uuid (database UUID) > id (if it's a valid UUID string) > purchaseId
    let purchaseId: string | null = null;
    if (initialPurchase?.uuid) {
        purchaseId = initialPurchase.uuid;
    } else if (initialPurchase?.id) {
        // Check if id is a UUID (contains dashes) or numeric
        const idStr = String(initialPurchase.id);
        if (idStr.includes('-') && idStr.length > 30) {
            // Looks like a UUID
            purchaseId = idStr;
        } else {
            // Numeric ID - this won't work with UUID database, log warning
            console.warn('[PURCHASE FORM] Numeric purchase ID detected, but database expects UUID. Purchase might not load correctly.');
        }
    } else if (initialPurchase?.purchaseId) {
        purchaseId = initialPurchase.purchaseId;
    }
    const isEditMode = Boolean(purchaseId);
    
    // State to track loaded purchase data from backend
    const [loadedPurchaseData, setLoadedPurchaseData] = useState<any>(null);
    
    // Data State
    const [suppliers, setSuppliers] = useState<Array<{ id: number | string; name: string; dueBalance: number }>>([]);
    const [products, setProducts] = useState<Array<{ id: number | string; name: string; sku: string; price: number; stock: number; lastPurchasePrice?: number; lastSupplier?: string; hasVariations: boolean; needsPacking: boolean; variations?: Array<{ id: string; attributes?: Record<string, unknown>; size?: string; color?: string }> }>>([]);
    /** Edit mode: variations for products in loaded purchase (so strip has options even before products list loads) */
    const [editModeProductVariations, setEditModeProductVariations] = useState<Record<string, Array<{ id?: string; size?: string; color?: string; sku?: string; price?: number; stock?: number; attributes?: Record<string, unknown> }>>>({});
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const submitInProgressRef = useRef(false);
    
    // Header State
    const [supplierId, setSupplierId] = useState("");
    const [supplierSearchOpen, setSupplierSearchOpen] = useState(false);
    const [supplierSearchTerm, setSupplierSearchTerm] = useState("");
    const [purchaseDate, setPurchaseDate] = useState<Date>(new Date());
    const [refNumber, setRefNumber] = useState(""); // Reference number (optional, user-entered)
    const [poNumber, setPoNumber] = useState<string>(""); // Auto-generated PO number (read-only)
    /** Phase 0 import FX: document currency + rate → PKR line prices (no new DB columns). */
    const [documentCurrency, setDocumentCurrency] = useState<ImportDocCurrency>('PKR');
    const [fxRateToBase, setFxRateToBase] = useState<number>(1);
    
    // Add Supplier Modal State - REMOVED (using GlobalDrawer contact form instead)
    
    // Branch State
    const [branchId, setBranchId] = useState<string>(contextBranchId || '');
    const [branches, setBranches] = useState<Branch[]>([]);
    const [branchDropdownOpen, setBranchDropdownOpen] = useState(false);
    
    // Items List State
    const [items, setItems] = useState<PurchaseItem[]>([]);
    
    // --- New Entry Row State (The "Stage") ---
    const [productSearchOpen, setProductSearchOpen] = useState(false);
    const [productSearchTerm, setProductSearchTerm] = useState("");
    const [pendingProduct, setPendingProduct] = useState<any | null>(null);
    const [pendingQty, setPendingQty] = useState<number>(1);
    const [pendingPrice, setPendingPrice] = useState<number>(0);
    // Standard Variation States
    const [pendingSize, setPendingSize] = useState<string>("");
    const [pendingColor, setPendingColor] = useState<string>("");
    // Standard Packing States
    const [pendingThaans, setPendingThaans] = useState<number>(0);
    const [pendingMeters, setPendingMeters] = useState<number>(0);
    
    // Focus Refs
    const searchInputRef = useRef<HTMLInputElement>(null);
    const qtyInputRef = useRef<HTMLInputElement>(null);
    const priceInputRef = useRef<HTMLInputElement>(null);
    const addBtnRef = useRef<HTMLButtonElement>(null);
    
    // Keyboard navigation state - tracks last added item for auto-focus
    const [lastAddedItemId, setLastAddedItemId] = useState<number | null>(null);
    
    // Refs for item inputs (keyed by item ID)
    const itemQtyRefs = useRef<Record<number, HTMLInputElement | null>>({});
    const itemPriceRefs = useRef<Record<number, HTMLInputElement | null>>({});
    const itemVariationRefs = useRef<Record<number, HTMLButtonElement | null>>({});

    // Payment State
    const [partialPayments, setPartialPayments] = useState<PartialPayment[]>([]);
    const [paymentChoiceDialogOpen, setPaymentChoiceDialogOpen] = useState(false);
    const [pendingSaveAction, setPendingSaveAction] = useState<{ print: boolean } | null>(null);
    const [savedPurchaseIdForPayment, setSavedPurchaseIdForPayment] = useState<string | null>(null);
    const [unifiedPaymentDialogOpen, setUnifiedPaymentDialogOpen] = useState(false);
    
    // Payment Form State
    const [newPaymentMethod, setNewPaymentMethod] = useState<'cash' | 'bank' | 'Mobile Wallet'>('cash');
    const [newPaymentAmount, setNewPaymentAmount] = useState<number>(0);
    const [newPaymentReference, setNewPaymentReference] = useState<string>("");
    
    // Payment Attachments State
    const [paymentAttachments, setPaymentAttachments] = useState<PaymentAttachment[]>([]);
    // Purchase-level attachments (bill, etc.) – uploaded in form, included when user records payment
    const [purchaseAttachmentFiles, setPurchaseAttachmentFiles] = useState<File[]>([]);
    const [isProcessingPurchaseAttachments, setIsProcessingPurchaseAttachments] = useState(false);
    const purchaseAttachmentInputRef = useRef<HTMLInputElement>(null);

    // Extra Expenses State
    const [extraExpenses, setExtraExpenses] = useState<ExtraExpense[]>([]);
    const [newExpenseType, setNewExpenseType] = useState<'freight' | 'loading' | 'unloading' | 'customs' | 'other'>('freight');
    const [newExpenseAmount, setNewExpenseAmount] = useState<number>(0);
    const [newExpenseNotes, setNewExpenseNotes] = useState<string>("");

    // Discount State
    const [discountType, setDiscountType] = useState<'percentage' | 'fixed'>('percentage');
    const [discountValue, setDiscountValue] = useState<number>(0);

    // Status State
    const [purchaseStatus, setPurchaseStatus] = useState<'draft' | 'ordered' | 'received' | 'final'>('draft');
    const [statusOpen, setStatusOpen] = useState(false);

    // Packing Modal State - Now using global modal via NavigationContext
    const [activePackingItemId, setActivePackingItemId] = useState<number | null>(null);

    // Calculations
    const subtotal = items.reduce((sum, item) => sum + (item.price * item.qty), 0);
    const expensesTotal = extraExpenses.reduce((sum, exp) => sum + exp.amount, 0);
    
    // Calculate discount amount
    const discountAmount = discountType === 'percentage' 
        ? (subtotal * discountValue) / 100 
        : discountValue;
    
    // Calculate total after discount and expenses
    const afterDiscountTotal = subtotal - discountAmount + expensesTotal;
    const totalAmount = afterDiscountTotal;

    const fxMode = multiCurrencyEnabled && isForeignImportCurrency(documentCurrency);
    const currencyLabel = labelForImportCurrency(documentCurrency, activeCurrencies);
    const foreignSubtotal = fxMode
        ? items.reduce((sum, item) => sum + (Number(item.foreignUnitPrice) || 0) * item.qty, 0)
        : null;
    const foreignTotalEstimate = foreignSubtotal; // goods FC only; expenses stay PKR
    const foreignGrandDisplay = foreignTotalEstimate;

    // Automatic Payment Status Detection
    const totalPaid = partialPayments.reduce((sum, p) => sum + p.amount, 0);
    const balanceDue = totalAmount - totalPaid;
    const foreignDueDisplay =
        fxMode && fxRateToBase > 0
            ? Math.max(
                  0,
                  (foreignTotalEstimate ?? 0) - (basePkrToForeign(totalPaid, fxRateToBase) ?? 0)
              )
            : null;
    
    // Auto-detect payment status
    // CRITICAL FIX: Use 'unpaid' instead of 'credit' to match database enum (paid, partial, unpaid)
    const paymentStatus = totalPaid === 0 ? 'unpaid' : totalPaid >= totalAmount ? 'paid' : 'partial';

    const getSupplierName = () => suppliers.find(s => s.id.toString() === supplierId)?.name || "Select Supplier";

    const selectedSupplierDue = suppliers.find(s => s.id.toString() === supplierId)?.dueBalance ?? 0;
    // STEP 2 FIX: Payment enabled for both 'received' and 'final' status
    const isPaymentEnabled = purchaseStatus === 'received' || purchaseStatus === 'final';
    const isFinal = purchaseStatus === 'final';

    // STEP 2 FIX: When status changes away from Received/Final: clear temp payments
    useEffect(() => {
        if (purchaseStatus !== 'received' && purchaseStatus !== 'final') {
            setPartialPayments([]);
            setNewPaymentAmount(0);
            setNewPaymentReference('');
            setPaymentAttachments([]);
        }
    }, [purchaseStatus]);

    // Format supplier due balance as currency; green = they owe us, red = we owe them
    const formatDueBalanceCompact = (due: number) => {
        const currency = company?.currency || 'Rs';
        if (due === 0) return formatCurrency(0, currency);
        if (due < 0) return `-${formatCurrency(Math.abs(due), currency)}`;
        return formatCurrency(due, currency);
    };
    const getDueBalanceColor = (due: number) => {
        if (due < 0) return 'text-[var(--erp-money-positive)]'; // Supplier owes us (credit)
        if (due > 0) return 'text-red-400';   // We owe supplier
        return 'text-muted-foreground';
    };


    // Status helper functions
    const getStatusColor = () => {
        switch(purchaseStatus) {
            case 'draft': return 'text-muted-foreground bg-muted/30 border-border';
            case 'ordered': return 'text-yellow-500 bg-yellow-900/20 border-yellow-600/50';
            case 'received': return 'text-blue-500 bg-blue-900/20 border-blue-600/50';
            case 'final': return 'text-green-500 bg-green-900/20 border-green-600/50';
            default: return 'text-muted-foreground bg-muted/30 border-border';
        }
    };
    const getStatusChipColor = () => {
        switch(purchaseStatus) {
            case 'draft': return 'bg-gray-500/20 text-muted-foreground border-gray-600/50';
            case 'ordered': return 'bg-yellow-500/20 text-yellow-400 border-yellow-600/50';
            case 'received': return 'bg-blue-500/20 text-blue-400 border-blue-600/50';
            case 'final': return 'bg-green-500/20 text-[var(--erp-money-positive)] border-green-600/50';
            default: return 'bg-gray-500/20 text-muted-foreground border-gray-600/50';
        }
    };

    const getStatusIcon = () => {
        switch(purchaseStatus) {
            case 'draft': return <FileText size={14} />;
            case 'ordered': return <ShoppingBag size={14} />;
            case 'received': return <Box size={14} />;
            case 'final': return <Check size={14} />;
            default: return <FileText size={14} />;
        }
    };

    // Display purchase number: actual when editing, generated safe number when new
    const displayPurchaseNumber = useMemo(() => {
        if (initialPurchase?.po_no || initialPurchase?.purchaseNo || initialPurchase?.poNo) {
            return initialPurchase.po_no || initialPurchase.purchaseNo || initialPurchase.poNo;
        }
        // CRITICAL FIX: Use the pre-generated safe number from state (generated on form open)
        if (poNumber) {
            return poNumber;
        }
        // Fallback (shouldn't happen if useEffect ran correctly)
        if (typeof generateDocumentNumber !== 'function') return 'PO-0001';
        return generateDocumentNumber('purchase');
    }, [initialPurchase?.po_no, initialPurchase?.purchaseNo, initialPurchase?.poNo, poNumber, generateDocumentNumber]);

    // --- Workflow Handlers ---

    // Helper to normalize a single variation (shared by products list and edit-mode fetch)
    const normalizeVariation = (v: any) => {
        let size = v.size || '';
        let color = v.color || '';
        if (!size && v.attributes) {
            size = v.attributes.size || v.attributes.Size || v.attributes.SIZE ||
                (typeof v.attributes === 'object' ? Object.values(v.attributes).find((val: any) => typeof val === 'string' && ['s', 'm', 'l', 'xl', 'xs'].includes((val as string).toLowerCase())) : '') || '';
        }
        if (!color && v.attributes) {
            color = v.attributes.color || v.attributes.Color || v.attributes.COLOR ||
                (typeof v.attributes === 'object' ? Object.values(v.attributes).find((val: any) => typeof val === 'string' && ['red', 'blue', 'green', 'white', 'black'].some(c => (val as string).toLowerCase().includes(c))) : '') || '';
        }
        return {
            id: v.id,
            size: String(size || '').trim(),
            color: String(color || '').trim(),
            sku: v.sku,
            price: v.price,
            stock: v.stock,
            attributes: v.attributes || {},
        };
    };

    // Variation options from backend - for inline selection (products list + edit-mode loaded variations)
    const productVariationsFromBackend = useMemo(() => {
        const map: Record<string | number, Array<{ id?: string; size?: string; color?: string; sku?: string; price?: number; stock?: number; attributes?: Record<string, unknown> }>> = {};
        products.forEach((p) => {
            if (!p.variations?.length) return;
            const productId = p.id;
            const stringKey = String(productId);
            const numKey = typeof productId === 'number' ? productId : (/^\d+$/.test(stringKey) ? parseInt(stringKey, 10) : null);
            const normalizedVariations = p.variations.map((v: any) => normalizeVariation(v));
            map[stringKey] = normalizedVariations;
            if (numKey !== null) map[numKey] = normalizedVariations;
        });
        // Edit mode: merge variations for products in loaded purchase (so strip has options even before products list loads)
        Object.entries(editModeProductVariations).forEach(([productIdKey, list]) => {
            if (!list?.length) return;
            map[productIdKey] = list;
            const numKey = /^\d+$/.test(productIdKey) ? parseInt(productIdKey, 10) : null;
            if (numKey !== null) map[numKey] = list;
        });
        return map;
    }, [products, editModeProductVariations]);

    // 1. Select Product -> Add to items, show variation strip if needed
    const handleSelectProduct = (product: any) => {
        const newItemId = Date.now();
        const catalogPkr = Number(product.price) || 0;
        const inFx = multiCurrencyEnabled && isForeignImportCurrency(documentCurrency);
        const seededFc =
            inFx && fxRateToBase > 0 ? (basePkrToForeign(catalogPkr, fxRateToBase) ?? 0) : inFx ? 0 : undefined;
        const pkrPrice = inFx
            ? foreignToBasePkr(Number(seededFc) || 0, fxRateToBase)
            : catalogPkr;
        
        // Check if product has variations
        if (product.hasVariations && product.variations && product.variations.length > 0) {
            // Add product with variation selector flag
            const newItem: PurchaseItem = {
                id: newItemId,
                productId: product.id,
                name: product.name,
                sku: product.sku,
                price: pkrPrice,
                foreignUnitPrice: seededFc,
                qty: 1,
                size: undefined,
                color: undefined,
                stock: product.stock,
                lastPurchasePrice: product.lastPurchasePrice,
                lastSupplier: product.lastSupplier,
                showVariations: true, // Show variation selector inline
                unitAllowDecimal: product.unitAllowDecimal ?? false, // Pass unit decimal setting
            };

            setItems(prev => [newItem, ...prev]);
            toast.success("Item added - Select variation");
            setLastAddedItemId(newItemId);
        } else {
            // No variations - add directly
            const newItem: PurchaseItem = {
                id: newItemId,
                productId: product.id,
                name: product.name,
                sku: product.sku,
                price: pkrPrice,
                foreignUnitPrice: seededFc,
                qty: 1,
                size: undefined,
                color: undefined,
                stock: product.stock,
                lastPurchasePrice: product.lastPurchasePrice,
                lastSupplier: product.lastSupplier,
                unitAllowDecimal: product.unitAllowDecimal ?? false, // Pass unit decimal setting
            };

            setItems(prev => [newItem, ...prev]);
            toast.success("Item added");
            setLastAddedItemId(newItemId);
        }
        
// Close search and reset
        setProductSearchOpen(false);
        setProductSearchTerm("");
    };

    // Auto-select product when created from Add Product drawer (Create New Product from Purchase)
    useEffect(() => {
        if (!createdProduct || !setCreatedProduct) return;
        const p = createdProduct;
        const costPrice = Number(
            p.cost_price ?? p.purchasePrice ?? p.costPrice ?? p.price ?? 0,
        );
        const variationsRaw = Array.isArray(p.variations) ? p.variations : [];
        const variations = variationsRaw.map((v: any) => ({
            id: String(v.id ?? ''),
            sku: v.sku != null ? String(v.sku) : undefined,
            attributes: v.attributes ?? v.combination ?? undefined,
            size: v.size ?? v.attributes?.size ?? v.combination?.size,
            color: v.color ?? v.attributes?.color ?? v.combination?.color,
            price: v.price != null ? Number(v.price) : v.cost_price != null ? Number(v.cost_price) : costPrice,
            stock: Number(v.stock ?? 0),
        })).filter((v: { id: string }) => v.id);

        const mapped = {
            id: p.id ?? p.uuid,
            name: p.name ?? '',
            sku: p.sku ?? '',
            price: costPrice,
            hasVariations: variations.length > 0 || Boolean(p.has_variations),
            stock: 0,
            lastPurchasePrice: costPrice || undefined,
            needsPacking: false,
            variations,
            unitAllowDecimal: p.unitAllowDecimal ?? false,
        };

        const catalogEntry = {
            id: mapped.id,
            name: mapped.name,
            sku: mapped.sku,
            price: mapped.price,
            stock: 0,
            lastPurchasePrice: mapped.lastPurchasePrice,
            lastSupplier: undefined as string | undefined,
            hasVariations: mapped.hasVariations,
            needsPacking: false,
            variations,
            unitId: p.unit_id ?? p.unitId ?? null,
            unitAllowDecimal: mapped.unitAllowDecimal,
        };

        setProducts((prev) => {
            const idStr = String(catalogEntry.id);
            const without = prev.filter((x) => String(x.id) !== idStr);
            const next = [catalogEntry, ...without];
            const branchForBalances =
                branchId && branchId !== 'all' && String(branchId).trim() !== ''
                    ? branchId
                    : contextBranchId && contextBranchId !== 'all'
                      ? contextBranchId
                      : null;
            if (companyId) {
                const cacheKey = `${companyId}:${branchForBalances ?? 'all'}`;
                const cached = purchaseFormBootstrapCache.get(cacheKey);
                purchaseFormBootstrapCache.set(cacheKey, {
                    ts: Date.now(),
                    suppliers: cached?.suppliers ?? [],
                    products: next,
                });
            }
            return next;
        });

        setCreatedProduct(null);
        handleSelectProduct(mapped);
    }, [createdProduct, setCreatedProduct, companyId, branchId, contextBranchId]);

    // Handle variation selection from inline strip
    const handleInlineVariationSelect = (itemId: number, variation: { id?: string; size?: string; color?: string; sku?: string; price?: number; stock?: number; attributes?: Record<string, unknown> }) => {
        setItems(prev => prev.map(item => {
            if (item.id === itemId) {
                const size = variation.size || variation.attributes?.size as string;
                const color = variation.color || variation.attributes?.color as string;
                const variationSku = variation.sku || `${item.sku}-${size}-${color}`.replace(/\s+/g, '-').toUpperCase();
                const catalogPkr = Number(variation.price ?? item.price) || 0;
                const inFx = multiCurrencyEnabled && isForeignImportCurrency(documentCurrency);
                const seededFc =
                    inFx && fxRateToBase > 0
                        ? (basePkrToForeign(catalogPkr, fxRateToBase) ?? 0)
                        : inFx
                          ? Number(item.foreignUnitPrice) || 0
                          : undefined;
                
                return {
                    ...item,
                    size: size,
                    color: color,
                    sku: variationSku, // Update SKU to variation-specific SKU
                    price: inFx ? foreignToBasePkr(Number(seededFc) || 0, fxRateToBase) : catalogPkr,
                    foreignUnitPrice: seededFc,
                    variationId: variation.id,
                    stock: variation.stock ?? item.stock,
                    showVariations: false, // Hide variation selector
                    selectedVariationId: variation.id,
                };
            }
            return item;
        }));
        toast.success("Variation selected");
        
        // After variation is selected, focus quantity input
        setTimeout(() => {
            itemQtyRefs.current[itemId]?.focus();
        }, 50);
    };

    // 2. Clear Pending Row (Reset to Search) - Deprecated, kept for compatibility
    const resetEntryRow = () => {
        setPendingProduct(null);
        setProductSearchTerm("");
        setPendingQty(1);
        setPendingPrice(0);
        setPendingSize("");
        setPendingColor("");
        setPendingThaans(0);
        setPendingMeters(0);
        
        // Focus Search Input
        setTimeout(() => {
            searchInputRef.current?.focus();
        }, 50);
    };

    // 3. Add to List - Deprecated (items are now added immediately on selection)
    const commitPendingItem = () => {
        // This function is deprecated - items are added immediately on selection
        // Kept for compatibility but does nothing
    };

    // Items List Handlers — in FC mode, price edits bind to foreignUnitPrice and recompute PKR
    const updateItem = (id: number, field: keyof PurchaseItem | 'foreignUnitPrice', value: number) => {
        setItems((prev) =>
            prev.map((item) => {
                if (item.id !== id) return item;
                const inFx = multiCurrencyEnabled && isForeignImportCurrency(documentCurrency);
                if (field === 'foreignUnitPrice' || (field === 'price' && inFx)) {
                    const foreignUnitPrice = value;
                    return {
                        ...item,
                        foreignUnitPrice,
                        price: foreignToBasePkr(foreignUnitPrice, fxRateToBase),
                    };
                }
                return { ...item, [field]: value } as PurchaseItem;
            })
        );
    };

    // When FX rate changes, recompute PKR line prices from FC inputs (do not wipe FC)
    useEffect(() => {
        if (!(multiCurrencyEnabled && isForeignImportCurrency(documentCurrency))) return;
        setItems((prev) =>
            prev.map((item) => ({
                ...item,
                price: foreignToBasePkr(Number(item.foreignUnitPrice) || 0, fxRateToBase),
            }))
        );
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only recompute when rate/currency mode changes
    }, [fxRateToBase, documentCurrency, multiCurrencyEnabled]);

    const removeItem = (id: number) => {
        setItems(prev => prev.filter(item => item.id !== id));
    };

    // Packing Handlers - Bind itemId in onSave so first-time save works (no stale activePackingItemId)
    const openPackingModalLocal = (item: PurchaseItem) => {
        setActivePackingItemId(item.id);
        if (openPackingModal) {
            openPackingModal({
                itemId: item.id,
                productName: item.name,
                initialData: item.packingDetails,
                onSave: (details: PackingDetails) => handleSavePacking(item.id, details)
            });
        }
    };

    const handleOpenPackingModalById = (itemId: number) => {
        if (!enablePacking) return;
        const item = items.find(i => i.id === itemId);
        if (item) openPackingModalLocal(item);
    };

    const handleSavePacking = (itemId: number, details: PackingDetails) => {
        // DEBUG: Log what we're receiving and saving
        console.log('[PURCHASE FORM] handleSavePacking called:', {
            itemId,
            details,
            boxes: details.boxes,
            boxesCount: details.boxes?.length,
            loose_pieces: details.loose_pieces,
            totals: {
                total_boxes: details.total_boxes,
                total_pieces: details.total_pieces,
                total_meters: details.total_meters
            }
        });
        
        // Verify structure integrity
        if (details.boxes && details.boxes.length > 0) {
            details.boxes.forEach((box, idx) => {
                console.log(`[PURCHASE FORM] Box ${idx + 1} in details:`, {
                    box_no: box.box_no,
                    pieces: box.pieces,
                    piecesCount: box.pieces.length
                });
            });
        }
        
        setItems(prev => prev.map(item => {
            if (item.id !== itemId) return item;
            
            const updatedItem = {
                ...item,
                packingDetails: details, // CRITICAL: Save complete structure
                qty: details.total_meters ?? item.qty,
                thaans: details.total_boxes,
                meters: details.total_meters
            };
            
            console.log('[PURCHASE FORM] Updated item packingDetails:', {
                itemId: item.id,
                packingDetails: updatedItem.packingDetails,
                boxes: updatedItem.packingDetails?.boxes,
                boxesCount: updatedItem.packingDetails?.boxes?.length
            });
            
            return updatedItem;
        }));
        toast.success("Packing details saved");
        setActivePackingItemId(null);
    };

    // Add Payment
    const handleAddPayment = () => {
        if (newPaymentAmount <= 0) {
            toast.error("Enter a valid amount");
            return;
        }

        const payment: PartialPayment = {
            id: Date.now().toString(),
            method: newPaymentMethod,
            amount: newPaymentAmount,
            reference: newPaymentReference || undefined,
            attachments: paymentAttachments,
        };

        setPartialPayments([...partialPayments, payment]);
        setNewPaymentAmount(0);
        setNewPaymentReference("");
        setPaymentAttachments([]);
        toast.success("Payment added!");
    };

    // Add Expense
    const handleAddExpense = () => {
        if (newExpenseAmount <= 0) {
            toast.error("Enter a valid amount");
            return;
        }

        const expense: ExtraExpense = {
            id: Date.now().toString(),
            type: newExpenseType,
            amount: newExpenseAmount,
            notes: newExpenseNotes || undefined,
        };

        setExtraExpenses([...extraExpenses, expense]);
        setNewExpenseAmount(0);
        setNewExpenseNotes("");
        toast.success("Expense added!");
    };

    // Enhanced search with shared SKU/name ranker (narrow numeric matches)
    const filteredProducts = useMemo(() => {
        if (!productSearchTerm.trim()) return products;

        const searchTerm = productSearchTerm.trim();
        let results = products.filter((p) => rankProductSearchHit(p, searchTerm) < 99);

        results.sort((a, b) => {
            const ra = rankProductSearchHit(a, searchTerm);
            const rb = rankProductSearchHit(b, searchTerm);
            if (ra !== rb) return ra - rb;
            return String(a.name).localeCompare(String(b.name));
        });

        results = preferExactSkuHits(results, searchTerm);
        if (results.length > PRODUCT_SEARCH_RESULT_CAP) {
            results = results.slice(0, PRODUCT_SEARCH_RESULT_CAP);
        }
        return results;
    }, [products, productSearchTerm]);
    
    // Load data from Supabase
    useEffect(() => {
        const loadData = async () => {
            if (!companyId) return;
            if (dataLoadedRef.current) return;
            const branchForBalances =
                branchId && branchId !== 'all' && String(branchId).trim() !== ''
                    ? branchId
                    : contextBranchId && contextBranchId !== 'all'
                      ? contextBranchId
                      : null;
            const cacheKey = `${companyId}:${branchForBalances ?? 'all'}`;
            const cached = purchaseFormBootstrapCache.get(cacheKey);
            if (cached && Date.now() - cached.ts < PURCHASE_FORM_BOOTSTRAP_TTL_MS) {
                setSuppliers(cached.suppliers);
                setProducts(cached.products);
                dataLoadedRef.current = true;
                if (import.meta.env?.DEV) console.log('[PURCHASE FORM] Reused bootstrap cache');
                return;
            }
            
            try {
                setLoading(true);

                const branchForBalancesLocal = branchForBalances;
                const [contactsData, balanceResult, productsData, unitsData] = await Promise.all([
                    contactService.getAllContacts(companyId),
                    contactService.getContactBalancesSummary(companyId, branchForBalancesLocal),
                    productService.getProductsForPurchaseCatalog(companyId),
                    import('@/app/services/unitService').then(({ unitService }) =>
                        unitService.getAll(companyId),
                    ),
                ]);

                const { map: payableMap, error: balanceErr } = balanceResult;
                if (balanceErr && import.meta.env?.DEV) {
                    console.warn('[PURCHASE FORM] getContactBalancesSummary:', balanceErr);
                }

                const supplierContacts = contactsData
                    .filter(c => c.type === 'supplier' || c.type === 'both')
                    .map(c => {
                        const contactId = c.id || c.uuid || '';
                        const dueBalance = payableMap.get(String(contactId))?.payables ?? 0;
                        return {
                            id: contactId,
                            name: c.name || '',
                            dueBalance,
                        };
                    });
                setSuppliers(supplierContacts);

                const unitsMap = new Map(unitsData.map(u => [u.id, u]));

                const productsList = productsData.map(p => {
                    const unit = p.unit_id ? unitsMap.get(p.unit_id) : null;
                    return {
                        id: p.id || p.uuid || '',
                        name: p.name || '',
                        sku: p.sku || '',
                        price: (p.cost_price ?? p.costPrice ?? p.price) || 0,
                        stock: Number(p.stock) ?? 0,
                        lastPurchasePrice: (p.cost_price ?? p.costPrice) ?? undefined,
                        lastSupplier: undefined,
                        hasVariations: (p.variations && p.variations.length > 0) || Boolean(p.has_variations),
                        needsPacking: false,
                        variations: p.variations || [],
                        unitId: p.unit_id || null,
                        unitAllowDecimal: unit?.allow_decimal ?? false,
                    };
                });
                setProducts(productsList);
                purchaseFormBootstrapCache.set(cacheKey, {
                    ts: Date.now(),
                    suppliers: supplierContacts,
                    products: productsList,
                });
                dataLoadedRef.current = true;
            } catch (error) {
                console.error('[PURCHASE FORM] Error loading data:', error);
                toast.error('Failed to load data');
            } finally {
                setLoading(false);
            }
        };
        
        loadData();
    }, [companyId]);

    // Recompute supplier AP when branch / context branch changes (operational RPC scope)
    useEffect(() => {
        if (!companyId) return;
        const branchForBalances =
            branchId && branchId !== 'all' && String(branchId).trim() !== ''
                ? branchId
                : contextBranchId && contextBranchId !== 'all'
                  ? contextBranchId
                  : null;
        let cancelled = false;
        (async () => {
            const { map, error } = await contactService.getContactBalancesSummary(companyId, branchForBalances);
            if (cancelled) return;
            if (error && import.meta.env?.DEV) {
                console.warn('[PURCHASE FORM] getContactBalancesSummary (branch refresh):', error);
            }
            setSuppliers((prev) => {
                if (!prev.length) return prev;
                return prev.map((s) => ({
                    ...s,
                    dueBalance: map.get(String(s.id))?.payables ?? 0,
                }));
            });
        })();
        return () => {
            cancelled = true;
        };
    }, [companyId, branchId, contextBranchId]);

    // Load branches
    useEffect(() => {
        const loadBranches = async () => {
            if (!companyId) return;
            try {
                const branchesData = await branchService.getAllBranches(companyId);
                setBranches(branchesData);
                
                // Default to Main Branch (is_default = true) or first branch
                if (!branchId) {
                    if (contextBranchId) {
                        setBranchId(contextBranchId);
                    } else {
                        // Find main branch (is_default = true) or use first branch
                        const mainBranch = branchesData.find((b: Branch) => (b as any).is_default === true);
                        if (mainBranch) {
                            setBranchId(mainBranch.id);
                        } else if (branchesData.length > 0) {
                            setBranchId(branchesData[0].id);
                        }
                    }
                }
            } catch (error) {
                console.error('[PURCHASE FORM] Error loading branches:', error);
            }
        };
        loadBranches();
    }, [companyId, branchId, contextBranchId]);

    // Merge live stock from inventory overview after form is interactive (not on critical path)
    useEffect(() => {
        if (!companyId || !products.length) return;
        const branchToUse = branchId && branchId !== 'all' ? branchId : null;
        let cancelled = false;
        const runId = window.setTimeout(() => {
            (async () => {
                try {
                    const overview = await inventoryService.getInventoryOverview(companyId, branchToUse);
                    if (cancelled || !overview?.length) return;
                    const overviewByProductId: Record<string, { stock: number; hasVariations?: boolean; variations?: Array<{ id: string; stock: number }> }> = {};
                    overview.forEach((row: any) => {
                        const key = String(row.id ?? row.productId);
                        overviewByProductId[key] = {
                            stock: row.stock ?? 0,
                            hasVariations: row.hasVariations,
                            variations: row.variations?.map((v: any) => ({ id: v.id, stock: v.stock ?? 0 })),
                        };
                    });
                    setProducts(prev => prev.map(p => {
                        const key = String(p.id);
                        const row = overviewByProductId[key];
                        if (!row) return p;
                        if (row.hasVariations && row.variations?.length) {
                            return {
                                ...p,
                                stock: row.stock,
                                variations: (p.variations || []).map(v => {
                                    const vStock = row.variations?.find((vv: any) => String(vv.id) === String(v.id));
                                    return { ...v, stock: vStock?.stock ?? (v as any).stock };
                                }),
                            };
                        }
                        return { ...p, stock: row.stock };
                    }));
                } catch {
                    if (!cancelled) { /* keep existing product stock on error */ }
                }
            })();
        }, 0);
        return () => {
            cancelled = true;
            window.clearTimeout(runId);
        };
    }, [companyId, branchId, products.length]);

    // Reload suppliers when contact drawer closes (in case a new contact was added)
    useEffect(() => {
        const reloadSuppliers = async () => {
            // Only reload when:
            // 1. Contact drawer was just closed (activeDrawer changed from 'addContact' to 'none')
            // 2. AND a contact was actually created (createdContactId is not null)
            // 3. AND the contact type is relevant (supplier or both)
            // This prevents unnecessary reloads when other drawers close or when customer/worker is created
            if (activeDrawer === 'none' && companyId && createdContactId !== null && 
                (createdContactType === 'supplier' || createdContactType === 'both')) {
                try {
                    // Store the contact ID before clearing (for auto-selection)
                    const contactIdToSelect = createdContactId;
                    const contactTypeToSelect = createdContactType;
                    
                    // Clear immediately to prevent duplicate reloads
                    if (setCreatedContactId) {
                        setCreatedContactId(null, null);
                    }
                    
                    // CRITICAL: Reload IMMEDIATELY when drawer closes
                    console.log('[PURCHASE FORM] Reloading suppliers, createdContactId:', contactIdToSelect, 'Type:', contactTypeToSelect);
                    
                    // Small delay to ensure DB commit
                    await new Promise(resolve => setTimeout(resolve, 200));
                    
                    const branchForBalances =
                        branchId && branchId !== 'all' && String(branchId).trim() !== ''
                            ? branchId
                            : contextBranchId && contextBranchId !== 'all'
                              ? contextBranchId
                              : null;
                    const [contactsData, balanceReload] = await Promise.all([
                        contactService.getAllContacts(companyId),
                        contactService.getContactBalancesSummary(companyId, branchForBalances),
                    ]);
                    const payableReload = balanceReload.map;
                    const supplierContacts = contactsData
                        .filter(c => c.type === 'supplier' || c.type === 'both')
                        .map(c => ({
                            id: c.id || c.uuid || '',
                            name: c.name || '',
                            dueBalance: payableReload.get(String(c.id || c.uuid || ''))?.payables ?? 0,
                        }));
                    
                    console.log('[PURCHASE FORM] Reloaded suppliers:', supplierContacts.length, 'IDs:', supplierContacts.map(c => c.id));
                    
                    setSuppliers(supplierContacts);
                    
                    // Auto-select newly created contact
                    const contactIdStr = contactIdToSelect.toString();
                    const foundContact = supplierContacts.find(c => {
                        const cId = c.id?.toString() || '';
                        // Exact match first
                        if (cId === contactIdStr || c.id === contactIdToSelect) {
                            return true;
                        }
                        // UUID format matching (handle with/without dashes)
                        const normalizedCId = cId.replace(/-/g, '').toLowerCase();
                        const normalizedCreatedId = contactIdStr.replace(/-/g, '').toLowerCase();
                        if (normalizedCId === normalizedCreatedId) {
                            return true;
                        }
                        return false;
                    });
                    
                    if (foundContact) {
                        const selectedId = foundContact.id.toString();
                        // Force state update and component remount
                        setSupplierId('');
                        // Use setTimeout to ensure state update happens
                        setTimeout(() => {
                            setSupplierId(selectedId);
                            toast.success(`Supplier "${foundContact.name}" selected`);
                            console.log('[PURCHASE FORM] ✅ Auto-selected supplier:', selectedId, foundContact.name);
                        }, 50);
                    } else {
                        console.warn('[PURCHASE FORM] ❌ Could not find created contact:', contactIdStr, 'Available IDs:', supplierContacts.map(c => c.id));
                        // Try one more time after a longer delay (DB might need more time)
                        setTimeout(async () => {
                            const branchRetry =
                                branchId && branchId !== 'all' && String(branchId).trim() !== ''
                                    ? branchId
                                    : contextBranchId && contextBranchId !== 'all'
                                      ? contextBranchId
                                      : null;
                            const [retryData, retryBalance] = await Promise.all([
                                contactService.getAllContacts(companyId),
                                contactService.getContactBalancesSummary(companyId, branchRetry),
                            ]);
                            const retryPay = retryBalance.map;
                            const retryContacts = retryData
                                .filter(c => c.type === 'supplier' || c.type === 'both')
                                .map(c => ({
                                    id: c.id || c.uuid || '',
                                    name: c.name || '',
                                    dueBalance: retryPay.get(String(c.id || c.uuid || ''))?.payables ?? 0,
                                }));
                            const retryFound = retryContacts.find(c => {
                                const cId = c.id?.toString() || '';
                                return cId === contactIdStr || c.id === contactIdToSelect;
                            });
                            if (retryFound) {
                                setSuppliers(retryContacts);
                                const retrySelectedId = retryFound.id.toString();
                                // Force state update
                                setSupplierId('');
                                setTimeout(() => {
                                    setSupplierId(retrySelectedId);
                                    toast.success(`Supplier "${retryFound.name}" selected`);
                                    console.log('[PURCHASE FORM] ✅ Retry successful - Auto-selected supplier');
                                }, 50);
                            }
                        }, 1000);
                    }
                } catch (error) {
                    console.error('[PURCHASE FORM] Error reloading suppliers:', error);
                }
            } else if (activeDrawer === 'none' && createdContactId !== null && 
                       (createdContactType === 'customer' || createdContactType === 'worker')) {
                // Clear the ID if customer/worker was created (no reload needed)
                if (setCreatedContactId) {
                    setCreatedContactId(null, null);
                }
            }
        };
        
        reloadSuppliers();
    }, [activeDrawer, companyId, createdContactId, createdContactType, setCreatedContactId, branchId, contextBranchId]);

    // Generate PO number for new purchases
    // Track if PO number has been generated for new purchases
    const poNumberGeneratedRef = useRef(false);
    
    // CRITICAL FIX: Generate display-only PO preview when form opens (new purchase only).
    // Do NOT call generateDocumentNumberSafe here — that consumes the global sequence before save.
    useEffect(() => {
        if (!initialPurchase && !poNumberGeneratedRef.current && companyId) {
            poNumberGeneratedRef.current = true;
            setPoNumber(generateDocumentNumber('purchase'));
        }

        if (initialPurchase) {
            poNumberGeneratedRef.current = false;
        }
    }, [initialPurchase, companyId, generateDocumentNumber]);

    // STEP 2: Load full purchase data from backend when editing
    useEffect(() => {
        const loadPurchaseData = async () => {
            // Only load if we have a purchase ID (edit mode)
            if (!purchaseId) {
                setLoadedPurchaseData(null);
                return;
            }
            
            try {
                setLoading(true);
                console.log('[PURCHASE FORM] Loading purchase data from backend, ID:', purchaseId);
                
                // Load full purchase data from backend API (includes items, payments, expenses, supplier, branch)
                const fullPurchaseData = await purchaseService.getPurchase(purchaseId);
                console.log('[PURCHASE FORM] Loaded purchase data from backend:', fullPurchaseData);
                
                if (!fullPurchaseData) {
                    console.error('[PURCHASE FORM] No purchase data returned from API');
                    toast.error('Purchase not found');
                    return;
                }
                
                setLoadedPurchaseData(fullPurchaseData);
                
                // Load full payment history from payments table (getPurchase does not include payments)
                const paymentsList = await purchaseService.getPurchasePayments(purchaseId);
                if (paymentsList && paymentsList.length > 0) {
                    const mapped: PartialPayment[] = paymentsList.map((p: any, index: number) => ({
                        id: p.id?.toString() || String(index + 1),
                        method: (p.method === 'bank' || p.method === 'card' ? 'bank' : p.method === 'mobile_wallet' ? 'Mobile Wallet' : 'cash') as 'cash' | 'bank' | 'Mobile Wallet',
                        amount: Number(p.amount) || 0,
                        reference: p.referenceNo || p.reference_number || '',
                        notes: p.notes || '',
                        attachments: Array.isArray(p.attachments) ? p.attachments : (p.attachments ? [p.attachments] : []),
                    }));
                    setPartialPayments(mapped);
                }
            } catch (error: any) {
                console.error('[PURCHASE FORM] Error loading purchase data:', error);
                toast.error('Failed to load purchase data: ' + (error.message || 'Unknown error'));
                // Fallback to context data if API fails
                if (initialPurchase) {
                    setLoadedPurchaseData(initialPurchase);
                }
            } finally {
                setLoading(false);
            }
        };
        
        loadPurchaseData();
    }, [purchaseId]); // Only depend on purchaseId, not initialPurchase

    // Edit mode: fetch variations for products in loaded purchase so variation strip has options even if products list hasn't loaded yet
    useEffect(() => {
        if (!loadedPurchaseData?.items?.length || !supabaseClient) {
            setEditModeProductVariations({});
            return;
        }
        const productIds = [...new Set((loadedPurchaseData.items as any[]).map((i: any) => i.product_id || i.productId).filter(Boolean))] as string[];
        if (productIds.length === 0) {
            setEditModeProductVariations({});
            return;
        }
        let cancelled = false;
        (async () => {
            const { data: variations } = await supabaseClient
                .from('product_variations')
                .select('id, product_id, sku, attributes')
                .in('product_id', productIds);
            if (cancelled || !variations?.length) {
                if (!cancelled) setEditModeProductVariations({});
                return;
            }
            const byProduct: Record<string, Array<{ id?: string; size?: string; color?: string; sku?: string; price?: number; stock?: number; attributes?: Record<string, unknown> }>> = {};
            variations.forEach((v: any) => {
                const pid = String(v.product_id);
                if (!byProduct[pid]) byProduct[pid] = [];
                let size = '';
                let color = '';
                if (v.attributes && typeof v.attributes === 'object') {
                    const a = v.attributes as Record<string, unknown>;
                    size = String(a.size ?? a.Size ?? a.SIZE ?? '').trim();
                    color = String(a.color ?? a.Color ?? a.COLOR ?? '').trim();
                    if (!size && !color) {
                        const vals = Object.values(a).filter((x): x is string => typeof x === 'string');
                        const sizeLike = vals.find((val: string) => ['s', 'm', 'l', 'xl', 'xs'].includes(val.toLowerCase()));
                        const colorLike = vals.find((val: string) => ['red', 'blue', 'green', 'white', 'black'].some(c => val.toLowerCase().includes(c)));
                        if (sizeLike) size = sizeLike;
                        if (colorLike) color = colorLike;
                    }
                }
                byProduct[pid].push({
                    id: v.id,
                    size,
                    color,
                    sku: v.sku,
                    price: undefined,
                    stock: undefined,
                    attributes: v.attributes || {},
                });
            });
            if (!cancelled) setEditModeProductVariations(byProduct);
        })();
        return () => { cancelled = true; };
    }, [loadedPurchaseData, supabaseClient]);

    // STEP 3: Pre-populate form when editing - wait for loadedPurchaseData
    // Use ref to track which purchase we initialized so we re-run when opening a different purchase
    const formInitializedRef = useRef(false);
    const lastInitializedPurchaseIdRef = useRef<string | null>(null);
    const variationStockHydratedRef = useRef(false);
    
    useEffect(() => {
        // In edit mode, wait for loadedPurchaseData from backend
        // In create mode, use initialPurchase if provided (shouldn't happen, but safe fallback)
        const purchaseData = isEditMode ? loadedPurchaseData : (initialPurchase || null);
        const purchaseId = purchaseData?.id ?? null;
        
        // CRITICAL: When opening a different purchase in edit mode, allow re-init (so date/fields come from DB)
        if (isEditMode && purchaseId && lastInitializedPurchaseIdRef.current !== purchaseId) {
            formInitializedRef.current = false;
            lastInitializedPurchaseIdRef.current = null;
        }
        
        // Only run when:
        // 1. We have purchase data
        // 2. Form hasn't been initialized yet for this purchase
        // 3. In edit mode, wait for loadedPurchaseData (not null)
        if (purchaseData && !formInitializedRef.current && (!isEditMode || loadedPurchaseData !== null)) {
            formInitializedRef.current = true;
            lastInitializedPurchaseIdRef.current = purchaseId;
            
            console.log('[PURCHASE FORM] Pre-populating form with data:', purchaseData);
            
            // Pre-fill header fields
            const supplierIdValue = purchaseData.supplier_id || 
                                   purchaseData.supplier?.id || 
                                   purchaseData.supplier || 
                                   '';
            setSupplierId(supplierIdValue.toString());
            
            // Handle date + time: DB may return DATE (date only) or TIMESTAMPTZ (with time). Parse so picker shows saved date/time.
            const raw = purchaseData.po_date || purchaseData.date || purchaseData.purchaseDate;
            if (raw) {
                try {
                    if (typeof raw === 'object' && raw instanceof Date) {
                        setPurchaseDate(raw);
                    } else if (typeof raw === 'string') {
                        const str = raw.trim();
                        if (/^\d{4}-\d{2}-\d{2}T/.test(str)) {
                            setPurchaseDate(parseISO(str));
                        } else {
                            const match = str.match(/^(\d{4})-(\d{2})-(\d{2})/);
                            if (match) {
                                const [, y, m, d] = match.map(Number);
                                setPurchaseDate(new Date(y, m - 1, d));
                            } else {
                                setPurchaseDate(parseISO(str) || new Date(raw));
                            }
                        }
                    } else {
                        setPurchaseDate(new Date(raw));
                    }
                } catch {
                    setPurchaseDate(new Date(raw));
                }
            } else {
                setPurchaseDate(new Date());
            }
            
            // Load PO number (read-only, auto-generated)
            setPoNumber(purchaseData.po_no || purchaseData.purchaseNo || purchaseData.poNo || generateDocumentNumber('purchase'));
            
            // STEP 1 FIX: Load reference number from reference field or notes field
            setRefNumber(purchaseData.reference || purchaseData.reference_no || purchaseData.notes || '');

            // Import FX metadata (Phase 1) — only meaningful when multiCurrencyEnabled
            const loadedCurrency = normalizeImportDocCurrency(
              purchaseData.document_currency || purchaseData.documentCurrency
            );
            setDocumentCurrency(loadedCurrency);
            const loadedRate = Number(purchaseData.fx_rate_to_base ?? purchaseData.fxRateToBase ?? 0);
            setFxRateToBase(loadedRate > 0 ? loadedRate : loadedCurrency === 'PKR' ? 1 : 0);
            
            // STEP 4: Pre-fill branch if available (RULE 2 - Branch locked in edit mode)
            if (purchaseData.branch_id) {
                setBranchId(purchaseData.branch_id);
            }
            
            // Pre-fill items from backend response
            if (purchaseData.items && purchaseData.items.length > 0) {
                const convertedItems: PurchaseItem[] = purchaseData.items.map((item: any, index: number) => {
                    // Handle nested product data from backend
                    const product = item.product || {};
                    const variation = item.variation || item.product_variations || {};
                    const productId = item.product_id || item.productId || product.id || '';
                    // Unit allow_decimal: prefer products list (from unitService); API product often has no unit details
                    const productFromList = products.find((p: any) => String(p.id) === String(productId) || String((p as any).uuid) === String(productId));
                    const unitAllowDecimal = productFromList?.unitAllowDecimal ?? product?.unit_allow_decimal ?? product?.unit?.allow_decimal ?? false;
                    
                    // CRITICAL: Get variation_id from DB (required for edit form to preselect dropdown)
                    const variationId = item.variation_id ??
                                       item.variationId ??
                                       (variation?.id) ??
                                       undefined;
                    
                    // Get variation attributes
                    const variationAttrs = variation?.attributes || {};
                    
                    // CRITICAL: If variant_id exists → variation mode: show selector and preselect it
                    const hasVariations = Boolean(product?.has_variations ?? variationId);
                    const showVariations = hasVariations;
                    const selectedVariationId = variationId ?? undefined;
                    
                    // Handle packing details from backend
                    // CRITICAL: packing_details might be JSONB (object) or JSON string
                    let packingDetails = item.packing_details || item.packingDetails || null;
                    
                    // If packing_details is a string, parse it
                    if (typeof packingDetails === 'string') {
                        try {
                            packingDetails = JSON.parse(packingDetails);
                        } catch (e) {
                            console.warn('[PURCHASE FORM] Failed to parse packing_details as JSON:', e);
                            packingDetails = null;
                        }
                    }
                    
                    // DEBUG: Log what we're loading
                    if (packingDetails) {
                        console.log('[PURCHASE FORM] Loading packing details for item:', {
                            productName: product.name || item.product_name,
                            packingDetails,
                            boxes: packingDetails.boxes,
                            boxesType: Array.isArray(packingDetails.boxes) ? 'array' : typeof packingDetails.boxes,
                            boxesLength: Array.isArray(packingDetails.boxes) ? packingDetails.boxes.length : 'N/A',
                            loose_pieces: packingDetails.loose_pieces
                        });
                        
                        if (packingDetails.boxes && Array.isArray(packingDetails.boxes)) {
                            packingDetails.boxes.forEach((box: any, idx: number) => {
                                console.log(`[PURCHASE FORM] Box ${idx + 1} from DB:`, {
                                    box_no: box.box_no,
                                    pieces: box.pieces,
                                    piecesType: Array.isArray(box.pieces) ? 'array' : typeof box.pieces,
                                    piecesLength: Array.isArray(box.pieces) ? box.pieces.length : 'N/A'
                                });
                            });
                        }
                    }
                    
                    return {
                        id: Date.now() + index, // Generate unique ID
                        productId,
                        name: product.name || item.product_name || item.productName || '',
                        sku: product.sku || item.sku || '',
                        price: item.unit_price || item.price || 0,
                        foreignUnitPrice: (() => {
                            const stored = Number(item.foreign_unit_price ?? item.foreignUnitPrice);
                            if (Number.isFinite(stored) && stored > 0) return stored;
                            const pkr = Number(item.unit_price || item.price) || 0;
                            const rate = Number(
                                purchaseData.fx_rate_to_base ?? purchaseData.fxRateToBase ?? 0
                            );
                            const docCur = normalizeImportDocCurrency(
                                purchaseData.document_currency || purchaseData.documentCurrency
                            );
                            if (isForeignImportCurrency(docCur) && rate > 0 && pkr > 0) {
                                return basePkrToForeign(pkr, rate) ?? 0;
                            }
                            return undefined;
                        })(),
                        qty: item.quantity || item.qty || 0,
                        receivedQty: item.received_quantity || item.receivedQty || item.quantity || item.qty || 0,
                        size: item.size || variationAttrs.size || variation?.size,
                        color: item.color || variationAttrs.color || variation?.color,
                        variationId: variationId, // For save
                        selectedVariationId: selectedVariationId, // For UI dropdown preselect
                        showVariations: showVariations, // Show variation column when product has variations or we have saved variation
                        stock: (variation?.stock != null ? Number(variation.stock) : 0) as number,
                        lastPurchasePrice: undefined,
                        lastSupplier: undefined,
                        packingDetails: packingDetails, // CRITICAL: Pass complete structure
                        thaans: packingDetails?.total_boxes || packingDetails?.boxes || 0,
                        meters: packingDetails?.total_meters || packingDetails?.meters || 0,
                        unit: item.unit ?? undefined,
                        unitAllowDecimal,
                    };
                });
                setItems(convertedItems);
                console.log('[PURCHASE FORM] Converted items:', convertedItems);
            }
            
            // Pre-fill payments if any (from purchase_payments table)
            if (purchaseData.payments && purchaseData.payments.length > 0) {
                const payments = purchaseData.payments.map((payment: any, index: number) => ({
                    id: payment.id?.toString() || (index + 1).toString(),
                    method: (payment.method || payment.payment_method || 'cash') as 'cash' | 'bank' | 'Mobile Wallet',
                    amount: payment.amount || 0,
                    reference: payment.reference || payment.reference_no || '',
                    attachments: payment.attachments || []
                }));
                setPartialPayments(payments);
            } else if (purchaseData.paid > 0 || purchaseData.paid_amount > 0) {
                // Fallback to single payment if payments array not available
                const paidAmount = purchaseData.paid || purchaseData.paid_amount || 0;
                setPartialPayments([{
                    id: '1',
                    method: (purchaseData.paymentMethod || purchaseData.payment_method || 'cash') as 'cash' | 'bank' | 'Mobile Wallet',
                    amount: paidAmount,
                    reference: '',
                    attachments: []
                }]);
            }
            
            // Pre-fill expenses from purchase_charges (line-level, source of truth). Exclude 'discount' (handled by discount field).
            const charges = purchaseData.charges ?? purchaseData.purchase_charges ?? [];
            const expenseRows = Array.isArray(charges) ? charges.filter((c: any) => (c.charge_type || c.chargeType) !== 'discount') : [];
            if (expenseRows.length > 0) {
                const expenses = expenseRows.map((c: any, index: number) => ({
                    id: c.id?.toString() || (index + 1).toString(),
                    type: c.charge_type || c.chargeType || 'other',
                    amount: Number(c.amount) || 0,
                    notes: c.notes || ''
                }));
                setExtraExpenses(expenses);
            } else if (purchaseData.expenses && purchaseData.expenses.length > 0) {
                const expenses = purchaseData.expenses.map((expense: any, index: number) => ({
                    id: expense.id?.toString() || (index + 1).toString(),
                    type: expense.type || expense.expense_type || 'other',
                    amount: expense.amount || 0,
                    notes: expense.notes || expense.description || ''
                }));
                setExtraExpenses(expenses);
            } else if (purchaseData.shippingCost > 0 || purchaseData.shipping_cost > 0) {
                const shippingAmount = purchaseData.shippingCost || purchaseData.shipping_cost || 0;
                setExtraExpenses([{
                    id: '1',
                    type: 'freight',
                    amount: shippingAmount,
                    notes: 'Shipping charges'
                }]);
            }
            
            // Pre-fill discount
            if (purchaseData.discount > 0 || purchaseData.discount_amount > 0) {
                const discountAmount = purchaseData.discount || purchaseData.discount_amount || 0;
                setDiscountValue(discountAmount);
                setDiscountType('fixed'); // Default to fixed, can be enhanced
            }
            
            // Pre-fill status
            if (purchaseData.status === 'ordered') {
                setPurchaseStatus('ordered');
            } else if (purchaseData.status === 'received') {
                setPurchaseStatus('received');
            } else if (purchaseData.status === 'completed' || purchaseData.status === 'final') {
                setPurchaseStatus('final');
            } else {
                setPurchaseStatus('draft');
            }
        }
        
        // Reset ref when purchase data is cleared (form closed or new purchase selected)
        if (!purchaseData && !isEditMode) {
            formInitializedRef.current = false;
            lastInitializedPurchaseIdRef.current = null;
            variationStockHydratedRef.current = false;
        }
    }, [loadedPurchaseData, initialPurchase, isEditMode]); // Keep products out to avoid re-running full init when products merge from overview

    // Edit mode: when products load (with unitAllowDecimal from unitService), sync to items so decimal validation is correct
    useEffect(() => {
        if (!isEditMode || items.length === 0 || products.length === 0) return;
        setItems(prev => {
            const next = prev.map(item => {
                const p = products.find((x: any) => String(x.id) === String(item.productId) || String((x as any).uuid) === String(item.productId));
                if (p == null) return item;
                const allowDec = (p as any).unitAllowDecimal ?? item.unitAllowDecimal;
                return allowDec !== item.unitAllowDecimal ? { ...item, unitAllowDecimal: allowDec } : item;
            });
            if (next.every((n, i) => n.unitAllowDecimal === prev[i].unitAllowDecimal)) return prev;
            return next;
        });
    }, [isEditMode, products]);

    const lastHydratedPurchaseIdRef = useRef<string | null>(null);
    // Edit mode: hydrate variation-level stock from inventory overview (movement-based) for items with selectedVariationId
    useEffect(() => {
        const purchaseId = loadedPurchaseData?.id;
        if (purchaseId && lastHydratedPurchaseIdRef.current !== purchaseId) {
            lastHydratedPurchaseIdRef.current = null;
            variationStockHydratedRef.current = false;
        }
        if (!loadedPurchaseData || !companyId || !items.length) return;
        const withVariation = items.filter(i => i.selectedVariationId);
        if (withVariation.length === 0 || variationStockHydratedRef.current) return;
        let cancelled = false;
        (async () => {
            try {
                const branchToUse = branchId || (loadedPurchaseData as any)?.branch_id || null;
                const overview = await inventoryService.getInventoryOverview(companyId, branchToUse);
                if (cancelled) return;
                const variationStockMap: Record<string, number> = {};
                (overview || []).forEach((row: any) => {
                    (row.variations || []).forEach((v: any) => {
                        if (v.id != null) variationStockMap[v.id] = v.stock ?? 0;
                    });
                });
                setItems(prev => prev.map(item =>
                    item.selectedVariationId
                        ? { ...item, stock: variationStockMap[item.selectedVariationId!] ?? item.stock }
                        : item
                ));
                if (!cancelled) {
                    variationStockHydratedRef.current = true;
                    lastHydratedPurchaseIdRef.current = loadedPurchaseData?.id ?? null;
                }
            } catch {
                if (!cancelled) variationStockHydratedRef.current = false;
            }
        })();
        return () => { cancelled = true; };
    }, [loadedPurchaseData, companyId, branchId, items.length, items.map(i => i.selectedVariationId).filter(Boolean).join(',')]);

    // Handle Save
    const handleSave = async (print: boolean = false) => {
        if (saving || submitInProgressRef.current) return;
        // RULE 2 FIX: Branch validation - Required for Admin/Owner
        if (isAdmin && (!branchId || branchId === '' || branchId === 'all')) {
            toast.error('Please select a branch before saving purchase');
            return;
        }
        
        // Block save when no valid branch; message depends on single vs multi-branch
        if (!branchId || branchId === '' || branchId === 'all') {
            toast.error(
                requiresBranchSelection
                    ? 'Branch is required. Please select a branch.'
                    : 'No branch available. Please try again or contact admin.'
            );
            return;
        }
        
        if (!supplierId || supplierId === '') {
            toast.error('Please select a supplier');
            return;
        }
        
        if (items.length === 0) {
            toast.error('Please add at least one item');
            return;
        }

        // RULE 4: Variation selection required when product has variations
        const itemWithoutVariation = items.find(i => i.showVariations && !i.selectedVariationId && !i.variationId);
        if (itemWithoutVariation) {
            toast.error(`Variation selection required for "${itemWithoutVariation.name}". Please select a size/color (or combination) before saving.`);
            return;
        }
        
        // CRITICAL FIX: Validate unit decimal rules before save (unit allows decimal → allow; else whole numbers only)
        for (const item of items) {
            if (item.unitAllowDecimal !== true && item.qty % 1 !== 0) {
                toast.error(`Item "${item.name}": This product unit does not allow decimal quantities. Please enter a whole number.`);
                setSaving(false);
                return;
            }
        }

        // When status is Received or Final, show payment option (Pay Now / Credit) – only for NEW purchase, not when updating
        const isPaymentStatus = purchaseStatus === 'received' || purchaseStatus === 'final';
        if (isPaymentStatus && !isEditMode) {
            setPendingSaveAction({ print });
            setPaymentChoiceDialogOpen(true);
            return;
        }

        await proceedWithSave(print, false);
    };

    const proceedWithSave = async (print: boolean, openPaymentDialogAfter: boolean): Promise<string | null> => {
        if (saving || submitInProgressRef.current) return null;
        try {
            submitInProgressRef.current = true;
            setSaving(true);

            if (multiCurrencyEnabled && isForeignImportCurrency(documentCurrency) && !(fxRateToBase > 0)) {
                toast.error('Enter FX rate (→ PKR) before saving a foreign-currency purchase.');
                setSaving(false);
                submitInProgressRef.current = false;
                return null;
            }
            
            const selectedSupplier = suppliers.find(s => s.id.toString() === supplierId);
            const supplierName = selectedSupplier?.name || '';
            const supplierUuid = supplierId.toString();
            
            // Convert items to PurchaseItem format (packing only when Enable Packing is ON)
            const inFxSave = multiCurrencyEnabled && isForeignImportCurrency(documentCurrency);
            const purchaseItems = items.map(item => ({
                id: item.id.toString(),
                productId: item.productId.toString(),
                variationId: item.variationId || undefined, // Include variation ID if available
                productName: item.name,
                sku: item.sku,
                quantity: item.qty,
                receivedQty: item.receivedQty || 0, // Preserve received qty if editing
                price: item.price,
                discount: 0, // Can be enhanced later
                tax: 0, // Can be enhanced later
                total: item.price * item.qty,
                foreignUnitPrice: inFxSave ? (Number(item.foreignUnitPrice) || 0) : null,
                foreignLineTotal: inFxSave
                    ? Math.round(((Number(item.foreignUnitPrice) || 0) * item.qty) * 100) / 100
                    : null,
                size: item.size,
                color: item.color,
                ...(enablePacking ? {
                    packing_details: item.packingDetails, // Map camelCase to snake_case for database
                    packing_type: item.packingDetails?.packing_type || undefined,
                    packing_quantity: item.packingDetails?.total_meters || item.meters || undefined,
                    packing_unit: item.packingDetails?.packing_unit || 'meters',
                    thaans: item.thaans,
                    meters: item.meters
                } : { packing_details: undefined, packing_type: undefined, packing_quantity: undefined, packing_unit: undefined, thaans: undefined, meters: undefined })
            }));
            
            const foreignSubtotalSave = inFxSave
                ? Math.round(
                    items.reduce(
                      (sum, item) => sum + (Number(item.foreignUnitPrice) || 0) * item.qty,
                      0
                    ) * 100
                  ) / 100
                : null;
            // CRITICAL FIX: Branch validation (MANDATORY)
            // Admin must select branch, normal user uses auto-selected branch
            const finalBranchId = isAdmin 
                ? (branchId || contextBranchId || '') // Admin can select or use context
                : (contextBranchId || branchId || ''); // Normal user uses context (auto-selected)
            
            // Validate branch: Must be a valid UUID, not "all" or empty
            if (!finalBranchId || finalBranchId === 'all' || finalBranchId.trim() === '') {
                toast.error('Please select a branch before saving purchase. Branch is mandatory.');
                setSaving(false);
                return;
            }
            
            const paidToUse = openPaymentDialogAfter ? 0 : totalPaid;
            const dueToUse = openPaymentDialogAfter ? totalAmount : balanceDue;
            const paymentStatusToUse = openPaymentDialogAfter ? 'unpaid' : paymentStatus;
            // Create purchase data
            const purchaseData = {
                supplier: supplierUuid,
                supplierName: supplierName,
                contactNumber: '', // Can be enhanced to get from supplier
                date: formatDateWithTimezone(purchaseDate),
                expectedDelivery: undefined,
                location: finalBranchId, // Branch name for display
                branchId: finalBranchId, // CRITICAL: Branch UUID for database
                status: purchaseStatus as 'draft' | 'ordered' | 'received' | 'final',
                items: purchaseItems,
                itemsCount: items.length,
                subtotal: subtotal,
                discount: discountAmount,
                tax: 0, // Can be enhanced later
                shippingCost: expensesTotal,
                expenses: extraExpenses,
                total: totalAmount,
                paid: paidToUse,
                due: dueToUse,
                paymentStatus: paymentStatusToUse as 'paid' | 'partial' | 'unpaid',
                paymentMethod: partialPayments.length > 0 ? partialPayments[0].method : 'cash',
                notes: refNumber || undefined,
                ...(multiCurrencyEnabled && isForeignImportCurrency(documentCurrency)
                  ? {
                      documentCurrency,
                      fxRateToBase: fxRateToBase > 0 ? fxRateToBase : null,
                      foreignSubtotal: foreignSubtotalSave,
                      foreignTotal: foreignSubtotalSave,
                    }
                  : multiCurrencyEnabled
                    ? {
                        documentCurrency: 'PKR',
                        fxRateToBase: null,
                        foreignSubtotal: null,
                        foreignTotal: null,
                      }
                    : {
                        documentCurrency: null,
                        fxRateToBase: null,
                        foreignSubtotal: null,
                        foreignTotal: null,
                      }),
            };
            
            // STEP 5: Handle edit vs create mode
            if (isEditMode && purchaseId) {
                const priorStatus = String((loadedPurchaseData as any)?.status ?? '').toLowerCase();
                const isConvertDraftOrderedToFinal =
                    purchaseStatus === 'final' && (priorStatus === 'draft' || priorStatus === 'ordered');

                if (isConvertDraftOrderedToFinal) {
                    if (!loadedPurchaseData || !companyId) {
                        toast.error('Purchase data is still loading. Please wait and try again.');
                        return null;
                    }
                    const nextPo = await documentNumberService.getNextDocumentNumberGlobal(companyId, 'PUR');
                    await updatePurchase(purchaseId, {
                        status: 'final',
                        purchaseNo: nextPo,
                        paymentStatus: paymentStatusToUse as 'paid' | 'partial' | 'unpaid',
                        total: totalAmount,
                        paid: paidToUse,
                        due: dueToUse,
                        notes: refNumber || undefined,
                        date: formatDateWithTimezone(purchaseDate),
                        items: purchaseItems,
                        expenses: extraExpenses,
                        discount: discountAmount,
                        ...(multiCurrencyEnabled && isForeignImportCurrency(documentCurrency)
                          ? {
                              documentCurrency,
                              fxRateToBase: fxRateToBase > 0 ? fxRateToBase : null,
                              foreignSubtotal: foreignSubtotalSave,
                              foreignTotal: foreignSubtotalSave,
                            }
                          : {
                              documentCurrency: multiCurrencyEnabled ? 'PKR' : null,
                              fxRateToBase: null,
                              foreignSubtotal: null,
                              foreignTotal: null,
                            }),
                    });
                    if (purchaseAttachmentFiles.length > 0 && companyId) {
                        try {
                            const uploaded = await uploadPurchaseAttachments(companyId, purchaseId, purchaseAttachmentFiles);
                            if (uploaded.length > 0) {
                                await updatePurchase(purchaseId, { attachments: uploaded } as any);
                            }
                            setPurchaseAttachmentFiles([]);
                        } catch (e) {
                            console.warn('[PURCHASE FORM] Attachment upload after convert failed:', e);
                        }
                    }
                    if (!openPaymentDialogAfter && partialPayments.length > 0 && companyId) {
                        try {
                            const fb = isAdmin ? (branchId || contextBranchId || '') : (contextBranchId || branchId || '');
                            for (const payment of partialPayments) {
                                await purchaseService.recordPayment(
                                    purchaseId,
                                    payment.amount,
                                    payment.method,
                                    payment.accountId || undefined,
                                    companyId,
                                    fb || undefined,
                                    payment.reference || undefined
                                );
                            }
                        } catch (paymentError: any) {
                            console.error('[PURCHASE FORM] Payments after convert failed:', paymentError);
                            toast.error('Final PO created but some payments failed: ' + (paymentError.message || ''));
                        }
                    }
                    // List refresh via updatePurchase → emitPurchaseInvalidation (avoid double load)
                    window.dispatchEvent(new CustomEvent('purchaseSaved', { detail: { purchaseId } }));
                    toast.success(`Purchase finalized as ${nextPo} (same row).`);
                    if (openPaymentDialogAfter) {
                        setSavedPurchaseIdForPayment(purchaseId);
                        setUnifiedPaymentDialogOpen(true);
                        return purchaseId;
                    }
                    onClose();
                    return purchaseId;
                }

                // 🔒 EDIT MODE: Update existing purchase with items
                await updatePurchase(purchaseId, {
                    status: purchaseStatus as 'draft' | 'ordered' | 'received' | 'final',
                    paymentStatus: paymentStatusToUse as 'paid' | 'partial' | 'unpaid',
                    total: totalAmount,
                    paid: paidToUse,
                    due: dueToUse,
                    notes: refNumber || undefined,
                    date: formatDateWithTimezone(purchaseDate),
                    // 🔒 CRITICAL: Pass items array to updatePurchase (like SaleForm does)
                    items: purchaseItems,
                    // Line-level extra expenses: so purchase_charges are replaced on edit
                    expenses: extraExpenses,
                    discount: discountAmount,
                    ...(multiCurrencyEnabled && isForeignImportCurrency(documentCurrency)
                      ? {
                          documentCurrency,
                          fxRateToBase: fxRateToBase > 0 ? fxRateToBase : null,
                          foreignSubtotal: foreignSubtotalSave,
                          foreignTotal: foreignSubtotalSave,
                        }
                      : {
                          documentCurrency: multiCurrencyEnabled ? 'PKR' : null,
                          fxRateToBase: null,
                          foreignSubtotal: null,
                          foreignTotal: null,
                        }),
                });
                if (purchaseAttachmentFiles.length > 0 && companyId) {
                    try {
                        const uploaded = await uploadPurchaseAttachments(companyId, purchaseId, purchaseAttachmentFiles);
                        if (uploaded.length > 0) {
                            const existing = (loadedPurchaseData as any)?.attachments || [];
                            const merged = Array.isArray(existing) ? [...existing, ...uploaded] : uploaded;
                            await updatePurchase(purchaseId, { attachments: merged } as any);
                            setLoadedPurchaseData((prev: any) => prev ? { ...prev, attachments: merged } : null);
                            if (uploaded.length < purchaseAttachmentFiles.length) {
                                toast.warning(`Purchase saved. ${uploaded.length}/${purchaseAttachmentFiles.length} attachments uploaded.`);
                            } else {
                                toast.success(`Purchase saved with ${uploaded.length} attachment(s).`);
                            }
                        } else {
                            toast.warning('Purchase saved but attachments could not be uploaded. Check if storage bucket exists.');
                        }
                        setPurchaseAttachmentFiles([]);
                    } catch (e: any) {
                        console.error('[PURCHASE FORM] Attachment upload failed:', e);
                        toast.error(`Purchase saved but attachments failed: ${e?.message || 'Unknown error'}`);
                    }
                }
                toast.success('Purchase order updated successfully!');
                
                // 🔒 CRITICAL FIX: Dispatch event for inventory refresh (EDIT MODE)
                console.log('[PURCHASE FORM] 📢 Dispatching purchaseSaved event (EDIT MODE), purchaseId:', purchaseId);
                window.dispatchEvent(new CustomEvent('purchaseSaved', { 
                    detail: { purchaseId: purchaseId } 
                }));
                if (openPaymentDialogAfter) {
                    setSavedPurchaseIdForPayment(purchaseId);
                    setUnifiedPaymentDialogOpen(true);
                } else {
                    onClose();
                }
                return purchaseId;
            } else {
                // CREATE MODE: Create new purchase
                const newPurchase = await createPurchase(purchaseData);
                toast.success('Purchase order created successfully!');
                console.log('[PURCHASE FORM] 📢 Dispatching purchaseSaved event (CREATE MODE), purchaseId:', newPurchase?.id);
                window.dispatchEvent(new CustomEvent('purchaseSaved', { 
                    detail: { purchaseId: newPurchase?.id } 
                }));
                if (newPurchase?.id && purchaseAttachmentFiles.length > 0 && companyId) {
                    const filesToUpload = purchaseAttachmentFiles;
                    void uploadPurchaseAttachments(companyId, newPurchase.id, filesToUpload)
                        .then(async (uploaded) => {
                            if (uploaded.length > 0) {
                                await updatePurchase(newPurchase.id, { attachments: uploaded } as any);
                                if (uploaded.length < filesToUpload.length) {
                                    toast.warning(`Purchase saved. ${uploaded.length}/${filesToUpload.length} attachments uploaded.`);
                                } else {
                                    toast.success(`Purchase saved with ${uploaded.length} attachment(s).`);
                                }
                            } else {
                                toast.warning('Purchase saved but attachments could not be uploaded. Check if storage bucket exists.');
                            }
                            setPurchaseAttachmentFiles([]);
                        })
                        .catch((e: unknown) => {
                            const msg = e instanceof Error ? e.message : String(e);
                            console.error('[PURCHASE FORM] Attachment upload failed:', e);
                            toast.error(`Purchase saved but attachments failed: ${msg || 'Unknown error'}`);
                        });
                }
                // Save payments only when NOT opening payment dialog (user already added in form or chose Credit)
                if (!openPaymentDialogAfter && partialPayments.length > 0 && newPurchase?.id && companyId) {
                    try {
                        const finalBranchId = isAdmin 
                            ? (branchId || contextBranchId || '') 
                            : (contextBranchId || branchId || '');
                        
                        for (const payment of partialPayments) {
                            await purchaseService.recordPayment(
                                newPurchase.id,
                                payment.amount,
                                payment.method,
                                payment.accountId || undefined,
                                companyId,
                                finalBranchId || undefined,
                                payment.reference || undefined
                            );
                        }
                        console.log('[PURCHASE FORM] Payments saved:', partialPayments.length);
                    } catch (paymentError: any) {
                        console.error('[PURCHASE FORM] Error saving payments:', paymentError);
                        toast.error('Purchase created but failed to save payments: ' + (paymentError.message || 'Unknown error'));
                    }
                }
                if (openPaymentDialogAfter && newPurchase?.id) {
                    setSavedPurchaseIdForPayment(newPurchase.id);
                    setUnifiedPaymentDialogOpen(true);
                    return newPurchase.id;
                }
                onClose();
                return newPurchase?.id ?? null;
            }
            
        } catch (error: any) {
            console.error('[PURCHASE FORM] Error saving purchase:', error);
            toast.error(`Failed to save purchase: ${error.message || 'Unknown error'}`);
            return null;
        } finally {
            submitInProgressRef.current = false;
            setSaving(false);
        }
    };

    // Keyboard navigation: Auto-focus after item is added
    useEffect(() => {
        if (lastAddedItemId !== null) {
            setTimeout(() => {
                const item = items.find(i => i.id === lastAddedItemId);
                if (item) {
                    if (item.showVariations) {
                        // Focus first variation button
                        itemVariationRefs.current[lastAddedItemId]?.focus();
                    } else {
                        // Focus quantity input
                        itemQtyRefs.current[lastAddedItemId]?.focus();
                    }
                }
                setLastAddedItemId(null);
            }, 100);
        }
    }, [lastAddedItemId, items]);
    
    // Keyboard handlers for navigation
    const handleQtyKeyDown = (e: React.KeyboardEvent, itemId: number) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            itemPriceRefs.current[itemId]?.focus();
        }
    };
    
    const handlePriceKeyDown = (e: React.KeyboardEvent, itemId: number) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            // Return focus to search input
            setProductSearchOpen(true);
            setTimeout(() => {
                searchInputRef.current?.focus();
            }, 50);
        }
    };

    // Show loader while loading data
    if (loading) {
        return (
            <div className="flex items-center justify-center h-screen bg-background">
                <Loader2 size={48} className="text-blue-500 animate-spin" />
            </div>
        );
    }
    
    return (
        <div className="flex flex-col h-screen bg-background text-foreground overflow-hidden">
            {/* ============ LAYER 1: FIXED HEADER (Same as Purchase Header Test / Sale) ============ */}
            <div className="shrink-0 bg-popover border-b border-border z-20">
                {/* Top Bar – PO # left, Status + Branch right */}
                <div className="h-12 flex items-center justify-between px-6 border-b border-border/50">
                    <div className="flex items-center gap-3">
                        <Button variant="ghost" size="icon" onClick={onClose} className="text-muted-foreground hover:text-foreground h-8 w-8">
                            <X size={18} />
                        </Button>
                        <div>
                            <h2 className="text-sm font-bold text-foreground">New Purchase Order</h2>
                            <p className="text-[10px] text-muted-foreground">Standard Entry</p>
                        </div>
                        <div className="flex items-center gap-2 ml-4 pl-4 border-l border-border">
                            <Hash size={14} className="text-cyan-500" />
                            <span className="text-sm font-mono text-cyan-400">
                                {displayPurchaseNumber || 'PO-0001'}
                            </span>
                        </div>
                    </div>
                    <div className="flex items-center gap-4">
                        <Popover open={statusOpen} onOpenChange={setStatusOpen}>
                            <PopoverTrigger asChild>
                                <button
                                    type="button"
                                    className={cn(
                                        'px-3 py-1 rounded-lg text-xs font-medium border transition-all flex items-center gap-1.5',
                                        getStatusChipColor(),
                                        'hover:opacity-80 cursor-pointer'
                                    )}
                                >
                                    <span className="w-1.5 h-1.5 rounded-full bg-current" />
                                    {purchaseStatus.charAt(0).toUpperCase() + purchaseStatus.slice(1)}
                                </button>
                            </PopoverTrigger>
                            <PopoverContent className="w-48 bg-popover border-border text-foreground p-2" align="start">
                                <Command className="bg-transparent border-0">
                                    <CommandList>
                                        <CommandGroup>
                                            {(['draft', 'ordered', 'received', 'final'] as const).map((s) => (
                                                <CommandItem
                                                    key={s}
                                                    onSelect={() => { setPurchaseStatus(s); setStatusOpen(false); }}
                                                    className={cn(
                                                        'cursor-pointer px-3 py-2 rounded-md text-sm transition-all flex items-center gap-2',
                                                        purchaseStatus === s ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-accent hover:text-foreground'
                                                    )}
                                                >
                                                    <span
                                                        className={cn(
                                                            'w-1.5 h-1.5 rounded-full shrink-0',
                                                            s === 'draft' && 'bg-gray-500',
                                                            s === 'ordered' && 'bg-yellow-500',
                                                            s === 'received' && 'bg-blue-500',
                                                            s === 'final' && 'bg-green-500'
                                                        )}
                                                    />
                                                    {s.charAt(0).toUpperCase() + s.slice(1)}
                                                </CommandItem>
                                            ))}
                                        </CommandGroup>
                                    </CommandList>
                                </Command>
                            </PopoverContent>
                        </Popover>
                        {/* Branch Selector - Role-based visibility + Edit mode lock */}
                        {isAdmin ? (
                            <BranchSelector 
                                branchId={branchId} 
                                setBranchId={setBranchId} 
                                variant="header"
                                disabled={isEditMode} // STEP 4: Lock branch in edit mode
                            />
                        ) : (
                            <div className="px-3 py-1.5 rounded-lg bg-muted/50 border border-border text-xs text-muted-foreground">
                                Branch: {branches.find(b => b.id === branchId)?.name || 'Auto-selected'}
                            </div>
                        )}
                    </div>
                </div>

                {/* Form Row – Supplier, Date, Ref # only (no Invoice #, Status in top bar) */}
                <div className="px-6 py-4 bg-secondary">
                    <div className="invoice-container mx-auto w-full max-w-[1151px]">
                        <div className="bg-muted/30 border border-border/50 rounded-lg p-3 min-h-[85px] w-full">
                            <div className="flex items-end gap-3 w-full flex-wrap">
                                <div className="flex flex-col flex-1 min-w-0 min-w-[200px]">
                                    <div className="flex items-center justify-between mb-1.5">
                                        <Label className="text-orange-400 font-medium text-[10px] uppercase tracking-wide h-[14px]">Supplier</Label>
                                        {supplierId && (
                                            <span className={cn("absolute left-[677px] text-[15px] font-semibold tabular-nums", getDueBalanceColor(selectedSupplierDue))}>
                                                {formatDueBalanceCompact(selectedSupplierDue)}
                                            </span>
                                        )}
                                    </div>
                                    <SearchableSelect
                                        key={`supplier-select-${supplierId}-${suppliers.length}`}
                                        value={supplierId}
                                        onValueChange={setSupplierId}
                                        options={suppliers.map(s => ({ id: s.id.toString(), name: s.name, dueBalance: s.dueBalance }))}
                                        placeholder="Select Supplier"
                                        searchPlaceholder="Search supplier..."
                                        icon={<User size={14} className="text-muted-foreground shrink-0" />}
                                        enableAddNew={true}
                                        addNewLabel="Add New Supplier"
                                        onAddNew={(searchText) => {
                                            openDrawer('addContact', 'addPurchase', { 
                                                contactType: 'supplier',
                                                prefillName: searchText || undefined
                                            });
                                        }}
                                        renderOption={(option) => (
                                            <div className="flex items-center justify-between w-full">
                                                <span className="flex-1 font-medium">{option.name}</span>
                                                <span className={cn(
                                                    "text-xs font-semibold tabular-nums ml-2",
                                                    option.dueBalance < 0 && "text-[var(--erp-money-positive)]",
                                                    option.dueBalance > 0 && "text-red-400",
                                                    option.dueBalance === 0 && "text-muted-foreground"
                                                )}>
                                                    {formatDueBalanceCompact(option.dueBalance)}
                                                </span>
                                            </div>
                                        )}
                                    />
                                </div>
                                <div className="flex flex-col w-[184px] absolute left-[798px] top-[77px] z-0">
                                    <Label className="text-muted-foreground font-medium text-xs uppercase tracking-wide h-[14px] mb-1.5">Date</Label>
                                    <div className="[&>div>button]:bg-muted/30 [&>div>button]:border-border [&>div>button]:text-foreground [&>div>button]:text-xs [&>div>button]:h-10 [&>div>button]:min-h-[40px] [&>div>button]:px-2.5 [&>div>button]:py-1 [&>div>button]:rounded-lg [&>div>button]:border [&>div>button]:hover:bg-accent [&>div>button]:w-full [&>div>button]:justify-start">
                                        <DateTimePicker
                                            value={dateToDateTimePickerValue(purchaseDate)}
                                            onChange={(v) => setPurchaseDate(dateTimePickerValueToDate(v) || new Date())}
                                            required
                                        />
                                    </div>
                                </div>
                                <div className="flex flex-col absolute left-[987px] w-[132px]">
                                    <Label className="text-muted-foreground font-medium text-xs uppercase tracking-wide h-[14px] mb-1.5">Ref #</Label>
                                    <div className="relative">
                                        <FileText className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" size={14} />
                                        <Input 
                                            value={refNumber}
                                            onChange={(e) => setRefNumber(e.target.value)}
                                            className="pl-9 bg-input-background border-border h-10 text-sm"
                                            placeholder="Optional"
                                        />
                                    </div>
                                </div>
                            </div>
                            {multiCurrencyEnabled && (
                                <div className="mt-3 pt-3 border-t border-border/50 flex flex-wrap items-end gap-3">
                                    <div className="flex flex-col min-w-[120px]">
                                        <Label className="text-muted-foreground font-medium text-[10px] uppercase tracking-wide mb-1">
                                            Doc currency
                                        </Label>
                                        <Select
                                            value={documentCurrency}
                                            onValueChange={(v) => {
                                                const next = normalizeImportDocCurrency(v);
                                                const prev = documentCurrency;
                                                setDocumentCurrency(next);
                                                if (next === 'PKR') {
                                                    setFxRateToBase(1);
                                                    setItems((rows) =>
                                                        rows.map((row) => ({
                                                            ...row,
                                                            foreignUnitPrice: undefined,
                                                        }))
                                                    );
                                                } else {
                                                    if (!(fxRateToBase > 1) && prev === 'PKR') {
                                                        setFxRateToBase(0);
                                                    }
                                                    setItems((rows) =>
                                                        rows.map((row) => {
                                                            const rate = fxRateToBase > 0 ? fxRateToBase : 0;
                                                            const fc =
                                                                rate > 0
                                                                    ? (basePkrToForeign(row.price, rate) ?? 0)
                                                                    : Number(row.foreignUnitPrice) || 0;
                                                            return {
                                                                ...row,
                                                                foreignUnitPrice: fc,
                                                                price:
                                                                    rate > 0
                                                                        ? foreignToBasePkr(fc, rate)
                                                                        : row.price,
                                                            };
                                                        })
                                                    );
                                                }
                                            }}
                                        >
                                            <SelectTrigger className="h-9 bg-input-background border-border text-foreground text-sm">
                                                <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent className="bg-popover border-border text-foreground">
                                                <SelectItem value="PKR">PKR</SelectItem>
                                                {activeCurrencies.map((c) => (
                                                    <SelectItem key={c.code} value={c.code}>
                                                        {c.label}
                                                    </SelectItem>
                                                ))}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                    {isForeignImportCurrency(documentCurrency) && (
                                        <>
                                            <div className="flex flex-col w-[110px]">
                                                <Label className="text-muted-foreground font-medium text-[10px] uppercase tracking-wide mb-1">
                                                    Rate → PKR
                                                </Label>
                                                <Input
                                                    type="number"
                                                    min={0}
                                                    step="0.01"
                                                    className="h-9 bg-input-background border-border text-sm text-right"
                                                    value={fxRateToBase > 0 ? fxRateToBase : ''}
                                                    placeholder="e.g. 42.8"
                                                    onChange={(e) => setFxRateToBase(parseFloat(e.target.value) || 0)}
                                                />
                                            </div>
                                            <p className="text-[11px] text-muted-foreground max-w-[320px] pb-1">
                                                Grid prices are in {currencyLabel}. Books / GL use PKR (price × rate).
                                            </p>
                                        </>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* ============ LAYER 2: SCROLLABLE MAIN CONTENT (DUAL PANEL) ============ */}
            <div className="flex-1 overflow-hidden">
                <div className="invoice-container mx-auto px-6 h-full">
                    <div className="grid grid-cols-1 lg:grid-cols-[1fr_380px] gap-3 h-full py-3">
                        
                        {/* LEFT PANEL - Items Entry (Independent Scroll) */}
                        <div className="flex flex-col h-full overflow-hidden">
                            {/* Branch Validation Warning: admin must select; non-admin only when multi-branch and no mapping */}
                            {(isAdmin && (!branchId || branchId === 'all' || branchId.trim() === '')) || (!isAdmin && requiresBranchSelection) ? (
                                <div className="mb-3 p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-lg flex items-center gap-2">
                                    <AlertCircle size={16} className="text-yellow-400 flex-shrink-0" />
                                    <p className="text-xs text-yellow-400">
                                        {isAdmin
                                            ? 'Please select a branch before adding items. Branch is mandatory for purchases.'
                                            : 'Your user is not assigned to any branch. Ask admin to assign a branch.'}
                                    </p>
                                </div>
                            ) : null}
                            
                            {/* Items Table Section - Disabled when branch required but not selected */}
                            <div className={cn(
                                "flex flex-col h-full overflow-hidden",
                                (isAdmin && (!branchId || branchId === 'all' || branchId.trim() === '')) || (!isAdmin && requiresBranchSelection) ? "opacity-50 pointer-events-none" : ""
                            )}>
                            <PurchaseItemsSection
                                items={items}
                                setItems={setItems}
                                productSearchOpen={productSearchOpen}
                                setProductSearchOpen={setProductSearchOpen}
                                productSearchTerm={productSearchTerm}
                                setProductSearchTerm={setProductSearchTerm}
                                pendingProduct={pendingProduct}
                                setPendingProduct={setPendingProduct}
                                pendingQty={pendingQty}
                                setPendingQty={setPendingQty}
                                pendingPrice={pendingPrice}
                                setPendingPrice={setPendingPrice}
                                pendingSize={pendingSize}
                                setPendingSize={setPendingSize}
                                pendingColor={pendingColor}
                                setPendingColor={setPendingColor}
                                pendingThaans={pendingThaans}
                                setPendingThaans={setPendingThaans}
                                pendingMeters={pendingMeters}
                                setPendingMeters={setPendingMeters}
                                filteredProducts={filteredProducts}
                                handleSelectProduct={handleSelectProduct}
                                handleAddItem={commitPendingItem}
                                handleOpenPackingModal={handleOpenPackingModalById}
                                enablePacking={enablePacking}
                                searchInputRef={searchInputRef}
                                qtyInputRef={qtyInputRef}
                                priceInputRef={priceInputRef}
                                addBtnRef={addBtnRef}
                                // Variation handling
                                productVariations={productVariationsFromBackend}
                                handleInlineVariationSelect={handleInlineVariationSelect}
                                isEditMode={isEditMode}
                                updateItem={updateItem}
                                // Keyboard navigation
                                itemQtyRefs={itemQtyRefs}
                                itemPriceRefs={itemPriceRefs}
                                handleQtyKeyDown={handleQtyKeyDown}
                                handlePriceKeyDown={handlePriceKeyDown}
                                fxMode={fxMode}
                                currencyLabel={currencyLabel}
                                documentCurrency={documentCurrency}
                                fxRateToBase={fxRateToBase}
                            />
                            </div>
                        </div>

                        {/* RIGHT PANEL - Extra Expenses first, then Summary (Independent Scroll) */}
                        <div className="flex flex-col h-full overflow-y-auto space-y-3 pb-3">
                            {/* Extra Expenses Card – above Summary */}
                            <div className="bg-card border border-border rounded-lg p-4 space-y-3 shrink-0">
                                <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">Extra Expenses</h3>
                                
                                {/* Add Expense Form */}
                                <div className="grid grid-cols-3 gap-2">
                                    <Select value={newExpenseType} onValueChange={(v: any) => setNewExpenseType(v)}>
                                        <SelectTrigger className="h-9 bg-input-background border-border text-foreground text-xs">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent className="bg-input-background border-border text-foreground">
                                            <SelectItem value="freight">Freight</SelectItem>
                                            <SelectItem value="loading">Loading</SelectItem>
                                            <SelectItem value="unloading">Unloading</SelectItem>
                                            <SelectItem value="customs">Customs</SelectItem>
                                            <SelectItem value="Mobile Wallet">Mobile Wallet</SelectItem>
                                        </SelectContent>
                                    </Select>
                                    <Input 
                                        type="number"
                                        placeholder="Amount"
                                        value={newExpenseAmount > 0 ? newExpenseAmount : ''}
                                        onChange={(e) => setNewExpenseAmount(parseFloat(e.target.value) || 0)}
                                        className="h-9 bg-input-background border-border text-foreground text-xs"
                                    />
                                    <Button
                                        onClick={handleAddExpense}
                                        size="sm"
                                        className="h-9 bg-purple-600 hover:bg-purple-500 text-foreground text-xs"
                                    >
                                        <Plus size={14} className="mr-1" /> Add
                                    </Button>
                                </div>

                                {/* Expense List */}
                                {extraExpenses.length > 0 && (
                                    <div className="space-y-2 max-h-32 overflow-y-auto">
                                        {extraExpenses.map((exp) => (
                                            <div key={exp.id} className="flex items-center justify-between bg-input-background rounded p-2 text-sm">
                                                <span className="text-purple-400 capitalize">{exp.type}</span>
                                                <div className="flex items-center gap-2">
                                                    <span className="text-foreground font-medium text-sm">{exp.amount.toLocaleString()}</span>
                                                    <button
                                                        onClick={() => setExtraExpenses(extraExpenses.filter(e => e.id !== exp.id))}
                                                        className="text-red-400 hover:text-red-300"
                                                    >
                                                        <Trash2 size={12} />
                                                    </button>
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Summary Card */}
                            <div className="bg-gradient-to-br from-muted/60 to-muted/40 border border-border rounded-lg p-4 shrink-0">
                                <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-3">Purchase Summary</h3>
                                <div className="space-y-2">
                                    <div className="flex justify-between text-sm">
                                        <span className="text-muted-foreground">
                                          Items Subtotal{fxMode ? ` (${currencyLabel})` : ''}
                                        </span>
                                        <span className="text-foreground font-medium">
                                          {fxMode && foreignSubtotal != null
                                            ? formatCurrency(foreignSubtotal, documentCurrency)
                                            : formatCurrency(subtotal)}
                                        </span>
                                    </div>
                                    {fxMode && (
                                        <div className="flex justify-between text-xs text-muted-foreground">
                                            <span>≈ PKR @ {fxRateToBase || '—'}</span>
                                            <span className="tabular-nums">{formatCurrency(subtotal)}</span>
                                        </div>
                                    )}
                                    
                                    {/* Discount - Inline Input */}
                                    <div className="flex items-center justify-between gap-2 py-1">
                                        <div className="flex items-center gap-1.5">
                                            <Percent size={14} className="text-red-400" />
                                            <span className="text-sm text-muted-foreground">Discount</span>
                                        </div>
                                        <div className="flex items-center gap-1.5">
                                            <Select value={discountType} onValueChange={(v: any) => setDiscountType(v)}>
                                                <SelectTrigger className="w-14 h-8 bg-input-background border-border text-foreground text-sm px-2">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent className="bg-input-background border-border text-foreground min-w-[60px]">
                                                    <SelectItem value="percentage">%</SelectItem>
                                                    <SelectItem value="fixed">$</SelectItem>
                                                </SelectContent>
                                            </Select>
                                            <Input 
                                                type="number"
                                                placeholder="0"
                                                className="w-20 h-8 bg-input-background border-border text-foreground text-sm text-right px-2"
                                                value={discountValue > 0 ? discountValue : ''}
                                                onChange={(e) => setDiscountValue(parseFloat(e.target.value) || 0)}
                                            />
                                            {discountAmount > 0 && (
                                                <span className="text-sm text-red-400 font-medium min-w-[60px] text-right">
                                                    -{discountAmount.toLocaleString()}
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    {expensesTotal > 0 && (
                                        <div className="flex justify-between text-sm">
                                            <span className="text-purple-400">Extra Expenses</span>
                                            <span className="text-purple-400 font-medium">+{expensesTotal.toLocaleString()}</span>
                                        </div>
                                    )}

                                    {/* Payment history – directly under Extra Expenses, detail per payment */}
                                    {partialPayments.length > 0 && (
                                        <>
                                            <div className="pt-1">
                                                <h4 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-1.5 mb-1.5">
                                                    <Wallet size={14} />
                                                    Payment history {partialPayments.length > 0 && `(${partialPayments.length})`}
                                                </h4>
                                                <div className="space-y-1.5 max-h-48 overflow-y-auto">
                                                    {partialPayments.map((p) => (
                                                        <div key={p.id} className="flex items-center justify-between gap-2 bg-input-background/80 rounded-md px-2.5 py-2 border border-border/50">
                                                            <div className="flex items-center gap-2 min-w-0 flex-1">
                                                                {p.method === 'cash' && <Banknote size={14} className="text-green-500 shrink-0" />}
                                                                {p.method === 'bank' && <CreditCard size={14} className="text-blue-500 shrink-0" />}
                                                                {p.method === 'Mobile Wallet' && <Wallet size={14} className="text-amber-500 shrink-0" />}
                                                                <span className="text-sm text-foreground capitalize truncate">{p.method}</span>
                                                                {(p.reference || p.notes || (p.attachments?.length ?? 0) > 0) && (
                                                                    <span className="text-xs text-muted-foreground truncate">
                                                                        {p.reference && `Ref: ${p.reference}`}
                                                                        {p.reference && (p.notes || (p.attachments?.length ?? 0) > 0) && ' · '}
                                                                        {p.notes && `Note: ${p.notes}`}
                                                                        {p.notes && (p.attachments?.length ?? 0) > 0 && ' · '}
                                                                        {(p.attachments?.length ?? 0) > 0 && `${p.attachments!.length} file(s)`}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <span className="text-sm font-semibold text-[var(--erp-money-positive)] shrink-0 tabular-nums">{Number(p.amount).toLocaleString()}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </div>
                                        </>
                                    )}
                                    
                                    <Separator className="bg-muted" />
                                    
                                    {fxMode && foreignGrandDisplay != null ? (
                                        <>
                                            <div className="flex justify-between items-center pt-1">
                                                <span className="text-muted-foreground">
                                                    Grand Total ({currencyLabel})
                                                </span>
                                                <span className="text-xl font-semibold text-foreground tabular-nums">
                                                    {formatCurrency(foreignGrandDisplay, documentCurrency)}
                                                </span>
                                            </div>
                                            <div className="flex justify-between text-xs text-muted-foreground -mt-1">
                                                <span>≈ PKR</span>
                                                <span className="tabular-nums">{formatCurrency(totalAmount)}</span>
                                            </div>
                                            <div className="flex justify-between items-center pt-1">
                                                <span className="text-sm font-semibold text-foreground">
                                                    Due balance ({currencyLabel})
                                                </span>
                                                <span className="text-xl font-semibold text-orange-500 tabular-nums">
                                                    {formatCurrency(foreignDueDisplay ?? 0, documentCurrency)}
                                                </span>
                                            </div>
                                            <div className="flex justify-between text-xs text-muted-foreground -mt-1">
                                                <span>≈ PKR</span>
                                                <span className="tabular-nums">{formatCurrency(Math.max(0, balanceDue))}</span>
                                            </div>
                                        </>
                                    ) : (
                                        <>
                                            <div className="flex justify-between items-center pt-1">
                                                <span className="text-muted-foreground">Grand Total</span>
                                                <span className="text-xl font-semibold text-foreground">
                                                    {formatCurrency(totalAmount)}
                                                </span>
                                            </div>
                                            <div className="flex justify-between items-center pt-1">
                                                <span className="text-sm font-semibold text-foreground">Due balance</span>
                                                <span className="text-xl font-semibold text-orange-500">
                                                    {formatCurrency(Math.max(0, balanceDue))}
                                                </span>
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Attachments Card – upload purchase bill / docs; saved with payment when you Pay Now */}
                            <div className="bg-card border border-border rounded-lg p-4 space-y-3 shrink-0">
                                <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide flex items-center gap-2">
                                    <Paperclip size={14} />
                                    Attachments
                                </h3>
                                <input
                                    ref={purchaseAttachmentInputRef}
                                    type="file"
                                    accept="image/*,.pdf,application/pdf"
                                    multiple
                                    className="hidden"
                                    onChange={(e) => {
                                        void (async () => {
                                            const files = e.target.files;
                                            if (!files?.length) return;
                                            setIsProcessingPurchaseAttachments(true);
                                            try {
                                                const valid = Array.from(files).filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf');
                                                if (valid.length < (files.length || 0)) toast.error('Only images and PDF allowed.');
                                                const { files: processed, compressionMessages, skippedMessages } =
                                                    await prepareAttachmentFilesForUpload(valid, ATTACHMENT_MAX_BYTES);
                                                skippedMessages.forEach((msg) => toast.error(msg));
                                                compressionMessages.forEach((msg) => toast.success(msg));
                                                if (processed.length) setPurchaseAttachmentFiles((prev) => [...prev, ...processed]);
                                            } finally {
                                                setIsProcessingPurchaseAttachments(false);
                                                e.target.value = '';
                                            }
                                        })();
                                    }}
                                />
                                <label className="block cursor-pointer">
                                    <div
                                        tabIndex={0}
                                        className="border-2 border-dashed border-border rounded-lg p-3 hover:border-blue-500/50 hover:bg-accent/30 transition-all text-center outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                                        onClick={() => purchaseAttachmentInputRef.current?.click()}
                                        onPaste={(e) => {
                                            handleAttachmentPaste(e, (pasted) => {
                                                void (async () => {
                                                    setIsProcessingPurchaseAttachments(true);
                                                    try {
                                                        const valid = pasted.filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf' || !f.type);
                                                        const { files: processed, compressionMessages, skippedMessages } =
                                                            await prepareAttachmentFilesForUpload(valid, ATTACHMENT_MAX_BYTES);
                                                        skippedMessages.forEach((msg) => toast.error(msg));
                                                        compressionMessages.forEach((msg) => toast.success(msg));
                                                        if (processed.length) setPurchaseAttachmentFiles((prev) => [...prev, ...processed]);
                                                    } finally {
                                                        setIsProcessingPurchaseAttachments(false);
                                                    }
                                                })();
                                            }, { maxBytes: ATTACHMENT_MAX_BYTES, imageRawCapBytes: RAW_IMAGE_PROCESS_CAP_BYTES });
                                        }}
                                        onDragOver={(e) => { e.preventDefault(); e.currentTarget.classList.add('border-blue-500/50', 'bg-accent/30'); }}
                                        onDragLeave={(e) => { e.currentTarget.classList.remove('border-blue-500/50', 'bg-accent/30'); }}
                                        onDrop={(e) => {
                                            e.preventDefault();
                                            e.currentTarget.classList.remove('border-blue-500/50', 'bg-accent/30');
                                            void (async () => {
                                                const files = e.dataTransfer.files;
                                                if (!files?.length) return;
                                                setIsProcessingPurchaseAttachments(true);
                                                try {
                                                    const valid = Array.from(files).filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf');
                                                    const { files: processed, compressionMessages, skippedMessages } =
                                                        await prepareAttachmentFilesForUpload(valid, ATTACHMENT_MAX_BYTES);
                                                    skippedMessages.forEach((msg) => toast.error(msg));
                                                    compressionMessages.forEach((msg) => toast.success(msg));
                                                    if (processed.length) setPurchaseAttachmentFiles((prev) => [...prev, ...processed]);
                                                } finally {
                                                    setIsProcessingPurchaseAttachments(false);
                                                }
                                            })();
                                        }}
                                    >
                                        <Upload className="mx-auto mb-1 text-muted-foreground" size={20} />
                                        <p className="text-xs text-muted-foreground">{isProcessingPurchaseAttachments ? 'Compressing…' : 'Click, drop, or paste (Ctrl+V) — images, PDF'}</p>
                                        <p className="text-[10px] text-muted-foreground mt-0.5">Saved with purchase when you save</p>
                                    </div>
                                </label>
                                {purchaseAttachmentFiles.length > 0 && (
                                    <div className="space-y-1.5 max-h-28 overflow-y-auto">
                                        {purchaseAttachmentFiles.map((file, idx) => (
                                            <div key={idx} className="flex items-center justify-between gap-2 bg-input-background rounded-md px-2.5 py-2 border border-border/50">
                                                <FileText size={14} className="text-muted-foreground shrink-0" />
                                                <span className="text-sm text-muted-foreground truncate flex-1 min-w-0">{file.name}</span>
                                                <button
                                                    type="button"
                                                    onClick={() => setPurchaseAttachmentFiles((prev) => prev.filter((_, i) => i !== idx))}
                                                    className="text-red-400 hover:text-red-300 shrink-0 p-0.5"
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                                {(() => {
                                    const raw = (loadedPurchaseData as any)?.attachments;
                                    let purchaseSaved: { url: string; name?: string }[] = [];
                                    if (Array.isArray(raw)) purchaseSaved = raw;
                                    else if (raw && typeof raw === 'string') {
                                        try { purchaseSaved = JSON.parse(raw) || []; } catch { purchaseSaved = []; }
                                    }
                                    const fromPayments = partialPayments.flatMap((p) => (p.attachments || []).map((a) => ({ ...a, paymentMethod: p.method })));
                                    const hasPurchaseSaved = purchaseSaved.length > 0;
                                    return (
                                        <>
                                            {hasPurchaseSaved && (
                                                <div className="space-y-1.5 pt-1 border-t border-border">
                                                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">Saved with purchase</p>
                                                    <div className="space-y-1.5 max-h-24 overflow-y-auto">
                                                        {purchaseSaved.map((att: { url: string; name?: string }, idx: number) => (
                                                            <div key={idx} className="flex items-center justify-between gap-2 bg-input-background rounded-md px-2.5 py-1.5 border border-border/50">
                                                                <FileText size={12} className="text-muted-foreground shrink-0" />
                                                                <span className="text-xs text-muted-foreground truncate flex-1 min-w-0">{att.name || 'Attachment'}</span>
                                                                <Button
                                                                    type="button"
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    className="h-6 text-xs text-blue-400 hover:text-blue-300 shrink-0"
                                                                    onClick={async () => {
                                                                        const { getAttachmentOpenUrl } = await import('@/app/utils/paymentAttachmentUrl');
                                                                        const url = await getAttachmentOpenUrl(att.url);
                                                                        window.open(url, '_blank');
                                                                    }}
                                                                >
                                                                    Open
                                                                </Button>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                            {fromPayments.length > 0 && (
                                                <div className="space-y-1.5 pt-1 border-t border-border">
                                                    <p className="text-[10px] text-muted-foreground uppercase tracking-wide">From payments</p>
                                                    <div className="space-y-1.5 max-h-24 overflow-y-auto">
                                                        {fromPayments.map((att, idx) => (
                                                            <div key={idx} className="flex items-center justify-between gap-2 bg-input-background rounded-md px-2.5 py-1.5 border border-border/50">
                                                                <FileText size={12} className="text-muted-foreground shrink-0" />
                                                                <span className="text-xs text-muted-foreground truncate flex-1 min-w-0">{att.name || 'Attachment'}</span>
                                                                <Button
                                                                    type="button"
                                                                    variant="ghost"
                                                                    size="sm"
                                                                    className="h-6 text-xs text-blue-400 hover:text-blue-300 shrink-0"
                                                                    onClick={async () => {
                                                                        const { getAttachmentOpenUrl } = await import('@/app/utils/paymentAttachmentUrl');
                                                                        const url = await getAttachmentOpenUrl(att.url);
                                                                        window.open(url, '_blank');
                                                                    }}
                                                                >
                                                                    Open
                                                                </Button>
                                                            </div>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                        </>
                                    );
                                })()}
                                {purchaseAttachmentFiles.length === 0 && partialPayments.flatMap((p) => p.attachments || []).length === 0 && !(Array.isArray((loadedPurchaseData as any)?.attachments) && (loadedPurchaseData as any).attachments.length > 0) && (
                                    <p className="text-xs text-muted-foreground">No files yet. Add above; they’ll be saved with the purchase when you save.</p>
                                )}
                            </div>

                        </div>
                    </div>
                </div>
            </div>

            {/* ============ PAYMENT CHOICE DIALOG (like Sale – Pay Now / Credit) ============ */}
            <AlertDialog open={paymentChoiceDialogOpen} onOpenChange={setPaymentChoiceDialogOpen}>
                <AlertDialogContent className="bg-popover border-border text-foreground max-w-md">
                    <AlertDialogHeader>
                        <AlertDialogTitle className="text-xl font-bold flex items-center gap-2">
                            <DollarSign size={20} className="text-blue-400" />
                            Payment Option
                        </AlertDialogTitle>
                        <AlertDialogDescription className="text-muted-foreground pt-2">
                            Is purchase ki payment ab record karein ya credit par chhorein?
                        </AlertDialogDescription>
                    </AlertDialogHeader>
                    <div className="space-y-3 py-4">
                        <Button
                            onClick={async () => {
                                setPaymentChoiceDialogOpen(false);
                                const printFlag = pendingSaveAction?.print ?? false;
                                setPendingSaveAction(null);
                                try {
                                    await proceedWithSave(printFlag, true);
                                } catch (e) {
                                    console.error('[PURCHASE FORM] Save for payment failed:', e);
                                }
                            }}
                            className="w-full h-14 bg-blue-600 hover:bg-blue-700 text-white text-base font-semibold flex items-center justify-center gap-2"
                        >
                            <DollarSign size={20} />
                            Pay Now
                        </Button>
                        <Button
                            onClick={async () => {
                                setPaymentChoiceDialogOpen(false);
                                if (pendingSaveAction) {
                                    await proceedWithSave(pendingSaveAction.print, false);
                                }
                                setPendingSaveAction(null);
                            }}
                            className="w-full h-14 bg-muted hover:bg-gray-600 text-foreground text-base font-semibold flex items-center justify-center gap-2"
                        >
                            <CreditCard size={20} />
                            Credit (Save without payment)
                        </Button>
                    </div>
                    <AlertDialogFooter>
                        <AlertDialogCancel
                            onClick={() => setPendingSaveAction(null)}
                            className="bg-muted hover:bg-accent text-foreground border-border"
                        >
                            Cancel
                        </AlertDialogCancel>
                    </AlertDialogFooter>
                </AlertDialogContent>
            </AlertDialog>

            <UnifiedPaymentDialog
                isOpen={unifiedPaymentDialogOpen && !!savedPurchaseIdForPayment}
                onClose={() => {
                    setUnifiedPaymentDialogOpen(false);
                    setSavedPurchaseIdForPayment(null);
                    setPurchaseAttachmentFiles([]);
                    onClose();
                }}
                context="supplier"
                entityName={suppliers.find(s => s.id.toString() === supplierId)?.name || 'Supplier'}
                entityId={supplierId || undefined}
                outstandingAmount={totalAmount}
                totalAmount={totalAmount}
                paidAmount={0}
                previousPayments={[]}
                referenceNo={poNumber || undefined}
                referenceId={savedPurchaseIdForPayment || undefined}
                onSuccess={() => {
                    setUnifiedPaymentDialogOpen(false);
                    setSavedPurchaseIdForPayment(null);
                    setPurchaseAttachmentFiles([]);
                    window.dispatchEvent(new CustomEvent('paymentAdded'));
                    onClose();
                }}
            />

            {/* ============ LAYER 3: FIXED FOOTER ============ */}
            <div className="shrink-0 bg-popover border-t border-border">
                {/* Status Summary Row */}
                <div className="h-12 flex items-center justify-between px-6 border-b border-border/50">
                    <div className="flex items-center gap-3 text-xs text-muted-foreground">
                        {/* Items Count */}
                        <span>{items.length} Items</span>
                        <span className="w-1 h-1 rounded-full bg-gray-600" />
                        
                        {/* Total Quantity */}
                        <span>Qty: {items.reduce((sum, item) => sum + item.qty, 0).toLocaleString()}</span>
                        
                        {/* Packing Summary - Only when Enable Packing is ON and non-zero */}
                        {enablePacking && items.some(item => item.packingDetails) && (() => {
                            const totalBoxes = items.reduce((sum, item) => sum + (item.packingDetails?.total_boxes || 0), 0);
                            const totalPieces = items.reduce((sum, item) => sum + (item.packingDetails?.total_pieces || 0), 0);
                            const totalMeters = items.reduce((sum, item) => sum + (item.packingDetails?.total_meters || 0), 0);
                            const parts = [];
                            if (totalBoxes > 0) parts.push(`Box: ${totalBoxes}`);
                            if (totalPieces > 0) parts.push(`Pcs: ${totalPieces}`);
                            if (totalMeters > 0) parts.push(`Mtr: ${totalMeters.toLocaleString()}`);
                            return parts.length > 0 ? (
                                <>
                                    <span className="w-1 h-1 rounded-full bg-gray-600" />
                                    <span>{parts.join(' | ')}</span>
                                </>
                            ) : null;
                        })()}
                        
                        <span className="w-1 h-1 rounded-full bg-gray-600" />
                        
                        {/* Grand Total */}
                        <span>
                          Total:{' '}
                          {fxMode
                            ? formatCurrency(foreignGrandDisplay, documentCurrency)
                            : formatCurrency(totalAmount)}
                        </span>
                    </div>
                </div>
                
                {/* Action Buttons Row - FIXED 2 BUTTONS ONLY */}
                <div className="h-14 px-6 flex items-center justify-center">
                    <div className="flex gap-3 justify-center">
                            <Button 
                                type="button"
                                variant="outline"
                                className="h-10 bg-transparent border border-border hover:border-gray-600 hover:bg-accent text-foreground text-sm font-semibold"
                                onClick={() => handleSave(false)}
                                disabled={saving}
                            >
                                <Save size={15} className="mr-1.5" />
                                {saving ? (isEditMode ? 'Updating...' : 'Saving...') : (isEditMode ? 'Update' : 'Save')}
                            </Button>
                            <Button 
                                type="button"
                                className="h-10 bg-orange-600 hover:bg-orange-500 text-foreground text-sm font-bold shadow-lg shadow-orange-900/20"
                                onClick={() => handleSave(true)}
                                disabled={saving}
                            >
                                <Printer size={15} className="mr-1.5" />
                                {saving ? (isEditMode ? 'Updating...' : 'Saving...') : (isEditMode ? 'Update & Print' : 'Save & Print')}
                            </Button>
                    </div>
                </div>
            </div>

            {/* Packing Modal - Now rendered globally in GlobalDrawer */}

            {/* Add Supplier Modal - REMOVED (using GlobalDrawer contact form instead) */}
        </div>
    );
};