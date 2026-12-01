import { useState, useEffect, useCallback, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import {
  getAllProducts,
  adjustProductStock,
  setProductStock,
  batchStockIn,
  getStockMovementLogs,
  recordStockMovement,
  type StockMovementRecord,
} from '../../db/productRepository';
import { getAllSuppliers } from '../../db/supplierRepository';
import { formatCurrency } from '../../utils/currency';
import type { Product, Category, BusinessType } from '../../types/product';
import { ProductImage } from '../../components/common/ProductImage';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import type { BusinessDepartment } from '../../types/product';
import type { Supplier } from '../../types/supplier';
import { getAllCategories } from '../../db/productRepository';
import { type RicePackagingFilter, RICE_PACKAGING_OPTIONS, matchRicePackaging } from '../../utils/ricePackaging';
import { calculateEquivalentWeight } from '../../utils/variantInventory';
import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
import { useAuthStore } from '../../features/security/authStore';
import { StockTakeModal } from '../../components/inventory/StockTakeModal';
import { InfoTooltip } from '../../components/common/InfoTooltip';
import { showToast as showGlobalToast } from '../../utils/uiFeedback';
import { AnchoredPopover } from '../../components/common/AnchoredPopover';

export function InventoryPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [departments, setDepartments] = useState<BusinessDepartment[]>(() => getAllBusinessDepartments());

  useEffect(() => {
    const handleDeptUpdated = () => setDepartments(getAllBusinessDepartments());
    window.addEventListener('pos_departments_updated', handleDeptUpdated);
    return () => window.removeEventListener('pos_departments_updated', handleDeptUpdated);
  }, []);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [search, setSearch] = useState('');
  const [supplierFilter, setSupplierFilter] = useState('');
  const [businessFilter, setBusinessFilter] = useState<BusinessType>('barbeque');
  const [categoryFilter, setCategoryFilter] = useState<number | null>(null);
  const [searchParams] = useSearchParams();
  const [ricePackagingFilter, setRicePackagingFilter] = useState<RicePackagingFilter>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'low' | 'out' | 'healthy'>(() => {
    const f = searchParams.get('filter');
    return f === 'low' || f === 'out' || f === 'healthy' ? f : 'all';
  });
  const [categories, setCategories] = useState<Category[]>([]);
  const [toast, setToast] = useState<string | null>(null);
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  // Modals
  const [showBatchStockIn, setShowBatchStockIn] = useState(false);
  const [showWasteModal, setShowWasteModal] = useState(false);
  const [wasteAnchorEl, setWasteAnchorEl] = useState<HTMLElement | null>(null);
  const [showRepackModal, setShowRepackModal] = useState(false);
  const [showStockTakeModal, setShowStockTakeModal] = useState(false);
  const [selectedProductForAction, setSelectedProductForAction] = useState<Product | null>(null);

  const riceTotals = useMemo(() => {
    return calculateEquivalentWeight(products.filter(p => p.business_type === 'rice' || p.category_name?.toLowerCase().includes('bigas')));
  }, [products]);
  const [showHistoryModal, setShowHistoryModal] = useState(false);
  const [historyLogs, setHistoryLogs] = useState<StockMovementRecord[]>([]);

  // ─── Data Loading ──────────────────────────────────────────
  const reload = useCallback(async () => {
    try {
      const all = await getAllProducts();
      setProducts(all.filter(p => p.id !== 999 && p.item_type !== 'service'));
      setHistoryLogs(getStockMovementLogs(50));
    } catch (err) {
      console.error('Failed to reload inventory products:', err);
    }
  }, []);

  useEffect(() => {
    reload();

    let debounceTimer: any = null;
    const debouncedReload = () => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        reload();
      }, 500);
    };

    window.addEventListener('pos_sale_completed', debouncedReload);
    window.addEventListener('pos_sync_completed', debouncedReload);
    window.addEventListener('pos_inventory_updated', debouncedReload);

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel('pos_channel');
      channel.onmessage = (msg) => {
        if (
          msg.data?.type === 'SALE_COMPLETED' ||
          msg.data?.type === 'SYNC_COMPLETED' ||
          msg.data?.type === 'INVENTORY_UPDATED'
        ) {
          debouncedReload();
        }
      };
    } catch (_) {}

    return () => {
      clearTimeout(debounceTimer);
      window.removeEventListener('pos_sale_completed', debouncedReload);
      window.removeEventListener('pos_sync_completed', debouncedReload);
      window.removeEventListener('pos_inventory_updated', debouncedReload);
      if (channel) channel.close();
    };
  }, [reload]);

  useEffect(() => {
    getAllSuppliers()
      .then(s => setSuppliers(s.filter(sup => sup.is_active)))
      .catch(() => {});
    getAllCategories()
      .then((cats: Category[]) => setCategories(cats))
      .catch(() => {});
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3000);
  };

  // ─── Stock Adjustments ─────────────────────────────────────
  const handleQuickDelta = async (p: Product, delta: number) => {
    setUpdatingId(p.id);
    // Use smaller step for by-weight items (±0.1 kg instead of ±1 pcs)
    const isWeight = (p as any).sell_by_weight ?? false;
    const step = isWeight ? (delta > 0 ? 0.1 : -0.1) : delta;
    try {
      const type = delta > 0 ? 'STOCK_IN' : 'ADJUSTMENT';
      const reason = delta > 0 ? 'Quick Stock Addition' : 'Quick Stock Reduction';
      await adjustProductStock(p.id, step, type, reason);
      await reload();
      showToast(`${delta > 0 ? 'Added stock to' : 'Reduced stock for'} ${p.name}`);
    } catch {
      showToast('Failed to update stock');
    } finally {
      setUpdatingId(null);
    }
  };

  const handleDirectStockChange = async (p: Product, rawVal: string) => {
    const isWeight = (p as any).sell_by_weight ?? false;
    const val = Math.max(0, isWeight ? parseFloat(rawVal) || 0 : parseInt(rawVal, 10) || 0);
    if (val === p.current_stock) return;
    try {
      await setProductStock(p.id, val, 'Physical count adjustment');
      await reload();
      showToast(`Stock for ${p.name} updated to ${val}`);
    } catch {
      showToast('Failed to save stock count');
    }
  };

  // ─── Categories derivation: combines categories with products filtered by business ───
  const displayCategories = useMemo(() => {
    const seen = new Map<number, Category>();
    for (const c of categories) {
      seen.set(c.id, c);
    }
    for (const p of products) {
      if (p.category_id && !seen.has(p.category_id)) {
        seen.set(p.category_id, {
          id: p.category_id,
          name: p.category_name || 'Category ' + p.category_id,
          business_type: p.business_type || 'groceries',
          description: null,
          sort_order: seen.size + 1,
          is_active: true,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
    }
    let list = Array.from(seen.values()).filter(c => products.some(p => p.category_id === c.id));
    list = list.filter(c => (c.business_type || 'groceries') === businessFilter);
    return list.sort((a, b) => a.name.localeCompare(b.name));
  }, [categories, products, businessFilter]);

  // Reset category filter if it does not belong to active business
  useEffect(() => {
    if (categoryFilter !== null && displayCategories.length > 0 && !displayCategories.some(c => c.id === categoryFilter)) {
      setCategoryFilter(null);
    }
  }, [displayCategories, categoryFilter]);

  // ─── Filters & Derivations ─────────────────────────────────
  const filteredProducts = useMemo(() => {
    return products.filter(p => {
      const q = search.toLowerCase().trim();
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.supplier_name && p.supplier_name.toLowerCase().includes(q));

      const matchSupplier =
        !supplierFilter ||
        (p.supplier_name &&
          p.supplier_name.toLowerCase().replace(/[^a-z0-9]/g, '') ===
            supplierFilter.toLowerCase().replace(/[^a-z0-9]/g, ''));

      const matchBusiness = (p.business_type || categories.find(c => c.id === p.category_id)?.business_type || 'groceries') === businessFilter;
      const matchCategory = categoryFilter !== null ? p.category_id === categoryFilter : true;
      const matchRice = businessFilter === 'rice' && ricePackagingFilter !== 'all'
        ? matchRicePackaging(p.name, p.unit, (p as any).sell_by_weight, ricePackagingFilter)
        : true;

      const isOut = (p.current_stock ?? 0) === 0;
      const isLow = !isOut && (p.current_stock ?? 0) <= (p.low_stock_threshold || 5);
      const isHealthy = !isOut && !isLow;

      let matchStatus = true;
      if (statusFilter === 'out') matchStatus = isOut;
      if (statusFilter === 'low') matchStatus = isLow;
      if (statusFilter === 'healthy') matchStatus = isHealthy;

      return matchSearch && matchSupplier && matchBusiness && matchCategory && matchRice && matchStatus;
    });
  }, [products, search, supplierFilter, businessFilter, categoryFilter, ricePackagingFilter, categories, statusFilter]);

  // Business-scoped Statistics (strictly per selected department)
  const businessProducts = useMemo(() => {
    return products.filter(p => {
      const bType = p.business_type || categories.find(c => c.id === p.category_id)?.business_type || 'groceries';
      return bType === businessFilter;
    });
  }, [products, categories, businessFilter]);

  const totalUnits = useMemo(
    () => businessProducts.reduce((sum, p) => sum + (Number(p.current_stock) || 0), 0),
    [businessProducts]
  );

  const lowStockProducts = useMemo(
    () => businessProducts.filter(p => (p.current_stock ?? 0) <= (p.low_stock_threshold || 5) && p.is_active),
    [businessProducts]
  );

  const totalInventoryValue = useMemo(
    () => businessProducts.reduce((sum, p) => sum + (Number(p.current_stock) || 0) * (Number(p.cost_price) || 0), 0),
    [businessProducts]
  );

  return (
    <div className="flex-1 min-h-0 flex flex-col space-y-1.5 sm:space-y-2 animate-fade-in w-full">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-4 right-4 z-[100] px-4 py-2.5 rounded-xl bg-surface-900 border border-emerald-500/50 text-emerald-300 text-xs sm:text-sm font-semibold shadow-2xl animate-fade-in flex items-center gap-2">
          <svg className="w-3.5 h-3.5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
          <span>{toast}</span>
        </div>
      )}

      {/* ── ROW 1: Title + Inlined Status Pills + Action Buttons ── */}
      <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5">
        <div className="flex items-center justify-between sm:justify-start gap-2 w-full sm:w-auto">
          <span className="text-sm font-bold text-surface-100 whitespace-nowrap shrink-0 flex items-center gap-1.5">
            <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
            </svg>
            Inventory & Stock
          </span>

          {/* Mobile Primary Stock-In CTA inline with Title */}
          <button
            type="button"
            onClick={() => setShowBatchStockIn(true)}
            className="sm:hidden h-7 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0 flex items-center gap-1"
            title="Record new delivery stocks for catalog items"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>Stock-In</span>
          </button>

          {/* Desktop Status Filter Pills */}
          <div className="hidden sm:flex items-center bg-surface-900 border border-surface-800/60 rounded-lg p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => setStatusFilter('all')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                statusFilter === 'all' ? 'bg-surface-700 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              All
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('low')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                statusFilter === 'low' ? 'bg-amber-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              Low ({lowStockProducts.length})
            </button>
            <button
              type="button"
              onClick={() => setStatusFilter('out')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                statusFilter === 'out' ? 'bg-rose-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              Out ({products.filter(p => (p.current_stock ?? 0) === 0).length})
            </button>
          </div>
        </div>

        {/* Mobile Full-Width Status Filter Pills */}
        <div className="grid grid-cols-3 sm:hidden items-center bg-surface-900 border border-surface-800/60 rounded-lg p-0.5 w-full gap-0.5">
          <button
            type="button"
            onClick={() => setStatusFilter('all')}
            className={`h-6 px-1.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap text-center ${
              statusFilter === 'all' ? 'bg-surface-700 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            All ({products.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('low')}
            className={`h-6 px-1.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap text-center ${
              statusFilter === 'low' ? 'bg-amber-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            Low ({lowStockProducts.length})
          </button>
          <button
            type="button"
            onClick={() => setStatusFilter('out')}
            className={`h-6 px-1.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap text-center ${
              statusFilter === 'out' ? 'bg-rose-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            Out ({products.filter(p => (p.current_stock ?? 0) === 0).length})
          </button>
        </div>

        <div className="grid grid-cols-4 sm:flex sm:items-center gap-1 sm:gap-1.5 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setShowRepackModal(true)}
            className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-surface-800 hover:bg-surface-750 text-surface-200 text-[10px] sm:text-[11px] font-medium border border-surface-700 transition-colors cursor-pointer shadow-xs whitespace-nowrap flex items-center justify-center gap-1"
            title="Break down bulk sacks, boxes, or crates into retail portions"
          >
            <span>Repack</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              setSelectedProductForAction(null);
              setWasteAnchorEl(e.currentTarget);
              setShowWasteModal(true);
            }}
            className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-rose-950/30 hover:bg-rose-900/40 text-rose-300 text-[10px] sm:text-[11px] font-medium border border-rose-800/40 transition-colors cursor-pointer shadow-xs whitespace-nowrap flex items-center justify-center gap-1"
            title="Record damaged, expired, or spoiled inventory"
          >
            <span>Spoilage</span>
          </button>

          <button
            type="button"
            onClick={() => setShowStockTakeModal(true)}
            className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-surface-800 hover:bg-surface-750 text-surface-200 text-[10px] sm:text-[11px] font-medium border border-surface-700 transition-colors cursor-pointer shadow-xs whitespace-nowrap flex items-center justify-center gap-1"
            title="Perform physical count cycle audit and reconcile variances"
          >
            <span className="sm:hidden">Audit</span><span className="hidden sm:inline">Stock Take</span>
          </button>

          <button
            type="button"
            onClick={() => setShowHistoryModal(true)}
            className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-surface-800 hover:bg-surface-750 text-surface-300 text-[10px] sm:text-[11px] font-medium border border-surface-700 transition-colors cursor-pointer shadow-xs whitespace-nowrap flex items-center justify-center gap-1"
            title="View complete audit log of all inventory movements"
          >
            <span>Logs</span>
          </button>

          <button
            type="button"
            onClick={() => setShowBatchStockIn(true)}
            className="hidden sm:flex h-7 px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold shadow-xs transition-all cursor-pointer whitespace-nowrap shrink-0 items-center gap-1"
            title="Record new delivery stocks for catalog items"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>Stock-In</span>
          </button>
        </div>
      </div>

      {/* ── ROW 2: Standard Business Filter Ribbon ── */}
      <BusinessFilterRibbon
        selectedBusiness={businessFilter}
        showAllOption={false}
        onSelectBusiness={(deptId: string) => {
          setBusinessFilter(deptId as any);
          setCategoryFilter(null);
          setRicePackagingFilter('all');
        }}
      />

      {/* ── ROW 3: Responsive Search, Category Dropdown & Metrics (No clipping) ── */}
      <div className="flex-shrink-0 flex items-center gap-1.5 flex-wrap">
        <div className="relative flex-1 min-w-[120px] max-w-xs">
          <svg className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder="Search name or SKU..."
            className="w-full h-7 pl-7 pr-3 text-[11px] rounded-lg bg-surface-900 border border-surface-800/60 text-surface-100 placeholder-surface-500 focus:outline-none focus:border-primary-500"
          />
        </div>

        {/* Category Dropdown (Exact Match with ProductsPage!) */}
        <select
          value={categoryFilter ?? ''}
          onChange={e => setCategoryFilter(e.target.value ? Number(e.target.value) : null)}
          className="h-7 px-2 rounded-lg bg-surface-900 border border-surface-800/60 text-surface-200 text-[11px] font-semibold focus:outline-none focus:border-primary-500 cursor-pointer shrink-0 max-w-[140px] sm:max-w-[180px] truncate"
        >
          <option value="">All Categories ({departments.find(d => d.id === businessFilter)?.label || ''})</option>
          {displayCategories.map(cat => {
            const count = products.filter(p => p.category_id === cat.id).length;
            return (
              <option key={cat.id} value={cat.id}>
                {cat.name} ({count})
              </option>
            );
          })}
        </select>

        <select
          value={supplierFilter}
          onChange={e => setSupplierFilter(e.target.value)}
          className="h-7 px-2 rounded-lg bg-surface-900 border border-surface-800/60 text-surface-200 text-[11px] font-semibold focus:outline-none focus:border-primary-500 cursor-pointer shrink-0 max-w-[120px] sm:max-w-[150px] truncate"
        >
          <option value="">All Suppliers</option>
          {suppliers.map(s => (
            <option key={s.id} value={s.name}>
              {s.name}
            </option>
          ))}
        </select>

        {/* Bigasan (Rice) Packaging Filter Dropdown - Inlined */}
        {businessFilter === 'rice' && (
          <>
            <select
              value={ricePackagingFilter}
              onChange={e => setRicePackagingFilter(e.target.value as RicePackagingFilter)}
              className="h-7 px-2 rounded-lg bg-surface-900 border border-amber-600/60 text-amber-300 text-[11px] font-bold focus:outline-none focus:border-amber-500 cursor-pointer shrink-0 max-w-[125px] sm:max-w-[145px] truncate shadow-xs"
              title="Filter by packaging size"
            >
              {RICE_PACKAGING_OPTIONS.map(opt => (
                <option key={opt.key} value={opt.key}>
                  {opt.label}
                </option>
              ))}
            </select>
            <span className="h-7 px-2.5 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center gap-1.5 text-[10px] font-extrabold text-amber-300 shrink-0" title="Total Equivalent Rice Weight across all packs & sacks">
              <span>{riceTotals.totalKg.toLocaleString()} kg</span>
              <span className="text-amber-400/80 text-[9px] font-medium">({riceTotals.totalCavanes} Sacks)</span>
            </span>
          </>
        )}

        <span className="h-7 px-2 rounded-lg bg-surface-800/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">SKUs</span>
          <span className="text-surface-100">{products.length}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-800/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Units</span>
          <span className="text-sky-300">{totalUnits}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-800/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Alerts</span>
          <span className={lowStockProducts.length > 0 ? 'text-amber-400' : 'text-surface-300'}>{lowStockProducts.length}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-800/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden sm:flex">
          <span className="text-surface-400">Valuation</span>
          <span className="text-emerald-400">{formatCurrency(totalInventoryValue)}</span>
        </span>
      </div>

      {/* Main Table Container */}
      <div className="flex-1 min-h-[240px] sm:min-h-0 bg-surface-800/50 rounded-xl border border-surface-700/50 flex flex-col overflow-hidden shadow-sm">
        {filteredProducts.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center py-16 text-center text-surface-400">
            <div className="w-10 h-10 rounded-full bg-surface-800 text-surface-400 flex items-center justify-center mb-2">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
            </div>
            <p className="text-sm font-semibold text-surface-200">No items found</p>
            <p className="text-xs text-surface-500 mt-0.5">
              No products found. Try adjusting your search or category filter.
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
            <table className="w-full text-left border-collapse lg:min-w-[700px]">
              <thead className="sticky top-0 bg-surface-900 border-b border-surface-700/80 z-10 shadow-xs">
                <tr>
                  <th className="px-2 sm:px-3.5 py-2.5 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap">
                    Product
                  </th>
                  <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap hidden md:table-cell">
                    SKU
                  </th>
                  <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap hidden lg:table-cell">
                    Supplier
                  </th>
                  <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase text-center whitespace-nowrap hidden sm:table-cell">
                    <span className="inline-flex items-center gap-1 justify-center">
                      Target Par
                      <InfoTooltip text="Ideal na dami ng stock na dapat meron sa tindahan para hindi maubusan." />
                    </span>
                  </th>
                  <th className="px-1.5 sm:px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase text-center whitespace-nowrap">
                    Stock
                  </th>
                  <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase text-center whitespace-nowrap hidden lg:table-cell">
                    Status
                  </th>
                  <th className="px-2 sm:px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase text-right whitespace-nowrap">
                    Actions
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-700/40">
                {filteredProducts.map(p => {
                  const stock = p.current_stock ?? 0;
                  const par = p.target_stock ?? 20;
                  const threshold = p.low_stock_threshold || 5;
                  const isOut = stock === 0;
                  const isLow = !isOut && stock <= threshold;
                  const unit = p.unit || 'pcs';

                  return (
                    <tr
                      key={p.id}
                      className={`hover:bg-surface-750/30 transition-colors ${
                        isOut ? 'bg-rose-950/10' : isLow ? 'bg-amber-950/10' : ''
                      }`}
                    >
                      {/* Name & SKU */}
                      <td className="px-2 sm:px-3.5 py-2 sm:py-2.5 text-xs max-w-[115px] sm:max-w-none">
                        <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0">
                          <ProductImage
                            src={p.image_path}
                            alt={p.name}
                            category={p.category_name}
                            className="hidden sm:block w-8 h-8 rounded-lg shrink-0"
                          />
                          <div className="min-w-0">
                            <p className="font-bold text-surface-100 flex items-center gap-1 min-w-0">
                              <span className="truncate">{p.name}</span>
                              <span className="hidden sm:inline text-[10px] font-normal text-surface-400 shrink-0">({unit})</span>
                              {Boolean(p.sell_by_weight) && (
                                <span className="text-[9px] px-1 py-0.5 rounded bg-sky-500/15 text-sky-400 border border-sky-500/30 font-bold shrink-0">kg</span>
                              )}
                            </p>
                            <p className="text-[10px] font-mono text-surface-500 mt-0.5 truncate">
                              <span className="md:hidden">Par {par} • </span>Cost: {formatCurrency(p.cost_price)}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* Dedicated SKU Column */}
                      <td className="px-3 py-2.5 text-xs whitespace-nowrap hidden md:table-cell">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(p.sku);
                            showGlobalToast(`Copied SKU: ${p.sku}`, 'info');
                          }}
                          title="Click to copy SKU"
                          className="px-2 py-0.5 rounded-md bg-surface-900 hover:bg-surface-800 border border-surface-700/70 font-mono text-[11px] font-semibold text-surface-200 cursor-pointer transition-colors"
                        >
                          {p.sku}
                        </button>
                      </td>

                      {/* Supplier Badge */}
                      <td className="px-3 py-2.5 text-xs whitespace-nowrap hidden lg:table-cell">
                        {p.supplier_name ? (
                          <span className="px-2 py-0.5 rounded-lg bg-surface-800 border border-surface-700/70 text-surface-300 font-medium text-[11px]">
                            {p.supplier_name}
                          </span>
                        ) : (
                          <span className="text-surface-600 text-[11px] italic">No Supplier</span>
                        )}
                      </td>

                      {/* Target Par Stock */}
                      <td className="px-3 py-2.5 text-center text-xs whitespace-nowrap hidden sm:table-cell">
                        <span className="px-2 py-0.5 rounded bg-surface-800 text-surface-300 font-bold font-mono tabular-nums">
                          {(p as any).sell_by_weight || unit === 'kg' ? Number(par).toFixed(2) : par} {unit}
                        </span>
                      </td>

                      {/* Live Stock Counter & Quick Stepper */}
                      <td className="px-1 sm:px-3 py-2 sm:py-2.5 text-center whitespace-nowrap">
                        <div className="inline-flex items-center gap-0.5 sm:gap-1 bg-surface-900 p-0.5 rounded-xl border border-surface-700 shadow-inner">
                          <button
                            type="button"
                            onClick={() => handleQuickDelta(p, -1)}
                            disabled={updatingId === p.id || stock <= 0}
                            className="w-6 h-6 rounded-lg bg-surface-800 hover:bg-surface-700 disabled:opacity-30 text-surface-300 font-black text-xs flex items-center justify-center cursor-pointer transition-colors"
                            title="Decrease by 1"
                          >
                            -
                          </button>

                          <input
                            type="number"
                            min="0"
                            step={(p as any).sell_by_weight || unit === 'kg' ? '0.01' : '1'}
                            value={(p as any).sell_by_weight || unit === 'kg' ? Number(stock).toFixed(2) : stock}
                            placeholder={(p as any).sell_by_weight || unit === 'kg' ? '0.00' : '0'}
                            onFocus={e => e.target.select()}
                            onClick={e => (e.target as HTMLInputElement).select()}
                            onChange={e => handleDirectStockChange(p, e.target.value)}
                            className={`w-10 sm:w-20 text-center px-0.5 sm:px-1 rounded-md bg-surface-800/80 text-xs font-black tabular-nums focus:outline-none focus:ring-1 focus:ring-primary-500/50 ${
                              isOut ? 'text-rose-400 font-extrabold' : isLow ? 'text-amber-300' : 'text-emerald-300'
                            }`}
                            title="Enter physical stock count"
                          />

                          <button
                            type="button"
                            onClick={() => handleQuickDelta(p, 1)}
                            disabled={updatingId === p.id}
                            className="w-6 h-6 rounded-lg bg-surface-800 hover:bg-surface-700 disabled:opacity-30 text-surface-300 font-black text-xs flex items-center justify-center cursor-pointer transition-colors"
                            title="Increase by 1"
                          >
                            +
                          </button>
                        </div>
                      </td>

                      {/* Health Status Badge */}
                      <td className="px-3 py-2.5 text-center whitespace-nowrap hidden lg:table-cell">
                        {isOut ? (
                          <span className="px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20 text-[10px] font-medium inline-flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                            Out of stock
                          </span>
                        ) : isLow ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20 text-[10px] font-medium inline-flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
                            Low ({(p as any).sell_by_weight ? stock.toFixed(2) : stock} / {par} {unit})
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-medium inline-flex items-center gap-1.5">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            In stock ({(p as any).sell_by_weight ? stock.toFixed(2) : stock} {unit})
                          </span>
                        )}
                      </td>

                      {/* Row Action Buttons */}
                      <td className="px-1.5 sm:px-3 py-2 sm:py-2.5 text-right whitespace-nowrap text-xs">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={(e) => {
                              setSelectedProductForAction(p);
                              setWasteAnchorEl(e.currentTarget);
                              setShowWasteModal(true);
                            }}
                            className="px-1.5 sm:px-2 py-1 rounded-lg bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 text-[10px] sm:text-[11px] font-medium border border-rose-800/40 cursor-pointer transition-colors"
                            title="Record damaged, expired, or spoiled stock"
                          >
                            <span className="sm:hidden">Spoil</span><span className="hidden sm:inline">Spoilage</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setSelectedProductForAction(p);
                              setShowBatchStockIn(true);
                            }}
                            className="px-1.5 sm:px-2 py-1 rounded-lg bg-emerald-950/40 hover:bg-emerald-900/50 text-emerald-300 text-[10px] sm:text-[11px] font-medium border border-emerald-800/40 cursor-pointer transition-colors"
                            title="Log new delivery stock-in"
                          >
                            <span className="sm:hidden">+In</span><span className="hidden sm:inline">Stock-In</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* ── Batch Stock In Modal ────────────────────────────── */}
      {showBatchStockIn && createPortal(
        <BatchStockInModal
          products={products}
          suppliers={suppliers}
          preselectedProduct={selectedProductForAction}
          onSuccess={async () => {
            await reload();
            setShowBatchStockIn(false);
            setSelectedProductForAction(null);
            showToast('Delivery stock-in saved successfully!');
          }}
          onClose={() => {
            setShowBatchStockIn(false);
            setSelectedProductForAction(null);
          }}
        />,
        document.body
      )}

      {/* ── Spoilage / Wastage Anchored Popover ────────────────── */}
      {showWasteModal && (
        <SpoilageModal
          products={products}
          preselectedProduct={selectedProductForAction}
          anchorEl={wasteAnchorEl}
          onSuccess={async () => {
            await reload();
            setShowWasteModal(false);
            setSelectedProductForAction(null);
            showToast('Spoilage and wastage successfully logged and audited.');
          }}
          onClose={() => {
            setShowWasteModal(false);
            setSelectedProductForAction(null);
          }}
        />
      )}

      {/* ── Movement History Logs Modal ──────────────────────── */}
      {showHistoryModal && createPortal(
        <MovementLogsModal
          logs={historyLogs}
          onClose={() => setShowHistoryModal(false)}
        />,
        document.body
      )}

      {/* ── Bukas ng Sako (Bigasan Repack) Modal ─────────────── */}
      {showRepackModal && createPortal(
        <RepackModal
          products={products}
          onClose={() => setShowRepackModal(false)}
          onSuccess={(msg) => {
            setShowRepackModal(false);
            reload();
            showToast(msg);
          }}
        />,
        document.body
      )}

      {/* ── StoreHub Physical Stock Take Worksheet Modal ──────── */}
      {showStockTakeModal && createPortal(
        <StockTakeModal
          products={businessProducts}
          departmentName={departments.find(d => d.id === businessFilter)?.name || businessFilter}
          onClose={() => setShowStockTakeModal(false)}
          onSuccess={(msg) => {
            setShowStockTakeModal(false);
            reload();
            showToast(msg);
          }}
        />,
        document.body
      )}
    </div>
  );
}

// ============================================================
// Batch Stock In Modal
// ============================================================
function BatchStockInModal({
  products,
  suppliers,
  preselectedProduct,
  onSuccess,
  onClose,
}: {
  products: Product[];
  suppliers: Supplier[];
  preselectedProduct: Product | null;
  onSuccess: () => Promise<void>;
  onClose: () => void;
}) {
  const [selectedSupplier, setSelectedSupplier] = useState(
    preselectedProduct?.supplier_name || suppliers[0]?.name || ''
  );
  const [stockIns, setStockIns] = useState<Record<number, number>>(() => {
    if (preselectedProduct) {
      return { [preselectedProduct.id]: 10 };
    }
    return {};
  });
  const [saving, setSaving] = useState(false);

  // Filter products by selected supplier
  const eligibleProducts = useMemo(() => {
    if (!selectedSupplier) return products;
    const norm = selectedSupplier.toLowerCase().replace(/[^a-z0-9]/g, '');
    return products.filter(
      p => (p.supplier_name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '') === norm
    );
  }, [products, selectedSupplier]);

  const totalAddedUnits = useMemo(() => {
    return Object.values(stockIns).reduce((sum, q) => sum + (Number(q) || 0), 0);
  }, [stockIns]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (totalAddedUnits <= 0) {
      showGlobalToast('Please enter quantity to stock in.', 'warning');
      return;
    }

    setSaving(true);
    try {
      const itemsToStockIn: { productId: number; quantity: number; unitCost?: number }[] = [];
      for (const [pIdStr, qty] of Object.entries(stockIns)) {
        const pId = Number(pIdStr);
        const quantity = Number(qty) || 0;
        if (quantity > 0) {
          const product = products.find(p => p.id === pId);
          itemsToStockIn.push({
            productId: pId,
            quantity,
            unitCost: product?.cost_price,
          });

          recordStockMovement({
            productId: pId,
            productName: product?.name || 'Paninda',
            type: 'STOCK_IN',
            quantityChange: quantity,
            stockBefore: product?.current_stock || 0,
            stockAfter: (product?.current_stock || 0) + quantity,
            reason: `Delivery mula sa ${selectedSupplier || 'Supplier'}`,
          });
        }
      }

      if (itemsToStockIn.length > 0) {
        await batchStockIn(itemsToStockIn);
      }
      await onSuccess();
    } catch (err) {
      console.error('Batch stock-in failed:', err);
      showGlobalToast('Nagka-problema sa pag-save ng stock in.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnchoredPopover
      isOpen={true}
      onClose={onClose}
      width={460}
      className="bg-surface-850 p-4 max-h-[82dvh] flex flex-col"
    >
        <div className="flex items-center justify-between pb-3 border-b border-surface-700/60">
          <div>
            <h3 className="text-base sm:text-lg font-black text-surface-100 flex items-center gap-1.5">
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
              <span>Tanggapin ang Delivery (Stock-In)</span>
            </h3>
            <p className="text-[11px] text-surface-400 mt-0.5">
              Directly adds quantity to current stock on shelf
            </p>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-surface-400 hover:text-white hover:bg-surface-700"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col pt-3">
          {/* Supplier Selector */}
          <div className="mb-3">
            <label className="text-[11px] font-semibold text-surface-300 block mb-1">
              Select Supplier:
            </label>
            <select
              value={selectedSupplier}
              onChange={e => setSelectedSupplier(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 text-xs font-semibold focus:outline-none focus:border-primary-500"
            >
              {suppliers.map(s => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>

          {/* Items List */}
          <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1">
            {eligibleProducts.length === 0 ? (
              <p className="text-xs text-surface-500 text-center py-6">
                No products associated with this supplier.
              </p>
            ) : (
              eligibleProducts.map(p => {
                const qty = stockIns[p.id] ?? '';
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 p-2 rounded-xl bg-surface-900/60 border border-surface-750"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <ProductImage
                        src={p.image_path}
                        alt={p.name}
                        category={p.category_name}
                        className="w-8 h-8 rounded-lg"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-surface-100 truncate">{p.name}</p>
                        <p className="text-[10px] text-surface-400">
                          Current: <strong className="text-emerald-400">{p.current_stock ?? 0}</strong> {p.unit || 'sticks'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 flex-wrap w-full sm:w-auto">
                      <span className="text-xs text-surface-400">+</span>
                      <input
                        type="number"
                        min="0"
                        value={qty}
                        placeholder="0"
                        onFocus={e => e.target.select()}
                        onClick={e => (e.target as HTMLInputElement).select()}
                        onChange={e => {
                          const val = Math.max(0, parseInt(e.target.value, 10) || 0);
                          setStockIns(prev => ({ ...prev, [p.id]: val }));
                        }}
                        className="w-20 px-2 py-1 text-center bg-surface-800 border border-surface-700 rounded-lg text-xs font-black text-emerald-300 focus:outline-none focus:border-emerald-500"
                      />
                      <span className="text-[11px] text-surface-500 w-10">{p.unit || 'sticks'}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer with totals */}
          <div className="pt-3 border-t border-surface-700/60 mt-3 flex items-center justify-between">
            <div>
              <span className="text-[11px] text-surface-400 block">Total To Add:</span>
              <span className="text-base font-black text-emerald-400">{totalAddedUnits} units</span>
            </div>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl bg-surface-750 text-surface-300 hover:text-white text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving || totalAddedUnits <= 0}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold shadow-lg shadow-emerald-600/20"
              >
                {saving ? 'Saving...' : 'Stock In Now'}
              </button>
            </div>
          </div>
        </form>
    </AnchoredPopover>
  );
}

// ============================================================
// StoreHub Enterprise Spoilage & Wastage Modal
// ============================================================
function SpoilageModal({
  products,
  preselectedProduct,
  anchorEl,
  onSuccess,
  onClose,
}: {
  products: Product[];
  preselectedProduct: Product | null;
  anchorEl: HTMLElement | null;
  onSuccess: () => Promise<void>;
  onClose: () => void;
}) {
  const { currentStaff } = useAuthStore();
  const [selectedId, setSelectedId] = useState<number>(
    preselectedProduct?.id || products[0]?.id || 0
  );
  const [wasteQty, setWasteQty] = useState<number>(1);
  const [reasonCode, setReasonCode] = useState<string>('BURNT_OVERCOOKED');
  const [customNote, setCustomNote] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const currentProduct = products.find(p => p.id === selectedId);

  const REASON_LABELS: Record<string, string> = {
    BURNT_OVERCOOKED: 'Burnt / Overcooked on Grill',
    EXPIRED_SPOILED: 'Expired / Spoiled Goods',
    DAMAGED_TRANSIT: 'Damaged in Handling / Dropped',
    PREP_WASTE: 'Kitchen Prep Waste / Trimmings',
    CUSTOMER_DEFECT: 'Customer Return / Defective',
    SAMPLING_PROMO: 'Sampling / Taste Testing',
    STOCK_COUNT_SHORT: 'Physical Count Discrepancy',
    OTHER: 'Other (Specify in note)',
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentProduct || wasteQty <= 0) return;

    setSaving(true);
    try {
      const fullReason = `${REASON_LABELS[reasonCode] || reasonCode}${
        customNote.trim() ? ` (${customNote.trim()})` : ''
      } • Audited by ${currentStaff.name}`;

      await adjustProductStock(currentProduct.id, -wasteQty, 'WASTE', fullReason);
      await onSuccess();
    } catch (err) {
      console.error('Spoilage log error:', err);
      showGlobalToast('Failed to record spoilage.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnchoredPopover
      isOpen={true}
      anchorEl={anchorEl}
      onClose={onClose}
      width={360}
      className="bg-surface-850 space-y-3"
    >
        <div className="flex items-center justify-between pb-2.5 border-b border-surface-750">
          <div>
            <h3 className="text-sm font-black text-rose-300 flex items-center gap-1.5">
              <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
              <span>Record Spoilage / Wastage</span>
            </h3>
            <p className="text-[10px] text-surface-400 mt-0.5">
              Deducts stock immediately for daily shrinkage audit
            </p>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-surface-400 hover:text-white cursor-pointer">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label className="text-[11px] font-bold text-surface-300 uppercase tracking-wider block mb-1">
              Select Item / Product:
            </label>
            <select
              value={selectedId}
              onChange={e => setSelectedId(Number(e.target.value))}
              className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 text-xs font-semibold focus:outline-none focus:border-rose-400"
            >
              {products.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} (Current Stock: {p.current_stock ?? 0} {p.unit || 'pcs'})
                </option>
              ))}
            </select>
            {currentProduct && (
              <div className="flex items-center gap-2.5 p-2 rounded-xl bg-surface-950 border border-surface-800/80 mt-1.5">
                <ProductImage
                  src={currentProduct.image_path}
                  alt={currentProduct.name}
                  category={currentProduct.category_name}
                  className="w-9 h-9 rounded-lg"
                />
                <div className="min-w-0">
                  <p className="font-bold text-surface-100 text-xs truncate">{currentProduct.name}</p>
                  <p className="text-[10px] text-surface-400">Available: <span className="font-mono text-emerald-400 font-bold">{currentProduct.current_stock ?? 0} {currentProduct.unit || 'pcs'}</span></p>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="text-[11px] font-bold text-surface-300 uppercase tracking-wider block mb-1">
              Quantity Damaged / Spoiled ({currentProduct?.unit ?? 'pcs'}):
            </label>
            <input
              type="number"
              min="0.01"
              step={(currentProduct as any)?.sell_by_weight || currentProduct?.unit === 'kg' ? "0.01" : "1"}
              max={currentProduct?.current_stock || 999}
              value={wasteQty}
              onChange={e => setWasteQty(Math.max(0.01, parseFloat(e.target.value) || 0))}
              className="w-full px-3 py-2 text-center rounded-xl bg-surface-900 border border-surface-700 text-rose-300 text-base font-black tabular-nums focus:outline-none focus:border-rose-400"
              required
            />
          </div>

          <div>
            <label className="text-[11px] font-bold text-surface-300 uppercase tracking-wider block mb-1">
              Reason Code:
            </label>
            <select
              value={reasonCode}
              onChange={e => setReasonCode(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 text-xs font-semibold focus:outline-none focus:border-rose-400"
            >
              {Object.entries(REASON_LABELS).map(([code, label]) => (
                <option key={code} value={code}>
                  {label}
                </option>
              ))}
            </select>
            {currentProduct && (
              <div className="flex items-center gap-2.5 p-2 rounded-xl bg-surface-950 border border-surface-800/80 mt-1.5">
                <ProductImage
                  src={currentProduct.image_path}
                  alt={currentProduct.name}
                  category={currentProduct.category_name}
                  className="w-9 h-9 rounded-lg"
                />
                <div className="min-w-0">
                  <p className="font-bold text-surface-100 text-xs truncate">{currentProduct.name}</p>
                  <p className="text-[10px] text-surface-400">Available: <span className="font-mono text-emerald-400 font-bold">{currentProduct.current_stock ?? 0} {currentProduct.unit || 'pcs'}</span></p>
                </div>
              </div>
            )}
          </div>

          <div>
            <label className="text-[11px] font-bold text-surface-300 uppercase tracking-wider block mb-1">
              Specific Note / Observation (Optional):
            </label>
            <input
              type="text"
              value={customNote}
              onChange={e => setCustomNote(e.target.value)}
              placeholder="e.g. Left too long on charcoal grill"
              className="w-full px-3 py-2 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 text-xs focus:outline-none focus:border-rose-400 placeholder-surface-500"
            />
          </div>

          {/* Supervisor Audit Stamp */}
          <div className="p-2.5 rounded-xl bg-surface-900/80 border border-surface-800 text-xs flex items-center justify-between">
            <span className="text-surface-400 text-[11px]">Logged By:</span>
            <span className="font-semibold text-surface-200 text-[11px] flex items-center gap-1">
              {currentStaff.name} ({currentStaff.role.toUpperCase()})
            </span>
          </div>

          <div className="pt-2 flex gap-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl bg-surface-750 hover:bg-surface-700 text-surface-300 text-xs font-bold transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !currentProduct}
              className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-black shadow-md transition-all cursor-pointer"
            >
              {saving ? 'Deducting...' : 'Confirm Spoilage'}
            </button>
          </div>
        </form>
    </AnchoredPopover>
  );
}

// ============================================================
// Movement Logs Modal
// ============================================================
function MovementLogsModal({
  logs,
  onClose,
}: {
  logs: StockMovementRecord[];
  onClose: () => void;
}) {
  return (
    <AnchoredPopover
      isOpen={true}
      onClose={onClose}
      width={460}
      className="bg-surface-850 p-4 max-h-[80dvh] flex flex-col"
    >
        <div className="flex items-center justify-between pb-3 border-b border-surface-700/60">
          <div>
            <h3 className="text-base font-bold text-surface-100 flex items-center gap-1.5">
              <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
              </svg>
              <span>Stock Movement History Logs</span>
            </h3>
            <p className="text-[11px] text-surface-400 mt-0.5">
              Complete audit trail of all deliveries, deductions, and adjustments
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-surface-400 hover:text-white cursor-pointer">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-surface-750 pt-2">
          {logs.length === 0 ? (
            <p className="text-xs text-surface-500 text-center py-8">
              Wala pang naitalang galaw ng stock.
            </p>
          ) : (
            logs.map(log => {
              const isIn = log.quantityChange > 0;
              return (
                <div key={log.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-surface-100 truncate">{log.productName}</p>
                    <p className="text-[10px] text-surface-400">
                      {log.reason || log.type} • {new Date(log.timestamp).toLocaleString()}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <span
                      className={`text-xs font-black px-2 py-0.5 rounded-lg ${
                        isIn ? 'bg-emerald-500/20 text-emerald-300' : 'bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      {isIn ? `+${log.quantityChange}` : log.quantityChange}
                    </span>
                    <p className="text-[10px] text-surface-500 mt-0.5">
                      {log.stockBefore} &rarr; {log.stockAfter}
                    </p>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <div className="pt-3 border-t border-surface-700/60 mt-3 text-right">
          <button
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-surface-750 text-surface-200 text-xs font-semibold hover:bg-surface-700"
          >
            Isara
          </button>
        </div>
    </AnchoredPopover>
  );
}

// ============================================================
// Bigasan / Bulk Repacking Modal ("Bukas ng Sako")
// ============================================================
function RepackModal({
  products,
  onClose,
  onSuccess,
}: {
  products: Product[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}) {
  const [sourceProductId, setSourceProductId] = useState<number | ''>(() => {
    const found = products.find(p => /sako|sack|box|kahon|case|tray|bulto|50kg|25kg/i.test(p.name));
    return found ? found.id : (products[0]?.id || '');
  });

  const [targetProductId, setTargetProductId] = useState<number | ''>(() => {
    const found = products.find(p => /kilo|kg|tingi|retail|piraso|can|lata|pack/i.test(p.name));
    return found ? found.id : (products[1]?.id || '');
  });

  const [bulkQtyToOpen, setBulkQtyToOpen] = useState<number>(1);
  const [yieldPerBulk, setYieldPerBulk] = useState<number>(50);
  const [saving, setSaving] = useState(false);

  const sourceProduct = products.find(p => p.id === Number(sourceProductId));
  const targetProduct = products.find(p => p.id === Number(targetProductId));

  const totalYield = bulkQtyToOpen * yieldPerBulk;
  const sourceStock = sourceProduct?.current_stock ?? 0;
  const targetStock = targetProduct?.current_stock ?? 0;
  const hasEnoughStock = sourceStock >= bulkQtyToOpen;

  const sourceUnit = sourceProduct?.unit || 'bulk/case/sack';
  const targetUnit = targetProduct?.unit || 'pcs/kg';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sourceProduct || !targetProduct) return;
    if (sourceProduct.id === targetProduct.id) {
      showGlobalToast('Source bulk item and retail target item must be different products!', 'warning');
      return;
    }
    if (bulkQtyToOpen <= 0 || yieldPerBulk <= 0) {
      showGlobalToast('Please enter a valid pack count and yield per pack.', 'warning');
      return;
    }

    setSaving(true);
    try {
      // 1. Deduct bulk from wholesale product
      await adjustProductStock(
        sourceProduct.id,
        -bulkQtyToOpen,
        'ADJUSTMENT',
        `Bulk De-bundling: -${bulkQtyToOpen} ${sourceUnit} converted into ${targetProduct.name}`
      );

      // 2. Add yield units to retail product
      await adjustProductStock(
        targetProduct.id,
        totalYield,
        'STOCK_IN',
        `Bulk De-bundling: +${totalYield} ${targetUnit} from ${sourceProduct.name}`
      );

      onSuccess(`Successfully converted ${bulkQtyToOpen} ${sourceUnit}! (+${totalYield} ${targetUnit} added to ${targetProduct.name})`);
    } catch (err) {
      console.error('Failed to repack bulk:', err);
      showGlobalToast('Error processing bulk de-bundling.', 'error');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnchoredPopover
      isOpen={true}
      onClose={onClose}
      width={460}
      className="bg-surface-850 p-4 flex flex-col"
    >
        <div className="flex items-center justify-between pb-3 border-b border-surface-700/60">
          <div>
            <h3 className="text-base font-bold text-surface-100 flex items-center gap-1.5">
              <span>Bulk De-bundling & Repack</span>
            </h3>
            <p className="text-[11px] text-surface-400 mt-0.5">
              Convert wholesale bulk, cases, or sacks into retail packs & units
            </p>
          </div>
          <button onClick={onClose} className="p-1 rounded-lg text-surface-400 hover:text-white cursor-pointer">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 pt-3">
          {/* Source Bulk */}
          <div>
            <label className="block text-xs font-semibold text-surface-300 mb-1">
              Bulk Source Item (Sack / Case / Tray):
            </label>
            <select
              value={sourceProductId}
              onChange={e => setSourceProductId(e.target.value ? Number(e.target.value) : '')}
              className="w-full py-2 px-3 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 text-xs font-semibold focus:border-amber-500 focus:outline-none"
              required
            >
              <option value="">-- Select Bulk / Case / Sack Item --</option>
              {products.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.current_stock} {p.unit || 'unit'})
                </option>
              ))}
            </select>
            {sourceProduct && (
              <div className="flex items-center gap-2.5 p-2 rounded-xl bg-surface-950 border border-surface-800/80 mt-1.5">
                <ProductImage
                  src={sourceProduct.image_path}
                  alt={sourceProduct.name}
                  category={sourceProduct.category_name}
                  className="w-9 h-9 rounded-lg"
                />
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-surface-100 text-xs truncate">{sourceProduct.name}</p>
                  <p className="text-[10px] text-surface-400 flex justify-between">
                    <span>Current stock: <b className="text-amber-400 font-mono">{sourceStock} {sourceUnit}</b></span>
                    {!hasEnoughStock && <span className="text-rose-400 font-semibold">Insufficient bulk stock</span>}
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Target Retail */}
          <div>
            <label className="block text-xs font-semibold text-surface-300 mb-1">
              Retail Target Item (Pack / Pieces / Kilo):
            </label>
            <select
              value={targetProductId}
              onChange={e => setTargetProductId(e.target.value ? Number(e.target.value) : '')}
              className="w-full py-2 px-3 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 text-xs font-semibold focus:border-amber-500 focus:outline-none"
              required
            >
              <option value="">-- Select Retail / Pack Target Item --</option>
              {products.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.current_stock} {p.unit || 'pcs'})
                </option>
              ))}
            </select>
            {targetProduct && (
              <div className="flex items-center gap-2.5 p-2 rounded-xl bg-surface-950 border border-surface-800/80 mt-1.5">
                <ProductImage
                  src={targetProduct.image_path}
                  alt={targetProduct.name}
                  category={targetProduct.category_name}
                  className="w-9 h-9 rounded-lg"
                />
                <div className="min-w-0">
                  <p className="font-bold text-surface-100 text-xs truncate">{targetProduct.name}</p>
                  <p className="text-[10px] text-surface-400">Current retail stock: <b className="text-emerald-400 font-mono">{targetStock} {targetUnit}</b></p>
                </div>
              </div>
            )}
          </div>

          {/* Quantity Controls */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-surface-300 mb-1">
                Quantity of {sourceUnit} to convert:
              </label>
              <input
                type="number"
                min={1}
                value={bulkQtyToOpen || ''}
                onChange={e => setBulkQtyToOpen(Math.max(1, parseInt(e.target.value) || 1))}
                className="w-full py-2 px-3 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 text-xs font-bold focus:border-amber-500 focus:outline-none"
                required
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-surface-300 mb-1">
                Yield ({targetUnit}) per {sourceUnit}:
              </label>
              <input
                type="number"
                min={0.1}
                step="0.01"
                value={yieldPerBulk || ''}
                onChange={e => setYieldPerBulk(Math.max(0.01, parseFloat(e.target.value) || 1))}
                className="w-full py-2 px-3 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 text-xs font-bold focus:border-amber-500 focus:outline-none"
                required
              />
            </div>
          </div>

          {/* Quick preset chips */}
          <div className="flex items-center gap-1.5 pt-1 flex-wrap">
            <span className="text-[10px] text-surface-400 font-medium">Quick sizes:</span>
            {[
              { val: 50, label: '50kg (Sack)' },
              { val: 25, label: '25kg (½ Sack)' },
              { val: 30, label: '30 pcs (Tray)' },
              { val: 24, label: '24 pcs (Case)' },
              { val: 12, label: '12 pcs (Dozen)' },
              { val: 6, label: '6-pack' },
            ].map(preset => (
              <button
                key={preset.val}
                type="button"
                onClick={() => setYieldPerBulk(preset.val)}
                className={`px-2 py-0.5 rounded-lg text-[10px] font-bold transition-colors cursor-pointer ${
                  yieldPerBulk === preset.val
                    ? 'bg-amber-600 text-white'
                    : 'bg-surface-750 text-surface-300 hover:bg-surface-700'
                }`}
              >
                {preset.label}
              </button>
            ))}
          </div>

          {/* Preview Transformation Card */}
          <div className="p-3 rounded-xl bg-surface-900 border border-amber-500/30 text-xs space-y-1.5">
            <p className="font-bold text-amber-300">
              Conversion Summary:
            </p>
            <div className="flex items-center justify-between text-surface-300 text-[11px]">
              <span>Deduct from Bulk:</span>
              <span className="text-rose-400 font-bold font-mono">-{bulkQtyToOpen} {sourceUnit}</span>
            </div>
            <div className="flex items-center justify-between text-surface-300 text-[11px]">
              <span>Add to Retail Stock:</span>
              <span className="text-emerald-400 font-bold font-mono">+{totalYield} {targetUnit}</span>
            </div>
            {targetProduct && (
              <div className="flex items-center justify-between text-surface-200 text-[11px] pt-1 border-t border-surface-800">
                <span>New Retail / Pack Stock:</span>
                <span className="text-emerald-300 font-bold font-mono">
                  {(targetStock + totalYield) % 1 === 0 ? targetStock + totalYield : (targetStock + totalYield).toFixed(2)} {targetUnit}
                </span>
              </div>
            )}
          </div>

          {/* Action buttons */}
          <div className="flex items-center gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              className="flex-1 py-2 rounded-xl bg-surface-750 hover:bg-surface-700 text-surface-300 text-xs font-semibold cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !sourceProduct || !targetProduct || !hasEnoughStock}
              className="flex-1 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold disabled:opacity-40 disabled:cursor-not-allowed shadow-xs cursor-pointer"
            >
              {saving ? 'Converting Stock...' : 'Convert & Update Inventory'}
            </button>
          </div>
        </form>
    </AnchoredPopover>
  );
}
