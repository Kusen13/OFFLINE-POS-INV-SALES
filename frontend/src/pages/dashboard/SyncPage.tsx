import { ProductImage } from '../../components/common/ProductImage';
/**
 * Sync Page - Enhanced Sync Center & Product Sales Breakdown
 * Standardized Marites POS Clean Layout: 2 Slim Toolbars + Edge-to-Edge Pure Table
 */

import { useState, useEffect, useMemo } from 'react';
import { AnchoredPopover } from '../../components/common/AnchoredPopover';
import { useSyncStore } from '../../features/sync/syncStore';
import { useOnlineStatus } from '../../hooks/useOnlineStatus';
import { getAllSales, resetFailedSales, deleteSale, deleteMultipleSales, clearFailedSales } from '../../db/salesRepository';
import { getPendingMutations, deleteMutation, clearFailedMutations, clearAllMutations, type PendingMutation } from '../../db/mutationRepository';
import { getAllProducts, getAllCategories } from '../../db/productRepository';
import type { Product, Category } from '../../types/product';
import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import { formatCurrency } from '../../utils/currency';
import { formatDateTime, getRelativeTime, getLocalDateStr } from '../../utils/date';
import { confirmAction } from '../../utils/uiFeedback';
import type { PendingSale } from '../../types/sale';

interface ProductSummary {
  product_id: number;
  product_name: string;
  unit_price: number;
  total_qty: number;
  total_revenue: number;
  receipt_count: number;
  synced_qty: number;
  pending_qty: number;
  failed_qty: number;
}


