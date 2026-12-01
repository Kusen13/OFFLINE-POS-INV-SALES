/**
 * POS Page - Full mobile-first ordering interface
 * 
 * Features:
 * - Multi-business Department Ribbon & Category tabs
 * - Camera Barcode Scanner with live camera & beep/vibrate
 * - Order Holding / Parking (Hold Order, Recall Held Orders)
 * - Discounts (Senior / PWD 20%, Custom %, Custom ₱)
 * - Custom / Open Item quick sale
 * - Wholesale / Pakyawan Mode 1-tap toggling
 * - Product grid with quick-add & stock indicators
 * - Slide-up cart drawer with quantity controls
 * - Checkout flow with payment methods, tendered & change calculator
 * - Direct Online Server Write + Offline IndexedDB auto-sync fallback
 * - Full Receipt view with itemized discount & print/new sale buttons
 */

import { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { useCartStore } from '../../features/cart/cartStore';
import { useSyncStore } from '../../features/sync/syncStore';
import { formatCurrency } from '../../utils/currency';
import { generateUUID } from '../../utils/uuid';
import { nowISO, formatDateTime } from '../../utils/date';
import { saveSale, generateReceiptNumber } from '../../db/salesRepository';
import { getActiveProducts, getAllCategories, getAllPaymentMethods } from '../../db/productRepository';
import { creditSaleToDailyClosing } from '../../db/closingRepository';
import { fetchProductUpdates, syncSalesToServer } from '../../api/sync';
import { replaceAllProducts, replaceAllCategories, replaceAllPaymentMethods, setLastProductSync } from '../../db/productRepository';
import { type Product, type Category, type BusinessType, type BusinessDepartment } from '../../types/product';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import type { PaymentMethod, PendingSale, SplitPaymentLine } from '../../types/sale';
import { getAllCustomers, recordLocalCreditCharge, updateCustomerLoyalty, saveCustomer } from '../../db/customerRepository';
import type { Customer } from '../../types/customer';
import { useAuthStore } from '../../features/security/authStore';
import { StaffLockModal } from '../../components/pos/StaffLockModal';
import { ShiftModal } from '../../components/pos/ShiftModal';
import { DrawerPayOutModal } from '../../components/pos/DrawerPayOutModal';
import { updateActiveShiftSales, authenticateStaffPin } from '../../db/staffRepository';
import { BarcodeScannerModal } from '../../components/pos/BarcodeScannerModal';
import { soundEffects } from '../../utils/soundEffects';
import { isValidImageUrl } from '../../utils/imageCompressor';
import { deductProductWithVariantFallback } from '../../utils/variantInventory';
import { ProductImage } from '../../components/common/ProductImage';
import { AnchoredPopover } from '../../components/common/AnchoredPopover';

type POSView = 'menu' | 'cart' | 'checkout' | 'receipt';
type DiscountType = 'none' | 'senior_pwd' | 'percent' | 'fixed';

export interface ProductGroup {
  id: string;
  baseName: string;
  isGroup: boolean;
  category_name?: string;
  image_path?: string | null;
  items: Product[];
  minPrice: number;
  maxPrice: number;
  inCartCount: number;
  totalStock?: number;
}

export function POSPage() {
  const isOnline = useOnlineStatus();
  const {
    items,
    addItem,
    addItemByWeight,
    removeItem,
    incrementItem,
    decrementItem,
    clearCart,
    getItemCount,
    getSubtotal,
    parkCurrentCart,
    recallParkedCart,
    removeParkedCart,
    parkedCarts,
    addCustomItem,
    isWholesaleMode,
    toggleWholesaleMode,
  } = useCartStore();
  const { pendingCount, performSync, refreshCounts } = useSyncStore();

  const [view, setView] = useState<POSView>('menu');
  const [products, setProducts] = useState<Product[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [paymentMethods, setPaymentMethods] = useState<PaymentMethod[]>([]);
  const [activeCategory, setActiveCategory] = useState<number | null>(null);
  const [departments, setDepartments] = useState<BusinessDepartment[]>(() => getAllBusinessDepartments());
  const [selectedDept, setSelectedDept] = useState<BusinessType>('barbeque');

  // Rice / Variant Selection & Weight Keypad States
  const [selectedGroupForModal, setSelectedGroupForModal] = useState<ProductGroup | null>(null);
  const [weightModalProduct, setWeightModalProduct] = useState<Product | null>(null);
  const [weightInput, setWeightInput] = useState<string>('1.00');

  // Scanner, Hold, Custom Item, Discount States
  const [showScanner, setShowScanner] = useState(false);
  const [showHeldModal, setShowHeldModal] = useState(false);
  const [showParkModal, setShowParkModal] = useState(false);
  const [parkModalAnchor, setParkModalAnchor] = useState<HTMLElement | null>(null);
  const [parkCustomerName, setParkCustomerName] = useState('');
  const [showCustomModal, setShowCustomModal] = useState(false);
  const [customModalAnchor, setCustomModalAnchor] = useState<HTMLElement | null>(null);
  const [customName, setCustomName] = useState('');
  const [customPrice, setCustomPrice] = useState('');

  // Discount State
  const [discountType, setDiscountType] = useState<DiscountType>('none');
  const [discountPercent, setDiscountPercent] = useState<number>(0);
  const [discountFixed, setDiscountFixed] = useState<number>(0);

  // Toast message
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const showToast = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 3000);
  };

  useEffect(() => {
    const handleDeptUpdated = () => {
      setDepartments(getAllBusinessDepartments());
    };
    window.addEventListener('pos_departments_updated', handleDeptUpdated);
    return () => window.removeEventListener('pos_departments_updated', handleDeptUpdated);
  }, []);

  const getDeptOfCategory = (cat: Category): BusinessType => {
    if (cat.business_type) return cat.business_type;
    const n = cat.name.toLowerCase();
    if (n.includes('bbq') || n.includes('ihaw') || n.includes('barbeque')) return 'barbeque';
    if (n.includes('rice') || n.includes('bigas')) return 'rice';
    if (n.includes('gulay') || n.includes('vegetable')) return 'vegetables';
    return 'groceries';
  };

  const deptCategories = useMemo(() => {
    // Only include categories that actually have active products to sell in this department!
    const activeCatIds = new Set(
      products
        .filter(p => {
          if (!p.is_active || p.item_type === 'supply') return false;
          if (p.business_type) return p.business_type === selectedDept;
          const c = categories.find(cat => cat.id === p.category_id);
          return c ? getDeptOfCategory(c) === selectedDept : selectedDept === 'groceries';
        })
        .map(p => p.category_id)
    );
    return categories.filter(c => getDeptOfCategory(c) === selectedDept && activeCatIds.has(c.id));
  }, [categories, selectedDept, products]);

  const [searchQuery, setSearchQuery] = useState('');

  // StoreHub Cashier Operations State
  const { currentStaff, isTerminalLocked, activeShift, verifyManagerPin } = useAuthStore();
  const [isStaffLockModalOpen, setIsStaffLockModalOpen] = useState(false);
  const [shiftModalConfig, setShiftModalConfig] = useState<{ isOpen: boolean; mode: 'OPEN' | 'CLOSE' }>({
    isOpen: false,
    mode: 'OPEN',
  });
  const [isPayOutModalOpen, setIsPayOutModalOpen] = useState(false);
  const [showVoidPinModal, setShowVoidPinModal] = useState(false);
  const [voidPinInput, setVoidPinInput] = useState('');
  const [voidPinError, setVoidPinError] = useState<string | null>(null);
  const [pendingVoidAction, setPendingVoidAction] = useState<(() => void) | null>(null);

  // StoreHub Void Guard: requires Manager PIN for cashiers before clearing or voiding cart
  const executeWithVoidGuard = (action: () => void) => {
    if (currentStaff.role === 'cashier' && items.length > 0) {
      setPendingVoidAction(() => action);
      setVoidPinInput('');
      setVoidPinError(null);
      setShowVoidPinModal(true);
    } else {
      action();
    }
  };
  const searchInputRef = useRef<HTMLInputElement>(null);
  const [loading, setLoading] = useState(true);
  const [syncingProducts, setSyncingProducts] = useState(false);
  const [lastReceipt, setLastReceipt] = useState<PendingSale | null>(null);

  // Customer & Suki state for credit/utang and direct customer name entry
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(null);
  const [customerNameInput, setCustomerNameInput] = useState<string>('');
  const [showQuickCustomerModal, setShowQuickCustomerModal] = useState(false);
  const [quickCustName, setQuickCustName] = useState('');
  const [quickCustPhone, setQuickCustPhone] = useState('');
  const [quickCustCreditLimit, setQuickCustCreditLimit] = useState('2000');
  const [useLoyaltyPoints, setUseLoyaltyPoints] = useState(false);

  // StoreHub Order Mode & Kitchen Printing Protocol
  const [orderType, setOrderType] = useState<'DINE_IN' | 'TAKEOUT' | 'DELIVERY'>('DINE_IN');
  const [tableNumber, setTableNumber] = useState<string>('');
  const [printTicketType, setPrintTicketType] = useState<'RECEIPT' | 'KOT'>('RECEIPT');
  // Manager Override state for credit limit, custom discounts, and drawer kick
  const [managerOverrideApproved, setManagerOverrideApproved] = useState(false);
  const [showManagerPinModal, setShowManagerPinModal] = useState(false);
  const [managerPinInput, setManagerPinInput] = useState('');
  const [managerPinError, setManagerPinError] = useState<string | null>(null);
  const [pendingManagerAction, setPendingManagerAction] = useState<{
    action: () => void;
    title: string;
    description: string;
  } | null>(null);

  const requestManagerOverride = (action: () => void, title: string, description: string) => {
    if (currentStaff.role === 'cashier') {
      setPendingManagerAction({ action, title, description });
      setManagerPinInput('');
      setManagerPinError(null);
      setShowManagerPinModal(true);
    } else {
      action();
    }
  };

  const handleNoSaleDrawerKick = () => {
    requestManagerOverride(
      () => {
        soundEffects.playSuccessChime();
        setToastMsg('Cash drawer opened (No-sale kick audited)');
        setTimeout(() => setToastMsg(null), 3500);
      },
      'Open Cash Drawer (No-Sale)',
      'Supervisor authorization required to pop cash drawer without a sale.'
    );
  };

  // Cashier management state
  const cashierList = useMemo<string[]>(() => {
    try {
      const s = JSON.parse(localStorage.getItem('pos_app_settings') || '{}');
      if (s.cashier_list && typeof s.cashier_list === 'string') {
        const list = s.cashier_list.split(',').map((c: string) => c.trim()).filter(Boolean);
        if (list.length > 0) return list;
      }
    } catch {}
    return ['Cashier 1', 'Manager'];
  }, []);

  const [activeCashier, setActiveCashier] = useState<string>(() => {
    try {
      const saved = localStorage.getItem('pos_active_cashier');
      if (saved) return saved;
      const s = JSON.parse(localStorage.getItem('pos_app_settings') || '{}');
      if (s.cashier_list) {
        const list = s.cashier_list.split(',').map((c: string) => c.trim()).filter(Boolean);
        if (list[0]) return list[0];
      }
    } catch {}
    return 'Cashier 1';
  });
  const [showCashierModal, setShowCashierModal] = useState(false);
  const [newCashierInput, setNewCashierInput] = useState('');

  // Split payment state
  const [isSplitPayment, setIsSplitPayment] = useState(false);
  const [splitLines, setSplitLines] = useState<SplitPaymentLine[]>([
    { method_id: 1, method_name: 'Cash', amount: 0, reference: '' },
    { method_id: 2, method_name: 'GCash', amount: 0, reference: '' },
  ]);

  // Store Settings for Receipt Printing
  const storeSettings = useMemo(() => {
    try {
      const s = JSON.parse(localStorage.getItem('pos_app_settings') || '{}');
      return {
        store_name: s.store_name || 'OFFLINE POS STORE',
        store_subtitle: s.store_subtitle || '',
        store_logo: s.store_logo || null,
        store_address: s.store_address || '',
        store_contact: s.store_contact || '',
        receipt_header: s.receipt_header || '*** OFFICIAL SALES RECEIPT ***',
        receipt_footer: s.receipt_footer || 'Maraming Salamat Po sa Inyong Pagtangkilik! Balik Kayo!',
        printer_width: s.printer_width || '58mm',
      };
    } catch {}
    return {
      store_name: 'OFFLINE POS STORE',
      store_subtitle: '',
      store_logo: null,
      store_address: '',
      store_contact: '',
      receipt_header: '*** OFFICIAL SALES RECEIPT ***',
      receipt_footer: 'Maraming Salamat Po sa Inyong Pagtangkilik! Balik Kayo!',
      printer_width: '58mm',
    };
  }, [view]);

  // Checkout state
  const [paymentMethodId, setPaymentMethodId] = useState(1);
  const [cashTendered, setCashTendered] = useState<number>(0);
  const [paymentRef, setPaymentRef] = useState('');
  const [notes, setNotes] = useState('');
  const [processing, setProcessing] = useState(false);

  const itemCount = getItemCount();
  const subtotal = getSubtotal();

  // Dynamic Discount Calculation
  const discountAmount = useMemo(() => {
    if (discountType === 'senior_pwd') {
      return Math.round(subtotal * 0.20 * 100) / 100;
    }
    if (discountType === 'percent') {
      return Math.round(subtotal * (discountPercent / 100) * 100) / 100;
    }
    if (discountType === 'fixed') {
      return Math.min(subtotal, discountFixed);
    }
    return 0;
  }, [subtotal, discountType, discountPercent, discountFixed]);

  const selectedCustomer = useMemo(() => {
    return customers.find(c => c.id === selectedCustomerId);
  }, [customers, selectedCustomerId]);

  // Customer Loyalty Points Redemption (₱1 = 1 point)
  const pointsRedeemedValue = useMemo(() => {
    if (!useLoyaltyPoints || !selectedCustomer || !selectedCustomer.loyalty_points) return 0;
    const payableBeforePoints = Math.max(0, subtotal - discountAmount);
    return Math.min(selectedCustomer.loyalty_points, payableBeforePoints);
  }, [useLoyaltyPoints, selectedCustomer, subtotal, discountAmount]);

  const total = Math.max(0, subtotal - discountAmount - pointsRedeemedValue);

  // Load active customers and auto-fill split lines when entering checkout
  useEffect(() => {
    if (view === 'checkout') {
      getAllCustomers().then(c => setCustomers(c.filter(cust => cust.is_active))).catch(() => {});
      const sum = splitLines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
      if (sum === 0 && total > 0) {
        setSplitLines([
          { method_id: 1, method_name: 'Cash', amount: Math.ceil(total / 2), reference: '' },
          { method_id: 2, method_name: 'GCash', amount: Math.floor(total / 2), reference: '' },
        ]);
      }
    }
  }, [view, total]);

  // Load products from IndexedDB (offline-first) and listen for inventory updates
  useEffect(() => {
    loadLocalData();

    const handleInvUpdate = async () => {
      const prods = await getActiveProducts();
      setProducts(prods.filter(p => p.item_type !== 'supply'));
    };
    window.addEventListener('pos_inventory_updated', handleInvUpdate);
    window.addEventListener('pos_sync_completed', handleInvUpdate);
    window.addEventListener('focus', loadLocalData);
    const handleVis = () => {
      if (document.visibilityState === 'visible') loadLocalData();
    };
    document.addEventListener('visibilitychange', handleVis);

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel('pos_channel');
      channel.onmessage = (event) => {
        if (event.data?.type === 'INVENTORY_UPDATED' || event.data?.type === 'SYNC_COMPLETED') {
          handleInvUpdate();
        }
      };
    } catch (_) {}

    return () => {
      window.removeEventListener('pos_inventory_updated', handleInvUpdate);
      window.removeEventListener('pos_sync_completed', handleInvUpdate);
      window.removeEventListener('focus', loadLocalData);
      document.removeEventListener('visibilitychange', handleVis);
      if (channel) channel.close();
    };
  }, []);

  async function handleDownloadProducts() {
    setSyncingProducts(true);
    try {
      const data = await fetchProductUpdates();
      if (data.products && data.products.length > 0) {
        await replaceAllProducts(data.products);
        await replaceAllCategories(data.categories);
        await replaceAllPaymentMethods(data.payment_methods);
        await setLastProductSync(data.server_time);
        // Only show products (not supplies) in POS
        setProducts(data.products.filter(p => p.is_active && p.item_type !== 'supply'));
        setCategories(data.categories);
        setPaymentMethods(data.payment_methods.filter(m => m.is_active));
        showToast('Product catalog downloaded from server!');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to reach server');
    } finally {
      setSyncingProducts(false);
    }
  }

  async function loadLocalData() {
    try {
      const [prods, cats, methods] = await Promise.all([
        getActiveProducts(),
        getAllCategories(),
        getAllPaymentMethods(),
      ]);

      if (prods.length > 0) {
        setProducts(prods.filter(p => p.item_type !== 'supply'));
        setCategories(cats);
        setPaymentMethods(methods.length > 0 ? methods : [{ id: 1, name: 'Cash', is_active: true, sort_order: 1 }]);
        setLoading(false);
      }

      try {
        const data = await fetchProductUpdates();
        if (data.products && data.products.length > 0) {
          await replaceAllProducts(data.products);
          await replaceAllCategories(data.categories);
          await replaceAllPaymentMethods(data.payment_methods);
          await setLastProductSync(data.server_time);
          setProducts(data.products.filter(p => p.is_active && p.item_type !== 'supply'));
          setCategories(data.categories);
          setPaymentMethods(data.payment_methods.filter(m => m.is_active));
        }
      } catch (err) {
        console.warn('Background product stock refresh skipped (offline or network error):', err);
      }
    } finally {
      setLoading(false);
    }
  }

  // Barcode scanned handler
  function handleBarcodeScanned(barcode: string) {
    const raw = barcode.trim();
    const clean = raw.toLowerCase();
    const found = products.find(p => p.sku?.toLowerCase() === clean || p.name.toLowerCase().includes(clean));
    if (found) {
      // Check negative stock setting
      const allowNeg = localStorage.getItem('pos_allow_negative_stock') !== 'false';
      if (!allowNeg && (found.current_stock ?? 0) <= 0) {
        soundEffects.playWarningTone();
        showToast(`Out of stock: "${found.name}" (0 pcs)!`);
        return;
      }

      if (found.sell_by_weight || found.unit === 'kg') {
        soundEffects.playBeep();
        setWeightModalProduct(found);
        setWeightInput('1.00');
      } else {
        addItem(found);
        soundEffects.playBeep();
        showToast(`Added to Cart: ${found.name}`);
      }
    } else {
      soundEffects.playWarningTone();
      showToast(`Barcode not found: "${raw}". Use + Custom Item or search.`);
    }
  }

  // Hold / Park Cart handler
  function handleHoldOrderSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (items.length === 0) return;
    const name = parkCustomerName.trim() || customerNameInput.trim() || (orderType === 'DINE_IN' && tableNumber.trim() ? `Table ${tableNumber.trim()}` : '') || 'Customer';
    const success = parkCurrentCart(name, selectedCustomerId);
    if (success) {
      setShowParkModal(false);
      setParkCustomerName('');
      setCustomerNameInput('');
      setTableNumber('');
      setSelectedCustomerId(null);
      soundEffects.playBeep();
      setView('menu');
      showToast(`Order held for "${name}"!`);
    }
  }

  // Custom Item add handler
  function handleAddCustomItemSubmit(e: React.FormEvent) {
    e.preventDefault();
    const price = parseFloat(customPrice);
    if (!customName.trim() || isNaN(price) || price < 0) {
      showToast('Please enter a valid item name and price.');
      return;
    }
    addCustomItem(customName.trim(), price, 1);
    soundEffects.playBeep();
    setShowCustomModal(false);
    setCustomName('');
    setCustomPrice('');
    showToast(`Added to Cart: ${customName} (${formatCurrency(price)})`);
  }

  // Filter products strictly scoped to selected Business Department
  const filteredProducts = useMemo(() => {
    let result = products.filter(p => {
      if (p.business_type) return p.business_type === selectedDept;
      const c = categories.find(cat => cat.id === p.category_id);
      return c ? getDeptOfCategory(c) === selectedDept : selectedDept === 'groceries';
    });
    if (activeCategory !== null) {
      result = result.filter(p => p.category_id === activeCategory);
    }
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      result = result.filter(p => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
    }
    return result;
  }, [products, selectedDept, activeCategory, searchQuery, categories]);

  // Memoized grouped products for clean display (e.g. Buco Pandan with 3 variants)
  const displayCards = useMemo<ProductGroup[]>(() => {
    const groupMap = new Map<string, Product[]>();

    for (const prod of filteredProducts) {
      const dashIdx = prod.name.lastIndexOf(' - ');
      const base = dashIdx !== -1 ? prod.name.substring(0, dashIdx).trim() : prod.name.trim();

      if (!groupMap.has(base)) {
        groupMap.set(base, []);
      }
      groupMap.get(base)!.push(prod);
    }

    const cards: ProductGroup[] = [];

    for (const [baseName, prods] of groupMap.entries()) {
      const isGroup = prods.length > 1;

      const prices = prods.map(p =>
        isWholesaleMode && (p.reseller_price ?? 0) > 0 ? (p.reseller_price ?? p.selling_price) : p.selling_price
      );
      const minPrice = Math.min(...prices);
      const maxPrice = Math.max(...prices);

      const inCartCount = prods.reduce((sum, p) => {
        const c = items.find(i => i.product_id === p.id);
        return sum + (c ? (c.sell_by_weight ? 1 : c.quantity) : 0);
      }, 0);

      cards.push({
        id: isGroup ? `group-${baseName}` : String(prods[0].id),
        baseName,
        isGroup,
        category_name: prods[0].category_name,
        image_path: prods[0].image_path ?? null,
        items: prods,
        minPrice,
        maxPrice,
        inCartCount,
        totalStock: isGroup ? undefined : prods[0].current_stock,
      });
    }

    return cards;
  }, [filteredProducts, isWholesaleMode, items]);

  // Desktop POS Keyboard Shortcuts
  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      const isInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT';

      // F2: Focus Search
      if (e.key === 'F2') {
        e.preventDefault();
        if (view !== 'menu') setView('menu');
        setTimeout(() => {
          searchInputRef.current?.focus();
          searchInputRef.current?.select();
        }, 50);
        return;
      }

      // F4: Open Custom Item Modal
      if (e.key === 'F4') {
        e.preventDefault();
        setShowCustomModal(true);
        return;
      }

      // F8: Charge / Checkout (1-Screen Instant Charge)
      if (e.key === 'F8') {
        e.preventDefault();
        if (items.length > 0 && !processing) {
          const isCash = paymentMethods.find(m => m.id === paymentMethodId)?.name === 'Cash';
          if (isCash && (!cashTendered || cashTendered < total)) {
            setCashTendered(total);
          }
          handleCheckout();
        }
        return;
      }

      // Escape: Close modals, back to menu, or clear search
      if (e.key === 'Escape') {
        if (showCustomModal) { setShowCustomModal(false); return; }
        if (showScanner) { setShowScanner(false); return; }
        if (showHeldModal) { setShowHeldModal(false); return; }
        if (showParkModal) { setShowParkModal(false); return; }
        if (selectedGroupForModal) { setSelectedGroupForModal(null); return; }
        if (weightModalProduct) { setWeightModalProduct(null); return; }
        if (view === 'checkout') { setView('menu'); return; }
        if (searchQuery) {
          setSearchQuery('');
          searchInputRef.current?.blur();
          return;
        }
      }

      // '/' to quick search if not typing in an input
      if (e.key === '/' && !isInput && view === 'menu') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [items.length, view, showCustomModal, showScanner, showHeldModal, showParkModal, selectedGroupForModal, weightModalProduct, searchQuery]);

  // Enter key inside search bar (for hardware barcode scanners or quick add)
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      const q = searchQuery.trim().toLowerCase();
      if (!q) return;

      // 1. Exact SKU / Barcode match among all active products
      const exactMatch = products.find(p => p.sku?.toLowerCase() === q || p.name.toLowerCase() === q);
      if (exactMatch) {
        e.preventDefault();
        handleBarcodeScanned(exactMatch.sku || exactMatch.name);
        setSearchQuery('');
        return;
      }

      // 2. If exactly 1 product matched in current filtered list
      if (filteredProducts.length === 1) {
        e.preventDefault();
        const p = filteredProducts[0];
        handleBarcodeScanned(p.sku || p.name);
        setSearchQuery('');
        return;
      }
    }
  };

  // Process checkout
  async function handleCheckout() {
    if (items.length === 0) return;
    setProcessing(true);

    try {
      const receiptNumber = await generateReceiptNumber();
      const selectedMethod = paymentMethods.find(m => m.id === paymentMethodId);
      const selectedCustomer = customers.find(c => c.id === selectedCustomerId);

      let finalPaymentMethodName = selectedMethod?.name ?? 'Cash';
      let finalCashTendered: number | null = selectedMethod?.name === 'Cash' ? cashTendered : null;
      let finalChangeAmount: number | null = selectedMethod?.name === 'Cash' ? Math.max(0, cashTendered - total) : null;
      let finalSplitPayments: SplitPaymentLine[] | null = null;
      let utangAmountToRecord = 0;

      if (isSplitPayment) {
        const validSplits: SplitPaymentLine[] = splitLines.map(l => ({
          method_id: l.method_id,
          method_name: l.method_name,
          amount: Number(l.amount) || 0,
          reference: l.reference ? l.reference.trim() : null,
        }));
        finalSplitPayments = validSplits;
        finalPaymentMethodName = 'Split (' + validSplits.map(l => `${l.method_name}: ₱${l.amount.toFixed(2)}`).join(' + ') + ')';

        const cashLine = validSplits.find(l => l.method_name.toLowerCase().includes('cash'));
        const totalSplitAmount = validSplits.reduce((sum, l) => sum + l.amount, 0);

        if (cashLine && totalSplitAmount > total) {
          finalCashTendered = cashLine.amount;
          finalChangeAmount = totalSplitAmount - total;
        } else if (cashLine) {
          finalCashTendered = cashLine.amount;
          finalChangeAmount = null;
        } else {
          finalCashTendered = null;
          finalChangeAmount = null;
        }

        const utangLines = validSplits.filter(l => l.method_name.toLowerCase().includes('utang') || l.method_name.toLowerCase().includes('credit'));
        utangAmountToRecord = utangLines.reduce((sum, l) => sum + l.amount, 0);
      } else {
        if (finalPaymentMethodName.toLowerCase().includes('utang') || finalPaymentMethodName.toLowerCase().includes('credit')) {
          utangAmountToRecord = total;
        }
      }

      const sale: PendingSale = {
        uuid: generateUUID(),
        receipt_number: receiptNumber,
        items: items.map(i => ({ ...i })),
        subtotal,
        discount_amount: discountAmount,
        tax_amount: 0,
        total_amount: total,
        cash_tendered: finalCashTendered,
        change_amount: finalChangeAmount,
        payment_method_id: isSplitPayment ? 99 : paymentMethodId,
        payment_method_name: finalPaymentMethodName,
        payment_reference: isSplitPayment ? null : (paymentRef || null),
        split_payments: finalSplitPayments,
        customer_id: selectedCustomerId,
        customer_name: customerNameInput.trim() || selectedCustomer?.name || null,
        cashier_name: activeCashier,
        order_type: orderType,
        table_number: orderType === 'DINE_IN' && tableNumber.trim() ? tableNumber.trim() : null,
        source_device: localStorage.getItem('pos_device_id') ?? 'unknown',
        notes: notes || null,
        sold_at: nowISO(),
        sync_status: 'PENDING',
        created_at: nowISO(),
      };

      // ── Direct Online Write ──
      try {
        if (typeof navigator === 'undefined' || navigator.onLine) {
          const syncRes = await syncSalesToServer([sale]);
          if (syncRes && (syncRes.synced?.length > 0 || syncRes.duplicates?.length > 0)) {
            sale.sync_status = 'SYNCED';
            sale.synced_at = new Date().toISOString();
          }
        }
      } catch (directErr) {
        console.info('Offline transaction queued for auto-sync:', directErr);
        sale.sync_status = 'PENDING';
      }

      await saveSale(sale);

      // Record credit charge locally in customer ledger if utang was used
      if (utangAmountToRecord > 0 && selectedCustomerId) {
        try {
          await recordLocalCreditCharge(selectedCustomerId, sale, utangAmountToRecord);
        } catch (credErr) {
          console.warn('Could not record credit charge locally:', credErr);
        }
      }

      // Update active register shift totals (StoreHub Shift Lifecycle)
      const isMethodCash = finalPaymentMethodName === 'Cash';
      const isMethodCredit = finalPaymentMethodName.toLowerCase().includes('utang') || finalPaymentMethodName.toLowerCase().includes('credit');
      const cashPortion = isMethodCash ? total : 0;
      const nonCashPortion = !isMethodCash && !isMethodCredit ? total : 0;
      updateActiveShiftSales(cashPortion, nonCashPortion, utangAmountToRecord);

      // Instantly deduct local stock with enterprise variant fallback
      for (const item of sale.items) {
        try {
          await deductProductWithVariantFallback(
            item,
            products,
            sale.receipt_number
          );
        } catch (stockErr) {
          console.warn(`Could not adjust stock for ${item.product_name}:`, stockErr);
        }
      }

      // Automatically credit POS transaction to today's Daily Closing draft
      try {
        await creditSaleToDailyClosing(sale);
      } catch (closingErr) {
        console.warn('Could not credit sale to daily closing:', closingErr);
      }

      // Update in-memory product stock in POS screen
      setProducts(prev =>
        prev.map(p => {
          const sold = sale.items.find(i => i.product_id === p.id);
          if (sold) {
            return { ...p, current_stock: Math.max(0, (p.current_stock || 0) - sold.quantity) };
          }
          return p;
        })
      );

      // Process StoreHub Customer Loyalty Points Earn & Redeem
      if (selectedCustomerId && selectedCustomer) {
        if (pointsRedeemedValue > 0) {
          try {
            await updateCustomerLoyalty(selectedCustomerId, -pointsRedeemedValue, true);
          } catch (ptsErr) {
            console.warn('Could not deduct redeemed loyalty points:', ptsErr);
          }
        }
        // Earn 1 point per ₱100 spent (excluding point discount)
        const earnedPoints = Math.floor(total / 100);
        if (earnedPoints > 0) {
          try {
            await updateCustomerLoyalty(selectedCustomerId, earnedPoints, false);
          } catch (ptsErr) {
            console.warn('Could not award loyalty points:', ptsErr);
          }
        }
      }

      setLastReceipt(sale);
      clearCart();
      setCashTendered(0);
      setPaymentRef('');
      setNotes('');
      setDiscountType('none');
      setDiscountPercent(0);
      setDiscountFixed(0);
      setUseLoyaltyPoints(false);
      setView('receipt');
      refreshCounts();

      // Sound effect & auto-print receipt
      soundEffects.playSuccessChime();
      if (typeof window !== 'undefined' && localStorage.getItem('pos_auto_print_receipt') === 'true') {
        setTimeout(() => {
          window.print();
        }, 400);
      }

      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('pos_sale_completed'));
        try {
          const ch = new BroadcastChannel('pos_channel');
          ch.postMessage({ type: 'SALE_COMPLETED', timestamp: Date.now() });
          ch.close();
        } catch (_) {}
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Checkout failed');
    } finally {
      setProcessing(false);
    }
  }

  function startNewSale() {
    setLastReceipt(null);
    setDiscountType('none');
    setDiscountPercent(0);
    setDiscountFixed(0);
    setSelectedCustomerId(null);
    setCustomerNameInput('');
    setUseLoyaltyPoints(false);
    setOrderType('DINE_IN');
    setTableNumber('');
    setIsSplitPayment(false);
    setView('menu');
  }

  // Smart Cash Presets (StoreHub Quick Tender Engine)
  const smartCashPresets = useMemo(() => {
    if (total <= 0) return [20, 50, 100, 200, 500, 1000];
    const set = new Set<number>();
    
    // Nearest roundups
    const r10 = Math.ceil(total / 10) * 10;
    const r50 = Math.ceil(total / 50) * 50;
    const r100 = Math.ceil(total / 100) * 100;
    const r500 = Math.ceil(total / 500) * 500;
    const r1000 = Math.ceil(total / 1000) * 1000;

    [r10, r50, r100, r500, r1000].forEach(r => {
      if (r > total) set.add(r);
    });

    [50, 100, 200, 500, 1000].forEach(b => {
      if (b > total) set.add(b);
    });

    return Array.from(set).sort((a, b) => a - b).slice(0, 5);
  }, [total]);

  if (loading) {
    return (
      <div className="min-h-dvh bg-surface-950 flex items-center justify-center">
        <div className="flex flex-col items-center gap-3">
          <div className="w-12 h-12 border-3 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
          <p className="text-surface-400 text-sm">Loading products...</p>
        </div>
      </div>
    );
  }

  // ============================================================
  // RECEIPT VIEW
  // ============================================================
  if (view === 'receipt' && lastReceipt) {
    return (
      <div className="min-h-dvh bg-surface-950 flex flex-col justify-center items-center p-3 sm:p-4">
        {/* On-Screen Card Preview */}
        <div className="w-full max-w-sm bg-surface-850 rounded-2xl border border-surface-800/80 p-5 sm:p-6 shadow-2xl animate-fade-in no-print">
          {/* Success header */}
          <div className="text-center mb-4">
            <div className="w-14 h-14 mx-auto rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mb-2 shadow-inner">
              <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
              </svg>
            </div>
            {storeSettings.store_logo && (
              <img
                src={storeSettings.store_logo}
                alt="Logo"
                className="w-12 h-12 mx-auto mb-2 rounded-xl object-cover border border-surface-800/60 shadow-xs"
              />
            )}
            <h2 className="text-base sm:text-lg font-black text-surface-50">{storeSettings.store_name}</h2>
            <p className="text-emerald-400 font-bold text-xs mt-0.5">Transaction Completed</p>
          </div>

          {/* Receipt details */}
          <div className="space-y-2 text-xs border-t border-dashed border-surface-800/70 pt-3">
            <div className="flex justify-between">
              <span className="text-surface-400">Receipt #:</span>
              <span className="text-surface-100 font-mono font-bold">{lastReceipt.receipt_number}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-surface-400">Cashier:</span>
              <span className="text-surface-200 font-semibold">{lastReceipt.cashier_name || activeCashier}</span>
            </div>
            <div className="flex justify-between items-center">
              <span className="text-surface-400">Order Mode:</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-primary-500/20 text-primary-300 border border-primary-500/30">
                {lastReceipt.order_type === 'DINE_IN'
                  ? `Dine-In ${lastReceipt.table_number ? `(${lastReceipt.table_number})` : ''}`
                  : lastReceipt.order_type === 'DELIVERY'
                  ? 'Delivery'
                  : 'Takeout'}
              </span>
            </div>
            {lastReceipt.customer_name && (
              <div className="flex justify-between">
                <span className="text-surface-400">Customer:</span>
                <span className="text-amber-300 font-bold">{lastReceipt.customer_name}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-surface-400">Items:</span>
              <span className="text-surface-200 font-semibold">{lastReceipt.items.length} items</span>
            </div>

            <div className="max-h-40 overflow-y-auto space-y-1 pl-2 border-l border-surface-800/60 my-1 py-1">
              {lastReceipt.items.map((item, i) => (
                <div key={i} className="flex justify-between text-[11px]">
                  <span className="text-surface-300 truncate max-w-[65%]">
                    {item.sell_by_weight ? `${item.quantity.toFixed(2)} kg × ` : `${item.quantity}× `}{item.product_name}
                  </span>
                  <span className="text-surface-200 font-mono font-medium">{formatCurrency(item.line_total)}</span>
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-surface-800/70 pt-2 space-y-1">
              <div className="flex justify-between text-surface-400">
                <span>Subtotal</span>
                <span className="font-mono">{formatCurrency(lastReceipt.subtotal)}</span>
              </div>
              {Number(lastReceipt.discount_amount) > 0 && (
                <div className="flex justify-between text-amber-400 font-bold">
                  <span>Discount</span>
                  <span className="font-mono">-{formatCurrency(lastReceipt.discount_amount)}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-black pt-1 border-t border-surface-800/60">
                <span className="text-surface-100">Total</span>
                <span className="text-emerald-400 font-mono">{formatCurrency(lastReceipt.total_amount)}</span>
              </div>
            </div>

            {/* Payment Info */}
            <div className="pt-2 border-t border-surface-800/60 space-y-1">
              <div className="flex justify-between">
                <span className="text-surface-400">Payment Method:</span>
                <span className="text-surface-200 font-bold">{lastReceipt.payment_method_name}</span>
              </div>

              {/* Split payment tender breakdown */}
              {lastReceipt.split_payments && lastReceipt.split_payments.length > 0 && (
                <div className="p-2 rounded-lg bg-surface-900 border border-surface-800/40 space-y-1 mt-1">
                  <p className="text-[10px] uppercase font-bold text-surface-400 tracking-wider">Split Payment Breakdown:</p>
                  {lastReceipt.split_payments.map((sp, idx) => (
                    <div key={idx} className="flex justify-between text-[11px]">
                      <span className="text-surface-300">• {sp.method_name} {sp.reference ? `(${sp.reference})` : ''}</span>
                      <span className="text-surface-100 font-mono font-bold">{formatCurrency(sp.amount)}</span>
                    </div>
                  ))}
                </div>
              )}

              {lastReceipt.cash_tendered !== null && lastReceipt.cash_tendered !== undefined && (
                <div className="flex justify-between">
                  <span className="text-surface-400">Cash Tendered:</span>
                  <span className="text-surface-100 font-mono">{formatCurrency(lastReceipt.cash_tendered)}</span>
                </div>
              )}
              {lastReceipt.change_amount !== null && lastReceipt.change_amount !== undefined && (
                <div className="flex justify-between font-black text-sm pt-0.5 text-emerald-400">
                  <span>Change Due:</span>
                  <span className="font-mono">{formatCurrency(lastReceipt.change_amount)}</span>
                </div>
              )}
            </div>
          </div>

          {/* Sync status badge */}
          <div className={`mt-3 p-2.5 rounded-xl text-center ${
            lastReceipt.sync_status === 'SYNCED' ? 'bg-emerald-500/10 border border-emerald-500/20' : 'bg-amber-500/10 border border-amber-500/20'
          }`}>
            <p className={`text-xs font-semibold ${lastReceipt.sync_status === 'SYNCED' ? 'text-emerald-400' : 'text-amber-400'}`}>
              {lastReceipt.sync_status === 'SYNCED' ? 'Synced with server database' : 'Saved offline (Queued for background sync)'}
            </p>
          </div>

          {/* Action Buttons */}
          <div className="mt-4 space-y-2">
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setPrintTicketType('RECEIPT');
                  setTimeout(() => window.print(), 50);
                }}
                className="py-3 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-emerald-600/30 flex items-center justify-center gap-1.5 cursor-pointer active:scale-98"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
                <span>Print Receipt</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setPrintTicketType('KOT');
                  setTimeout(() => window.print(), 50);
                }}
                className="py-3 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs sm:text-sm transition-all shadow-lg shadow-amber-600/30 flex items-center justify-center gap-1.5 cursor-pointer active:scale-98"
                title="Print Kitchen Order Ticket (Prep Checklist)"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17.657 18.657A8 8 0 016.343 7.343S7 9 9 10c0-2 .5-5 2.986-7C14 5 16.09 5.777 17.656 7.343a7.975 7.975 0 010 11.314z" />
                </svg>
                <span>Kitchen Slip (KOT)</span>
              </button>
            </div>
            <button
              type="button"
              onClick={startNewSale}
              className="w-full py-2.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs sm:text-sm transition-all shadow-md cursor-pointer active:scale-98 flex items-center justify-center gap-2"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
              </svg>
              <span>New Transaction</span>
            </button>
            <button
              type="button"
              onClick={() => { performSync(); startNewSale(); }}
              className="w-full py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 font-semibold text-xs transition-colors cursor-pointer flex items-center justify-center gap-2"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>Sync & New Transaction</span>
            </button>
          </div>
        </div>

        {/* ── 58mm / 80mm Print-Only Thermal Receipt Standard (StoreHub Thermal Engine) ── */}
        <div
          id="thermal-receipt"
          className={`hidden font-mono text-black ${
            storeSettings.printer_width === '80mm' ? 'thermal-80mm' : 'thermal-58mm'
          }`}
        >
          {printTicketType === 'KOT' ? (
            /* ── STOREHUB KITCHEN ORDER TICKET (KOT / IHAWAN SLIP) ── */
            <div>
              <div className="text-center pb-2 border-b-2 border-black">
                <h2 className="font-black uppercase text-base leading-tight tracking-wider">
                  KITCHEN ORDER TICKET
                </h2>
                <p className="text-[10px] font-bold uppercase mt-0.5">
                  {storeSettings.store_name} — Kitchen Prep
                </p>
                <div className="my-1.5 py-1 px-2 border-2 border-black rounded text-center">
                  <span className="font-black text-sm uppercase">
                    {lastReceipt.order_type === 'DINE_IN'
                      ? `DINE-IN ${lastReceipt.table_number ? `(TABLE #${lastReceipt.table_number})` : ''}`
                      : lastReceipt.order_type || 'TAKEOUT'}
                  </span>
                </div>
                <div className="flex justify-between text-[10px] mt-1 pt-1 border-t border-dotted border-black">
                  <span>Order / Receipt #:</span>
                  <span className="font-bold">{lastReceipt.receipt_number}</span>
                </div>
                <div className="flex justify-between text-[9px]">
                  <span>Order Time:</span>
                  <span>{formatDateTime(lastReceipt.sold_at)}</span>
                </div>
                <div className="flex justify-between text-[9px]">
                  <span>Server / Cashier:</span>
                  <span>{lastReceipt.cashier_name || activeCashier}</span>
                </div>
                {lastReceipt.customer_name && (
                  <div className="flex justify-between text-[9px]">
                    <span>Customer:</span>
                    <span className="font-bold">{lastReceipt.customer_name}</span>
                  </div>
                )}
              </div>

              {/* Items Checklist (Zero Financial Prices - Pure Kitchen Flow) */}
              <div className="py-2 border-b-2 border-black space-y-2">
                <div className="flex justify-between text-[9px] font-black uppercase pb-0.5 border-b border-black">
                  <span>Item Description</span>
                  <span>Qty / Weight</span>
                </div>
                {lastReceipt.items.map((item, idx) => (
                  <div key={idx} className="text-xs py-1 border-b border-dotted border-gray-400 flex items-start justify-between">
                    <div className="flex items-start gap-1.5">
                      <span className="font-mono text-sm font-bold">[ ]</span>
                      <div>
                        <span className="font-black text-xs uppercase leading-tight block">{item.product_name}</span>
                        {Boolean(item.sell_by_weight) && (
                          <span className="text-[9px] text-gray-800 font-bold block">
                            Scale: {item.quantity.toFixed(2)} kg
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="font-black text-base font-mono shrink-0">
                      {item.sell_by_weight ? `${item.quantity.toFixed(2)}kg` : `× ${item.quantity}`}
                    </span>
                  </div>
                ))}
              </div>

              {lastReceipt.notes && (
                <div className="py-2 border-b border-dashed border-black text-[10px]">
                  <span className="font-bold">Kitchen Instructions:</span>
                  <p className="font-mono italic font-semibold">{lastReceipt.notes}</p>
                </div>
              )}

              <div className="pt-2 text-center text-[9px] font-black uppercase tracking-wider">
                *** FOR KITCHEN / IHAWAN PREP ONLY ***
              </div>
            </div>
          ) : (
            /* ── STOREHUB OFFICIAL CUSTOMER THERMAL RECEIPT ── */
            <div>
              {/* Store Header */}
              <div className="text-center pb-2 border-b border-dashed border-black">
                {storeSettings.store_logo && (
                  <img
                    src={storeSettings.store_logo}
                    alt="Logo"
                    className="w-12 h-12 mx-auto mb-1 object-contain grayscale"
                  />
                )}
                <h2 className="font-extrabold uppercase text-sm leading-tight">
                  {storeSettings.store_name}
                </h2>
                {storeSettings.store_subtitle && (
                  <p className="text-[10px] font-semibold">{storeSettings.store_subtitle}</p>
                )}
                {storeSettings.store_address && (
                  <p className="text-[10px] mt-0.5">{storeSettings.store_address}</p>
                )}
                {storeSettings.store_contact && (
                  <p className="text-[10px]">Tel / GCash: {storeSettings.store_contact}</p>
                )}
                <p className="text-[10px] font-bold mt-1 uppercase">{storeSettings.receipt_header}</p>
                <div className="flex justify-between text-[10px] mt-1 pt-1 border-t border-dotted border-black">
                  <span>Receipt #:</span>
                  <span className="font-bold">{lastReceipt.receipt_number}</span>
                </div>
                <div className="flex justify-between text-[9px]">
                  <span>Date / Time:</span>
                  <span>{formatDateTime(lastReceipt.sold_at)}</span>
                </div>
                <div className="flex justify-between text-[9px]">
                  <span>Order Mode:</span>
                  <span className="font-bold">
                    {lastReceipt.order_type === 'DINE_IN'
                      ? `DINE-IN ${lastReceipt.table_number ? `(TABLE #${lastReceipt.table_number})` : ''}`
                      : lastReceipt.order_type || 'TAKEOUT'}
                  </span>
                </div>
                <div className="flex justify-between text-[9px]">
                  <span>Cashier:</span>
                  <span>{lastReceipt.cashier_name || activeCashier}</span>
                </div>
                {lastReceipt.customer_name && (
                  <div className="flex justify-between text-[9px]">
                    <span>Customer:</span>
                    <span className="font-bold">{lastReceipt.customer_name}</span>
                  </div>
                )}
              </div>

              {/* Itemized List */}
              <div className="py-2 border-b border-dashed border-black space-y-1">
                <div className="flex justify-between text-[9px] font-bold uppercase pb-0.5 border-b border-dotted border-black">
                  <span>Item Description</span>
                  <span>Amount</span>
                </div>
                {lastReceipt.items.map((item, idx) => (
                  <div key={idx} className="text-[10px]">
                    <div className="flex justify-between font-semibold">
                      <span className="truncate max-w-[70%]">{item.product_name}</span>
                      <span>{formatCurrency(item.line_total)}</span>
                    </div>
                    <div className="text-[9px] text-gray-700">
                      {item.sell_by_weight
                        ? `${item.quantity.toFixed(2)} kg @ ${formatCurrency(item.unit_price)}/kg`
                        : `${item.quantity} × ${formatCurrency(item.unit_price)}`}
                    </div>
                  </div>
                ))}
              </div>

              {/* Subtotal, Discount & Total */}
              <div className="py-2 border-b border-dashed border-black space-y-0.5 text-xs">
                <div className="flex justify-between text-[10px]">
                  <span>Subtotal:</span>
                  <span>{formatCurrency(lastReceipt.subtotal)}</span>
                </div>
                {lastReceipt.discount_amount > 0 && (
                  <div className="flex justify-between text-[10px] font-bold">
                    <span>Discount:</span>
                    <span>-{formatCurrency(lastReceipt.discount_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-black pt-1 border-t border-dotted border-black">
                  <span>TOTAL:</span>
                  <span>{formatCurrency(lastReceipt.total_amount)}</span>
                </div>
              </div>

              {/* Payment & Change Breakdown */}
              <div className="py-2 border-b border-dashed border-black text-[10px] space-y-1">
                <p className="font-bold uppercase text-[9px]">=== PAYMENT BREAKDOWN ===</p>
                {lastReceipt.split_payments && lastReceipt.split_payments.length > 0 ? (
                  lastReceipt.split_payments.map((sp, sIdx) => (
                    <div key={sIdx} className="flex justify-between">
                      <span>
                        • {sp.method_name} {sp.reference ? `(${sp.reference})` : ''}:
                      </span>
                      <span className="font-bold">{formatCurrency(sp.amount)}</span>
                    </div>
                  ))
                ) : (
                  <div className="flex justify-between">
                    <span>Payment Method:</span>
                    <span className="font-bold">
                      {lastReceipt.payment_method_name} {lastReceipt.payment_reference ? `(${lastReceipt.payment_reference})` : ''}
                    </span>
                  </div>
                )}

                {lastReceipt.cash_tendered !== null && lastReceipt.cash_tendered !== undefined && (
                  <div className="flex justify-between pt-0.5">
                    <span>Cash Tendered:</span>
                    <span>{formatCurrency(lastReceipt.cash_tendered)}</span>
                  </div>
                )}
                {lastReceipt.change_amount !== null && lastReceipt.change_amount !== undefined && (
                  <div className="flex justify-between font-black text-xs pt-0.5 border-t border-dotted border-black">
                    <span>CHANGE:</span>
                    <span>{formatCurrency(lastReceipt.change_amount)}</span>
                  </div>
                )}
              </div>

              {/* Customer Loyalty Points summary on receipt */}
              {lastReceipt.customer_name && (
                <div className="py-1 border-b border-dashed border-black text-[9px] flex justify-between">
                  <span>Loyalty Points Earned:</span>
                  <span className="font-bold">+{Math.floor(lastReceipt.total_amount / 100)} pts</span>
                </div>
              )}

              {/* Footer Greeting */}
              <div className="text-center pt-2 text-[9px] space-y-0.5">
                <p className="font-bold">{storeSettings.receipt_footer}</p>
                <p className="text-[8px] text-gray-500">POS Offline & Inverted Sync System</p>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  // ============================================================
  // CHECKOUT VIEW
  // ============================================================
  if (view === 'checkout') {
    const selectedMethod = paymentMethods.find(m => m.id === paymentMethodId);
    const isCash = selectedMethod?.name === 'Cash';
    const isUtangSingle = selectedMethod?.name.toLowerCase().includes('utang') || selectedMethod?.name.toLowerCase().includes('credit');
    const selectedCustomer = customers.find(c => c.id === selectedCustomerId);

    // Split payment calculations
    const splitTotal = splitLines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);
    const splitHasCash = splitLines.some(l => l.method_name.toLowerCase().includes('cash'));
    const splitDifference = splitTotal - total;
    const splitChange = splitHasCash && splitDifference > 0 ? splitDifference : 0;
    const splitRemaining = Math.max(0, total - splitTotal);

    let canCheckout = false;
    let changeAmount = 0;

    if (isSplitPayment) {
      // Split payment mode:
      canCheckout = items.length > 0 && (
        (Math.abs(splitTotal - total) < 0.01) ||
        (splitTotal > total && splitHasCash)
      );
      changeAmount = splitChange;
    } else {
      // Single payment mode:
      if (isCash) {
        canCheckout = items.length > 0 && cashTendered >= total;
        changeAmount = Math.max(0, cashTendered - total);
      } else if (isUtangSingle) {
        const utangPortion = total;
        const projected = selectedCustomer ? (selectedCustomer.current_balance + utangPortion) : 0;
        const overLimit = Boolean(selectedCustomer && selectedCustomer.credit_limit > 0 && projected > selectedCustomer.credit_limit);
        const allowedByManager = !overLimit || managerOverrideApproved;
        canCheckout = items.length > 0 && selectedCustomerId !== null && allowedByManager;
        changeAmount = 0;
      } else {
        canCheckout = items.length > 0;
        changeAmount = 0;
      }
    }

    // Available payment methods including Utang if customer is selected
    const availableMethods = [...paymentMethods];
    if (selectedCustomerId !== null && !availableMethods.some(m => m.name.toLowerCase().includes('utang'))) {
      availableMethods.push({
        id: 9999,
        name: 'Store Credit / Receivable',
        is_active: true,
        sort_order: 99,
      });
    }

    const updateSplitLine = (index: number, field: keyof SplitPaymentLine, value: any) => {
      setSplitLines(prev => {
        const updated = [...prev];
        updated[index] = { ...updated[index], [field]: value };
        return updated;
      });
    };

    const removeSplitLine = (index: number) => {
      if (splitLines.length <= 1) return;
      setSplitLines(prev => prev.filter((_, i) => i !== index));
    };

    const addSplitLine = () => {
      const currentSum = splitLines.reduce((s, l) => s + (Number(l.amount) || 0), 0);
      const remaining = Math.max(0, total - currentSum);
      setSplitLines(prev => [
        ...prev,
        { method_id: 2, method_name: 'GCash', amount: remaining, reference: '' },
      ]);
    };

    return (
      <div className="min-h-dvh bg-surface-950 flex flex-col">
        {/* Header */}
        <header className="flex items-center gap-3 px-4 py-3 bg-surface-900 border-b border-surface-800/50">
          <button onClick={() => setView('menu')} className="p-2 rounded-lg text-surface-400 hover:text-surface-200 cursor-pointer" title="Back to Menu (Esc)">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          </button>
          <div className="flex-1 min-w-0">
            <h1 className="text-base sm:text-lg font-bold text-surface-100 flex items-center gap-2">
              <span>Checkout</span>
              <span className="text-xs px-2.5 py-0.5 rounded-full bg-sky-500/20 text-sky-300 border border-sky-500/30 font-medium flex items-center gap-1">
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
                <span>{activeCashier}</span>
              </span>
            </h1>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-3.5 max-w-2xl mx-auto w-full">
          {/* StoreHub Order Mode & Table Selector */}
          <div className="bg-surface-800/50 rounded-2xl p-4 border border-surface-800/50 shadow-xs space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs sm:text-sm font-bold text-surface-200 flex items-center gap-1.5">
                <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                </svg>
                <span>Order Type</span>
              </h3>
              <span className="text-[10px] uppercase font-bold text-primary-400 bg-primary-500/10 px-2 py-0.5 rounded-md border border-primary-500/20">
                Service Mode
              </span>
            </div>

            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setOrderType('DINE_IN')}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                  orderType === 'DINE_IN'
                    ? 'bg-primary-600 text-white border-primary-500 shadow-md'
                    : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                </svg>
                <span>Dine-In</span>
              </button>
              <button
                type="button"
                onClick={() => setOrderType('TAKEOUT')}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                  orderType === 'TAKEOUT'
                    ? 'bg-primary-600 text-white border-primary-500 shadow-md'
                    : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                </svg>
                <span>Takeout</span>
              </button>
              <button
                type="button"
                onClick={() => setOrderType('DELIVERY')}
                className={`py-2 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                  orderType === 'DELIVERY'
                    ? 'bg-primary-600 text-white border-primary-500 shadow-md'
                    : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16V6a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h1m8-1a1 1 0 01-1 1H9m4-1V8a1 1 0 011-1h2.586a1 1 0 01.707.293l3.414 3.414a1 1 0 01.293.707V16a1 1 0 01-1 1h-1m-6-1a2 2 0 104 0m-10 0a2 2 0 104 0" />
                </svg>
                <span>Delivery</span>
              </button>
            </div>

            {orderType === 'DINE_IN' && (
              <div className="flex items-center gap-2 pt-1 animate-fade-in">
                <label className="text-xs text-surface-400 font-semibold shrink-0">Table # / Area:</label>
                <input
                  type="text"
                  value={tableNumber}
                  onChange={e => setTableNumber(e.target.value)}
                  placeholder="e.g. Table 4, Patio 2"
                  className="w-full px-3 py-1.5 rounded-xl bg-surface-900 border border-surface-800 text-surface-100 text-xs font-medium focus:outline-none focus:border-primary-500"
                />
              </div>
            )}
          </div>

          {/* Order summary */}
          <div className="bg-surface-800/50 rounded-2xl p-4 border border-surface-800/50 shadow-xs">
            <h3 className="text-sm font-semibold text-surface-300 mb-2.5">Order Summary</h3>
            <div className="max-h-48 overflow-y-auto divide-y divide-surface-700/30 pr-1">
              {items.map(item => (
                <div key={item.product_id} className="flex justify-between py-1.5 text-xs sm:text-sm">
                  <span className="text-surface-300 truncate max-w-[70%]">
                    {item.sell_by_weight ? `${item.quantity.toFixed(2)} kg × ` : `${item.quantity}× `}{item.product_name}
                  </span>
                  <span className="text-surface-200 font-mono font-medium">{formatCurrency(item.line_total)}</span>
                </div>
              ))}
            </div>
            
            {/* Discount Section in Checkout */}
            <div className="border-t border-surface-800/50 mt-3 pt-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-surface-300">Discount Option:</span>
                {discountAmount > 0 && (
                  <span className="font-bold text-amber-400">-{formatCurrency(discountAmount)}</span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                <button
                  type="button"
                  onClick={() => setDiscountType('none')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all border cursor-pointer ${
                    discountType === 'none' ? 'bg-surface-600 text-white border-surface-500' : 'bg-surface-800 text-surface-400 border-surface-800/70'
                  }`}
                >
                  None
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountType('senior_pwd')}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all border cursor-pointer ${
                    discountType === 'senior_pwd' ? 'bg-primary-600 text-white border-primary-500 shadow-sm' : 'bg-surface-800 text-surface-400 border-surface-800/70'
                  }`}
                >
                  Senior (20%)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const val = prompt('Discount percentage (%):', String(discountPercent || 10));
                    if (val !== null) {
                      const num = parseFloat(val) || 0;
                      requestManagerOverride(
                        () => {
                          setDiscountPercent(num);
                          setDiscountType('percent');
                        },
                        'Authorize Custom % Discount',
                        `Supervisor authorization required to apply a ${num}% manual discount.`
                      );
                    }
                  }}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all border cursor-pointer ${
                    discountType === 'percent' ? 'bg-primary-600 text-white border-primary-500 shadow-sm' : 'bg-surface-800 text-surface-400 border-surface-800/70'
                  }`}
                >
                  %{discountType === 'percent' && discountPercent > 0 ? ` ${discountPercent}%` : ' Custom'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const val = prompt('Fixed discount amount (₱):', String(discountFixed || 50));
                    if (val !== null) {
                      const num = parseFloat(val) || 0;
                      requestManagerOverride(
                        () => {
                          setDiscountFixed(num);
                          setDiscountType('fixed');
                        },
                        'Authorize Custom ₱ Discount',
                        `Supervisor authorization required to apply a ₱${num} manual discount.`
                      );
                    }
                  }}
                  className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold transition-all border cursor-pointer ${
                    discountType === 'fixed' ? 'bg-primary-600 text-white border-primary-500 shadow-sm' : 'bg-surface-800 text-surface-400 border-surface-800/70'
                  }`}
                >
                  ₱{discountType === 'fixed' && discountFixed > 0 ? ` ${discountFixed}` : ' Fixed'}
                </button>
              </div>
            </div>

            <div className="border-t border-surface-800/50 mt-3 pt-3 space-y-1">
              <div className="flex justify-between text-xs text-surface-400">
                <span>Subtotal</span>
                <span className="font-mono">{formatCurrency(subtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between text-xs text-amber-400 font-semibold">
                  <span>Discount</span>
                  <span className="font-mono">-{formatCurrency(discountAmount)}</span>
                </div>
              )}
              {pointsRedeemedValue > 0 && (
                <div className="flex justify-between text-xs text-amber-400 font-semibold">
                  <span>Points Redeemed ({pointsRedeemedValue} pts)</span>
                  <span className="font-mono">-{formatCurrency(pointsRedeemedValue)}</span>
                </div>
              )}
              <div className="flex justify-between text-lg sm:text-xl font-black pt-1 border-t border-surface-800/60">
                <span className="text-surface-100">Grand Total</span>
                <span className="text-emerald-400 font-mono">{formatCurrency(total)}</span>
              </div>
            </div>
          </div>

          {/* Customer Information (StoreHub POS Workflow) */}
          <div className="bg-surface-800/50 rounded-2xl p-4 border border-surface-800/50 shadow-xs space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-xs sm:text-sm font-bold text-surface-200 flex items-center gap-1.5">
                <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
                <span>Customer Information</span>
              </h3>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setQuickCustName(customerNameInput.trim());
                    setQuickCustPhone('');
                    setQuickCustCreditLimit('2000');
                    setShowQuickCustomerModal(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-primary-600/20 text-primary-300 hover:bg-primary-600/30 border border-primary-500/30 text-xs font-bold flex items-center gap-1 cursor-pointer transition-colors"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  <span>New Customer</span>
                </button>
                {(customerNameInput || selectedCustomerId) && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerNameInput('');
                      setSelectedCustomerId(null);
                    }}
                    className="text-xs text-rose-400 hover:text-rose-300 font-semibold cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {/* Direct Customer Name Input Field */}
            <div>
              <label className="block text-xs font-semibold text-surface-300 mb-1">
                Customer Name (Type name for Walk-in or Suki)
              </label>
              <div className="relative">
                <input
                  type="text"
                  value={customerNameInput}
                  onChange={e => {
                    const val = e.target.value;
                    setCustomerNameInput(val);
                    const matched = customers.find(c => c.name.toLowerCase() === val.trim().toLowerCase());
                    if (matched) {
                      setSelectedCustomerId(matched.id);
                    } else if (selectedCustomerId && val !== selectedCustomer?.name) {
                      setSelectedCustomerId(null);
                    }
                  }}
                  placeholder="Enter customer name (e.g. Mark, Tita Joy, GrabFood, Walk-in)..."
                  className="w-full px-3 py-2.5 rounded-xl bg-surface-900 border border-surface-800 text-surface-100 text-sm focus:outline-none focus:border-primary-500 font-medium placeholder:text-surface-500"
                />
                {customerNameInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerNameInput('');
                      setSelectedCustomerId(null);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-surface-400 hover:text-surface-200 text-xs p-1 rounded cursor-pointer"
                    aria-label="Clear customer"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                  </button>
                )}
              </div>
            </div>

            {/* Link Registered Customer / Suki Account */}
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-surface-400">
                Or link registered Suki account (for credit & points):
              </label>
              <select
                value={selectedCustomerId ?? ''}
                onChange={e => {
                  const id = e.target.value ? Number(e.target.value) : null;
                  setSelectedCustomerId(id);
                  setManagerOverrideApproved(false);
                  if (id) {
                    const c = customers.find(cust => cust.id === id);
                    if (c) setCustomerNameInput(c.name);
                  }
                }}
                className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-800/80 text-surface-200 text-xs sm:text-sm focus:outline-none focus:border-primary-500 font-medium cursor-pointer"
              >
                <option value="">-- No Account Linked (Walk-in Guest) --</option>
                {customers.map(c => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.current_balance > 0 ? `(Balance: ₱${c.current_balance.toFixed(2)})` : ''} {c.loyalty_points ? `(${c.loyalty_points} pts)` : ''}
                  </option>
                ))}
              </select>
            </div>

            {selectedCustomer && (
              <div className="p-3 rounded-xl bg-surface-900 border border-surface-800/40 text-xs space-y-1 animate-fade-in">
                <div className="flex justify-between">
                  <span className="text-surface-400">Outstanding Balance for {selectedCustomer.name}:</span>
                  <span className={`font-bold font-mono ${selectedCustomer.current_balance > 0 ? 'text-amber-400' : 'text-emerald-400'}`}>
                    {formatCurrency(selectedCustomer.current_balance)}
                  </span>
                </div>
                {selectedCustomer.credit_limit > 0 && (
                  <div className="flex justify-between text-[11px] text-surface-500">
                    <span>Credit Limit:</span>
                    <span className="font-mono">{formatCurrency(selectedCustomer.credit_limit)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between pt-1 border-t border-surface-800/60">
                  <div className="flex items-center gap-1.5 flex-wrap justify-end">
                    <span className="text-amber-400 font-bold">Loyalty Points:</span>
                    <span className="font-mono font-bold text-surface-100">{selectedCustomer.loyalty_points || 0} pts</span>
                    <span className="text-[10px] text-surface-400">(= {formatCurrency(selectedCustomer.loyalty_points || 0)})</span>
                  </div>
                  {(selectedCustomer.loyalty_points || 0) > 0 && (
                    <label className="flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={useLoyaltyPoints}
                        onChange={e => setUseLoyaltyPoints(e.target.checked)}
                        className="w-4 h-4 rounded text-amber-500 focus:ring-0 cursor-pointer"
                      />
                      <span className="text-xs font-bold text-amber-300">Redeem Points</span>
                    </label>
                  )}
                </div>
                <p className="text-[10px] text-sky-400/90 pt-0.5">
                  Supports full settlement, split tenders, loyalty points, or charging to store credit ledger.
                </p>
                {/* Credit Limit Alert & Manager Override */}
                {(() => {
                  const utangPortion = isSplitPayment
                    ? (splitLines.find(l => l.method_name.toLowerCase().includes('utang') || l.method_name.toLowerCase().includes('credit'))?.amount || 0)
                    : (isUtangSingle ? total : 0);
                  const projectedBal = selectedCustomer.current_balance + utangPortion;
                  const isExceeded = selectedCustomer.credit_limit > 0 && projectedBal > selectedCustomer.credit_limit && utangPortion > 0;
                  
                  if (!isExceeded) return null;
                  return (
                    <div className="mt-2 p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/40 text-xs space-y-1.5 animate-fade-in">
                      <div className="flex items-center gap-1.5 text-rose-300 font-bold">
                        <svg className="w-4 h-4 text-rose-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                        <span>Credit Limit Exceeded</span>
                      </div>
                      <p className="text-[11px] text-surface-300 leading-tight">
                        New balance would be <strong>{formatCurrency(projectedBal)}</strong>, exceeding the credit limit of <strong>{formatCurrency(selectedCustomer.credit_limit)}</strong>.
                      </p>
                      {managerOverrideApproved ? (
                        <div className="px-2 py-1 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold flex items-center gap-1">
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                          </svg>
                          <span>Manager Override Approved</span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => { setShowManagerPinModal(true); setManagerPinInput(''); setManagerPinError(null); }}
                          className="w-full py-1.5 px-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-xs"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
                          </svg>
                          <span>Authorize with Manager PIN</span>
                        </button>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}
          </div>

          {/* Payment Section: Single vs Split Payment */}
          <div className="bg-surface-800/50 rounded-2xl p-4 border border-surface-800/50 shadow-xs space-y-3">
            <div className="flex items-center justify-between flex-wrap gap-2">
              <h3 className="text-xs sm:text-sm font-bold text-surface-200 flex items-center gap-1.5">
                <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
                </svg>
                <span>Payment Method</span>
              </h3>
              {/* Payment Mode Toggle Tabs */}
              <div className="flex bg-surface-900 rounded-xl p-1 border border-surface-800/40">
                <button
                  type="button"
                  onClick={() => setIsSplitPayment(false)}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                    !isSplitPayment ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
                  }`}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                  </svg>
                  <span>Single Tender</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsSplitPayment(true);
                    if (splitLines.reduce((s, l) => s + (Number(l.amount) || 0), 0) === 0 && total > 0) {
                      setSplitLines([
                        { method_id: 1, method_name: 'Cash', amount: Math.ceil(total / 2), reference: '' },
                        { method_id: 2, method_name: 'GCash', amount: Math.floor(total / 2), reference: '' },
                      ]);
                    }
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                    isSplitPayment ? 'bg-purple-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
                  }`}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7h12m0 0l-4-4m4 4l-4 4m0 6H4m0 0l4 4m-4-4l4-4" />
                  </svg>
                  <span>Split Payment</span>
                </button>
              </div>
            </div>

            {/* SINGLE PAYMENT MODE */}
            {!isSplitPayment ? (
              <div className="space-y-3 pt-1">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {availableMethods.map(m => {
                    const isSelected = paymentMethodId === m.id;
                    const isUtangBtn = m.name.toLowerCase().includes('utang') || m.name.toLowerCase().includes('credit');
                    const isCashBtn = m.name.toLowerCase().includes('cash');
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPaymentMethodId(m.id)}
                        className={`px-3 py-2.5 rounded-xl text-xs sm:text-sm font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 border ${
                          isSelected
                            ? isUtangBtn
                              ? 'bg-amber-600 text-white border-amber-500 shadow-md scale-[1.02]'
                              : 'bg-primary-600 text-white border-primary-500 shadow-md scale-[1.02]'
                            : 'bg-surface-800 text-surface-300 border-surface-800/70 hover:bg-surface-800 hover:text-white'
                        }`}
                      >
                        {isCashBtn ? (
                          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                          </svg>
                        ) : isUtangBtn ? (
                          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                          </svg>
                        ) : (
                          <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" />
                          </svg>
                        )}
                        <span className="truncate">{m.name}</span>
                      </button>
                    );
                  })}
                </div>

                {/* Cash Tendered Input */}
                {isCash && (
                  <div className="bg-surface-900/80 rounded-xl p-3 border border-surface-800/40 space-y-2.5 animate-fade-in">
                    <div className="flex items-center justify-between text-xs text-surface-300 font-semibold">
                      <span>Cash Tendered (Amount Received):</span>
                      <span className="text-surface-400 font-normal">Total Due: {formatCurrency(total)}</span>
                    </div>
                    <input
                      type="number"
                      value={cashTendered || ''}
                      placeholder="0.00"
                      autoFocus
                      onFocus={e => e.target.select()}
                      onClick={e => (e.target as HTMLInputElement).select()}
                      onChange={e => setCashTendered(parseFloat(e.target.value) || 0)}
                      onKeyDown={e => {
                        if (e.key === 'Enter' && canCheckout && !processing) {
                          e.preventDefault();
                          handleCheckout();
                        }
                      }}
                      className="w-full py-2.5 px-3 rounded-xl bg-surface-950 border border-surface-800/80 text-2xl font-black text-center text-surface-50 focus:outline-none focus:border-primary-500 font-mono"
                      min={0}
                      step="0.01"
                    />

                    {/* Smart Cash Tender Presets (StoreHub Quick Tender) */}
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setCashTendered(total)}
                          className={`py-2 px-3 rounded-xl text-xs font-black transition-all border flex items-center justify-between cursor-pointer ${
                            cashTendered === total
                              ? 'bg-emerald-600 text-white border-emerald-500 shadow-md ring-2 ring-emerald-500/30'
                              : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/25'
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                            </svg>
                            <span>Exact Cash</span>
                          </span>
                          <span className="font-mono">{formatCurrency(total)}</span>
                        </button>
                        
                        {smartCashPresets.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setCashTendered(smartCashPresets[0])}
                            className={`py-2 px-3 rounded-xl text-xs font-black transition-all border flex items-center justify-between cursor-pointer ${
                              cashTendered === smartCashPresets[0]
                                ? 'bg-primary-600 text-white border-primary-500 shadow-md ring-2 ring-primary-500/30'
                                : 'bg-surface-800 text-surface-200 border-surface-700 hover:bg-surface-750'
                            }`}
                          >
                            <span>Round Up</span>
                            <span className="font-mono">{formatCurrency(smartCashPresets[0])}</span>
                          </button>
                        )}
                      </div>

                      {/* Denomination Chips */}
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {smartCashPresets.slice(1).map(amt => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => setCashTendered(amt)}
                            className={`flex-1 min-w-[70px] py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                              cashTendered === amt
                                ? 'bg-primary-600 text-white border-primary-500 shadow-xs'
                                : 'bg-surface-800 text-surface-300 border-surface-750 hover:bg-surface-750'
                            }`}
                          >
                            ₱{amt}
                          </button>
                        ))}
                        {[500, 1000].filter(b => b >= total && !smartCashPresets.includes(b)).map(amt => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => setCashTendered(amt)}
                            className={`flex-1 min-w-[70px] py-1.5 rounded-lg text-xs font-bold transition-all border cursor-pointer ${
                              cashTendered === amt
                                ? 'bg-primary-600 text-white border-primary-500 shadow-xs'
                                : 'bg-surface-800 text-surface-300 border-surface-750 hover:bg-surface-750'
                            }`}
                          >
                            ₱{amt}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Change / Kulang Display */}
                    {cashTendered > 0 && (
                      <div className={`p-3 rounded-xl text-center border animate-fade-in ${
                        cashTendered >= total ? 'bg-emerald-500/10 border-emerald-500/30' : 'bg-rose-500/10 border-rose-500/30'
                      }`}>
                        {cashTendered >= total ? (
                          <div>
                            <p className="text-surface-400 text-xs font-semibold">Change Due</p>
                            <p className="text-emerald-400 text-2xl sm:text-3xl font-black font-mono">{formatCurrency(changeAmount)}</p>
                          </div>
                        ) : (
                          <p className="text-rose-400 text-sm font-bold">
                            Short by {formatCurrency(total - cashTendered)}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Utang Confirmation Notice */}
                {isUtangSingle && (
                  <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs space-y-1 animate-fade-in">
                    <p className="font-bold flex items-center gap-1.5">
                      <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                      </svg>
                      <span>Charge to Customer Credit Account</span>
                    </p>
                    <p className="text-[11px] text-amber-200/90">
                      The full amount of <strong>{formatCurrency(total)}</strong> will be charged to the credit receivables of <strong>{selectedCustomer?.name}</strong>.
                    </p>
                  </div>
                )}

                {/* Payment reference for non-cash */}
                {!isCash && !isUtangSingle && (
                  <div className="bg-surface-900/80 rounded-xl p-3 border border-surface-800/40 space-y-1.5">
                    <label className="block text-xs font-semibold text-surface-300">Reference Number (GCash / Maya ref)</label>
                    <input
                      type="text"
                      value={paymentRef}
                      onChange={e => setPaymentRef(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-surface-800/80 text-surface-100 text-xs sm:text-sm focus:outline-none focus:border-primary-500"
                      placeholder="e.g. 1002345892..."
                    />
                  </div>
                )}
              </div>
            ) : (
              /* SPLIT PAYMENT MODE */
              <div className="space-y-3 pt-1 animate-fade-in">
                <div className="flex items-center justify-between text-xs text-surface-300">
                  <span className="font-semibold">Split Tender Breakdown:</span>
                  <button
                    type="button"
                    onClick={() => {
                      // 50/50 split quick button
                      setSplitLines([
                        { method_id: 1, method_name: 'Cash', amount: Math.ceil(total / 2), reference: '' },
                        { method_id: 2, method_name: 'GCash', amount: Math.floor(total / 2), reference: '' },
                      ]);
                    }}
                    className="text-[11px] text-purple-400 hover:text-purple-300 font-bold underline cursor-pointer"
                  >
                    50/50 Hati
                  </button>
                </div>

                {/* Tender Rows */}
                <div className="space-y-2">
                  {splitLines.map((line, idx) => {
                    const isLineCash = line.method_name.toLowerCase().includes('cash');
                    const isLineUtang = line.method_name.toLowerCase().includes('utang');

                    return (
                      <div key={idx} className="p-2.5 rounded-xl bg-surface-900 border border-surface-800/40 space-y-2">
                        <div className="flex items-center gap-2">
                          <span className="w-5 h-5 rounded-full bg-purple-500/20 text-purple-300 flex items-center justify-center text-[10px] font-black shrink-0">
                            {idx + 1}
                          </span>
                          
                          {/* Method Selector */}
                          <select
                            value={line.method_name}
                            onChange={e => {
                              const chosenName = e.target.value;
                              const m = availableMethods.find(m => m.name === chosenName);
                              updateSplitLine(idx, 'method_name', chosenName);
                              if (m) updateSplitLine(idx, 'method_id', m.id);
                            }}
                            className="flex-1 px-2.5 py-1.5 rounded-lg bg-surface-950 border border-surface-800/80 text-surface-100 text-xs font-bold focus:outline-none focus:border-purple-500"
                          >
                            {availableMethods.map(m => (
                              <option key={m.id} value={m.name}>
                                {m.name}
                              </option>
                            ))}
                          </select>

                          {/* Amount Input */}
                          <div className="relative w-32 sm:w-40">
                            <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-surface-400">₱</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={line.amount || ''}
                              placeholder="0.00"
                              onChange={e => updateSplitLine(idx, 'amount', parseFloat(e.target.value) || 0)}
                              className="w-full pl-6 pr-2 py-1.5 rounded-lg bg-surface-950 border border-surface-800/80 text-surface-100 text-xs sm:text-sm font-black font-mono text-right focus:outline-none focus:border-purple-500"
                            />
                          </div>

                          {/* Remove Tender Button */}
                          {splitLines.length > 1 && (
                            <button
                              type="button"
                              onClick={() => removeSplitLine(idx)}
                              className="p-1.5 rounded-lg text-surface-500 hover:text-rose-400 hover:bg-surface-800 transition-colors cursor-pointer"
                              title="Remove this tender line"
                              aria-label="Remove tender"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                              </svg>
                            </button>
                          )}
                        </div>

                        {/* Reference input for non-cash & non-utang */}
                        {!isLineCash && !isLineUtang && (
                          <div className="pl-7">
                            <input
                              type="text"
                              value={line.reference || ''}
                              onChange={e => updateSplitLine(idx, 'reference', e.target.value)}
                              placeholder="Reference # (e.g. GCash Ref / Transfer ID)"
                              className="w-full px-2.5 py-1 rounded-lg bg-surface-950 border border-surface-800 text-surface-200 text-[11px] focus:outline-none focus:border-purple-500"
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Add Tender Button */}
                <button
                  type="button"
                  onClick={addSplitLine}
                  className="w-full py-2 rounded-xl bg-surface-800 hover:bg-surface-750 text-purple-300 border border-purple-500/30 text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                  </svg>
                  <span>Add Split Payment Method</span>
                </button>

                {/* Split Calculation Banner */}
                <div className="p-3 rounded-xl bg-surface-900 border border-surface-800/40 space-y-1 text-xs">
                  <div className="flex justify-between text-surface-400">
                    <span>Total Due:</span>
                    <span className="font-mono font-bold text-surface-200">{formatCurrency(total)}</span>
                  </div>
                  <div className="flex justify-between text-surface-400">
                    <span>Total Tenders:</span>
                    <span className="font-mono font-bold text-surface-200">{formatCurrency(splitTotal)}</span>
                  </div>

                  {splitRemaining > 0 ? (
                    <div className="pt-1 border-t border-surface-800 flex justify-between font-bold text-rose-400 text-xs">
                      <span>Remaining Due:</span>
                      <span className="font-mono">{formatCurrency(splitRemaining)}</span>
                    </div>
                  ) : splitTotal === total ? (
                    <div className="pt-1 border-t border-surface-800 flex justify-between font-bold text-emerald-400 text-xs">
                      <span>Exact Amount Tendered:</span>
                      <span className="font-mono">₱0.00 Balanse</span>
                    </div>
                  ) : splitHasCash ? (
                    <div className="pt-1 border-t border-surface-800 flex justify-between font-bold text-emerald-400 text-xs">
                      <span>Change Due:</span>
                      <span className="font-mono">{formatCurrency(splitChange)}</span>
                    </div>
                  ) : (
                    <div className="pt-1 border-t border-surface-800 flex justify-between font-bold text-amber-400 text-xs">
                      <span>Non-cash tenders exceed total:</span>
                      <span className="font-mono">{formatCurrency(splitDifference)}</span>
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Notes */}
            <div className="pt-1">
              <label className="block text-xs font-semibold text-surface-300 mb-1">Order Notes (Optional)</label>
              <input
                type="text"
                value={notes}
                onChange={e => setNotes(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-800/80 text-surface-100 text-xs sm:text-sm focus:outline-none focus:border-primary-500"
                placeholder="e.g. Special packing, pickup in afternoon..."
              />
            </div>
          </div>
        </div>

        {/* Complete sale button */}
        <div className="p-3 sm:p-4 bg-surface-900 border-t border-surface-800/50 safe-area-bottom">
          <button
            onClick={handleCheckout}
            disabled={!canCheckout || processing}
            className="w-full py-3.5 sm:py-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-base sm:text-lg font-black transition-all active:scale-[0.98] shadow-xl shadow-emerald-950/50 cursor-pointer flex items-center justify-center gap-2"
          >
            {processing ? (
              <span className="flex items-center justify-center gap-2">
                <span className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Processing...</span>
              </span>
            ) : (
              <span>Complete Sale — {formatCurrency(total)} (Enter ↵)</span>
            )}
          </button>
        </div>
      </div>
    );
  }

  // ============================================================
  // CART VIEW
  // ============================================================
  if (view === 'cart') {
    return (
      <div className="min-h-dvh bg-surface-950 flex flex-col">
        <header className="flex items-center gap-3 px-4 py-3 bg-surface-900 border-b border-surface-800/50">
          <button onClick={() => setView('menu')} className="p-2 rounded-lg text-surface-400 hover:text-surface-200 cursor-pointer">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
          </button>
          <h1 className="text-lg font-bold text-surface-100">Cart ({itemCount})</h1>

          <div className="ml-auto flex items-center gap-2">
            {/* Hold Current Order Button */}
            {items.length > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  const fallback = customerNameInput.trim() || (orderType === 'DINE_IN' && tableNumber.trim() ? `Table ${tableNumber.trim()}` : '');
                  setParkCustomerName(fallback);
                  setParkModalAnchor(e.currentTarget);
                  setShowParkModal(true);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-amber-500/20 text-amber-300 hover:bg-amber-500/30 border border-amber-500/40 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors"
                title="Hold current order"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <span>Hold</span>
              </button>
            )}

            {items.length > 0 && (
              <button onClick={() => executeWithVoidGuard(clearCart)} className="text-danger-500 text-xs font-semibold hover:text-danger-400 px-2 py-1 cursor-pointer">
                Clear All
              </button>
            )}
          </div>
        </header>

        <div className="flex-1 overflow-y-auto">
          {items.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16">
              <div className="w-16 h-16 rounded-2xl bg-surface-900 border border-surface-800 flex items-center justify-center text-surface-500 mb-3">
                <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                </svg>
              </div>
              <p className="text-surface-300 font-medium">Cart is empty</p>
              <p className="text-surface-500 text-sm mt-1">Scan barcode or select items from menu</p>
              <button onClick={() => setView('menu')} className="mt-4 px-6 py-2 rounded-xl bg-primary-600 text-white text-sm font-medium hover:bg-primary-500 cursor-pointer">Browse Menu</button>
            </div>
          ) : (
            <div className="divide-y divide-surface-700/30">
              {items.map(item => (
                <div key={item.product_id} className="px-4 py-3 flex items-center gap-3">
                  <ProductImage
                    src={item.image_path}
                    alt={item.product_name}
                    className="w-10 h-10 rounded-xl"
                  />
                  <div className="flex-1 min-w-0">
                    <p className="text-surface-100 font-medium text-sm truncate">{item.product_name}</p>
                    <p className="text-surface-400 text-xs">
                      {item.sell_by_weight ? `${formatCurrency(item.unit_price)} / kg` : `${formatCurrency(item.unit_price)} each`}
                    </p>
                  </div>
                  {/* Quantity / Weight controls */}
                  {item.sell_by_weight ? (
                    <button
                      type="button"
                      onClick={() => {
                        const p = products.find(prod => prod.id === item.product_id);
                        if (p) {
                          setWeightModalProduct(p);
                          setWeightInput(item.quantity.toString());
                        }
                      }}
                      className="flex items-center gap-1.5 bg-surface-800 hover:bg-surface-750 px-2.5 py-1.5 rounded-xl border border-surface-800/70 cursor-pointer transition-colors"
                      title="Click to adjust weight"
                    >
                      <svg className="w-3.5 h-3.5 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3" />
                      </svg>
                      <span className="text-surface-100 font-bold text-xs sm:text-sm">{item.quantity.toFixed(2)} kg</span>
                    </button>
                  ) : (
                    <div className="flex items-center gap-0.5 bg-surface-800 rounded-xl border border-surface-700/80 p-0.5 shadow-inner">
                      <button onClick={() => decrementItem(item.product_id)} className="w-8 h-8 rounded-lg bg-surface-700 hover:bg-surface-600 active:bg-surface-500 text-surface-100 flex items-center justify-center transition-all active:scale-90 text-base font-black cursor-pointer">−</button>
                      <span className="w-9 text-center text-surface-100 font-black text-sm font-mono">{item.quantity}</span>
                      <button onClick={() => incrementItem(item.product_id)} className="w-8 h-8 rounded-lg bg-surface-700 hover:bg-surface-600 active:bg-surface-500 text-surface-100 flex items-center justify-center transition-all active:scale-90 text-base font-black cursor-pointer">+</button>
                    </div>
                  )}
                  <div className="w-20 text-right">
                    <p className="text-surface-100 font-bold text-sm font-mono">{formatCurrency(item.line_total)}</p>
                  </div>
                  <button
                    onClick={() => removeItem(item.product_id)}
                    className="w-8 h-8 flex items-center justify-center rounded-lg text-surface-400 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer active:scale-90"
                    title="Remove item"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Cart footer with Order Mode, Discounts & Checkout */}
        {items.length > 0 && (
          <div className="p-4 bg-surface-900 border-t border-surface-800/50 safe-area-bottom space-y-3">
            {/* Customer Assignment (StoreHub POS Workflow) */}
            <div className="bg-surface-850 p-2.5 rounded-xl border border-surface-800/60 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-surface-300 font-semibold flex items-center gap-1.5">
                  <svg className="w-3.5 h-3.5 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                  <span>Customer Name:</span>
                </span>
                {customerNameInput && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomerNameInput('');
                      setSelectedCustomerId(null);
                    }}
                    className="text-[10px] text-rose-400 font-bold hover:underline"
                  >
                    Clear
                  </button>
                )}
              </div>
              <input
                type="text"
                value={customerNameInput}
                onChange={e => {
                  const val = e.target.value;
                  setCustomerNameInput(val);
                  const matched = customers.find(c => c.name.toLowerCase() === val.trim().toLowerCase());
                  if (matched) setSelectedCustomerId(matched.id);
                  else if (selectedCustomerId && val !== selectedCustomer?.name) setSelectedCustomerId(null);
                }}
                placeholder="Walk-in Customer (type name here)..."
                className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-surface-800 text-surface-100 text-xs font-medium focus:outline-none focus:border-primary-500"
              />
            </div>

            {/* StoreHub Order Mode Selector */}
            <div className="bg-surface-850 p-2.5 rounded-xl border border-surface-800/60 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-surface-300 font-semibold">Order Mode:</span>
                <span className="text-[10px] text-primary-400 font-bold uppercase">{orderType}</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => setOrderType('DINE_IN')}
                  className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                    orderType === 'DINE_IN'
                      ? 'bg-primary-600 text-white border-primary-500 shadow-sm'
                      : 'bg-surface-800 text-surface-400 border-surface-800/70 hover:text-surface-200'
                  }`}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                  </svg>
                  <span>Dine-In</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOrderType('TAKEOUT')}
                  className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                    orderType === 'TAKEOUT'
                      ? 'bg-primary-600 text-white border-primary-500 shadow-sm'
                      : 'bg-surface-800 text-surface-400 border-surface-800/70 hover:text-surface-200'
                  }`}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                  </svg>
                  <span>Takeout</span>
                </button>
                <button
                  type="button"
                  onClick={() => setOrderType('DELIVERY')}
                  className={`py-1.5 px-2 rounded-lg text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                    orderType === 'DELIVERY'
                      ? 'bg-primary-600 text-white border-primary-500 shadow-sm'
                      : 'bg-surface-800 text-surface-400 border-surface-800/70 hover:text-surface-200'
                  }`}
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16V6a1 1 0 00-1-1H4a1 1 0 00-1 1v10a1 1 0 001 1h1m8-1a1 1 0 01-1 1H9m4-1V8a1 1 0 011-1h2.586a1 1 0 01.707.293l3.414 3.414a1 1 0 01.293.707V16a1 1 0 01-1 1h-1m-6-1a2 2 0 104 0m-10 0a2 2 0 104 0" />
                  </svg>
                  <span>Delivery</span>
                </button>
              </div>

              {orderType === 'DINE_IN' && (
                <div className="flex items-center gap-2 pt-0.5 animate-fade-in">
                  <span className="text-[11px] text-surface-400 font-medium shrink-0">Table #:</span>
                  <input
                    type="text"
                    value={tableNumber}
                    onChange={e => setTableNumber(e.target.value)}
                    placeholder="e.g. Table 4"
                    className="w-full px-2.5 py-1 rounded-lg bg-surface-900 border border-surface-800 text-surface-100 text-xs font-medium focus:outline-none focus:border-primary-500"
                  />
                </div>
              )}
            </div>

            {/* Quick Discount Selector */}
            <div className="bg-surface-850 p-2.5 rounded-xl border border-surface-800/60 space-y-1.5">
              <div className="flex items-center justify-between text-xs">
                <span className="text-surface-300 font-semibold">Discount:</span>
                {discountAmount > 0 && (
                  <span className="text-amber-400 font-bold">-{formatCurrency(discountAmount)}</span>
                )}
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1">
                <button
                  type="button"
                  onClick={() => setDiscountType('none')}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-bold transition-all border cursor-pointer ${
                    discountType === 'none' ? 'bg-surface-600 text-white border-surface-500' : 'bg-surface-800 text-surface-400 border-surface-800/70'
                  }`}
                >
                  None
                </button>
                <button
                  type="button"
                  onClick={() => setDiscountType('senior_pwd')}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-bold transition-all border cursor-pointer ${
                    discountType === 'senior_pwd' ? 'bg-primary-600 text-white border-primary-500 shadow-sm' : 'bg-surface-800 text-surface-400 border-surface-800/70'
                  }`}
                >
                  Senior (20%)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const val = prompt('Discount percentage (%):', String(discountPercent || 10));
                    if (val !== null) {
                      const num = parseFloat(val) || 0;
                      requestManagerOverride(
                        () => {
                          setDiscountPercent(num);
                          setDiscountType('percent');
                        },
                        'Authorize Custom % Discount',
                        `Supervisor authorization required to apply a ${num}% manual discount.`
                      );
                    }
                  }}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-bold transition-all border cursor-pointer ${
                    discountType === 'percent' ? 'bg-primary-600 text-white border-primary-500 shadow-sm' : 'bg-surface-800 text-surface-400 border-surface-800/70'
                  }`}
                >
                  %{discountType === 'percent' && discountPercent > 0 ? ` ${discountPercent}%` : ' Custom'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const val = prompt('Fixed discount amount (₱):', String(discountFixed || 50));
                    if (val !== null) {
                      const num = parseFloat(val) || 0;
                      requestManagerOverride(
                        () => {
                          setDiscountFixed(num);
                          setDiscountType('fixed');
                        },
                        'Authorize Custom ₱ Discount',
                        `Supervisor authorization required to apply a ₱${num} manual discount.`
                      );
                    }
                  }}
                  className={`py-1 px-1.5 rounded-lg text-[10px] font-bold transition-all border cursor-pointer ${
                    discountType === 'fixed' ? 'bg-primary-600 text-white border-primary-500 shadow-sm' : 'bg-surface-800 text-surface-400 border-surface-800/70'
                  }`}
                >
                  ₱{discountType === 'fixed' && discountFixed > 0 ? ` ${discountFixed}` : ' Fixed'}
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-xs text-surface-400">
                <span>Subtotal</span>
                <span>{formatCurrency(subtotal)}</span>
              </div>
              {discountAmount > 0 && (
                <div className="flex justify-between text-xs text-amber-400 font-semibold">
                  <span>Discount</span>
                  <span>-{formatCurrency(discountAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-lg pt-1 border-t border-surface-800">
                <span className="text-surface-300 font-medium">Grand Total</span>
                <span className="text-surface-50 font-bold">{formatCurrency(total)}</span>
              </div>
            </div>

            <button
              onClick={() => setView('checkout')}
              className="w-full py-4 rounded-xl bg-primary-600 text-white text-lg font-bold hover:bg-primary-500 transition-all active:scale-[0.98] shadow-lg shadow-primary-600/20 cursor-pointer"
            >
              Proceed to Checkout — {formatCurrency(total)}
            </button>
          </div>
        )}
      </div>
    );
  }

  // ============================================================
  // MENU VIEW (default)
  // ============================================================
  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 bg-surface-950 overflow-hidden">
      {/* ── LEFT PANE: Product Catalog & Fast Controls ── */}
      <div className="flex-1 min-w-0 flex flex-col h-full overflow-hidden">
        {/* Toast Notification */}
        {toastMsg && (
          <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-surface-900 border border-emerald-500/50 text-emerald-300 text-xs sm:text-sm font-semibold shadow-2xl animate-fade-in flex items-center gap-2">
            <span>{toastMsg}</span>
          </div>
        )}

      {/* Top bar */}
      <header className="safe-area-top flex items-center justify-between gap-2 px-3 py-2 bg-surface-900 border-b border-surface-800/50 flex-shrink-0 flex-wrap">
        {/* Burger Button */}
        <button
          onClick={() => window.dispatchEvent(new CustomEvent('toggle_pos_sidebar'))}
          className="p-1.5 -ml-1 rounded-xl text-surface-200 hover:text-white hover:bg-surface-800 transition-colors active:scale-95 shrink-0 lg:hidden cursor-pointer"
          aria-label="Open navigation menu"
          title="Open Menu"
        >
          <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>

        <div className="flex-1 min-w-0">
          <h1 className="text-sm sm:text-base font-bold text-surface-50 truncate flex items-center gap-1">
            <svg className="w-4 h-4 text-primary-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
            </svg>
            <span>POS</span><span className="hidden sm:inline">Register</span>
          </h1>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap justify-end">
          {/* StoreHub Register Shift Pill */}
          {activeShift ? (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setShiftModalConfig({ isOpen: true, mode: 'CLOSE' })}
                className="px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 border border-surface-700 text-surface-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                title="Shift open - click to close shift & perform blind count"
              >
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                <span className="hidden sm:inline">Shift #{activeShift.shift_number}</span>
                <span className="text-[11px] font-mono text-surface-400">({formatCurrency(activeShift.expected_cash)})</span>
              </button>
              {/* Cash In / Cash Out button */}
              <button
                type="button"
                onClick={() => setIsPayOutModalOpen(true)}
                className="hidden sm:inline-flex px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 border border-surface-700 text-surface-300 hover:text-surface-100 text-xs font-medium cursor-pointer transition-colors"
                title="Cash In / Cash Out management"
              >
                Cash In/Out
              </button>
              {/* No-Sale Drawer Kick */}
              <button
                type="button"
                onClick={handleNoSaleDrawerKick}
                className="hidden sm:inline-flex px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 border border-surface-700 text-surface-300 hover:text-surface-100 text-xs font-medium cursor-pointer transition-colors"
                title="Open Cash Drawer (Supervisor PIN required)"
              >
                Drawer
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShiftModalConfig({ isOpen: true, mode: 'OPEN' })}
              className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
              title="Click to enter starting cash float and open register"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-white" />
              <span>Open Register</span>
            </button>
          )}

          {/* StoreHub Staff Switch & Terminal Lock */}
          <button
            type="button"
            onClick={() => setIsStaffLockModalOpen(true)}
            className="px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 border border-surface-700 text-surface-200 text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
            title="Lock terminal or switch employee PIN"
          >
            <svg className="w-3.5 h-3.5 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
            </svg>
            <span className="max-w-[70px] sm:max-w-[110px] truncate">{currentStaff.name}</span>
            <span className="hidden sm:inline text-[10px] text-surface-400 uppercase font-mono">({currentStaff.role})</span>
          </button>

          {/* Held Orders Button */}
          <button
            type="button"
            onClick={() => setShowHeldModal(true)}
            className={`relative px-2.5 py-1 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 cursor-pointer border ${
              parkedCarts.length > 0
                ? 'bg-amber-500/10 text-amber-300 border-amber-500/30'
                : 'bg-surface-800 text-surface-400 border-surface-700 hover:text-surface-200'
            }`}
            title="View Held Orders"
          >
            <span>Held</span>
            <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-mono ${
              parkedCarts.length > 0 ? 'bg-amber-400 text-black font-bold' : 'bg-surface-700 text-surface-400'
            }`}>
              {parkedCarts.length}
            </span>
          </button>

          {/* Online/offline indicator */}
          <div className="flex items-center gap-1.5 px-2 py-1 text-xs font-medium text-surface-400">
            <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-400' : 'bg-rose-400'}`} />
            <span className="hidden xs:inline">{isOnline ? 'Online' : 'Offline'}</span>
          </div>

          {/* Pending sync badge */}
          {pendingCount > 0 && (
            <button onClick={performSync} className="flex items-center gap-1.5 px-2 py-1 rounded-full bg-warning-500/20 text-warning-400 text-xs font-medium animate-pulse cursor-pointer">
              <svg className="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              <span>{pendingCount}</span>
            </button>
          )}

          {/* Dashboard link (hidden on mobile since burger menu has Dashboard) */}
          <Link to="/dashboard" className="hidden sm:inline-flex p-1.5 rounded-lg text-surface-400 hover:text-surface-200 cursor-pointer" title="Dashboard">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
          </Link>
        </div>
      </header>

      {/* Action Row: Sleek Single-Line Enterprise Toolbar */}
      <div className="px-2.5 sm:px-3.5 py-2 bg-surface-900/60 border-b border-surface-800/40 flex items-center gap-1.5 sm:gap-2">
        <div className="relative flex-1 min-w-0">
          <svg className="absolute left-2.5 sm:left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 sm:w-4 sm:h-4 text-surface-400 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            ref={searchInputRef}
            type="text"
            placeholder="Search products..."
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            onKeyDown={handleSearchKeyDown}
            className="w-full pl-8 sm:pl-9 pr-2 sm:pr-9 py-1.5 sm:py-2 rounded-xl bg-surface-900 border border-surface-800 text-surface-100 text-xs sm:text-sm placeholder:text-surface-500 focus:outline-none focus:border-primary-500 transition-colors font-normal"
          />
          <kbd className="hidden sm:inline-block absolute right-3 top-1/2 -translate-y-1/2 text-[10px] text-surface-500 bg-surface-800 border border-surface-700/80 px-1.5 py-0.5 rounded font-mono pointer-events-none">
            /
          </kbd>
        </div>

        {/* Camera Barcode Scanner Button */}
        <button
          type="button"
          onClick={() => setShowScanner(true)}
          className="px-2 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-surface-900 hover:bg-surface-800 text-surface-200 border border-surface-800 hover:border-surface-700 text-[11px] sm:text-xs font-medium flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors shadow-xs"
          title="Scan Barcode via Camera"
        >
          <svg className="w-4 h-4 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
          </svg>
          <span className="hidden sm:inline">Scan</span>
        </button>

        {/* Custom / Open Item Button */}
        <button
          type="button"
          onClick={(e) => {
            setCustomModalAnchor(e.currentTarget);
            setShowCustomModal(true);
          }}
          className="px-2 sm:px-3 py-1.5 sm:py-2 rounded-xl bg-surface-900 hover:bg-surface-800 text-surface-200 border border-surface-800 hover:border-surface-700 text-[11px] sm:text-xs font-medium flex items-center gap-1 shrink-0 cursor-pointer transition-colors shadow-xs"
          title="Custom / Open Item Ring-up (Shortcut: F4)"
        >
          <svg className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
          </svg>
          <span>Custom</span>
          <kbd className="hidden sm:inline text-[9px] text-surface-500 bg-surface-800 border border-surface-700 px-1 rounded font-mono">F4</kbd>
        </button>

        {/* Wholesale / Pakyawan Mode Toggle */}
        <button
          type="button"
          onClick={toggleWholesaleMode}
          className={`px-2 sm:px-3 py-1.5 sm:py-2 rounded-xl border text-[11px] sm:text-xs font-medium flex items-center gap-1 shrink-0 cursor-pointer transition-colors shadow-xs ${
            isWholesaleMode
              ? 'bg-primary-600 text-white border-primary-500 shadow-sm'
              : 'bg-surface-900 text-surface-300 border-surface-800 hover:bg-surface-800 hover:border-surface-700'
          }`}
          title="Switch to Wholesale Pricing"
        >
          <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
          </svg>
          <span>{isWholesaleMode ? 'Wholesale' : 'Retail'}</span>
        </button>
      </div>

      {/* Enterprise Business Department Segmented Tabs (Strictly 1-Line Auto-Sizing) */}
      <div className="flex items-center gap-1 px-2.5 sm:px-3.5 pt-2 w-full overflow-hidden">
        {departments.map(dept => {
          const isActive = selectedDept === dept.id;
          return (
            <button
              key={dept.id}
              onClick={() => {
                setSelectedDept(dept.id);
                setActiveCategory(null);
              }}
              className={`flex-1 min-w-0 px-1.5 sm:px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium whitespace-nowrap truncate text-center transition-colors cursor-pointer border ${
                isActive
                  ? 'bg-surface-800 text-white border-surface-700 shadow-xs'
                  : 'bg-surface-900/60 text-surface-400 hover:text-surface-200 hover:bg-surface-850 border-surface-800/60'
              }`}
            >
              {dept.label}
            </button>
          );
        })}
      </div>

      {/* Category tabs for active department */}
      {deptCategories.length > 1 && (
        <div className="flex items-center gap-1.5 px-3.5 py-1.5 overflow-x-auto no-scrollbar">
          <button
            onClick={() => setActiveCategory(null)}
            className={`shrink-0 px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
              activeCategory === null
                ? 'bg-surface-600 text-white shadow-xs'
                : 'bg-surface-800/70 text-surface-400 hover:text-surface-200'
            }`}
          >
            All {departments.find(d => d.id === selectedDept)?.label}
          </button>
          {deptCategories.map(cat => (
            <button
              key={cat.id}
              onClick={() => setActiveCategory(cat.id)}
              className={`shrink-0 px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                activeCategory === cat.id
                  ? 'bg-primary-600 text-white shadow-xs'
                  : 'bg-surface-800/70 text-surface-400 hover:text-surface-200'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      )}

      {/* Product grid */}
      <div className="flex-1 overflow-y-auto px-3.5 py-2.5 pb-24 lg:pb-4 no-scrollbar">
        {filteredProducts.length === 0 ? (
          <div className="text-center py-12 px-4">
            <div className="w-14 h-14 rounded-2xl bg-surface-800/80 border border-surface-700/60 flex items-center justify-center text-surface-400 mb-3 mx-auto shadow-xs">
              <svg className="w-7 h-7" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
            </div>
            <p className="text-surface-200 font-semibold text-base sm:text-lg">
              {searchQuery ? 'No products found matching search' : 'No products in this department'}
            </p>
            {products.length === 0 ? (
              <>
                <p className="text-surface-400 text-xs sm:text-sm mt-1 max-w-xs mx-auto">
                  Download catalog from laptop server to use offline.
                </p>
                <button
                  onClick={handleDownloadProducts}
                  disabled={syncingProducts}
                  className="mt-4 px-6 py-3 rounded-xl bg-primary-600 text-white font-medium hover:bg-primary-500 transition-all flex items-center justify-center gap-2 mx-auto disabled:opacity-50 cursor-pointer"
                >
                  {syncingProducts ? (
                    <>
                      <div className="w-5 h-5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                      Downloading...
                    </>
                  ) : (
                    'Download Menu from Laptop'
                  )}
                </button>
              </>
            ) : null}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5 gap-2 sm:gap-2.5">
            {displayCards.map(card => {
              const isSelected = card.inCartCount > 0;
              const singleProd = card.items[0];
              const isWeight = !card.isGroup && (singleProd.sell_by_weight || singleProd.unit === 'kg');
              return (
                <button
                  key={card.id}
                  onClick={() => {
                    if (card.isGroup) {
                      soundEffects.playBeep();
                      setSelectedGroupForModal(card);
                    } else if (isWeight) {
                      soundEffects.playBeep();
                      setWeightModalProduct(singleProd);
                      setWeightInput('1.00');
                    } else {
                      // Check negative stock setting
                      const allowNeg = localStorage.getItem('pos_allow_negative_stock') !== 'false';
                      if (!allowNeg && card.totalStock !== undefined && card.totalStock <= 0) {
                        soundEffects.playWarningTone();
                        showToast(`Out of stock: "${singleProd.name}"`);
                        return;
                      }
                      addItem(singleProd);
                      soundEffects.playBeep();
                      showToast(`Added: ${singleProd.name}`);
                    }
                  }}
                  className={`group rounded-xl border text-left transition-all relative flex flex-col justify-between cursor-pointer overflow-hidden ${
                    isSelected
                      ? 'bg-surface-850 border-primary-500 shadow-sm ring-1 ring-primary-500/30'
                      : 'bg-surface-900 border-surface-800 hover:border-surface-700 hover:bg-surface-850/80 active:scale-[0.99]'
                  }`}
                >
                  {/* Photo / Visual Banner Header */}
                  <div className="w-full h-28 sm:h-32 relative overflow-hidden bg-surface-950 border-b border-surface-800/60 flex items-center justify-center shrink-0">
                    {card.image_path && isValidImageUrl(card.image_path) ? (
                      <img
                        src={card.image_path}
                        alt={card.baseName}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                        loading="lazy"
                        onError={(e) => {
                          (e.currentTarget as HTMLElement).style.display = 'none';
                          const fallback = (e.currentTarget as HTMLElement).nextElementSibling;
                          if (fallback) (fallback as HTMLElement).classList.remove('hidden');
                        }}
                      />
                    ) : null}
                    <div className={`w-full h-full bg-surface-950 flex flex-col items-center justify-center p-3 text-center ${card.image_path && isValidImageUrl(card.image_path) ? 'hidden' : ''}`}>
                      <div className="w-10 h-10 rounded-xl bg-surface-900 border border-surface-800 flex items-center justify-center text-surface-400 mb-1.5 shadow-inner">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                        </svg>
                      </div>
                      <span className="text-[10px] font-medium text-surface-400 uppercase tracking-wider px-1 truncate max-w-full">
                        {card.category_name || 'Item'}
                      </span>
                    </div>

                    {/* In-cart count badge (top-right overlay on image) */}
                    {isSelected && (
                      <span className="absolute top-2 right-2 px-2 py-0.5 rounded-full bg-primary-600 text-white text-[11px] font-bold shadow-sm border border-primary-400/30">
                        {card.inCartCount}
                      </span>
                    )}

                    {/* Stock badge overlay (top-left on image) */}
                    {!card.isGroup && card.totalStock !== undefined && (
                      <span
                        className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-medium backdrop-blur-xs ${
                          card.totalStock === 0
                            ? 'bg-rose-500/80 text-white'
                            : card.totalStock <= (singleProd.low_stock_threshold || 5)
                            ? 'bg-amber-500/80 text-black font-semibold'
                            : 'bg-black/60 text-surface-300'
                        }`}
                      >
                        {card.totalStock === 0
                          ? 'Out of stock'
                          : isWeight
                          ? `${card.totalStock.toFixed(1)} kg`
                          : `${card.totalStock} in stock`}
                      </span>
                    )}
                  </div>

                  {/* Body details */}
                  <div className="p-2.5 sm:p-3 flex-1 flex flex-col justify-between">
                    <div>
                      <h3 className="text-xs sm:text-sm font-semibold text-surface-100 line-clamp-2 leading-snug group-hover:text-white transition-colors">
                        {card.baseName}
                      </h3>
                      <p className="text-[11px] text-surface-400 mt-0.5 truncate font-normal">
                        {card.isGroup ? `${card.category_name || 'Rice'} · ${card.items.length} Sizes` : card.category_name}
                      </p>
                      {isWholesaleMode && (
                        <span className="inline-block mt-1 px-1.5 py-0.2 rounded text-[9px] font-semibold bg-primary-500/10 text-primary-300 border border-primary-500/20">
                          Wholesale
                        </span>
                      )}
                      {!isWholesaleMode && !card.isGroup && card.items[0]?.price_tiers && card.items[0].price_tiers.length > 0 && (() => {
                        const firstTier = [...card.items[0].price_tiers].sort((a, b) => a.min_qty - b.min_qty)[0];
                        return firstTier ? (
                          <span className="inline-block mt-1 px-1.5 py-0.2 rounded text-[9px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                            {firstTier.min_qty}+ @ {formatCurrency(firstTier.price)}
                          </span>
                        ) : null;
                      })()}
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-surface-800/60 flex items-center justify-between">
                      <span className="text-sm font-bold text-surface-100 font-mono tracking-tight">
                        {card.isGroup
                          ? `${formatCurrency(card.minPrice)} - ${formatCurrency(card.maxPrice)}`
                          : `${formatCurrency(card.minPrice)}${isWeight ? ' / kg' : ''}`}
                      </span>
                      {card.isGroup ? (
                        <span className="text-[10px] font-medium text-surface-300 bg-surface-800 border border-surface-700 px-2 py-0.5 rounded flex items-center gap-1">
                          <span>Select Sizes</span>
                          <svg className="w-2.5 h-2.5 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
                          </svg>
                        </span>
                      ) : null}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
      </div>

      {/* ── DESKTOP PERSISTENT REGISTER CART (Visible on lg: screens) ── */}
      <aside className="hidden lg:flex w-80 xl:w-96 2xl:w-[410px] shrink-0 border-l border-surface-800 bg-surface-900 flex-col h-full shadow-xl z-10">
        {/* Register Header */}
        <div className="px-4 py-3 bg-surface-900 border-b border-surface-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
            </svg>
            <h2 className="text-sm font-semibold text-surface-100 flex items-center gap-2">
              <span>Current Order</span>
              <span className="px-2 py-0.5 rounded-full text-[10px] font-mono bg-surface-800 text-surface-300 border border-surface-700">
                {itemCount} {itemCount === 1 ? 'item' : 'items'}
              </span>
            </h2>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            {items.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={(e) => {
                    const fallback = customerNameInput.trim() || (orderType === 'DINE_IN' && tableNumber.trim() ? `Table ${tableNumber.trim()}` : '');
                    setParkCustomerName(fallback);
                    setParkModalAnchor(e.currentTarget);
                    setShowParkModal(true);
                  }}
                  className="px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 text-surface-300 hover:text-surface-100 border border-surface-700 text-xs font-medium flex items-center gap-1 cursor-pointer transition-colors"
                  title="Hold current order (F7)"
                >
                  <svg className="w-3.5 h-3.5 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                  </svg>
                  <span>Hold</span>
                </button>
                <button
                  type="button"
                  onClick={() => executeWithVoidGuard(clearCart)}
                  className="px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-rose-500/10 text-surface-400 hover:text-rose-300 border border-surface-700 text-xs font-medium cursor-pointer transition-colors"
                  title="Clear Cart"
                >
                  Clear
                </button>
              </>
            )}
          </div>
        </div>

        {/* StoreHub Unified Header: Order Mode, Table & Customer */}
        <div className="p-3 bg-surface-850/60 border-b border-surface-800 space-y-2 shrink-0">
          {/* Row 1: Order Mode Pills & Table # */}
          <div className="flex items-center justify-between gap-1.5">
            <div className="grid grid-cols-3 bg-surface-900 rounded-lg p-0.5 border border-surface-800 flex-1">
              <button
                type="button"
                onClick={() => setOrderType('DINE_IN')}
                className={`py-1 rounded-md text-xs font-medium transition-all cursor-pointer text-center ${
                  orderType === 'DINE_IN' ? 'bg-surface-800 text-white font-semibold shadow-xs' : 'text-surface-400 hover:text-surface-200'
                }`}
                title="Dine-in Order"
              >
                Dine-In
              </button>
              <button
                type="button"
                onClick={() => setOrderType('TAKEOUT')}
                className={`py-1 rounded-md text-xs font-medium transition-all cursor-pointer text-center ${
                  orderType === 'TAKEOUT' ? 'bg-surface-800 text-white font-semibold shadow-xs' : 'text-surface-400 hover:text-surface-200'
                }`}
                title="Takeout Order"
              >
                Takeout
              </button>
              <button
                type="button"
                onClick={() => setOrderType('DELIVERY')}
                className={`py-1 rounded-md text-xs font-medium transition-all cursor-pointer text-center ${
                  orderType === 'DELIVERY' ? 'bg-surface-800 text-white font-semibold shadow-xs' : 'text-surface-400 hover:text-surface-200'
                }`}
                title="Delivery Order"
              >
                Delivery
              </button>
            </div>

            {orderType === 'DINE_IN' && (
              <input
                type="text"
                value={tableNumber}
                onChange={e => setTableNumber(e.target.value)}
                placeholder="Table #"
                className="w-20 px-2 py-1 rounded-lg bg-surface-900 border border-surface-800 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500 font-mono text-center placeholder:text-surface-500"
              />
            )}
          </div>

          {/* Row 2: Customer Name with + Suki */}
          <div className="flex items-center gap-1.5 flex-wrap justify-end">
            <div className="relative flex-1">
              <svg className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-surface-500 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
              <input
                type="text"
                value={customerNameInput}
                onChange={e => {
                  const val = e.target.value;
                  setCustomerNameInput(val);
                  const matched = customers.find(c => c.name.toLowerCase() === val.trim().toLowerCase());
                  if (matched) setSelectedCustomerId(matched.id);
                  else if (selectedCustomerId && val !== selectedCustomer?.name) setSelectedCustomerId(null);
                }}
                placeholder="Customer Name (Walk-in)..."
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-surface-900 border border-surface-800 text-surface-100 text-xs font-normal focus:outline-none focus:border-primary-500 placeholder:text-surface-500 transition-colors"
              />
              {customerNameInput && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomerNameInput('');
                    setSelectedCustomerId(null);
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-surface-400 hover:text-surface-200 text-xs px-1 cursor-pointer flex items-center justify-center"
                  title="Clear Customer"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                setQuickCustName(customerNameInput.trim());
                setQuickCustPhone('');
                setQuickCustCreditLimit('2000');
                setShowQuickCustomerModal(true);
              }}
              className="px-2.5 py-1.5 rounded-lg bg-surface-900 hover:bg-surface-800 text-primary-400 border border-surface-800 hover:border-surface-700 text-xs font-medium shrink-0 cursor-pointer transition-colors"
              title="Quick Register Suki Account"
            >
              + Suki
            </button>
          </div>
        </div>

        {/* Scrollable Cart Items List */}
        <div className="flex-1 overflow-y-auto px-3 py-2 divide-y divide-surface-800/60 no-scrollbar">
          {items.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center p-6 text-center text-surface-500">
              <div className="w-14 h-14 rounded-2xl bg-surface-900 border border-surface-800 flex items-center justify-center text-surface-500 mb-2.5 shadow-inner">
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" />
                </svg>
              </div>
              <p className="text-xs font-semibold text-surface-300">No items in order</p>
              <p className="text-[11px] text-surface-500 mt-0.5 max-w-[210px]">
                Tap products from the menu or scan a barcode to start.
              </p>
              <div className="flex items-center gap-2 mt-3">
                <button
                  type="button"
                  onClick={() => setShowScanner(true)}
                  className="px-2.5 py-1.5 rounded-lg bg-surface-900 hover:bg-surface-800 border border-surface-700 text-surface-200 text-[11px] font-semibold cursor-pointer transition-colors"
                >
                  Scan Barcode
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    setCustomModalAnchor(e.currentTarget);
                    setShowCustomModal(true);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-primary-600/20 hover:bg-primary-600/30 border border-primary-500/30 text-primary-300 text-[11px] font-semibold cursor-pointer transition-colors"
                >
                  + Custom Item
                </button>
              </div>
            </div>
          ) : (
            items.map(item => (
              <div key={item.product_id} className="py-2.5 flex items-center gap-2.5 group">
                <ProductImage
                  src={item.image_path}
                  alt={item.product_name}
                  className="w-9 h-9 rounded-lg"
                />
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-bold text-surface-100 truncate" title={item.product_name}>
                    {item.product_name}
                  </p>
                  <p className="text-[11px] text-surface-400 mt-0.5 flex items-center gap-1.5 flex-wrap">
                    <span>{item.sell_by_weight ? `${formatCurrency(item.unit_price)} / kg` : `${formatCurrency(item.unit_price)} each`}</span>
                    {item.active_tier_min_qty && (
                      <span className="px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[9px] font-bold">
                        Tier {item.active_tier_min_qty}+
                      </span>
                    )}
                  </p>
                </div>

                {/* Controls */}
                {item.sell_by_weight ? (
                  <button
                    type="button"
                    onClick={() => {
                      const p = products.find(prod => prod.id === item.product_id);
                      if (p) {
                        setWeightModalProduct(p);
                        setWeightInput(item.quantity.toString());
                      }
                    }}
                    className="px-2 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 text-surface-200 border border-surface-800/80 text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors shadow-xs"
                    title="Click to adjust weight"
                  >
                    <svg className="w-3.5 h-3.5 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3" />
                    </svg>
                    <span>{item.quantity.toFixed(2)} kg</span>
                  </button>
                ) : (
                  <div className="flex items-center gap-0.5 bg-surface-800 rounded-xl border border-surface-700/80 p-0.5 shadow-inner">
                    <button
                      type="button"
                      onClick={() => decrementItem(item.product_id)}
                      className="w-7 h-7 text-surface-200 hover:text-white hover:bg-surface-700 active:bg-surface-600 rounded-lg flex items-center justify-center font-black text-sm cursor-pointer transition-all active:scale-90"
                    >
                      −
                    </button>
                    <span className="w-8 text-center text-xs font-black text-surface-100 font-mono">
                      {item.quantity}
                    </span>
                    <button
                      type="button"
                      onClick={() => incrementItem(item.product_id)}
                      className="w-7 h-7 text-surface-200 hover:text-white hover:bg-surface-700 active:bg-surface-600 rounded-lg flex items-center justify-center font-black text-sm cursor-pointer transition-all active:scale-90"
                    >
                      +
                    </button>
                  </div>
                )}

                <div className="w-16 text-right shrink-0">
                  <p className="text-xs font-black text-emerald-400 font-mono">
                    {formatCurrency(item.line_total)}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => removeItem(item.product_id)}
                  className="w-7 h-7 flex items-center justify-center rounded-lg text-surface-500 hover:text-rose-400 hover:bg-rose-500/10 transition-colors cursor-pointer active:scale-90"
                  title="Remove item"
                >
                  <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            ))
          )}
        </div>

        {/* Register Bottom Panel: Discounts, Totals & 1-Screen Tender */}
        <div className="p-3 bg-surface-900 border-t border-surface-800 space-y-2 shrink-0">
          {/* Quick Discount Selector */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px] text-surface-400">
              <span className="font-medium">Discount</span>
              {discountAmount > 0 && (
                <span className="text-amber-400 font-bold text-[11px] font-mono">-{formatCurrency(discountAmount)}</span>
              )}
            </div>
            <div className="grid grid-cols-4 gap-1">
              <button
                type="button"
                onClick={() => setDiscountType('none')}
                className={`py-1 px-1 rounded-lg text-[10px] font-medium transition-colors border cursor-pointer text-center ${
                  discountType === 'none' ? 'bg-surface-800 text-white border-surface-700 font-semibold' : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                None
              </button>
              <button
                type="button"
                onClick={() => setDiscountType('senior_pwd')}
                className={`py-1 px-1 rounded-lg text-[10px] font-medium transition-colors border cursor-pointer text-center ${
                  discountType === 'senior_pwd' ? 'bg-primary-600 text-white border-primary-500 font-semibold shadow-xs' : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                Senior (20%)
              </button>
              <button
                type="button"
                onClick={() => {
                  const val = prompt('Discount percentage (%):', String(discountPercent || 10));
                  if (val !== null) {
                    const num = parseFloat(val) || 0;
                    requestManagerOverride(
                      () => {
                        setDiscountPercent(num);
                        setDiscountType('percent');
                      },
                      'Authorize Custom % Discount',
                      `Supervisor authorization required to apply a ${num}% manual discount.`
                    );
                  }
                }}
                className={`py-1 px-1 rounded-lg text-[10px] font-medium transition-colors border cursor-pointer text-center ${
                  discountType === 'percent' ? 'bg-primary-600 text-white border-primary-500 font-semibold shadow-xs' : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                %{discountType === 'percent' && discountPercent > 0 ? ` ${discountPercent}%` : ' Custom'}
              </button>
              <button
                type="button"
                onClick={() => {
                  const val = prompt('Fixed discount amount (₱):', String(discountFixed || 50));
                  if (val !== null) {
                    const num = parseFloat(val) || 0;
                    requestManagerOverride(
                      () => {
                        setDiscountFixed(num);
                        setDiscountType('fixed');
                      },
                      'Authorize Custom ₱ Discount',
                      `Supervisor authorization required to apply a ₱${num} manual discount.`
                    );
                  }
                }}
                className={`py-1 px-1 rounded-lg text-[10px] font-medium transition-colors border cursor-pointer text-center ${
                  discountType === 'fixed' ? 'bg-primary-600 text-white border-primary-500 font-semibold shadow-xs' : 'bg-surface-900 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                ₱{discountType === 'fixed' && discountFixed > 0 ? ` ${discountFixed}` : ' Fixed'}
              </button>
            </div>
          </div>

          {/* Subtotal & Total */}
          <div className="space-y-1 pt-1 border-t border-surface-800/60">
            <div className="flex justify-between text-xs text-surface-400">
              <span>Subtotal</span>
              <span className="font-mono text-surface-200">{formatCurrency(subtotal)}</span>
            </div>
            <div className="flex justify-between items-baseline pt-1">
              <span className="text-xs font-semibold text-surface-400 uppercase tracking-wider">Total</span>
              <span className="text-xl xl:text-2xl font-bold text-white font-mono tracking-tight">
                {formatCurrency(total)}
              </span>
            </div>
          </div>

          {/* ── 1-SCREEN INLINE TENDER ENGINE (StoreHub / Square High-Speed Architecture) ── */}
          {items.length === 0 ? (
            <div className="pt-1">
              <div className="w-full py-3 rounded-xl bg-surface-850 border border-surface-800 text-surface-500 font-medium text-xs flex items-center justify-center gap-2 select-none">
                <span>Add items to order to tender</span>
              </div>
            </div>
          ) : (
            <div className="pt-1.5 border-t border-surface-800 space-y-2">
              {/* Payment Method Selector */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-1">
                {paymentMethods.map(m => {
                  const isSelected = !isSplitPayment && paymentMethodId === m.id;
                  const isCashMethod = m.name.toLowerCase() === 'cash';
                  const isUtangMethod = m.name.toLowerCase().includes('utang') || m.name.toLowerCase().includes('credit');
                  const isGcash = m.name.toLowerCase().includes('gcash') || m.name.toLowerCase().includes('maya');
                  const label = isCashMethod ? 'Cash' : isUtangMethod ? 'Credit' : isGcash ? 'GCash' : m.name;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        setIsSplitPayment(false);
                        setPaymentMethodId(m.id);
                        if (isCashMethod && (!cashTendered || cashTendered < total)) {
                          setCashTendered(total);
                        }
                      }}
                      className={`py-1.5 px-1 rounded-xl text-xs font-semibold transition-all border flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                        isSelected
                          ? 'bg-primary-600 text-white border-primary-500 shadow-sm'
                          : 'bg-surface-850 text-surface-300 border-surface-800 hover:bg-surface-800 hover:text-white'
                      }`}
                    >
                      <span className="truncate max-w-full text-[10px] font-medium">{label}</span>
                    </button>
                  );
                })}
                {/* Split Payment Button */}
                <button
                  type="button"
                  onClick={() => {
                    const nextSplit = !isSplitPayment;
                    setIsSplitPayment(nextSplit);
                    if (nextSplit) {
                      const half = Math.round((total / 2) * 100) / 100;
                      setSplitLines([
                        { method_id: 1, method_name: 'Cash', amount: half, reference: '' },
                        { method_id: 2, method_name: 'GCash', amount: total - half, reference: '' },
                      ]);
                    }
                  }}
                  className={`py-1.5 px-1 rounded-xl text-xs font-semibold transition-all border flex flex-col items-center justify-center gap-0.5 cursor-pointer ${
                    isSplitPayment
                      ? 'bg-primary-600 text-white border-primary-500 shadow-sm'
                      : 'bg-surface-850 text-surface-300 border-surface-800 hover:bg-surface-800 hover:text-white'
                  }`}
                >
                  <span className="truncate max-w-full text-[10px] font-medium">Split</span>
                </button>
              </div>

              {/* Cash Tender Presets & Change Calculation */}
              {!isSplitPayment && paymentMethods.find(m => m.id === paymentMethodId)?.name === 'Cash' && (
                <div className="space-y-1.5 bg-surface-950/70 p-2 rounded-xl border border-surface-800/80">
                  {/* Smart Quick Tender Chips */}
                  <div className="flex items-center gap-1 overflow-x-auto no-scrollbar py-0.5">
                    <button
                      type="button"
                      onClick={() => setCashTendered(total)}
                      className="px-2 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 text-surface-200 border border-surface-700 text-[10px] font-semibold shrink-0 cursor-pointer transition-colors"
                      title="Exact Cash"
                    >
                      Exact ({formatCurrency(total)})
                    </button>
                    {smartCashPresets.filter(amt => amt >= total).slice(0, 4).map(amt => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setCashTendered(amt)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-medium shrink-0 cursor-pointer transition-colors border ${
                          cashTendered === amt
                            ? 'bg-primary-600 text-white border-primary-500 font-semibold'
                            : 'bg-surface-850 text-surface-300 border-surface-800 hover:bg-surface-800 hover:text-white'
                        }`}
                      >
                        ₱{amt}
                      </button>
                    ))}
                  </div>

                  {/* Cash Input & Change */}
                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <div className="flex items-center gap-1.5 flex-1 min-w-0">
                      <span className="text-[10px] font-medium text-surface-400 shrink-0">Tendered:</span>
                      <div className="relative flex-1">
                        <span className="absolute left-2 top-1/2 -translate-y-1/2 text-xs text-surface-500 font-mono">₱</span>
                        <input
                          type="number"
                          min={0}
                          step="any"
                          value={cashTendered || ''}
                          onChange={e => setCashTendered(parseFloat(e.target.value) || 0)}
                          onFocus={e => e.target.select()}
                          placeholder={total.toFixed(2)}
                          className="w-full pl-5 pr-2 py-1 rounded-lg bg-surface-900 border border-surface-700 text-surface-100 text-xs font-mono font-semibold focus:outline-none focus:border-primary-500"
                        />
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <span className="text-[9px] block text-surface-400 font-medium uppercase tracking-wider">Change</span>
                      <span className="text-xs sm:text-sm font-bold font-mono text-emerald-400">
                        {formatCurrency(Math.max(0, (cashTendered || total) - total))}
                      </span>
                    </div>
                  </div>
                </div>
              )}

              {/* Digital Payment Reference (GCash / Card / Maya) */}
              {!isSplitPayment && paymentMethods.find(m => m.id === paymentMethodId)?.name !== 'Cash' && !paymentMethods.find(m => m.id === paymentMethodId)?.name.toLowerCase().includes('utang') && (
                <div className="bg-surface-950/70 p-2 rounded-xl border border-surface-800/80">
                  <input
                    type="text"
                    value={paymentRef}
                    onChange={e => setPaymentRef(e.target.value)}
                    placeholder="Reference # (Optional)"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-surface-900 border border-surface-700 text-surface-100 text-xs focus:outline-none focus:border-primary-500 font-mono"
                  />
                </div>
              )}

              {/* Utang / Suki Store Credit */}
              {!isSplitPayment && (paymentMethods.find(m => m.id === paymentMethodId)?.name.toLowerCase().includes('utang') || paymentMethods.find(m => m.id === paymentMethodId)?.name.toLowerCase().includes('credit')) && (
                <div className="bg-surface-950/70 p-2 rounded-xl border border-surface-800/80 text-[11px] space-y-1">
                  {selectedCustomerId && selectedCustomer ? (
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-surface-300 font-medium truncate">Suki: {selectedCustomer.name}</span>
                      <span className="text-amber-400 font-mono font-semibold">Bal: {formatCurrency(selectedCustomer.current_balance)}</span>
                    </div>
                  ) : (
                    <div className="text-rose-400 font-medium text-[10px]">
                      Select or add a Suki above to charge credit
                    </div>
                  )}
                </div>
              )}

              {/* Split Payment Preview / Quick Adjust */}
              {isSplitPayment && (
                <div className="bg-surface-950/70 p-2 rounded-xl border border-surface-800/80 text-[11px] space-y-1">
                  <div className="flex justify-between items-center text-[10px] text-surface-400 font-medium">
                    <span>Split Tender</span>
                    <span>Remaining: {formatCurrency(Math.max(0, total - splitLines.reduce((s, l) => s + (Number(l.amount) || 0), 0)))}</span>
                  </div>
                  <div className="space-y-1 max-h-20 overflow-y-auto">
                    {splitLines.map((line, idx) => (
                      <div key={idx} className="flex items-center gap-1.5 text-xs">
                        <span className="w-16 truncate text-surface-300 font-medium">{line.method_name}</span>
                        <input
                          type="number"
                          value={line.amount || ''}
                          onChange={e => {
                            const val = parseFloat(e.target.value) || 0;
                            setSplitLines(prev => {
                              const copy = [...prev];
                              copy[idx] = { ...copy[idx], amount: val };
                              return copy;
                            });
                          }}
                          className="flex-1 px-1.5 py-0.5 rounded bg-surface-900 border border-surface-700 text-surface-100 font-mono text-xs"
                        />
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* THE BIG ONE-CLICK CHARGE BUTTON */}
              <button
                type="button"
                disabled={
                  items.length === 0 ||
                  processing ||
                  (paymentMethods.find(m => m.id === paymentMethodId)?.name.toLowerCase().includes('utang') && !selectedCustomerId)
                }
                onClick={() => {
                  const isCash = paymentMethods.find(m => m.id === paymentMethodId)?.name === 'Cash';
                  if (isCash && (!cashTendered || cashTendered < total)) {
                    setCashTendered(total);
                  }
                  handleCheckout();
                }}
                className="w-full py-3.5 rounded-xl bg-primary-600 hover:bg-primary-500 active:scale-[0.99] disabled:opacity-40 disabled:cursor-not-allowed text-white font-bold text-sm flex items-center justify-between px-4 shadow-md transition-all cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span>{processing ? 'Processing...' : `Charge (${isSplitPayment ? 'Split' : paymentMethods.find(m => m.id === paymentMethodId)?.name || 'Cash'})`}</span>
                  <kbd className="px-1.5 py-0.5 rounded bg-primary-700/80 text-[10px] font-mono text-primary-200">F8</kbd>
                </div>
                <span className="text-base font-bold font-mono">
                  {formatCurrency(total)}
                </span>
              </button>
            </div>
          )}
        </div>
      </aside>

      {/* Floating cart bar for mobile (< lg:) */}
      {itemCount > 0 && (
        <div className="fixed bottom-0 left-0 right-0 p-3 sm:p-4 safe-area-bottom z-20 lg:hidden">
          <button
            onClick={() => setView('cart')}
            className="w-full py-3.5 sm:py-4 rounded-2xl bg-primary-600 text-white font-bold flex items-center justify-between px-5 sm:px-6 shadow-2xl shadow-primary-600/40 hover:bg-primary-500 transition-all active:scale-[0.98] cursor-pointer"
          >
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-lg bg-white/20 flex items-center justify-center text-sm font-bold">{itemCount}</span>
              <span className="text-sm sm:text-base">View Cart</span>
            </div>
            <div className="flex items-center gap-2">
              {discountAmount > 0 && (
                <span className="text-xs bg-amber-500 text-black px-1.5 py-0.5 rounded font-extrabold">
                  -{formatCurrency(discountAmount)}
                </span>
              )}
              <span className="text-base sm:text-lg">{formatCurrency(total)}</span>
            </div>
          </button>
        </div>
      )}

      {/* ── Camera Barcode Scanner Modal ── */}
      <BarcodeScannerModal
        isOpen={showScanner}
        onClose={() => setShowScanner(false)}
        onScan={handleBarcodeScanned}
      />

      {/* ── Anchored Popover: Held Orders (Parked Carts) ── */}
      <AnchoredPopover
        isOpen={showHeldModal}
        onClose={() => setShowHeldModal(false)}
        width={380}
        className="p-0 overflow-hidden"
      >
        <div className="max-h-[75dvh] flex flex-col">
            <div className="px-4 py-3 bg-surface-850 border-b border-surface-800/60 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <div>
                  <h3 className="text-xs sm:text-sm font-bold text-surface-50">Parked / Held Orders ({parkedCarts.length})</h3>
                  <p className="text-[10px] text-surface-400">Click Recall to Cart to resume</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowHeldModal(false)}
                className="p-1 rounded-lg bg-surface-800 text-surface-400 hover:text-white transition-colors cursor-pointer"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-2.5">
              {parkedCarts.length === 0 ? (
                <div className="py-12 text-center">
                  <div className="w-12 h-12 rounded-2xl bg-surface-800/80 border border-surface-700/60 flex items-center justify-center text-surface-400 mb-2 mx-auto shadow-xs">
                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
                    </svg>
                  </div>
                  <p className="text-surface-300 font-semibold text-sm">No held orders right now</p>
                  <p className="text-surface-500 text-xs mt-1">
                    When a customer needs to pause checkout, click "Hold" in Cart.
                  </p>
                </div>
              ) : (
                parkedCarts.map(cart => (
                  <div
                    key={cart.id}
                    className="p-3 rounded-2xl bg-surface-800/80 border border-surface-800/60 flex flex-col gap-2 hover:border-amber-500/40 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-1.5 flex-wrap justify-end">
                          <span className="text-xs font-bold text-amber-400">{cart.customerName || 'Customer'}</span>
                          <span className="text-[10px] text-surface-500 font-mono">({cart.id})</span>
                        </div>
                        <p className="text-[10px] text-surface-400 mt-0.5">
                          {new Date(cart.parkedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} • {cart.items.length} item(s)
                        </p>
                      </div>
                      <span className="text-sm font-bold text-primary-400">{formatCurrency(cart.total)}</span>
                    </div>

                    <div className="text-[11px] text-surface-300 bg-surface-900/60 p-2 rounded-xl line-clamp-2">
                      {cart.items.map(i => `${i.quantity}× ${i.product_name}`).join(', ')}
                    </div>

                    <div className="flex items-center gap-2 pt-1 border-t border-surface-800/50">
                      <button
                        onClick={() => {
                          removeParkedCart(cart.id);
                          showToast('Held order removed');
                        }}
                        className="py-1.5 px-3 rounded-xl bg-surface-750 hover:bg-danger-600/20 text-surface-400 hover:text-danger-400 border border-surface-800/60 text-xs font-semibold transition-colors cursor-pointer"
                      >
                        Delete
                      </button>
                      <button
                        onClick={() => {
                          recallParkedCart(cart.id);
                          setShowHeldModal(false);
                          setCustomerNameInput(cart.customerName && cart.customerName !== 'Customer' ? cart.customerName : '');
                          setSelectedCustomerId(cart.customerId || null);
                          setView('menu');
                          soundEffects.playBeep();
                          showToast(`Order restored to cart for ${cart.customerName || 'Customer'}`);
                        }}
                        className="flex-1 py-1.5 px-3 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5 shadow-sm"
                      >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                        </svg>
                        <span>Recall to Cart</span>
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
        </div>
      </AnchoredPopover>

      {/* ── Anchored Popover: Custom Item ── */}
      <AnchoredPopover
        isOpen={showCustomModal}
        anchorEl={customModalAnchor}
        onClose={() => setShowCustomModal(false)}
        width={310}
      >
        <div className="flex items-center justify-between mb-2">
          <h3 className="text-sm font-bold text-surface-50 flex items-center gap-1.5">
            <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>Custom / Open Item</span>
          </h3>
          <button type="button" onClick={() => setShowCustomModal(false)} className="p-1 rounded-lg text-surface-400 hover:text-white cursor-pointer">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
        <form onSubmit={handleAddCustomItemSubmit} className="space-y-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-surface-300 mb-1">Item Name *</label>
            <input
              type="text"
              value={customName}
              onChange={e => setCustomName(e.target.value)}
              placeholder="e.g. Special BBQ Pack, Box..."
              className="w-full px-2.5 py-1.5 rounded-lg bg-surface-800 border border-surface-700 text-surface-100 text-xs focus:outline-none focus:border-primary-500"
              autoFocus
              required
            />
          </div>
          <div>
            <label className="block text-[11px] font-semibold text-surface-300 mb-1">Price (₱) *</label>
            <input
              type="number"
              step="0.01"
              min="0"
              value={customPrice}
              onChange={e => setCustomPrice(e.target.value)}
              placeholder="0.00"
              className="w-full px-2.5 py-1.5 rounded-lg bg-surface-800 border border-surface-700 text-surface-100 text-xs font-bold focus:outline-none focus:border-primary-500"
              required
            />
          </div>
          <div className="flex items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setShowCustomModal(false)}
              className="flex-1 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold cursor-pointer shadow-sm"
            >
              Add to Cart
            </button>
          </div>
        </form>
      </AnchoredPopover>

      {/* ── Anchored Popover: Rice & Multi-packaging Variant Selection ── */}
      <AnchoredPopover
        isOpen={Boolean(selectedGroupForModal)}
        onClose={() => setSelectedGroupForModal(null)}
        width={380}
        className="p-0 overflow-hidden"
      >
        {selectedGroupForModal && (
          <div className="flex flex-col">
            {/* Header */}
            <div className="p-3.5 bg-surface-850 border-b border-surface-800/60 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <ProductImage
                  src={selectedGroupForModal.image_path}
                  alt={selectedGroupForModal.baseName}
                  category={selectedGroupForModal.category_name}
                  className="w-9 h-9 rounded-xl"
                />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-surface-50 leading-tight truncate">
                    {selectedGroupForModal.baseName}
                  </h3>
                  <p className="text-[11px] text-surface-400 mt-0.5">Select Size or Packaging:</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedGroupForModal(null)}
                className="p-1 rounded-lg bg-surface-800 text-surface-400 hover:text-white transition-colors cursor-pointer"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Variant List */}
            <div className="p-4 space-y-2.5 max-h-[60dvh] overflow-y-auto">
              {selectedGroupForModal.items.map(prod => {
                const inCartItem = items.find(i => i.product_id === prod.id);
                const price = isWholesaleMode && (prod.reseller_price ?? 0) > 0 ? (prod.reseller_price ?? prod.selling_price) : prod.selling_price;

                const dashIdx = prod.name.lastIndexOf(' - ');
                let variantLabel = dashIdx !== -1 ? prod.name.substring(dashIdx + 3).trim() : prod.name;
                const isWeight = prod.sell_by_weight || prod.unit === 'kg' || variantLabel.toLowerCase().includes('kilo');

                let badgeText = 'Option';
                if (isWeight) {
                  if (prod.business_type === 'rice' || dashIdx === -1) {
                    variantLabel = 'Per Kilo (Retail / Weight)';
                  }
                  badgeText = 'kg';
                } else if (variantLabel.toLowerCase().includes('5kg')) {
                  variantLabel = '5kg Pack (Naka-supot)';
                  badgeText = '5kg';
                } else if (variantLabel.toLowerCase().includes('25kg') || prod.unit === 'sako') {
                  variantLabel = '25kg Sack (One Cavane)';
                  badgeText = 'Sako';
                }

                return (
                  <button
                    key={prod.id}
                    onClick={() => {
                      if (isWeight) {
                        setSelectedGroupForModal(null);
                        setWeightModalProduct(prod);
                        setWeightInput('1.00');
                      } else {
                        // Check negative stock setting
                        const allowNeg = localStorage.getItem('pos_allow_negative_stock') !== 'false';
                        if (!allowNeg && (prod.current_stock ?? 0) <= 0) {
                          soundEffects.playWarningTone();
                          showToast(`Out of stock: "${prod.name}" (0 pcs)!`);
                          return;
                        }
                        addItem(prod);
                        soundEffects.playBeep();
                        showToast(`Added to Cart: ${prod.name}`);
                        setSelectedGroupForModal(null);
                      }
                    }}
                    className={`w-full p-3.5 rounded-2xl border text-left transition-all flex items-center justify-between gap-3 cursor-pointer ${
                      inCartItem
                        ? 'bg-primary-600/15 border-primary-500/60 shadow-sm'
                        : 'bg-surface-800/80 border-surface-800/60 hover:bg-surface-700/70 hover:border-surface-600 active:scale-[0.99]'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <ProductImage
                        src={prod.image_path}
                        alt={prod.name}
                        category={prod.category_name}
                        className="w-10 h-10 rounded-xl"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-surface-100 truncate">{variantLabel}</span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold bg-surface-700 text-surface-300">
                            {badgeText}
                          </span>
                        </div>
                        <p className="text-xs text-surface-400 mt-0.5">
                          Stock: {prod.current_stock !== undefined ? `${prod.current_stock} ${prod.unit || 'pcs'}` : 'May stock'}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-base font-extrabold text-emerald-400">
                        {formatCurrency(price)}{isWeight ? ' / kg' : ''}
                      </p>
                      {inCartItem ? (
                        <span className="inline-block mt-0.5 text-xs font-bold text-primary-400 bg-primary-500/15 px-2 py-0.5 rounded-full">
                          {inCartItem.sell_by_weight ? `${inCartItem.quantity.toFixed(2)} kg` : `${inCartItem.quantity} in cart`}
                        </span>
                      ) : (
                        <span className="text-xs text-surface-400 font-medium">Select →</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </AnchoredPopover>

      {/* ── Anchored Popover: Weight Keypad (Veggies & Per Kilo Rice) ── */}
      <AnchoredPopover
        isOpen={Boolean(weightModalProduct)}
        onClose={() => setWeightModalProduct(null)}
        width={340}
        className="p-0 overflow-hidden"
      >
        {weightModalProduct && (
          <div className="flex flex-col">
            {/* Header */}
            <div className="p-4 bg-surface-850 border-b border-surface-800/60 flex items-center justify-between">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-primary-500/20 text-primary-400 border border-primary-500/30 flex items-center justify-center shrink-0">
                  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3" />
                  </svg>
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-surface-50 truncate">{weightModalProduct.name}</h3>
                  <p className="text-xs text-emerald-400 font-semibold">
                    {formatCurrency(
                      isWholesaleMode && (weightModalProduct.reseller_price ?? 0) > 0
                        ? (weightModalProduct.reseller_price ?? weightModalProduct.selling_price)
                        : weightModalProduct.selling_price
                    )} / kilo
                  </p>
                </div>
              </div>
              <button
                onClick={() => setWeightModalProduct(null)}
                className="p-1.5 rounded-xl bg-surface-800 text-surface-400 hover:text-white transition-colors cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <div className="p-4 space-y-3.5">
              {/* Large Display: Weight & Computed Total */}
              <div className="bg-surface-950 p-3.5 rounded-2xl border border-surface-800/40 text-center">
                <p className="text-xs text-surface-400 font-medium uppercase tracking-wider">Bigat / Timbang</p>
                <div className="text-3xl sm:text-4xl font-extrabold text-surface-50 tracking-tight my-1">
                  {weightInput || '0'} <span className="text-primary-400 text-2xl font-bold">kg</span>
                </div>
                <div className="text-sm font-bold text-emerald-400 pt-1 border-t border-surface-800 flex items-center justify-center gap-1.5">
                  <span className="text-surface-400 text-xs font-normal">Amount:</span>
                  <span>
                    {formatCurrency(
                      (parseFloat(weightInput) || 0) *
                      (isWholesaleMode && (weightModalProduct.reseller_price ?? 0) > 0
                        ? (weightModalProduct.reseller_price ?? weightModalProduct.selling_price)
                        : weightModalProduct.selling_price)
                    )}
                  </span>
                </div>
              </div>

              {/* Quick Presets Buttons (1-tap) */}
              <div>
                <p className="text-[11px] font-semibold text-surface-400 mb-1.5">Quick Presets:</p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                  {[
                    { label: '¼ kg', val: '0.25' },
                    { label: '½ kg', val: '0.50' },
                    { label: '¾ kg', val: '0.75' },
                    { label: '1 kg', val: '1.00' },
                    { label: '1.5 kg', val: '1.50' },
                    { label: '2 kg', val: '2.00' },
                    { label: '3 kg', val: '3.00' },
                    { label: '5 kg', val: '5.00' },
                  ].map(preset => (
                    <button
                      key={preset.val}
                      type="button"
                      onClick={() => setWeightInput(preset.val)}
                      className={`py-1.5 rounded-xl text-xs font-bold transition-all border cursor-pointer ${
                        weightInput === preset.val
                          ? 'bg-primary-600 text-white border-primary-500 shadow-sm'
                          : 'bg-surface-800 text-surface-300 border-surface-800/70 hover:bg-surface-800'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Number Keypad */}
              <div className="grid grid-cols-3 gap-1.5">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'backspace'].map(btn => (
                  <button
                    key={btn}
                    type="button"
                    onClick={() => {
                      if (btn === 'backspace') {
                        setWeightInput(prev => (prev.length > 1 ? prev.slice(0, -1) : ''));
                      } else if (btn === '.') {
                        if (!weightInput.includes('.')) {
                          setWeightInput(prev => (prev ? prev + '.' : '0.'));
                        }
                      } else {
                        setWeightInput(prev => {
                          if (prev === '0') return btn;
                          if (prev.includes('.')) {
                            const [, dec] = prev.split('.');
                            if (dec && dec.length >= 3) return prev;
                          }
                          return prev + btn;
                        });
                      }
                    }}
                    className={`h-11 rounded-xl text-base font-bold transition-all active:scale-95 cursor-pointer flex items-center justify-center ${
                      btn === 'backspace'
                        ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30 hover:bg-rose-500/30'
                        : 'bg-surface-800 text-surface-100 border border-surface-800/60 hover:bg-surface-750'
                    }`}
                  >
                    {btn === 'backspace' ? (
                      <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.414-6.414a2 2 0 011.414-.586H19a2 2 0 012 2v10a2 2 0 01-2 2h-8.172a2 2 0 01-1.414-.586L3 12z" />
                      </svg>
                    ) : (
                      btn
                    )}
                  </button>
                ))}
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setWeightModalProduct(null)}
                  className="flex-1 py-3 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-300 text-xs font-semibold cursor-pointer transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!parseFloat(weightInput) || parseFloat(weightInput) <= 0}
                  onClick={() => {
                    const weightVal = parseFloat(weightInput);
                    if (weightVal && weightVal > 0) {
                      addItemByWeight(weightModalProduct, weightVal);
                      showToast(`Added to Cart: ${weightVal} kg of ${weightModalProduct.name}`);
                      setWeightModalProduct(null);
                    }
                  }}
                  className="flex-1 py-3 rounded-xl bg-primary-600 hover:bg-primary-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold cursor-pointer transition-colors shadow-lg shadow-primary-600/30"
                >
                  Idagdag sa Cart
                </button>
              </div>
            </div>
          </div>
        )}
      </AnchoredPopover>

      {/* ── Anchored Popover: Cashier Switcher ── */}
      <AnchoredPopover
        isOpen={showCashierModal}
        onClose={() => setShowCashierModal(false)}
        width={300}
        className="space-y-3 text-center"
      >
            <div className="w-12 h-12 rounded-2xl bg-sky-500/20 text-sky-300 border border-sky-500/40 flex items-center justify-center mx-auto shadow-md">
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
              </svg>
            </div>
            <div>
              <h3 className="text-base font-black text-surface-100">Select Active Cashier</h3>
              <p className="text-[11px] text-surface-400 mt-0.5">
                This cashier will be attributed on receipts and end-of-day reports.
              </p>
            </div>

            <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
              {cashierList.map((cName: string) => (
                <button
                  key={cName}
                  type="button"
                  onClick={() => {
                    setActiveCashier(cName);
                    localStorage.setItem('pos_active_cashier', cName);
                    setShowCashierModal(false);
                    showToast(`Active Cashier: ${cName}`);
                  }}
                  className={`w-full py-2 px-3 rounded-xl text-xs font-bold transition-all text-left flex items-center justify-between cursor-pointer border ${
                    activeCashier === cName
                      ? 'bg-sky-600 text-white border-sky-500 shadow-sm'
                      : 'bg-surface-800 text-surface-200 border-surface-800/70 hover:bg-surface-800'
                  }`}
                >
                  <span>{cName}</span>
                  {activeCashier === cName && (
                    <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                </button>
              ))}
            </div>

            {/* Custom Cashier Input */}
            <div className="pt-2 border-t border-surface-800/60 space-y-2">
              <input
                type="text"
                placeholder="Or enter new cashier name..."
                value={newCashierInput}
                onChange={e => setNewCashierInput(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-surface-800/80 text-surface-100 text-xs focus:outline-none focus:border-sky-500"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowCashierModal(false)}
                  className="flex-1 py-2 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-300 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={!newCashierInput.trim()}
                  onClick={() => {
                    const name = newCashierInput.trim();
                    if (name) {
                      setActiveCashier(name);
                      localStorage.setItem('pos_active_cashier', name);
                      setShowCashierModal(false);
                      showToast(`Active Cashier: ${name}`);
                    }
                  }}
                  className="flex-1 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white text-xs font-bold cursor-pointer shadow-md"
                >
                  Select
                </button>
              </div>
            </div>
      </AnchoredPopover>
    
      {/* StoreHub Manager Override PIN Anchored Popover */}
      <AnchoredPopover
        isOpen={showManagerPinModal}
        onClose={() => { setShowManagerPinModal(false); setPendingManagerAction(null); }}
        width={310}
        className="space-y-3"
      >
            <div className="flex items-center justify-between pb-2 border-b border-surface-800">
              <h3 className="text-sm font-bold text-surface-100 flex items-center gap-2">
                <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
                </svg>
                <span>{pendingManagerAction?.title || 'Supervisor Authorization'}</span>
              </h3>
              <button
                type="button"
                onClick={() => {
                  setShowManagerPinModal(false);
                  setPendingManagerAction(null);
                }}
                className="text-surface-400 hover:text-surface-200 text-sm cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
            <p className="text-xs text-surface-300">
              {pendingManagerAction?.description || 'Enter Manager or Owner PIN to authorize this supervisor action.'}
            </p>
            {managerPinError && (
              <div className="p-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-semibold flex items-center gap-1.5">
                <svg className="w-4 h-4 text-rose-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <span>{managerPinError}</span>
              </div>
            )}
            <input
              type="password"
              maxLength={6}
              value={managerPinInput}
              autoFocus
              onChange={e => setManagerPinInput(e.target.value)}
              placeholder="Enter 4-digit PIN"
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  const staff = authenticateStaffPin(managerPinInput);
                  if (staff && (staff.role === 'manager' || staff.role === 'owner')) {
                    if (pendingManagerAction) {
                      pendingManagerAction.action();
                    }
                    setManagerOverrideApproved(true);
                    setShowManagerPinModal(false);
                    setPendingManagerAction(null);
                    setToastMsg(`Authorized by ${staff.name} (${staff.role.toUpperCase()})`);
                    setTimeout(() => setToastMsg(null), 3000);
                  } else {
                    setManagerPinError('Invalid Manager or Owner PIN.');
                  }
                }
              }}
              className="w-full py-2.5 px-3 text-center text-xl font-mono font-bold tracking-widest rounded-xl bg-surface-950 border border-surface-700 text-surface-100 focus:outline-none focus:border-amber-400"
            />
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  setShowManagerPinModal(false);
                  setPendingManagerAction(null);
                }}
                className="flex-1 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const staff = authenticateStaffPin(managerPinInput);
                  if (staff && (staff.role === 'manager' || staff.role === 'owner')) {
                    if (pendingManagerAction) {
                      pendingManagerAction.action();
                    }
                    setManagerOverrideApproved(true);
                    setShowManagerPinModal(false);
                    setPendingManagerAction(null);
                    setToastMsg(`Authorized by ${staff.name} (${staff.role.toUpperCase()})`);
                    setTimeout(() => setToastMsg(null), 3000);
                  } else {
                    setManagerPinError('Invalid Manager or Owner PIN.');
                  }
                }}
                className="flex-1 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold cursor-pointer transition-colors"
              >
                Authorize
              </button>
            </div>
      </AnchoredPopover>

      {/* StoreHub Staff Lock & Fast Switch Keypad */}
      <StaffLockModal
        isOpen={isStaffLockModalOpen || isTerminalLocked}
        onClose={() => setIsStaffLockModalOpen(false)}
        canDismiss={!isTerminalLocked}
      />

      {/* StoreHub Register Shift Modal (Shift In / Shift Out) */}
      <ShiftModal
        isOpen={shiftModalConfig.isOpen}
        mode={shiftModalConfig.mode}
        onClose={() => setShiftModalConfig(prev => ({ ...prev, isOpen: false }))}
      />

      {/* StoreHub In-POS Drawer Pay-Out (Petty Cash) */}
      <DrawerPayOutModal
        isOpen={isPayOutModalOpen}
        onClose={() => setIsPayOutModalOpen(false)}
      />

      {/* StoreHub Void / Clear Cart Manager Authorization Anchored Popover */}
      <AnchoredPopover
        isOpen={showVoidPinModal}
        onClose={() => { setShowVoidPinModal(false); setPendingVoidAction(null); }}
        width={300}
        className="space-y-3 text-center select-none"
      >
            <div className="w-10 h-10 mx-auto rounded-full bg-rose-500/20 text-rose-300 flex items-center justify-center">
              <svg className="w-5 h-5 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 7a2 2 0 012 2m4 0a6 6 0 01-7.743 5.743L11 17H9v2H7v2H4a1 1 0 01-1-1v-2.586a1 1 0 01.293-.707l5.964-5.964A6 6 0 1121 9z" />
              </svg>
            </div>
            <h4 className="text-sm font-bold text-surface-100">
              Manager Authorization Required
            </h4>
            <p className="text-xs text-surface-300 leading-tight">
              Cashiers cannot void or clear cart items without Manager approval.
            </p>
            {voidPinError && (
              <p className="text-xs text-rose-400 font-semibold">{voidPinError}</p>
            )}
            <input
              type="password"
              maxLength={6}
              value={voidPinInput}
              autoFocus
              onChange={e => setVoidPinInput(e.target.value)}
              placeholder="Manager PIN"
              onKeyDown={e => {
                if (e.key === 'Enter') {
                  if (verifyManagerPin(voidPinInput)) {
                    if (pendingVoidAction) pendingVoidAction();
                    setShowVoidPinModal(false);
                    setPendingVoidAction(null);
                  } else {
                    setVoidPinError('Invalid Manager PIN');
                  }
                }
              }}
              className="w-full py-2 px-3 text-center text-xl font-mono font-bold tracking-widest rounded-xl bg-surface-950 border border-surface-700 text-surface-100 focus:outline-none focus:border-rose-500"
            />
            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => { setShowVoidPinModal(false); setPendingVoidAction(null); }}
                className="flex-1 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  if (verifyManagerPin(voidPinInput)) {
                    if (pendingVoidAction) pendingVoidAction();
                    setShowVoidPinModal(false);
                    setPendingVoidAction(null);
                  } else {
                    setVoidPinError('Invalid Manager PIN');
                  }
                }}
                className="flex-1 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-colors cursor-pointer"
              >
                Authorize
              </button>
            </div>
      </AnchoredPopover>

      {/* ── Anchored Popover: Quick Add Suki Customer (+ Suki) ── */}
      <AnchoredPopover
        isOpen={showQuickCustomerModal}
        onClose={() => setShowQuickCustomerModal(false)}
        width={320}
        className="space-y-3"
      >
            <div className="flex items-center justify-between pb-2 border-b border-surface-800">
              <h3 className="text-sm font-bold text-surface-100 flex items-center gap-1.5">
                <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
                </svg>
                <span>Register Suki Customer</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowQuickCustomerModal(false)}
                className="text-surface-400 hover:text-surface-200 text-sm cursor-pointer"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!quickCustName.trim()) return;
                try {
                  const saved = await saveCustomer({
                    name: quickCustName.trim(),
                    phone: quickCustPhone.trim() || undefined,
                    credit_limit: parseFloat(quickCustCreditLimit) || 0,
                  });
                  setCustomers(prev => [...prev.filter(c => c.id !== saved.id), saved]);
                  setSelectedCustomerId(saved.id);
                  setCustomerNameInput(saved.name);
                  setShowQuickCustomerModal(false);
                  setToastMsg(`Suki "${saved.name}" registered and assigned!`);
                  setTimeout(() => setToastMsg(null), 3000);
                } catch (err) {
                  showToast('Failed to register customer: ' + err);
                }
              }}
              className="space-y-3 pt-1"
            >
              <div>
                <label className="block text-xs font-semibold text-surface-300 mb-1">
                  Customer Name <span className="text-rose-400">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={quickCustName}
                  onChange={e => setQuickCustName(e.target.value)}
                  placeholder="e.g. Maria Santos"
                  className="w-full px-3 py-2 rounded-xl bg-surface-800 border border-surface-700 text-surface-100 text-xs focus:outline-none focus:border-primary-500 font-medium"
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-surface-300 mb-1">
                  Contact / Mobile Number (Optional)
                </label>
                <input
                  type="text"
                  value={quickCustPhone}
                  onChange={e => setQuickCustPhone(e.target.value)}
                  placeholder="e.g. 09171234567"
                  className="w-full px-3 py-2 rounded-xl bg-surface-800 border border-surface-700 text-surface-100 text-xs focus:outline-none focus:border-primary-500 font-medium"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-surface-300 mb-1">
                  Credit Limit (₱) (Optional)
                </label>
                <input
                  type="number"
                  step="100"
                  value={quickCustCreditLimit}
                  onChange={e => setQuickCustCreditLimit(e.target.value)}
                  placeholder="2000"
                  className="w-full px-3 py-2 rounded-xl bg-surface-800 border border-surface-700 text-surface-100 text-xs focus:outline-none focus:border-primary-500 font-mono"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowQuickCustomerModal(false)}
                  className="flex-1 py-2.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-300 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold shadow-md cursor-pointer"
                >
                  Save & Assign
                </button>
              </div>
            </form>
      </AnchoredPopover>

      {/* ── Anchored Popover: Hold Current Order ── */}
      <AnchoredPopover
        isOpen={showParkModal}
        anchorEl={parkModalAnchor}
        onClose={() => setShowParkModal(false)}
        width={300}
      >
        <h3 className="text-sm font-bold text-surface-50 mb-1 flex items-center gap-1.5">
          <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 9v6m4-6v6m7-3a9 9 0 11-18 0 9 9 0 0118 0z" />
          </svg>
          <span>Hold Current Order</span>
        </h3>
        <p className="text-[11px] text-surface-400 mb-2.5">
          Park this cart while serving another customer.
        </p>
        <form onSubmit={handleHoldOrderSubmit} className="space-y-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-surface-300 mb-1">
              Customer Name or Table # (Optional)
            </label>
            <input
              type="text"
              value={parkCustomerName}
              onChange={e => setParkCustomerName(e.target.value)}
              placeholder="e.g. Table 3, Takeout 1..."
              className="w-full px-2.5 py-1.5 rounded-lg bg-surface-800 border border-surface-700 text-surface-100 text-xs focus:outline-none focus:border-primary-500 font-medium"
              autoFocus
            />
          </div>
          <div className="flex items-center gap-1.5 pt-1">
            <button
              type="button"
              onClick={() => setShowParkModal(false)}
              className="flex-1 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-semibold transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="flex-1 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold transition-colors cursor-pointer shadow-sm"
            >
              Hold Order
            </button>
          </div>
        </form>
      </AnchoredPopover>
    </div>
  );
}