export function SyncPage() {
  const isOnline = useOnlineStatus();
  const {
    pendingCount,
    failedCount,
    syncedCount,
    isSyncing: syncing,
    lastSyncTime,
    lastError: lastSyncError,
    performSync,
    refreshCounts,
  } = useSyncStore();

  const [sales, setSales] = useState<PendingSale[]>([]);
  const [mutations, setMutations] = useState<PendingMutation[]>([]);
  const [selectedBusiness, setSelectedBusiness] = useState<string>('all');
  const [rawProducts, setRawProducts] = useState<Product[]>([]);
  const [rawCategories, setRawCategories] = useState<Category[]>([]);
  const [, setDepartments] = useState(() => getAllBusinessDepartments());
  const [loading, setLoading] = useState(true);
  const [actionMsg, setActionMsg] = useState('');

  useEffect(() => {
    const handleDeptChange = () => setDepartments(getAllBusinessDepartments());
    window.addEventListener('pos_departments_updated', handleDeptChange);
    return () => window.removeEventListener('pos_departments_updated', handleDeptChange);
  }, []);

  // Tabs & Filters
  const [activeTab, setActiveTab] = useState<'products' | 'sales' | 'mutations'>('sales');

  const [customDate, setCustomDate] = useState<string>('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PENDING' | 'FAILED' | 'SYNCED'>('ALL');
  const [productSearch, setProductSearch] = useState('');
  const [productSort, setProductSort] = useState<'QTY_DESC' | 'REV_DESC' | 'NAME_ASC'>('QTY_DESC');

  // Receipt Modal State
  const [selectedReceipt, setSelectedReceipt] = useState<PendingSale | null>(null);

  // Multi-select for Sales deletion
  const [selectedSaleUuids, setSelectedSaleUuids] = useState<Set<string>>(new Set());

  // Pagination for Sales
  const [page, setPage] = useState(1);
  const pageSize = 25;

  useEffect(() => {
    loadData();
  }, [pendingCount, failedCount, syncedCount]);

  async function loadData() {
    setLoading(true);
    try {
      const [allSales, allMutations, prods, cats] = await Promise.all([
        getAllSales(),
        getPendingMutations(),
        getAllProducts().catch(() => []),
        getAllCategories().catch(() => []),
      ]);
      setSales(allSales);
      setMutations(allMutations);
      setRawProducts(prods);
      setRawCategories(cats);
    } finally {
      setLoading(false);
    }
  }

  async function handleSync() {
    await performSync();
    await loadData();
  }

  async function handleRetryFailed() {
    const count = await resetFailedSales();
    setActionMsg(`${count} failed sale(s) reset to pending`);
    await refreshCounts();
    await loadData();
    setTimeout(() => setActionMsg(''), 3000);
  }

  async function handleClearFailed() {
    const ok = await confirmAction({
      title: 'Clear Failed Transactions',
      message: 'Are you sure you want to clear all failed transactions?',
      confirmLabel: 'Clear Failed',
      variant: 'danger',
    });
    if (!ok) return;
    const [salesDeleted, mutsDeleted] = await Promise.all([
      clearFailedSales(),
      clearFailedMutations(),
    ]);
    setActionMsg(`${salesDeleted + mutsDeleted} failed transaction(s) deleted`);
    await refreshCounts();
    await loadData();
    setTimeout(() => setActionMsg(''), 3000);
  }

  async function handleDeleteSale(uuid: string, receiptNumber: string, status?: string) {
    const isSynced = status === 'SYNCED';
    const confirmMsg = isSynced
      ? `Delete local record for receipt #${receiptNumber}? This transaction is already synced with the server; deleting only removes it from this device.`
      : `Delete unsynced transaction #${receiptNumber}? Warning: This transaction has not synced to the server yet and will be permanently lost.`;
    const ok = await confirmAction({
      title: isSynced ? 'Delete Local Receipt' : 'Delete Unsynced Receipt',
      message: confirmMsg,
      confirmLabel: 'Delete',
      variant: 'danger',
    });
    if (!ok) return;

    await deleteSale(uuid);
    setSelectedSaleUuids(prev => {
      const next = new Set(prev);
      next.delete(uuid);
      return next;
    });
    if (selectedReceipt?.uuid === uuid) setSelectedReceipt(null);
    setActionMsg(`Deleted transaction #${receiptNumber}`);
    await refreshCounts();
    await loadData();
    setTimeout(() => setActionMsg(''), 3000);
  }

  async function handleDeleteSelectedSales() {
    if (selectedSaleUuids.size === 0) return;
    const count = selectedSaleUuids.size;
    const ok = await confirmAction({
      title: 'Delete Selected Receipts',
      message: `Are you sure you want to delete ${count} selected receipt(s)?`,
      confirmLabel: `Delete (${count})`,
      variant: 'danger',
    });
    if (!ok) return;

    await deleteMultipleSales(Array.from(selectedSaleUuids));
    setSelectedSaleUuids(new Set());
    if (selectedReceipt && selectedSaleUuids.has(selectedReceipt.uuid)) {
      setSelectedReceipt(null);
    }
    setActionMsg(`Successfully deleted ${count} receipt(s)`);
    await refreshCounts();
    await loadData();
    setTimeout(() => setActionMsg(''), 3000);
  }

  async function handleDeleteMutation(id: string) {
    const ok = await confirmAction({
      title: 'Delete Offline Mutation',
      message: 'Delete this pending offline change from the sync queue?',
      confirmLabel: 'Delete',
      variant: 'danger',
    });
    if (!ok) return;
    await deleteMutation(id);
    setActionMsg('Deleted offline mutation');
    await refreshCounts();
    await loadData();
    setTimeout(() => setActionMsg(''), 3000);
  }

  async function handleClearAllMutations() {
    const ok = await confirmAction({
      title: 'Clear All Offline Changes',
      message: `Are you sure you want to clear all ${mutations.length} pending offline mutations?`,
      confirmLabel: 'Clear All',
      variant: 'danger',
    });
    if (!ok) return;
    const count = await clearAllMutations();
    setActionMsg(`Cleared ${count} offline mutation(s)`);
    await refreshCounts();
    await loadData();
    setTimeout(() => setActionMsg(''), 3000);
  }

  function toggleSelectSale(uuid: string) {
    setSelectedSaleUuids(prev => {
      const next = new Set(prev);
      if (next.has(uuid)) next.delete(uuid);
      else next.add(uuid);
      return next;
    });
  }

  function toggleSelectAll(uuids: string[]) {
    const allSelected = uuids.length > 0 && uuids.every(id => selectedSaleUuids.has(id));
    setSelectedSaleUuids(prev => {
      const next = new Set(prev);
      if (allSelected) {
        uuids.forEach(id => next.delete(id));
      } else {
        uuids.forEach(id => next.add(id));
      }
      return next;
    });
  }

  // Category & Product maps for quick lookup
  const categoryMap = useMemo(() => {
    const map = new Map<number, Category>();
    rawCategories.forEach(c => map.set(c.id, c));
    return map;
  }, [rawCategories]);

  const productMap = useMemo(() => {
    const map = new Map<number, Product>();
    rawProducts.forEach(p => map.set(p.id, p));
    return map;
  }, [rawProducts]);

  const getProductBusiness = (productId: number, productName?: string): string => {
    const p = productMap.get(productId);
    if (p?.business_type) return p.business_type;
    if (p?.category_id) {
      const cat = categoryMap.get(p.category_id);
      if (cat?.business_type) return cat.business_type;
    }
    const name = (productName || p?.name || '').toLowerCase();
    if (name.includes('isaw') || name.includes('bbq') || name.includes('barbecue') || name.includes('dugo') || name.includes('hotdog') || name.includes('tenga')) return 'barbeque';
    if (name.includes('bigas') || name.includes('rice') || name.includes('sinandomeng') || name.includes('dinorado') || name.includes('jasmine')) return 'rice';
    if (name.includes('gulay') || name.includes('talong') || name.includes('kamatis') || name.includes('sibuyas') || name.includes('bawang') || name.includes('sitaw')) return 'vegetables';
    return 'groceries';
  };

  // Business badge counts based on sales
  const businessCounts = useMemo(() => {
    const counts: Record<string, number> = { all: sales.length };
    sales.forEach(sale => {
      const bizSet = new Set<string>();
      (sale.items || []).forEach(it => {
        bizSet.add(getProductBusiness(it.product_id, it.product_name));
      });
      bizSet.forEach(b => {
        counts[b] = (counts[b] || 0) + 1;
      });
    });
    return counts;
  }, [sales, productMap, categoryMap]);

  // Business-filtered sales
  const businessFilteredSales = useMemo(() => {
    if (selectedBusiness === 'all') return sales;
    return sales.filter(sale => {
      if (!sale.items || sale.items.length === 0) return true;
      return sale.items.some(it => getProductBusiness(it.product_id, it.product_name) === selectedBusiness);
    });
  }, [sales, selectedBusiness, productMap, categoryMap]);

  // Date-filtered sales (scoped to selected business)
  const dateFilteredSales = useMemo(() => {
    return businessFilteredSales.filter(s => {
      if (!customDate) return true;
      return getLocalDateStr(s.sold_at) === customDate;
    });
  }, [businessFilteredSales, customDate]);

  // Status-filtered sales
  const filteredSales = useMemo(() => {
    if (statusFilter === 'ALL') return dateFilteredSales;
    return dateFilteredSales.filter(s => s.sync_status === statusFilter);
  }, [dateFilteredSales, statusFilter]);

  const totalPages = Math.ceil(filteredSales.length / pageSize) || 1;
  const paginatedSales = useMemo(() => {
    const start = (page - 1) * pageSize;
    return filteredSales.slice(start, start + pageSize);
  }, [filteredSales, page, pageSize]);

  useEffect(() => {
    setPage(1);
  }, [customDate, statusFilter]);

  // Product breakdown calculation
  const productBreakdown = useMemo<ProductSummary[]>(() => {
    const map = new Map<string, ProductSummary>();

    for (const sale of dateFilteredSales) {
      if (!sale.items || !Array.isArray(sale.items)) continue;

      for (const it of sale.items) {
        if (selectedBusiness !== 'all') {
          const itBiz = getProductBusiness(it.product_id, it.product_name);
          if (itBiz !== selectedBusiness) continue;
        }

        const key = `${it.product_id}_${it.product_name.toLowerCase().trim()}`;
        let entry = map.get(key);
        if (!entry) {
          entry = {
            product_id: it.product_id,
            product_name: it.product_name,
            unit_price: Number(it.unit_price) || 0,
            total_qty: 0,
            total_revenue: 0,
            receipt_count: 0,
            synced_qty: 0,
            pending_qty: 0,
            failed_qty: 0,
          };
          map.set(key, entry);
        }

        const q = Number(it.quantity) || 0;
        const rev = Number(it.line_total) || (q * (Number(it.unit_price) || 0));
        entry.total_qty += q;
        entry.total_revenue += rev;
        entry.receipt_count += 1;

        if (sale.sync_status === 'SYNCED') {
          entry.synced_qty += q;
        } else if (sale.sync_status === 'FAILED') {
          entry.failed_qty += q;
        } else {
          entry.pending_qty += q;
        }
      }
    }

    const arr = Array.from(map.values());
    if (productSort === 'REV_DESC') {
      return arr.sort((a, b) => b.total_revenue - a.total_revenue);
    }
    if (productSort === 'NAME_ASC') {
      return arr.sort((a, b) => a.product_name.localeCompare(b.product_name));
    }
    return arr.sort((a, b) => b.total_qty - a.total_qty);
  }, [dateFilteredSales, productSort]);

  const filteredProductBreakdown = useMemo(() => {
    if (!productSearch.trim()) return productBreakdown;
    const q = productSearch.toLowerCase().trim();
    return productBreakdown.filter(p => p.product_name.toLowerCase().includes(q));
  }, [productBreakdown, productSearch]);

  const totalItemsSold = useMemo(() => {
    return productBreakdown.reduce((sum, p) => sum + p.total_qty, 0);
  }, [productBreakdown]);

  const totalProductRevenue = useMemo(() => {
    return productBreakdown.reduce((sum, p) => sum + p.total_revenue, 0);
  }, [productBreakdown]);

  const totalPendingAmount = useMemo(() => {
    return sales.filter(s => s.sync_status === 'PENDING').reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);
  }, [sales]);

  // Scoped mutations by selected business (check payload.business_type or resolve via product_id)
  const filteredMutations = useMemo(() => {
    if (selectedBusiness === 'all') return mutations;
    return mutations.filter(m => {
      const payload = (m.payload || {}) as any;
      const mBiz = payload.business_type || (m as any)?.business_type;
      if (mBiz && mBiz !== 'all') return mBiz === selectedBusiness;
      if (payload.product_id) {
        return getProductBusiness(Number(payload.product_id), payload.product_name) === selectedBusiness;
      }
      return true;
    });
  }, [mutations, selectedBusiness, productMap, categoryMap]);

  return (
    <div className="flex-1 min-h-0 flex flex-col overflow-hidden bg-surface-950/60 rounded-xl border border-surface-800/60 text-surface-100 font-sans">
      {/* ── TOOLBAR 1: Page Title, Status Chips, Primary Sync Actions ── */}
      <header className="h-12 border-b border-surface-800 bg-surface-900/80 px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <svg className="hidden sm:block w-4 h-4 text-primary-400 animate-spin shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
          <h1 className="hidden sm:block text-sm font-bold tracking-tight text-surface-100 whitespace-nowrap">
            Sync Center
          </h1>

          {/* Network Health Indicator */}
          <span
            className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
              isOnline
                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
            }`}
          >
            <span className={`w-1.5 h-1.5 rounded-full ${isOnline ? 'bg-emerald-400 animate-pulse' : 'bg-rose-400'}`} />
            {isOnline ? 'Online' : 'Offline'}
          </span>

          {/* Pending Count Chip */}
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30 shrink-0">
            {pendingCount} Pending {totalPendingAmount > 0 && `(${formatCurrency(totalPendingAmount)})`}
          </span>

          {failedCount > 0 && (
            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30 shrink-0">
              {failedCount} Failed
            </span>
          )}

          <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-surface-800 text-surface-400 shrink-0">
            {syncedCount} Synced
          </span>

          {lastSyncTime && (
            <span className="hidden lg:inline text-surface-500 text-[10px]">
              (Sync: {getRelativeTime(lastSyncTime)})
            </span>
          )}
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 shrink-0">
          {failedCount > 0 && (
            <>
              <button
                type="button"
                onClick={handleRetryFailed}
                className="h-8 px-2.5 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/40 text-xs font-semibold hover:bg-amber-500/30 transition-colors cursor-pointer"
              >
                Retry ({failedCount})
              </button>
              <button
                type="button"
                onClick={handleClearFailed}
                className="h-8 px-2.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/40 text-xs font-semibold hover:bg-rose-500/30 transition-colors cursor-pointer"
              >
                Clear Failed
              </button>
            </>
          )}

          <button
            type="button"
            onClick={handleSync}
            disabled={!isOnline || syncing || pendingCount === 0}
            title={!isOnline ? 'Offline — waiting for internet connection' : 'Sync pending transactions to server'}
            className="h-8 px-3 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold transition-all shadow-xs flex items-center gap-1.5 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          >
            {syncing ? (
              <>
                <span className="w-3.5 h-3.5 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                <span>Syncing...</span>
              </>
            ) : (
              <>
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                <span>Sync Now ({pendingCount})</span>
              </>
            )}
          </button>

          <a
            href="/connect.html"
            target="_blank"
            rel="noopener noreferrer"
            className="h-8 px-2.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-sky-400 border border-surface-800/80 text-xs font-medium flex items-center gap-1 transition-colors"
            title="Connect Mobile Device & QR Code"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 18h.01M8 21h8a2 2 0 002-2V5a2 2 0 00-2-2H8a2 2 0 00-2 2v14a2 2 0 002 2z" /></svg>
            <span className="hidden sm:inline">Connect</span>
          </a>
        </div>
      </header>

      {/* ── ALERTS / MESSAGES (Slim banner) ── */}
      {lastSyncError && (
        <div className="px-4 py-1.5 bg-rose-950/70 border-b border-rose-800/80 text-rose-300 text-xs flex items-center justify-between shrink-0">
          <span className="truncate">{lastSyncError}</span>
          <button
            type="button"
            onClick={() => useSyncStore.setState({ lastError: null })}
            className="text-rose-400 hover:text-rose-100 text-[11px] font-bold underline ml-2 shrink-0 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {actionMsg && (
        <div className="px-4 py-1.5 bg-primary-950/70 border-b border-primary-800/80 text-primary-300 text-xs text-center font-medium shrink-0 animate-fade-in">
          {actionMsg}
        </div>
      )}

      {/* Business Department Filter Ribbon */}
      <div className="px-3 sm:px-4 py-1.5 border-b border-surface-800 bg-surface-900/60 shrink-0">
        <BusinessFilterRibbon
          selectedBusiness={selectedBusiness}
          onSelectBusiness={setSelectedBusiness}
          counts={businessCounts}
        />
      </div>

      {/* ── TOOLBAR 2: View Tabs + Contextual Filters & Controls ── */}
      <div className="min-h-11 py-1.5 border-b border-surface-800/80 bg-surface-900/50 px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0 flex-wrap">
        {/* Left: Tab Switcher */}
        <div className="grid grid-cols-3 sm:flex sm:items-center gap-0.5 bg-surface-950/80 p-0.5 rounded-lg border border-surface-800 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => setActiveTab('sales')}
            className={`justify-center h-7 px-1.5 sm:px-3 rounded-md text-[10px] sm:text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap min-w-0 ${
              activeTab === 'sales'
                ? 'bg-primary-600 text-white shadow-xs'
                : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-primary-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
            <span className="sm:hidden">Receipts</span><span className="hidden sm:inline">Receipt Logs</span>
            <span className="text-[9px] sm:text-[10px] opacity-75 font-mono">({filteredSales.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('products')}
            className={`justify-center h-7 px-1.5 sm:px-3 rounded-md text-[10px] sm:text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap min-w-0 ${
              activeTab === 'products'
                ? 'bg-primary-600 text-white shadow-xs'
                : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-primary-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>
            <span className="sm:hidden">Products</span><span className="hidden sm:inline">Product Sales</span>
            <span className="text-[9px] sm:text-[10px] opacity-75 font-mono">({filteredProductBreakdown.length})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('mutations')}
            className={`justify-center h-7 px-1.5 sm:px-3 rounded-md text-[10px] sm:text-xs font-semibold transition-colors flex items-center gap-1 cursor-pointer whitespace-nowrap min-w-0 ${
              activeTab === 'mutations'
                ? 'bg-primary-600 text-white shadow-xs'
                : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
            <span className="sm:hidden">Changes</span><span className="hidden sm:inline">Offline Changes</span>
            <span className="text-[9px] sm:text-[10px] opacity-75 font-mono">({filteredMutations.length})</span>
          </button>
        </div>

        {/* Right: Tab-specific Controls */}
        <div className="flex items-center gap-1.5 w-full sm:w-auto shrink-0">
          {activeTab === 'sales' && (
            <>
              {selectedSaleUuids.size > 0 && (
                <button
                  type="button"
                  onClick={handleDeleteSelectedSales}
                  className="h-7 px-2.5 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/40 text-xs font-semibold hover:bg-rose-500/30 transition-colors flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <svg className="w-3.5 h-3.5 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                  <span>Delete ({selectedSaleUuids.size})</span>
                </button>
              )}

              {/* Status Filter */}
              <select
                value={statusFilter}
                onChange={e => setStatusFilter(e.target.value as any)}
                className="flex-1 sm:flex-initial h-7 rounded-lg bg-surface-800 border border-surface-800/70 px-2 text-xs text-surface-200 focus:outline-none focus:border-primary-500 cursor-pointer"
              >
                <option value="ALL">All Status</option>
                <option value="PENDING">Pending Only</option>
                <option value="SYNCED">Synced Only</option>
                <option value="FAILED">Failed Only</option>
              </select>

              {/* Date Picker Filter */}
              <div className="flex-1 sm:flex-initial flex items-center justify-between gap-1.5 bg-surface-800 border border-surface-800/70 h-7 px-2 rounded-lg text-xs">
                <svg className="w-3.5 h-3.5 text-surface-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                <input
                  type="date"
                  value={customDate}
                  onChange={e => setCustomDate(e.target.value)}
                  className="bg-transparent text-xs text-surface-200 focus:outline-none cursor-pointer w-full sm:w-auto"
                  title="Select date to filter"
                />
                {customDate && (
                  <button
                    type="button"
                    onClick={() => setCustomDate('')}
                    className="text-surface-400 hover:text-rose-400 text-xs ml-1 cursor-pointer transition-colors"
                    title="Clear date filter"
                  >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                  </button>
                )}
              </div>
            </>
          )}

          {activeTab === 'products' && (
            <>
              <div className="hidden md:flex items-center gap-2 text-xs font-mono mr-2">
                <span className="text-surface-400">Qty: <strong className="text-primary-400">{totalItemsSold}</strong></span>
                <span className="text-surface-600">•</span>
                <span className="text-surface-400">Revenue: <strong className="text-emerald-400">{formatCurrency(totalProductRevenue)}</strong></span>
              </div>

              <div className="relative flex-1 min-w-0 sm:flex-initial">
                <input
                  type="text"
                  value={productSearch}
                  onChange={e => setProductSearch(e.target.value)}
                  placeholder="Search product..."
                  className="h-7 w-full sm:w-52 rounded-lg bg-surface-800 border border-surface-800/70 px-2.5 text-xs text-surface-100 placeholder:text-surface-500 focus:outline-none focus:border-primary-500"
                />
              </div>

              <select
                value={productSort}
                onChange={e => setProductSort(e.target.value as any)}
                className="h-7 max-w-[145px] sm:max-w-none rounded-lg bg-surface-800 border border-surface-800/70 px-2 text-xs text-surface-200 focus:outline-none focus:border-primary-500 cursor-pointer truncate"
              >
                <option value="QTY_DESC">Highest Quantity Sold</option>
                <option value="REV_DESC">Highest Sales Revenue (₱)</option>
                <option value="NAME_ASC">Name (A-Z)</option>
              </select>
            </>
          )}

          {activeTab === 'mutations' && filteredMutations.length > 0 && (
            <button
              type="button"
              onClick={handleClearAllMutations}
              className="h-7 px-2.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-xs font-semibold flex items-center gap-1 cursor-pointer transition-colors whitespace-nowrap active:scale-95"
              title="Clear all pending mutations in queue"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
              <span>Clear All ({filteredMutations.length})</span>
            </button>
          )}
        </div>
      </div>

      {/* ── CONTENT AREA: PURE TABLE ── */}
      <div className="flex-1 min-h-0 overflow-auto bg-surface-950">
        {loading ? (
          <div className="h-64 flex flex-col items-center justify-center gap-2 text-surface-500 text-xs">
            <span className="w-5 h-5 border-2 border-primary-500 border-t-transparent rounded-full animate-spin" />
            <span>Loading sync data...</span>
          </div>
        ) : activeTab === 'sales' ? (
          /* ═══════════════════════════════════════════════════════════════════════
             TAB 1: RECEIPT LOGS (Table View)
             ═══════════════════════════════════════════════════════════════════════ */
          filteredSales.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-surface-500 text-xs">
              <div className="w-12 h-12 rounded-2xl bg-surface-800 border border-surface-700/60 flex items-center justify-center text-surface-400 mb-2 mx-auto"><svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg></div>
              <p className="font-semibold text-surface-400">No receipts found for the selected filter</p>
              <p className="text-[11px] text-surface-600">Ring up an order in POS to generate activity logs.</p>
            </div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-surface-900 border-b border-surface-800 text-[11px] font-bold text-surface-400 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-3 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={
                        paginatedSales.length > 0 &&
                        paginatedSales.every(s => selectedSaleUuids.has(s.uuid))
                      }
                      onChange={() => toggleSelectAll(paginatedSales.map(s => s.uuid))}
                      className="rounded border-surface-800/70 text-primary-600 focus:ring-0 cursor-pointer"
                    />
                  </th>
                  <th className="py-2.5 px-3 hidden sm:table-cell">Date & Time</th>
                  <th className="py-2.5 px-2.5 sm:px-3">Receipt #</th>
                  <th className="py-2.5 px-3 hidden md:table-cell">Items Summary</th>
                  <th className="py-2.5 px-2.5 sm:px-3 text-right">Total</th>
                  <th className="py-2.5 px-3 hidden lg:table-cell">Payment</th>
                  <th className="py-2.5 px-3 text-center">Sync Status</th>
                  <th className="py-2.5 px-3 text-right">Aksyon</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800/60 font-medium text-surface-300">
                {paginatedSales.map(sale => {
                  const isChecked = selectedSaleUuids.has(sale.uuid);
                  const isPending = sale.sync_status === 'PENDING';
                  const isFailed = sale.sync_status === 'FAILED';

                  const itemSummary = (sale.items || [])
                    .map(it => `${it.quantity}× ${it.product_name}`)
                    .join(', ');

                  return (
                    <tr
                      key={sale.uuid}
                      className={`hover:bg-surface-900/50 transition-colors ${isChecked ? 'bg-primary-950/20' : ''}`}
                    >
                      <td className="py-2 px-3 text-center">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectSale(sale.uuid)}
                          className="rounded border-surface-800/70 text-primary-600 focus:ring-0 cursor-pointer"
                        />
                      </td>
                      <td className="py-2 px-3 text-surface-400 whitespace-nowrap hidden sm:table-cell">
                        {formatDateTime(sale.sold_at)}
                      </td>
                      <td className="py-2 px-2 sm:px-3 font-mono font-bold text-surface-100 max-w-[115px] sm:max-w-none">
                        <button
                          type="button"
                          onClick={() => setSelectedReceipt(sale)}
                          className="hover:text-primary-400 hover:underline cursor-pointer text-left truncate max-w-full block"
                        >
                          #{sale.receipt_number}
                        </button>
                        <div className="sm:hidden font-sans font-normal text-[10px] text-surface-400 mt-0.5 truncate">
                          {formatDateTime(sale.sold_at)} • {sale.payment_method_name || 'Cash'}
                        </div>
                      </td>
                      <td className="py-2 px-3 text-surface-300 max-w-xs truncate hidden md:table-cell" title={itemSummary}>
                        {itemSummary || '—'}
                      </td>
                      <td className="py-2 px-2.5 sm:px-3 text-right font-bold text-surface-100 whitespace-nowrap">
                        {formatCurrency(sale.total_amount)}
                      </td>
                      <td className="py-2 px-3 text-surface-400 whitespace-nowrap hidden lg:table-cell">
                        {sale.payment_method_name || 'Cash'}
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                            isPending
                              ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30 animate-pulse'
                              : isFailed
                              ? 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                              : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                          }`}
                        >
                          {isPending ? 'PENDING' : isFailed ? 'FAILED' : 'SYNCED'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => setSelectedReceipt(sale)}
                            className="h-7 px-2 rounded bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-surface-100 text-[11px] transition-colors cursor-pointer"
                            title="View Receipt"
                          >
                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteSale(sale.uuid, sale.receipt_number, sale.sync_status)}
                            className="h-7 px-2 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-[11px] transition-colors cursor-pointer"
                            title="Delete Receipt"
                          >
                            <svg className="w-3.5 h-3.5 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" /></svg>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        ) : activeTab === 'products' ? (
          /* ═══════════════════════════════════════════════════════════════════════
             TAB 2: PRODUCT SALES BREAKDOWN (Table View)
             ═══════════════════════════════════════════════════════════════════════ */
          filteredProductBreakdown.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-surface-500 text-xs">
              <div className="w-12 h-12 rounded-2xl bg-surface-800 border border-surface-700/60 flex items-center justify-center text-surface-400 mb-2 mx-auto"><svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg></div>
              <p className="font-semibold text-surface-400">No product sales recorded for the selected date</p>
            </div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-surface-900 border-b border-surface-800 text-[11px] font-bold text-surface-400 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-2.5 sm:px-3">Product</th>
                  <th className="py-2.5 px-3 text-right hidden md:table-cell">Presyo (PHP)</th>
                  <th className="py-2.5 px-2 sm:px-3 text-right">Qty</th>
                  <th className="py-2.5 px-2.5 sm:px-3 text-right">Revenue</th>
                  <th className="py-2.5 px-3 text-center hidden sm:table-cell">Orders</th>
                  <th className="py-2.5 px-2 sm:px-3 text-center">Sync</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800/60 font-medium text-surface-300">
                {filteredProductBreakdown.map(prod => {
                  const matchedProd = rawProducts.find(p => p.id === prod.product_id || p.name.toLowerCase() === prod.product_name.toLowerCase());
                  return (
                    <tr key={prod.product_id} className="hover:bg-surface-900/50 transition-colors">
                      <td className="py-2.5 px-2.5 sm:px-3 flex items-center gap-2 min-w-0">
                        <ProductImage
                          src={matchedProd?.image_path}
                          alt={prod.product_name}
                          category={matchedProd?.category_name}
                          className="w-7 h-7 rounded-lg shrink-0"
                        />
                        <div className="min-w-0">
                          <span className="font-bold text-surface-100 truncate block">{prod.product_name}</span>
                          <span className="md:hidden text-[10px] text-surface-400">
                            {formatCurrency(prod.unit_price)} • {prod.receipt_count} orders
                          </span>
                        </div>
                      </td>
                    <td className="py-2.5 px-3 text-right font-mono text-surface-300 hidden md:table-cell">
                      {formatCurrency(prod.unit_price)}
                    </td>
                    <td className="py-2.5 px-2 sm:px-3 text-right font-bold text-primary-400 font-mono text-xs sm:text-sm">
                      {prod.total_qty.toLocaleString()}
                    </td>
                    <td className="py-2.5 px-2.5 sm:px-3 text-right font-bold text-emerald-400 font-mono text-xs sm:text-sm">
                      {formatCurrency(prod.total_revenue)}
                    </td>
                    <td className="py-2.5 px-3 text-center font-mono text-surface-400 hidden sm:table-cell">
                      {prod.receipt_count} orders
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 text-[10px]">
                        <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-400 font-bold">
                          {prod.synced_qty} Synced
                        </span>
                        {prod.pending_qty > 0 && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 font-bold">
                            {prod.pending_qty} Pending
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
              </tbody>
            </table>
          )
        ) : (
          /* ═══════════════════════════════════════════════════════════════════════
             TAB 3: OFFLINE CHANGES (Mutations Table)
             ═══════════════════════════════════════════════════════════════════════ */
          filteredMutations.length === 0 ? (
            <div className="h-64 flex flex-col items-center justify-center text-surface-500 text-xs">
              <div className="w-12 h-12 rounded-2xl bg-surface-800 border border-surface-700/60 flex items-center justify-center text-surface-400 mb-2 mx-auto"><svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg></div>
              <p className="font-semibold text-surface-400">No pending offline master changes</p>
              <p className="text-[11px] text-surface-600">All master products, categories, suppliers, and expenses are up-to-date.</p>
            </div>
          ) : (
            <table className="w-full text-xs text-left border-collapse">
              <thead className="sticky top-0 z-10 bg-surface-900 border-b border-surface-800 text-[11px] font-bold text-surface-400 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-2.5 sm:px-3">Entity</th>
                  <th className="py-2.5 px-2 sm:px-3">Action</th>
                  <th className="py-2.5 px-3 hidden md:table-cell">Details / Payload</th>
                  <th className="py-2.5 px-3 hidden sm:table-cell">Date Created</th>
                  <th className="py-2.5 px-2 sm:px-3 text-center">Status</th>
                  <th className="py-2.5 px-2.5 sm:px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-surface-800/60 font-medium text-surface-300">
                {filteredMutations.map(m => (
                  <tr key={m.id} className="hover:bg-surface-900/50 transition-colors">
                    <td className="py-2.5 px-2.5 sm:px-3 font-bold text-surface-100 uppercase text-[11px]">
                      <div>{m.entity}</div>
                      <div className="sm:hidden font-normal normal-case text-[10px] text-surface-400 mt-0.5">
                        {formatDateTime(m.created_at)}
                      </div>
                    </td>
                    <td className="py-2.5 px-2 sm:px-3">
                      <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-surface-800 text-primary-400 uppercase">
                        {m.action}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono text-[11px] text-surface-400 max-w-sm truncate hidden md:table-cell">
                      {JSON.stringify(m.payload)}
                    </td>
                    <td className="py-2.5 px-3 text-surface-400 whitespace-nowrap hidden sm:table-cell">
                      {formatDateTime(m.created_at)}
                    </td>
                    <td className="py-2.5 px-3 text-center whitespace-nowrap">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold ${
                          m.status === 'PENDING'
                            ? 'bg-amber-500/15 text-amber-400 border border-amber-500/30'
                            : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                        }`}
                      >
                        {m.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => handleDeleteMutation(m.id)}
                        className="h-7 px-2 rounded bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 text-[11px] transition-colors cursor-pointer"
                        title="Delete offline mutation"
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        )}
      </div>

      {/* ── FOOTER PAGINATION BAR (For Receipts tab) ── */}
      {activeTab === 'sales' && filteredSales.length > 0 && (
        <footer className="h-10 border-t border-surface-800 bg-surface-900/80 px-3 sm:px-4 flex items-center justify-between text-xs text-surface-400 shrink-0">
          <div className="flex items-center gap-2">
            <span>
              Showing: <strong className="text-surface-200">{paginatedSales.length}</strong> of{' '}
              <strong className="text-surface-200">{filteredSales.length}</strong> receipts
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage(p => Math.max(1, p - 1))}
              className="h-7 px-2 rounded bg-surface-800 hover:bg-surface-700 text-surface-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" /></svg>
            </button>
            <span className="font-mono text-xs px-2 text-surface-300">
              {page} / {totalPages}
            </span>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage(p => Math.min(totalPages, p + 1))}
              className="h-7 px-2 rounded bg-surface-800 hover:bg-surface-700 text-surface-300 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" /></svg>
            </button>
          </div>
        </footer>
      )}

      {/* ── RECEIPT ANCHORED POPOVER ── */}
      <AnchoredPopover
        isOpen={Boolean(selectedReceipt)}
        onClose={() => setSelectedReceipt(null)}
        width={370}
        className="p-0 overflow-hidden"
      >
        {selectedReceipt && (
          <div className="flex flex-col max-h-[75vh]">
            {/* Header */}
            <div className="p-3.5 bg-surface-800/80 border-b border-surface-800/70 flex items-center justify-between">
              <div>
                <h3 className="font-bold text-sm text-surface-100">
                  Receipt #{selectedReceipt.receipt_number}
                </h3>
                <p className="text-[11px] text-surface-400">
                  {formatDateTime(selectedReceipt.sold_at)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                className="w-7 h-7 rounded-lg bg-surface-700 hover:bg-surface-600 text-surface-300 hover:text-surface-100 flex items-center justify-center text-sm font-bold cursor-pointer"
              >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            {/* Items */}
            <div className="p-4 overflow-y-auto space-y-3 flex-1 text-xs">
              <div className="divide-y divide-surface-800">
                {(selectedReceipt.items || []).map((it, idx) => (
                  <div key={idx} className="py-1.5 flex justify-between items-center">
                    <div>
                      <p className="font-semibold text-surface-100">
                        {it.quantity}× {it.product_name}
                      </p>
                      <p className="text-[10px] text-surface-400">
                        @{formatCurrency(it.unit_price)}
                      </p>
                    </div>
                    <span className="font-mono font-bold text-surface-200">
                      {formatCurrency(it.line_total || it.quantity * it.unit_price)}
                    </span>
                  </div>
                ))}
              </div>

              {/* Totals */}
              <div className="pt-2 border-t border-surface-800/70 space-y-1">
                <div className="flex justify-between text-surface-400">
                  <span>Subtotal:</span>
                  <span>{formatCurrency(selectedReceipt.subtotal)}</span>
                </div>
                {selectedReceipt.discount_amount > 0 && (
                  <div className="flex justify-between text-rose-400">
                    <span>Discount:</span>
                    <span>-{formatCurrency(selectedReceipt.discount_amount)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-bold text-emerald-400 pt-1 border-t border-surface-800">
                  <span>Total Amount:</span>
                  <span>{formatCurrency(selectedReceipt.total_amount)}</span>
                </div>
              </div>

              {/* Payment Details */}
              <div className="pt-2 border-t border-surface-800 text-[11px] text-surface-400 space-y-0.5">
                <div className="flex justify-between">
                  <span>Payment Method:</span>
                  <span className="font-semibold text-surface-200">{selectedReceipt.payment_method_name || 'Cash'}</span>
                </div>
                {selectedReceipt.cash_tendered !== null && selectedReceipt.cash_tendered !== undefined && (
                  <div className="flex justify-between">
                    <span>Cash Tendered:</span>
                    <span className="font-mono">{formatCurrency(selectedReceipt.cash_tendered)}</span>
                  </div>
                )}
                {selectedReceipt.change_amount !== null && selectedReceipt.change_amount !== undefined && (
                  <div className="flex justify-between">
                    <span>Change Due:</span>
                    <span className="font-mono text-emerald-400">{formatCurrency(selectedReceipt.change_amount)}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Modal Actions */}
            <div className="p-3 bg-surface-950 border-t border-surface-800 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => handleDeleteSale(selectedReceipt.uuid, selectedReceipt.receipt_number, selectedReceipt.sync_status)}
                className="h-8 px-3 rounded-lg bg-rose-500/20 text-rose-300 border border-rose-500/40 text-xs font-semibold hover:bg-rose-500/30 transition-colors cursor-pointer"
              >
                Delete Receipt
              </button>
              <button
                type="button"
                onClick={() => setSelectedReceipt(null)}
                className="h-8 px-4 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-200 text-xs font-semibold cursor-pointer ml-auto"
              >
                Isara
              </button>
            </div>
          </div>
        )}
      </AnchoredPopover>
    </div>
  );
}
