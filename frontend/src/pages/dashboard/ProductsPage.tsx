/**
 * Products Page - Full product management with CRUD, search, filters, and pagination
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { fetchProducts, fetchCategories, createProduct, updateProduct, deleteProduct } from '../../api/endpoints';
import { getAllProducts, saveLocalProduct, deleteLocalProduct, getAllCategories, upsertProducts } from '../../db/productRepository';
import { addPendingMutation, removeMutationByTempId } from '../../db/mutationRepository';
import { useSyncStore } from '../../features/sync/syncStore';
import { useAuthStore } from '../../features/security/authStore';
import { formatCurrency } from '../../utils/currency';
import { getTodayStr, SYSTEM_START_DATE } from '../../utils/date';
import { exportToCSV, formatProductsForCSV } from '../../utils/csv';
import { CategoryIcon } from '../../components/common/CategoryIcon';
import { ProductImage } from '../../components/common/ProductImage';
import type { Product, Category, ProductFormData, ItemType, BusinessType, BusinessDepartment } from '../../types/product';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import { BusinessDepartmentModal } from '../../components/categories/BusinessDepartmentModal';
import { showToast } from '../../utils/uiFeedback';
import { AnchoredPopover } from '../../components/common/AnchoredPopover';
import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
import { getAllSuppliers } from '../../db/supplierRepository';
import type { Supplier } from '../../types/supplier';
import { getAllOrderItems, createOrderItem, updateOrderItem } from '../../db/orderItemRepository';
import { type RicePackagingFilter, RICE_PACKAGING_OPTIONS, matchRicePackaging } from '../../utils/ricePackaging';
import { ProductExcelImportModal } from '../../components/products/ProductExcelImportModal';
import { BarcodeLabelModal } from '../../components/products/BarcodeLabelModal';
import { ProductCameraCaptureModal } from '../../components/products/ProductCameraCaptureModal';
import { compressImageFile, compressImageUrl, isValidImageUrl } from '../../utils/imageCompressor';

interface ProductFilters {
  page: number;
  per_page: number;
  search: string;
  category_id: number | undefined;
  item_type: ItemType | undefined;
}

export function ProductsPage() {
  const [products, setProducts] = useState<(Product & { is_pending?: boolean })[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [pagination, setPagination] = useState({ total: 0, page: 1, per_page: 15, total_pages: 0 });
  const [filters, setFilters] = useState<ProductFilters>({ page: 1, per_page: 15, search: '', category_id: undefined, item_type: undefined });

  // Auth & Cost Privacy
  const { isOwner, hideCostFromCashier } = useAuthStore();
  const canViewCost = isOwner || !hideCostFromCashier;

  // Dynamic Business Departments
  const [departments, setDepartments] = useState<BusinessDepartment[]>(() => getAllBusinessDepartments());
  const [selectedDept, setSelectedDept] = useState<BusinessType>('barbeque');
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [deptToEdit, setDeptToEdit] = useState<BusinessDepartment | null>(null);

  useEffect(() => {
    const handleDeptUpdated = () => {
      setDepartments(getAllBusinessDepartments());
    };
    window.addEventListener('pos_departments_updated', handleDeptUpdated);
    return () => window.removeEventListener('pos_departments_updated', handleDeptUpdated);
  }, []);

  const getDeptOfCategory = useCallback((cat: Category): BusinessType => {
    if (cat.business_type) return cat.business_type;
    const n = cat.name.toLowerCase();
    if (n.includes('bbq') || n.includes('ihaw') || n.includes('barbeque')) return 'barbeque';
    if (n.includes('rice') || n.includes('bigas')) return 'rice';
    if (n.includes('gulay') || n.includes('vegetable')) return 'vegetables';
    return 'groceries';
  }, []);

  const [ricePackagingFilter, setRicePackagingFilter] = useState<RicePackagingFilter>('all');

  const deptCategories = useMemo(() => {
    // Only include categories that actually have products in this department
    const productCatIds = new Set(products.map(p => p.category_id));
    return categories.filter(c => getDeptOfCategory(c) === selectedDept && (productCatIds.has(c.id) || (c.product_count ?? 0) > 0));
  }, [categories, products, selectedDept, getDeptOfCategory]);

  const displayedProducts = useMemo(() => {
    if (selectedDept === 'rice' && ricePackagingFilter !== 'all') {
      return products.filter(p => matchRicePackaging(p.name, p.unit, (p as any).sell_by_weight, ricePackagingFilter));
    }
    return products;
  }, [products, selectedDept, ricePackagingFilter]);

  const activeDeptInfo = departments.find(d => d.id === selectedDept) || departments[0];
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [showBarcodeModal, setShowBarcodeModal] = useState(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<Product | null>(null);
  const [searchInput, setSearchInput] = useState('');

  // Layout & View Switcher States - default to cards on mobile for easy touch usage
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 'cards' : 'table'
  );

  const loadProducts = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchProducts({
        page: filters.page,
        per_page: filters.per_page,
        search: filters.search || undefined,
        category_id: filters.category_id,
        item_type: filters.item_type,
        business_type: selectedDept,
      });
      await upsertProducts(res.data);
      const localAll = await getAllProducts();
      const pendingItems = localAll.filter(p => {
        if (!(p.id < 0 || (p as any).is_pending)) return false;
        const bType = p.business_type || (p.category_id ? categories.find(c => c.id === p.category_id)?.business_type : undefined);
        return (bType || 'barbeque') === selectedDept;
      });
      setProducts([...pendingItems, ...res.data]);
      setPagination(res.pagination);
    } catch {
      // Fallback to local IndexedDB
      try {
        const localAll = await getAllProducts();
        let filtered = localAll.filter(p => {
          const bType = p.business_type || (p.category_id ? categories.find(c => c.id === p.category_id)?.business_type : undefined);
          return (bType || 'barbeque') === selectedDept;
        });
        if (filters.search) {
          const q = filters.search.toLowerCase();
          filtered = filtered.filter(p => p.name.toLowerCase().includes(q) || p.sku.toLowerCase().includes(q));
        }
        if (filters.category_id) {
          filtered = filtered.filter(p => p.category_id === filters.category_id);
        }
        if (filters.item_type) {
          filtered = filtered.filter(p => p.item_type === filters.item_type);
        }
        setProducts(filtered);
        setPagination({
          page: 1,
          per_page: filtered.length || 15,
          total: filtered.length,
          total_pages: 1,
        });
      } catch (localErr) {
        setError(localErr instanceof Error ? localErr.message : 'Failed to load products');
      }
    } finally {
      setLoading(false);
    }
  }, [filters, selectedDept, categories]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    fetchCategories(true)
      .then(res => setCategories(res.data))
      .catch(async () => {
        const localCats = await getAllCategories();
        setCategories(localCats);
      });
  }, []);

  // Live stock refresh from POS sales and Daily Closing adjustments
  useEffect(() => {
    const handleStockChange = () => {
      loadProducts();
    };
    window.addEventListener('pos_sale_completed', handleStockChange);
    window.addEventListener('pos_sync_completed', handleStockChange);
    window.addEventListener('pos_inventory_updated', handleStockChange);

    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel('pos_channel');
      channel.onmessage = (msg) => {
        if (
          msg.data?.type === 'SALE_COMPLETED' ||
          msg.data?.type === 'SYNC_COMPLETED' ||
          msg.data?.type === 'INVENTORY_UPDATED'
        ) {
          loadProducts();
        }
      };
    } catch (_) {}

    return () => {
      window.removeEventListener('pos_sale_completed', handleStockChange);
      window.removeEventListener('pos_sync_completed', handleStockChange);
      window.removeEventListener('pos_inventory_updated', handleStockChange);
      if (channel) channel.close();
    };
  }, [loadProducts]);

  // Debounced search
  useEffect(() => {
    const timer = setTimeout(() => {
      setFilters(f => ({ ...f, page: 1, search: searchInput }));
    }, 400);
    return () => clearTimeout(timer);
  }, [searchInput]);

  async function handleSaveProduct(data: ProductFormData, keepOpen = false) {
    try {
      const fullData = {
        ...data,
        item_type: data.item_type || 'product',
        business_type: data.business_type || selectedDept,
        target_stock: data.target_stock ?? 20,
        unit: data.unit || 'sticks',
        // Supplies are not for sale — force selling_price to 0
        selling_price: data.item_type === 'supply' ? 0 : data.selling_price,
      };

      if (editingProduct) {
        if (editingProduct.id > 0) {
          try {
            await updateProduct(editingProduct.id, fullData);
            await saveLocalProduct({
              ...editingProduct,
              ...fullData,
              category_name: categories.find(c => c.id === data.category_id)?.name ?? editingProduct.category_name,
            });
          } catch {
            await saveLocalProduct({
              ...editingProduct,
              ...fullData,
              category_name: categories.find(c => c.id === data.category_id)?.name ?? editingProduct.category_name,
              is_pending: true,
            });
            await addPendingMutation({
              entity: 'product',
              action: 'update',
              payload: fullData,
              entityId: editingProduct.id,
            });
            setNoticeMsg('Updated offline! It will sync automatically when connected to the laptop.');
          }
        } else {
          // Editing pending offline product
          await saveLocalProduct({
            ...editingProduct,
            ...fullData,
            category_name: categories.find(c => c.id === data.category_id)?.name ?? editingProduct.category_name,
            is_pending: true,
          });
          setNoticeMsg('Updated offline! It will sync automatically when connected to the laptop.');
        }
      } else {
        // Create new product
        try {
          const res = await createProduct(fullData);
          if (res.data) {
            await saveLocalProduct({
              ...res.data,
              target_stock: fullData.target_stock,
              unit: fullData.unit,
            });
          }
        } catch {
          const tempId = -Date.now();
          const newProd: Product & { is_pending?: boolean } = {
            id: tempId,
            category_id: data.category_id,
            category_name: categories.find(c => c.id === data.category_id)?.name ?? 'General',
            name: data.name,
            sku: data.sku,
            description: data.description ?? null,
            item_type: fullData.item_type ?? 'product',
            cost_price: data.cost_price,
            selling_price: fullData.item_type === 'supply' ? 0 : data.selling_price,
            current_stock: data.current_stock ?? 0,
            initial_stock: data.initial_stock ?? data.current_stock ?? 0,
            initial_stock_date: data.initial_stock_date ?? SYSTEM_START_DATE,
            low_stock_threshold: data.low_stock_threshold ?? 5,
            target_stock: fullData.target_stock,
            unit: fullData.unit,
            supplier_id: data.supplier_id,
            supplier_name: data.supplier_name,
            image_path: data.image_path ?? null,
            is_active: data.is_active ?? true,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            is_pending: true,
          };
          await saveLocalProduct(newProd);
          await addPendingMutation({
            entity: 'product',
            action: 'create',
            payload: fullData,
            tempId,
          });
          setNoticeMsg('Saved offline! It will sync automatically when connected to the laptop.');
        }
      }

      // Synchronize with OrderItems so Re-order immediately picks it up
      try {
        const allOI = await getAllOrderItems();
        const existingOI = allOI.find(oi => oi.name.toLowerCase().trim() === data.name.toLowerCase().trim());
        if (existingOI) {
          await updateOrderItem(existingOI.id, {
            supplier_id: data.supplier_id || existingOI.supplier_id,
            supplier_name: data.supplier_name || existingOI.supplier_name,
            cost_price: data.cost_price,
            target_qty: fullData.target_stock,
            min_stock: data.low_stock_threshold ?? 5,
            unit: fullData.unit,
            is_active: data.is_active ?? true,
          });
        } else if (data.supplier_name) {
          await createOrderItem({
            name: data.name,
            supplier_id: data.supplier_id || '',
            supplier_name: data.supplier_name,
            cost_price: data.cost_price,
            target_qty: fullData.target_stock,
            min_stock: data.low_stock_threshold ?? 5,
            unit: fullData.unit,
            notes: '',
            is_active: data.is_active ?? true,
          });
        }
      } catch (syncErr) {
        console.warn('OrderItem sync warning:', syncErr);
      }

      useSyncStore.getState().refreshCounts();
    } catch (err) {
      console.error('Save product error:', err);
    } finally {
      if (!keepOpen) {
        setShowForm(false);
        setEditingProduct(null);
      }
      loadProducts();
    }
  }

  async function handleDelete() {
    if (!deleteConfirm) return;
    try {
      if (deleteConfirm.id > 0) {
        try {
          await deleteProduct(deleteConfirm.id);
          await deleteLocalProduct(deleteConfirm.id);
        } catch {
          await deleteLocalProduct(deleteConfirm.id);
          await addPendingMutation({
            entity: 'product',
            action: 'delete',
            payload: {},
            entityId: deleteConfirm.id,
          });
          setNoticeMsg('Deleted offline! It will sync automatically when connected to the laptop.');
        }
      } else {
        await deleteLocalProduct(deleteConfirm.id);
        await removeMutationByTempId(deleteConfirm.id);
      }
      useSyncStore.getState().refreshCounts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeleteConfirm(null);
      loadProducts();
    }
  }

  // Summary Metrics (tab-aware)
  const activeCount = useMemo(() => products.filter(p => p.is_active).length, [products]);
  const lowStockCount = useMemo(() => products.filter(p => p.current_stock <= p.low_stock_threshold).length, [products]);
  const supplyCount = useMemo(() => products.filter(p => p.item_type === 'supply').length, [products]);
  const productCount = useMemo(() => products.filter(p => p.item_type !== 'supply').length, [products]);
  const avgMargin = useMemo(() => {
    const sellable = products.filter(p => p.item_type !== 'supply' && Number(p.selling_price) > 0);
    if (sellable.length === 0) return 0;
    const totalMargin = sellable.reduce((sum, p) => {
      const price = Number(p.selling_price) || 0;
      const cost = Number(p.cost_price) || 0;
      return sum + (price > 0 ? ((price - cost) / price) * 100 : 0);
    }, 0);
    return (totalMargin / sellable.length).toFixed(0);
  }, [products]);

  return (
    <div className="flex-1 min-h-0 flex flex-col space-y-2 sm:space-y-3 animate-fade-in">
      {/* ── ROW 1: Standard Compact Page Header ── */}
      <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
        <div className="flex items-center justify-between sm:justify-start gap-2 sm:gap-3 min-w-0 w-full sm:w-auto">
          <h1 className="text-sm sm:text-base font-extrabold text-surface-100 tracking-tight flex items-center gap-1.5 whitespace-nowrap">
            <svg className="w-4 h-4 text-primary-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
            </svg>
            <span>Products & Supplies</span>
          </h1>

          {/* Mobile Primary CTA inline with Title (Zero Dead Space) */}
          <button
            type="button"
            onClick={() => { setEditingProduct(null); setShowForm(true); }}
            className={`sm:hidden h-7 px-2.5 rounded-lg text-white text-[11px] font-semibold transition-all shadow-xs flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer active:scale-95 ${
              filters.item_type === 'supply'
                ? 'bg-amber-600 hover:bg-amber-500 shadow-amber-600/20'
                : 'bg-primary-600 hover:bg-primary-500 shadow-primary-600/20'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>Add {filters.item_type === 'supply' ? 'Supply' : 'Product'}</span>
          </button>

          {/* Desktop Scope Tabs inline with Title */}
          <div className="hidden sm:inline-flex items-center bg-surface-900/80 p-0.5 rounded-lg border border-surface-800/50 shrink-0">
            {([
              { key: undefined, label: 'All', count: pagination.total },
              { key: 'product', label: 'Products', count: productCount },
              { key: 'supply', label: 'Supplies', count: supplyCount },
            ] as { key: ItemType | undefined; label: string; count: number }[]).map(tab => {
              const isActive = filters.item_type === tab.key;
              return (
                <button
                  key={tab.label}
                  type="button"
                  onClick={() => setFilters(f => ({ ...f, page: 1, item_type: tab.key }))}
                  className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                    isActive
                      ? tab.key === 'supply'
                        ? 'bg-amber-600 text-white shadow-xs'
                        : tab.key === 'product'
                        ? 'bg-primary-600 text-white shadow-xs'
                        : 'bg-surface-700 text-white shadow-xs'
                      : 'text-surface-400 hover:text-surface-200'
                  }`}
                >
                  {tab.label} ({tab.count})
                </button>
              );
            })}
          </div>
        </div>

        {/* Mobile Full-Width Scope Tabs */}
        <div className="grid grid-cols-3 sm:hidden items-center bg-surface-900/80 p-0.5 rounded-lg border border-surface-800/50 w-full gap-0.5">
          {([
            { key: undefined, label: 'All', count: pagination.total },
            { key: 'product', label: 'Products', count: productCount },
            { key: 'supply', label: 'Supplies', count: supplyCount },
          ] as { key: ItemType | undefined; label: string; count: number }[]).map(tab => {
            const isActive = filters.item_type === tab.key;
            return (
              <button
                key={tab.label}
                type="button"
                onClick={() => setFilters(f => ({ ...f, page: 1, item_type: tab.key }))}
                className={`h-6 px-1.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap text-center truncate ${
                  isActive
                    ? tab.key === 'supply'
                      ? 'bg-amber-600 text-white shadow-xs'
                      : tab.key === 'product'
                      ? 'bg-primary-600 text-white shadow-xs'
                      : 'bg-surface-700 text-white shadow-xs'
                    : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                {tab.label} ({tab.count})
              </button>
            );
          })}
        </div>

        {/* Right Actions: Grouped Single-Row Enterprise Action Buttons + Desktop Primary Add CTA */}
        <div className="grid grid-cols-4 sm:flex sm:items-center gap-1 sm:gap-1.5 w-full sm:w-auto sm:ml-auto">
          {/* Export CSV */}
          {products.length > 0 && (
            <button
              type="button"
              onClick={() => exportToCSV(formatProductsForCSV(products), `products_export_${getTodayStr()}`)}
              className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-surface-850 hover:bg-surface-800 text-surface-200 border border-surface-700/60 text-[10px] sm:text-[11px] font-medium transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer truncate"
              title="Export product catalog to CSV"
            >
              <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-surface-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
              </svg>
              <span>Export</span>
            </button>
          )}

          {/* Import Excel */}
          <button
            type="button"
            onClick={() => setShowImportModal(true)}
            className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-surface-850 hover:bg-surface-800 text-surface-200 border border-surface-700/60 text-[10px] sm:text-[11px] font-medium transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer truncate"
            title="Import products from Excel file (batch upload)"
          >
            <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-surface-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l4-4m0 0l4 4m-4-4v12" />
            </svg>
            <span>Import</span>
          </button>

          {/* Price Tags & Barcodes */}
          <button
            type="button"
            onClick={() => setShowBarcodeModal(true)}
            className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-surface-850 hover:bg-surface-800 text-surface-200 border border-surface-700/60 text-[10px] sm:text-[11px] font-medium transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer truncate"
            title="Print barcode labels & price shelf tags"
          >
            <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-surface-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v1m6 11h2m-6 0h-2v4m0-11v3m0 0h.01M12 12h4.01M16 20h4M4 12h4m12 0h.01M5 8h2a1 1 0 001-1V5a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1zm12 0h2a1 1 0 001-1V5a1 1 0 00-1-1h-2a1 1 0 00-1 1v2a1 1 0 001 1zM5 20h2a1 1 0 001-1v-2a1 1 0 00-1-1H5a1 1 0 00-1 1v2a1 1 0 001 1z" />
            </svg>
            <span>Barcodes</span>
          </button>

          {/* Business Departments */}
          <button
            type="button"
            onClick={() => setShowDeptModal(true)}
            className="h-7 px-1.5 sm:px-2.5 rounded-lg bg-surface-850 hover:bg-surface-800 text-surface-200 border border-surface-700/60 text-[10px] sm:text-[11px] font-medium transition-colors flex items-center justify-center gap-1 shadow-xs cursor-pointer truncate"
            title="Manage business departments & department rules"
          >
            <svg className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-surface-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
            </svg>
            <span className="sm:hidden">Depts</span><span className="hidden sm:inline">Departments</span>
          </button>

          {/* Desktop Primary CTA Button */}
          <button
            type="button"
            onClick={() => { setEditingProduct(null); setShowForm(true); }}
            className={`hidden sm:flex h-7 px-3 rounded-lg text-white text-[11px] font-semibold transition-all shadow-xs items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer active:scale-95 ${
              filters.item_type === 'supply'
                ? 'bg-amber-600 hover:bg-amber-500 shadow-amber-600/20'
                : 'bg-primary-600 hover:bg-primary-500 shadow-primary-600/20'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
            </svg>
            <span>Add {filters.item_type === 'supply' ? 'Supply' : 'Product'}</span>
          </button>
        </div>
      </div>

      {/* ── ROW 2: Standard Business Filter Ribbon ── */}
      <div className="flex-shrink-0">
        <BusinessFilterRibbon
          selectedBusiness={selectedDept}
          showAllOption={false}
          onSelectBusiness={(deptId: string) => {
            setSelectedDept(deptId as any);
            setRicePackagingFilter('all');
            setFilters(f => ({ ...f, page: 1, category_id: undefined }));
          }}
        />
      </div>

      {/* ── ROW 3: Responsive Search, Filter Dropdowns & Slim 1-Line Metrics Bar ── */}
      <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center gap-1.5">
        <div className="flex items-center gap-1.5 flex-1 min-w-0">
          {/* Search input */}
          <div className="relative flex-1 min-w-[110px] sm:max-w-xs">
            <svg className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
            </svg>
            <input
              type="text"
              placeholder={filters.item_type === 'supply' ? 'Search supplies...' : 'Search products...'}
              value={searchInput}
              onChange={e => setSearchInput(e.target.value)}
              className="w-full h-7 pl-7 pr-3 text-[11px] rounded-lg bg-surface-900/80 border border-surface-800/50 text-surface-100 placeholder-surface-500 focus:outline-none focus:border-primary-500"
            />
          </div>

          {/* Category Dropdown */}
          <select
            value={filters.category_id ?? ''}
            onChange={e => setFilters(f => ({ ...f, page: 1, category_id: e.target.value ? Number(e.target.value) : undefined }))}
            className="h-7 px-2 rounded-lg bg-surface-900 border border-surface-800/60 text-surface-200 text-[11px] font-semibold focus:outline-none focus:border-primary-500 cursor-pointer shrink-0 max-w-[135px] sm:max-w-[160px] truncate"
          >
            <option value="">All Categories ({activeDeptInfo?.label})</option>
            {deptCategories.map(c => (
              <option key={c.id} value={c.id}>{c.name} ({c.product_count ?? 0})</option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-1 flex-wrap">

        {/* Bigasan Rice Packaging Dropdown (if rice) */}
        {selectedDept === 'rice' && (
          <select
            value={ricePackagingFilter}
            onChange={e => setRicePackagingFilter(e.target.value as RicePackagingFilter)}
            className="h-7 px-2 rounded-lg bg-surface-900 border border-amber-600/60 text-amber-300 text-[11px] font-bold focus:outline-none focus:border-amber-500 cursor-pointer shrink-0 max-w-[130px] truncate shadow-xs"
            title="Filter by packaging size"
          >
            {RICE_PACKAGING_OPTIONS.map(opt => (
              <option key={opt.key} value={opt.key}>
                {opt.icon} {opt.label}
              </option>
            ))}
          </select>
        )}

        {/* Inlined Metrics Pills (Exact match with Customers/Suppliers!) */}
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Total</span>
          <span className="text-surface-100 font-mono">{pagination.total} SKUs ({activeCount} active)</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden sm:flex">
          <span className="text-surface-400">Avg Margin</span>
          <span className="text-emerald-400 font-mono">{avgMargin}%</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Alerts</span>
          <span className={`font-mono ${lowStockCount > 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{lowStockCount}</span>
        </span>

        {/* Inlined View Switcher (Table vs Cards) */}
        <div className="flex items-center gap-0.5 bg-surface-900 p-0.5 rounded-lg border border-surface-800/60 shrink-0 ml-auto">
          <button
            type="button"
            onClick={() => setViewMode('table')}
            className={`h-6 px-2 rounded text-[10px] font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              viewMode === 'table' ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
            }`}
            title="Table View"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 10h16M4 14h16M4 18h16" />
            </svg>
            <span className="hidden md:inline">Table</span>
          </button>
          <button
            type="button"
            onClick={() => setViewMode('cards')}
            className={`h-6 px-2 rounded text-[10px] font-semibold transition-colors cursor-pointer flex items-center gap-1.5 ${
              viewMode === 'cards' ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
            }`}
            title="Cards View"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z" />
            </svg>
            <span className="hidden md:inline">Cards</span>
          </button>
        </div>
        </div>
      </div>

      {noticeMsg && (
        <div className="bg-primary-500/10 border border-primary-500/30 rounded-xl p-2.5 flex items-center justify-between text-xs text-primary-300 font-medium shrink-0">
          <span className="flex items-center gap-1.5">
            <svg className="w-3.5 h-3.5 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>{noticeMsg}</span>
          </span>
          <button onClick={() => setNoticeMsg(null)} className="text-surface-400 hover:text-white ml-2 cursor-pointer p-0.5 rounded">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {error && (
        <div className="bg-danger-500/10 border border-danger-500/30 rounded-xl p-3 flex items-center justify-between shrink-0">
          <p className="text-danger-500 text-xs font-medium flex items-center gap-1.5">
            <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>{error}</span>
          </p>
          <button onClick={loadProducts} className="text-primary-400 text-xs hover:text-primary-300 cursor-pointer">Retry</button>
        </div>
      )}

      {/* Products Table / Cards Main Container */}
      <div className="flex-1 min-h-[240px] sm:min-h-0 bg-surface-800/50 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-sm">

        {loading ? (
          <div className="flex-1 min-h-0 flex items-center justify-center py-16">
            <div className="flex flex-col items-center gap-2">
              <div className="w-8 h-8 border-3 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
              <p className="text-xs text-surface-400">Loading product catalog...</p>
            </div>
          </div>
        ) : displayedProducts.length === 0 ? (
          <div className="flex-1 min-h-0 flex flex-col items-center justify-center py-12 text-center">
            <div className="w-12 h-12 rounded-2xl bg-surface-800 border border-surface-700/60 flex items-center justify-center text-surface-400 mb-2 shadow-xs">
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
              </svg>
            </div>
            <p className="text-surface-300 font-medium text-xs sm:text-sm">No products or supplies found</p>
            <p className="text-surface-500 text-[11px] mt-0.5">{searchInput ? 'Try a different search term' : 'No products found matching the selected filter'}</p>
          </div>
        ) : (
          <>
            {/* Scrollable Container for Table or Cards */}
            <div className="flex-1 min-h-0 overflow-y-auto">
              {viewMode === 'cards' ? (
                /* Cards View - 100% Mobile Friendly */
                <div className="p-2 sm:p-2.5 space-y-1.5">
                  {displayedProducts.map(p => {
                    const unitProfit = (Number(p.selling_price) || 0) - (Number(p.cost_price) || 0);
                    const marginPct = Number(p.selling_price) > 0 ? ((unitProfit / Number(p.selling_price)) * 100).toFixed(0) : 0;
                    return (
                      <div
                        key={p.id}
                        className="p-2.5 rounded-xl bg-surface-900/40 hover:bg-surface-700/20 border border-surface-800/60 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-2.5">
                          {p.image_path && isValidImageUrl(p.image_path) ? (
                            <img
                              src={p.image_path}
                              alt={p.name}
                              referrerPolicy="no-referrer"
                              className="w-12 h-12 rounded-xl object-cover border border-surface-800/40 shrink-0 shadow-xs"
                              onError={(e) => {
                                (e.currentTarget as HTMLElement).style.display = 'none';
                                const fallback = (e.currentTarget as HTMLElement).nextElementSibling;
                                if (fallback) (fallback as HTMLElement).classList.remove('hidden');
                              }}
                            />
                          ) : null}
                          <div className={`w-12 h-12 rounded-xl bg-surface-800/80 border border-surface-800/40 flex items-center justify-center shrink-0 shadow-xs text-surface-400 ${p.image_path && isValidImageUrl(p.image_path) ? 'hidden' : ''}`}>
                            <CategoryIcon name={p.category_name} className="w-5 h-5 text-surface-400" />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <p className="text-surface-100 font-semibold text-xs sm:text-sm truncate">{p.name}</p>
                              {p.item_type === 'supply' && (
                                <span className="shrink-0 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">Supply</span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-surface-400 flex-wrap">
                              <span>{p.category_name}</span>
                              <span>•</span>
                              <span className="font-mono text-surface-500">{p.sku}</span>
                              {p.supplier_name && (
                                <>
                                  <span>•</span>
                                  <span className="text-emerald-400 font-medium">{p.supplier_name}</span>
                                </>
                              )}
                              {(p.is_pending || p.id < 0) && (
                                <span className="px-1.5 py-0.2 rounded bg-warning-500/20 text-warning-400 text-[9px] font-semibold">
                                  Pending
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => { setEditingProduct(p); setShowForm(true); }}
                              className="p-1 rounded-lg text-surface-300 hover:text-primary-400 bg-surface-800 hover:bg-surface-700 border border-surface-800/40 transition-colors cursor-pointer"
                              title="Edit Product"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                            </button>
                            <button
                              onClick={() => setDeleteConfirm(p)}
                              className="p-1 rounded-lg text-surface-300 hover:text-danger-500 bg-surface-800 hover:bg-surface-700 border border-surface-800/40 transition-colors cursor-pointer"
                              title="Delete Product"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                              </svg>
                            </button>
                          </div>
                        </div>

                        <div className="flex items-center justify-between mt-2 pt-2 border-t border-surface-800/80">
                          <div className="flex items-center gap-2">
                            {p.item_type === 'supply' ? (
                              <span className="text-[10px] text-amber-400 font-medium italic">Not for Sale (Supply)</span>
                            ) : (
                              <>
                                <span className="text-sm font-bold font-mono text-surface-100">{formatCurrency(p.selling_price)}</span>
                                {canViewCost ? (
                                  <>
                                    <span className="text-[10px] text-surface-500">Cost: {formatCurrency(p.cost_price)}</span>
                                    <span className={`text-[10px] font-semibold px-1 py-0.2 rounded ${
                                      unitProfit >= 0 ? 'bg-success-500/10 text-success-400' : 'bg-danger-500/10 text-danger-400'
                                    }`}>
                                      +{formatCurrency(unitProfit)} ({marginPct}%)
                                    </span>
                                  </>
                                ) : (
                                  <span className="text-[10px] text-surface-500 italic">Cost: ••••</span>
                                )}
                              </>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5">
                            <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded ${
                              p.current_stock === 0 ? 'bg-danger-500/20 text-danger-400' :
                              p.current_stock <= (p.low_stock_threshold || 5) ? 'bg-warning-500/20 text-warning-400' :
                              'bg-success-500/20 text-success-400'
                            }`}>
                              Stock: {p.current_stock} {p.unit || 'sticks'}
                            </span>
                            {p.target_stock !== undefined && p.target_stock > 0 && (
                              <span className="text-[10px] text-surface-400 font-medium" title="Target Par Stock">
                                (Par: {p.target_stock})
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* Responsive Table View - Zero Horizontal Overflow */
                <table className="w-full text-left border-collapse">
                  <thead className="sticky top-0 bg-surface-900 border-b border-surface-800/40 z-10 shadow-xs">
                    <tr>
                      <th className="px-2 sm:px-3 py-2 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap">Product</th>
                      <th className="px-2 sm:px-3 py-2 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap hidden md:table-cell">SKU</th>
                      <th className="px-1.5 sm:px-3 py-2 text-[11px] font-bold text-surface-400 uppercase text-right whitespace-nowrap">Price</th>
                      <th className="px-2 sm:px-3 py-2 text-[11px] font-bold text-surface-400 uppercase text-right whitespace-nowrap hidden sm:table-cell">Profit</th>
                      <th className="px-1.5 sm:px-3 py-2 text-[11px] font-bold text-surface-400 uppercase text-right whitespace-nowrap">Stock</th>
                      <th className="px-2 sm:px-3 py-2 text-[11px] font-bold text-surface-400 uppercase text-center whitespace-nowrap hidden md:table-cell">Status</th>
                      <th className="px-2 sm:px-3 py-2 text-[11px] font-bold text-surface-400 uppercase whitespace-nowrap hidden lg:table-cell">Category</th>
                      <th className="px-1.5 sm:px-3 py-2 text-[11px] font-bold text-surface-400 uppercase text-right whitespace-nowrap">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-700/30">
                    {displayedProducts.map(p => {
                      const unitProfit = (Number(p.selling_price) || 0) - (Number(p.cost_price) || 0);
                      const marginPct = Number(p.selling_price) > 0 ? ((unitProfit / Number(p.selling_price)) * 100).toFixed(0) : 0;
                      return (
                        <tr key={p.id} className="hover:bg-surface-700/20 transition-colors">
                          <td className="px-2 sm:px-3 py-1.5 sm:py-2 text-xs max-w-[125px] sm:max-w-none">
                            <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
                              <ProductImage
                                src={p.image_path}
                                alt={p.name}
                                category={p.category_name}
                                className="w-6 h-6 sm:w-8 sm:h-8 rounded-lg shrink-0"
                              />
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <p className="text-surface-100 font-medium truncate">{p.name}</p>
                                  {p.item_type === 'supply' && (
                                    <span className="shrink-0 px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">Supply</span>
                                  )}
                                </div>
                                <div className="flex items-center gap-1.5 mt-0.5 text-[10px] text-surface-500 flex-wrap">
                                  <span className="font-mono md:hidden">{p.sku}</span>
                                  {p.supplier_name && (
                                    <>
                                      <span className="md:hidden">•</span>
                                      <span className="text-emerald-400 font-medium">{p.supplier_name}</span>
                                    </>
                                  )}
                                  {(p.is_pending || p.id < 0) && (
                                    <span className="px-1.5 py-0.2 rounded bg-warning-500/20 text-warning-400 text-[9px] font-semibold">
                                      Pending
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-xs whitespace-nowrap hidden md:table-cell">
                            <button
                              type="button"
                              onClick={() => {
                                navigator.clipboard?.writeText(p.sku);
                                showToast(`Copied SKU: ${p.sku}`, 'info');
                              }}
                              title="Click to copy SKU"
                              className="px-2 py-0.5 rounded-md bg-surface-900 hover:bg-surface-800 border border-surface-700/70 font-mono text-[11px] font-semibold text-surface-200 cursor-pointer transition-colors"
                            >
                              {p.sku}
                            </button>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right text-xs whitespace-nowrap font-mono">
                            {p.item_type === 'supply' ? (
                              <span className="text-amber-400/70 italic text-[10px] font-normal">—</span>
                            ) : (
                              <div>
                                <span className="text-surface-100 font-bold text-sm">{formatCurrency(p.selling_price)}</span>
                                {p.price_tiers && p.price_tiers.length > 0 && (
                                  <span className="block text-[9px] text-emerald-400 font-semibold">
                                    {p.price_tiers.length} price tier{p.price_tiers.length > 1 ? 's' : ''}
                                  </span>
                                )}
                              </div>
                            )}
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right text-xs whitespace-nowrap hidden sm:table-cell font-mono">
                            {!canViewCost ? (
                              <span className="text-surface-500 text-[10px] italic">••••</span>
                            ) : p.item_type === 'supply' ? (
                              <span className="text-surface-500 text-[10px] italic">N/A</span>
                            ) : (
                              <span className={`inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-md border ${
                                unitProfit >= 0 ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-danger-500/10 text-danger-400 border-danger-500/20'
                              }`}>
                                +{formatCurrency(unitProfit)} <span className="opacity-75">({marginPct}%)</span>
                              </span>
                            )}
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-right whitespace-nowrap">
                            <div className="flex flex-col items-end">
                              <span className={`text-xs font-bold font-mono ${
                                p.current_stock === 0 ? 'text-rose-400' :
                                p.current_stock <= (p.low_stock_threshold || 5) ? 'text-amber-400' :
                                'text-surface-200'
                              }`}>
                                {p.current_stock} <span className="text-[10px] font-normal text-surface-400">{p.unit || 'pcs'}</span>
                              </span>
                              {p.target_stock !== undefined && p.target_stock > 0 && (
                                <span className="text-[9px] text-surface-500 font-mono" title="Target Par Limit">
                                  Par: {p.target_stock}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-2 sm:px-3 py-2 text-center whitespace-nowrap hidden md:table-cell">
                            {!p.is_active ? (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-surface-800 text-surface-400 border border-surface-700/60">
                                Inactive
                              </span>
                            ) : p.current_stock === 0 && p.item_type !== 'service' ? (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-rose-500/15 text-rose-400 border border-rose-500/30">
                                Out of Stock
                              </span>
                            ) : p.current_stock <= (p.low_stock_threshold || 5) && p.item_type !== 'service' ? (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-400 border border-amber-500/30">
                                Low Stock
                              </span>
                            ) : (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                                Active
                              </span>
                            )}
                          </td>
                          <td className="px-2 sm:px-3 py-1.5 sm:py-2 text-xs text-surface-300 whitespace-nowrap hidden lg:table-cell">
                            {p.category_name?.toLowerCase() === activeDeptInfo?.label?.toLowerCase() ? (
                              <span className="text-surface-500 text-xs">—</span>
                            ) : (
                              <span className="px-1.5 py-0.5 rounded bg-surface-700/60 border border-surface-700/60 text-[10px] text-surface-300 font-medium">
                                {p.category_name}
                              </span>
                            )}
                          </td>
                          <td className="px-2 sm:px-3 py-1.5 sm:py-2 text-right whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1">
                              <button
                                onClick={() => { setEditingProduct(p); setShowForm(true); }}
                                className="p-1 rounded text-surface-400 hover:text-primary-400 hover:bg-surface-700 transition-colors cursor-pointer"
                                title="Edit Product"
                              >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                </svg>
                              </button>
                              <button
                                onClick={() => setDeleteConfirm(p)}
                                className="p-1 rounded text-surface-400 hover:text-danger-500 hover:bg-surface-700 transition-colors cursor-pointer"
                                title="Delete Product"
                              >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                                </svg>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>

            {/* Pinned Card Footer: Strictly Single-Line Non-Wrapping Pagination */}
            <div className="flex-shrink-0 px-2.5 sm:px-3 py-1.5 sm:py-2 bg-surface-900/90 border-t border-surface-800/40 flex items-center justify-between flex-wrap text-xs gap-2 shrink-0">
              <span className="text-[10px] sm:text-xs text-surface-400 font-medium whitespace-nowrap shrink-0">
                {pagination.total === 0
                  ? '0 of 0'
                  : `${(pagination.page - 1) * filters.per_page + 1}-${Math.min(
                      pagination.page * filters.per_page,
                      pagination.total
                    )} of ${pagination.total}`}
              </span>

              <div className="flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0">
                <select
                  value={filters.per_page}
                  onChange={e => setFilters(f => ({ ...f, page: 1, per_page: Number(e.target.value) }))}
                  className="bg-surface-800 border border-surface-800/40 rounded px-1 py-0.5 text-[10px] sm:text-[11px] text-surface-300 cursor-pointer"
                >
                  <option value={10}>10/page</option>
                  <option value={15}>15/page</option>
                  <option value={25}>25/page</option>
                  <option value={50}>50/page</option>
                </select>
                <button
                  onClick={() => setFilters(f => ({ ...f, page: f.page - 1 }))}
                  disabled={pagination.page <= 1}
                  className="px-1.5 sm:px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 disabled:opacity-40 disabled:cursor-not-allowed text-[10px] sm:text-[11px] border border-surface-800/40 text-surface-200 cursor-pointer whitespace-nowrap"
                >
                  ← Prev
                </button>
                <span className="text-[10px] sm:text-[11px] text-surface-400 font-medium px-0.5">
                  {pagination.page}/{pagination.total_pages || 1}
                </span>
                <button
                  onClick={() => setFilters(f => ({ ...f, page: f.page + 1 }))}
                  disabled={pagination.page >= pagination.total_pages}
                  className="px-1.5 sm:px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 disabled:opacity-40 disabled:cursor-not-allowed text-[10px] sm:text-[11px] border border-surface-800/40 text-surface-200 cursor-pointer whitespace-nowrap"
                >
                  Next →
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Business Department Onboarding Modal */}
      {showDeptModal && (
        <BusinessDepartmentModal
          departments={departments}
          initialDeptToEdit={deptToEdit}
          onClose={() => {
            setShowDeptModal(false);
            setDeptToEdit(null);
          }}
          onUpdated={(updatedDepts, activeId) => {
            setDepartments(updatedDepts);
            if (activeId) {
              setSelectedDept(activeId);
              setFilters(f => ({ ...f, page: 1, category_id: undefined }));
            }
            setDeptToEdit(null);
            loadProducts();
          }}
        />
      )}

      {/* Product form modal */}
      {showForm && (
        <ProductFormModal
          product={editingProduct}
          categories={categories}
          departments={departments}
          existingProducts={products}
          defaultDept={selectedDept}
          getDeptOfCategory={getDeptOfCategory}
          onSave={handleSaveProduct}
          onClose={() => { setShowForm(false); setEditingProduct(null); }}
        />
      )}

      {/* Excel / CSV Import Modal */}
      {showImportModal && (
        <ProductExcelImportModal
          categories={categories}
          existingProducts={products}
          defaultDept={selectedDept}
          onClose={() => setShowImportModal(false)}
          onImportDone={() => {
            loadProducts();
            setShowImportModal(false);
          }}
        />
      )}

      {/* Barcode & Price Tag Print Modal */}
      {showBarcodeModal && (
        <BarcodeLabelModal
          products={products}
          categories={categories}
          onClose={() => setShowBarcodeModal(false)}
        />
      )}

      {/* Delete confirmation anchored popover */}
      <AnchoredPopover
        isOpen={Boolean(deleteConfirm)}
        onClose={() => setDeleteConfirm(null)}
        width={310}
        className="space-y-3"
      >
        {deleteConfirm && (
          <>
            <h3 className="text-sm font-bold text-surface-100">Delete Product?</h3>
            <p className="text-surface-400 text-xs">
              Are you sure you want to delete <strong className="text-surface-200">{deleteConfirm.name}</strong>? This action cannot be undone.
            </p>
            <div className="flex gap-2 pt-1">
              <button type="button" onClick={() => setDeleteConfirm(null)} className="flex-1 px-3 py-1.5 rounded-xl bg-surface-700 text-surface-200 text-xs font-medium hover:bg-surface-600 transition-colors cursor-pointer">Cancel</button>
              <button type="button" onClick={handleDelete} className="flex-1 px-3 py-1.5 rounded-xl bg-danger-600 text-white text-xs font-medium hover:bg-danger-500 transition-colors cursor-pointer">Delete</button>
            </div>
          </>
        )}
      </AnchoredPopover>
    </div>
  );
}

// ============================================================
// Auto-generate Next SKU helper
// ============================================================

function generateNextSku(categoryId: number, categories: Category[], existingProducts: Product[]): string {
  const category = categories.find(c => c.id === categoryId);
  let prefix = 'BBQ';
  if (category) {
    const nameUpper = category.name.toUpperCase().trim();
    if (nameUpper.includes('BARBEQUE') || nameUpper.includes('BARBECUE') || nameUpper.includes('BBQ')) {
      prefix = 'BBQ';
    } else if (nameUpper.includes('DRINK') || nameUpper.includes('BEVERAGE')) {
      prefix = 'DRK';
    } else if (nameUpper.includes('SIDE') || nameUpper.includes('APPETIZER')) {
      prefix = 'SIDE';
    } else {
      const letters = nameUpper.replace(/[^A-Z]/g, '');
      prefix = letters.length >= 3 ? letters.slice(0, 3) : nameUpper.slice(0, 3) || 'ITM';
    }
  }

  // Find highest sequence number among existing products
  let maxNum = 0;
  let padLength = 5; // Default 5 digits like BBQ-00001
  for (const p of existingProducts) {
    const match = p.sku.match(new RegExp(`^${prefix}-(\\d+)`, 'i'));
    if (match) {
      const num = parseInt(match[1], 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
        padLength = Math.max(padLength, match[1].length);
      }
    }
  }

  const nextNum = maxNum + 1;
  return `${prefix}-${String(nextNum).padStart(padLength, '0')}`;
}

// ============================================================
// Product Form Modal
// ============================================================

type RicePackagingType = 'per_kilo' | '5kg' | '25kg';

function detectRicePackaging(p: Product | null): RicePackagingType {
  if (!p) return 'per_kilo';
  const n = (p.name || '').toLowerCase();
  const sku = (p.sku || '').toLowerCase();
  if (n.includes('25kg') || n.includes('sako') || sku.includes('25kg')) return '25kg';
  if (n.includes('5kg') || sku.includes('5kg')) return '5kg';
  return 'per_kilo';
}

function ProductFormModal({ product, categories, departments, existingProducts, defaultDept, getDeptOfCategory, onSave, onClose }: {
  product: Product | null;
  categories: Category[];
  departments: BusinessDepartment[];
  existingProducts: Product[];
  defaultDept?: BusinessType;
  getDeptOfCategory: (cat: Category) => BusinessType;
  onSave: (data: ProductFormData, keepOpen?: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [hasVariants, setHasVariants] = useState(false);
  const [variantRows, setVariantRows] = useState<Array<{ label: string; cost: string; price: string; stock: string }>>([
    { label: '', cost: '', price: '', stock: '' },
    { label: '', cost: '', price: '', stock: '' },
  ]);
  const initialCategoryId = product?.category_id ?? (categories[0]?.id ?? 0);
  const initialSku = product?.sku || generateNextSku(initialCategoryId, categories, existingProducts);
  const initialDept = product?.business_type || defaultDept || 'barbeque';

  const [form, setForm] = useState<ProductFormData>({
    name: product?.name ?? '',
    sku: initialSku,
    category_id: initialCategoryId,
    item_type: product?.item_type ?? 'product',
    description: product?.description ?? '',
    cost_price: product?.cost_price ?? 0,
    selling_price: product?.selling_price ?? 0,
    current_stock: product?.current_stock ?? 0,
    initial_stock: product?.initial_stock ?? product?.current_stock ?? 0,
    initial_stock_date: product?.initial_stock_date ?? product?.created_at?.slice(0, 10) ?? SYSTEM_START_DATE,
    low_stock_threshold: product?.low_stock_threshold ?? 5,
    target_stock: product?.target_stock ?? 20,
    business_type: initialDept,
    unit: product?.unit || (initialDept === 'rice' || initialDept === 'vegetables' ? 'kg' : (initialDept === 'groceries' ? 'pcs' : 'sticks')),
    sell_by_weight: product?.sell_by_weight ?? (initialDept === 'rice' || initialDept === 'vegetables'),
    supplier_id: product?.supplier_id ?? '',
    supplier_name: product?.supplier_name ?? '',
    price_tiers: product?.price_tiers ?? [],
    image_path: product?.image_path ?? null,
    is_active: product?.is_active ?? true,
  });

  const [imagePreview, setImagePreview] = useState<string | null>(product?.image_path ?? null);
  const [imageLoading, setImageLoading] = useState(false);
  const [showCameraModal, setShowCameraModal] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageFile = async (file: File | Blob) => {
    if (!file) return;
    setImageLoading(true);
    try {
      const compressed = await compressImageFile(file, { maxWidth: 280, maxHeight: 280, quality: 0.85 });
      setImagePreview(compressed);
      setForm(f => ({ ...f, image_path: compressed }));
      setPasteNotice('Image loaded successfully');
      setTimeout(() => setPasteNotice(null), 2500);
    } catch (err) {
      console.error('Failed to compress image:', err);
      showToast('Unable to process image. Please try another picture.', 'error');
    } finally {
      setImageLoading(false);
    }
  };

  const handleImageUrl = async (url: string) => {
    if (!url) return;
    setImageLoading(true);
    try {
      const compressed = await compressImageUrl(url, { maxWidth: 280, maxHeight: 280, quality: 0.85 });
      setImagePreview(compressed);
      setForm(f => ({ ...f, image_path: compressed }));
      setPasteNotice('Image loaded successfully');
      setTimeout(() => setPasteNotice(null), 2500);
    } catch (err) {
      console.error('Failed to process image url:', err);
      // Fallback: if valid external URL, save directly
      if (url.startsWith('http://') || url.startsWith('https://')) {
        setImagePreview(url);
        setForm(f => ({ ...f, image_path: url }));
        setPasteNotice('Image loaded from URL');
        setTimeout(() => setPasteNotice(null), 2500);
      } else {
        showToast('Unable to load image. Right click the image and select "Copy image", or save it to your computer first.', 'warning');
      }
    } finally {
      setImageLoading(false);
    }
  };

  const handleRemoveImage = (e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    setImagePreview(null);
    setForm(f => ({ ...f, image_path: null }));
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  // Support Ctrl + V Paste anywhere when this modal is open
  useEffect(() => {
    const handlePaste = (e: ClipboardEvent) => {
      const target = e.target as HTMLElement;
      const isTextInput = target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA';

      const clipboard = e.clipboardData;
      if (!clipboard) return;

      // 1. Check for image files in clipboard (e.g. from Snipping tool, Copy image, screenshots)
      const items = clipboard.items;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            handleImageFile(file);
            return;
          }
        }
      }

      // 2. Check for HTML containing <img> (often copied from Google Images or web pages)
      const html = clipboard.getData('text/html');
      if (html) {
        const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
        if (match && match[1]) {
          e.preventDefault();
          handleImageUrl(match[1]);
          return;
        }
      }

      // 3. Check for plain text containing an image URL (if not actively typing in an input field)
      const text = clipboard.getData('text/plain')?.trim();
      if (text && (text.startsWith('http://') || text.startsWith('https://') || text.startsWith('data:image/'))) {
        if (!isTextInput && (text.match(/\.(jpeg|jpg|png|webp|gif|svg)(\?.*)?$/i) || text.includes('gstatic.com') || text.includes('googleusercontent.com') || text.startsWith('data:image/'))) {
          e.preventDefault();
          handleImageUrl(text);
        }
      }
    };

    window.addEventListener('paste', handlePaste);
    return () => window.removeEventListener('paste', handlePaste);
  }, []);

  const isSupply = form.item_type === 'supply';
  const currentDept = form.business_type || defaultDept || 'barbeque';
  const isRice = currentDept === 'rice';
  const isVegetables = currentDept === 'vegetables';
  const isGroceries = currentDept === 'groceries';

  // Rice packaging variant selection: 'per_kilo' | '5kg' | '25kg'
  const [ricePackaging, setRicePackaging] = useState<RicePackagingType>(() => detectRicePackaging(product));

  // Multi-variant pricing and stock memory for Rice so switching radio buttons does not lose values
  const [ricePricing, setRicePricing] = useState<Record<RicePackagingType, {
    cost: number;
    selling: number;
    initialStock: number;
    currentStock: number;
  }>>(() => {
    const initPkg = detectRicePackaging(product);
    return {
      per_kilo: {
        cost: (product && initPkg === 'per_kilo') ? product.cost_price : (product?.cost_price ? Number((product.cost_price / 25).toFixed(2)) : 43),
        selling: (product && initPkg === 'per_kilo') ? product.selling_price : (product?.selling_price ? Number((product.selling_price / 25).toFixed(2)) : 54),
        initialStock: (product && initPkg === 'per_kilo') ? (product.initial_stock ?? product.current_stock ?? 50) : 50,
        currentStock: (product && initPkg === 'per_kilo') ? product.current_stock : 50,
      },
      '5kg': {
        cost: (product && initPkg === '5kg') ? product.cost_price : (product?.cost_price ? Number((product.cost_price / 5).toFixed(2)) : 214),
        selling: (product && initPkg === '5kg') ? product.selling_price : (product?.selling_price ? Number((product.selling_price / 5).toFixed(2)) : 270),
        initialStock: (product && initPkg === '5kg') ? (product.initial_stock ?? product.current_stock ?? 5) : 5,
        currentStock: (product && initPkg === '5kg') ? product.current_stock : 5,
      },
      '25kg': {
        cost: (product && initPkg === '25kg') ? product.cost_price : (product?.cost_price ? product.cost_price : 1070),
        selling: (product && initPkg === '25kg') ? product.selling_price : (product?.selling_price ? product.selling_price : 1350),
        initialStock: (product && initPkg === '25kg') ? (product.initial_stock ?? product.current_stock ?? 2) : 2,
        currentStock: (product && initPkg === '25kg') ? product.current_stock : 2,
      },
    };
  });

  // Bulto / Bundle Cost & Buying Qty calculator (especially for Groceries)
  const [bundleCost, setBundleCost] = useState<number | ''>('');
  const [bundleQty, setBundleQty] = useState<number | ''>('');

  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);

  useEffect(() => {
    getAllSuppliers().then(s => {
      const activeSups = s.filter(sup => sup.is_active);
      setSuppliers(activeSups);

      // Auto-assign default supplier if empty and creating a new product
      if (!product && !form.supplier_id) {
        if (currentDept === 'rice') {
          const rSup = activeSups.find(sup => sup.id === 'sup-rice-bocaue' || sup.name.toLowerCase().includes('bocaue'));
          if (rSup) setForm(f => ({ ...f, supplier_id: rSup.id, supplier_name: rSup.name }));
        } else if (currentDept === 'vegetables') {
          const vSup = activeSups.find(sup => sup.id === 'sup-veg-bagsakan' || sup.name.toLowerCase().includes('bagsakan'));
          if (vSup) setForm(f => ({ ...f, supplier_id: vSup.id, supplier_name: vSup.name }));
        } else if (currentDept === 'groceries') {
          const gSup = activeSups.find(sup => sup.id === 'sup-groc-puregold' || sup.name.toLowerCase().includes('puregold'));
          if (gSup) setForm(f => ({ ...f, supplier_id: gSup.id, supplier_name: gSup.name }));
        }
      }
    }).catch(() => {});
  }, [currentDept]);

  // Handle rice packaging radio button selection
  const handleSelectRicePackaging = (pkg: RicePackagingType) => {
    setRicePackaging(pkg);
    const pData = ricePricing[pkg];
    const isWeight = pkg === 'per_kilo';
    const u = pkg === 'per_kilo' ? 'kg' : (pkg === '5kg' ? 'pack' : 'sako');
    setForm(f => ({
      ...f,
      cost_price: pData.cost,
      selling_price: pData.selling,
      initial_stock: pData.initialStock,
      current_stock: pData.currentStock,
      unit: u,
      sell_by_weight: isWeight,
    }));
  };

  // Handle department change with supplier & unit auto-defaults
  const handleDeptChange = (newDept: string) => {
    const newDeptCats = categories.filter(c => getDeptOfCategory(c) === newDept);
    const firstCatId = newDeptCats[0]?.id || 1;

    let defaultUnit = 'sticks';
    let defaultWeight = false;
    let defSupId = form.supplier_id;
    let defSupName = form.supplier_name;

    if (newDept === 'rice') {
      defaultUnit = ricePackaging === 'per_kilo' ? 'kg' : (ricePackaging === '5kg' ? 'pack' : 'sako');
      defaultWeight = ricePackaging === 'per_kilo';
      const rSup = suppliers.find(s => s.id === 'sup-rice-bocaue' || s.name.toLowerCase().includes('bocaue'));
      if (rSup) { defSupId = rSup.id; defSupName = rSup.name; }
    } else if (newDept === 'vegetables') {
      defaultUnit = 'kg';
      defaultWeight = true;
      const vSup = suppliers.find(s => s.id === 'sup-veg-bagsakan' || s.name.toLowerCase().includes('bagsakan'));
      if (vSup) { defSupId = vSup.id; defSupName = vSup.name; }
    } else if (newDept === 'groceries') {
      defaultUnit = 'pcs';
      defaultWeight = false;
      const gSup = suppliers.find(s => s.id === 'sup-groc-puregold' || s.name.toLowerCase().includes('puregold'));
      if (gSup) { defSupId = gSup.id; defSupName = gSup.name; }
    } else if (newDept === 'barbeque') {
      defaultUnit = 'sticks';
      defaultWeight = false;
      const bSup = suppliers.find(s => s.name.toLowerCase().includes('bbq'));
      if (bSup) { defSupId = bSup.id; defSupName = bSup.name; }
    }

    setForm(f => ({
      ...f,
      business_type: newDept,
      category_id: firstCatId,
      unit: defaultUnit,
      sell_by_weight: defaultWeight,
      supplier_id: defSupId,
      supplier_name: defSupName,
      sku: !product ? generateNextSku(firstCatId, categories, existingProducts) : f.sku,
    }));
  };

  // Handle vegetables unit toggle: kg vs pcs
  const handleSelectVegUnit = (unit: 'kg' | 'pcs') => {
    const isWeight = unit === 'kg';
    setForm(f => ({
      ...f,
      unit: unit,
      sell_by_weight: isWeight,
      initial_stock: isWeight ? f.initial_stock : Math.round(f.initial_stock ?? 0),
      current_stock: isWeight ? f.current_stock : Math.round(f.current_stock ?? 0),
    }));
  };

  async function submitProduct(keepOpen: boolean) {
    if (!form.name.trim() || !form.sku.trim()) {
      setFormError('Product name and SKU are required.');
      return;
    }

    if (!product && !isSupply && !isRice && hasVariants) {
      const validRows = variantRows.filter(r => r.label.trim() && (parseFloat(r.price) || 0) > 0);
      if (validRows.length === 0) {
        setFormError('Please enter at least 1 variant with a Variant Name and Selling Price.');
        return;
      }

      setSaving(true);
      setFormError(null);
      try {
        const baseName = form.name.trim();
        const usedSkus = new Set(existingProducts.map(p => (p.sku || '').toUpperCase()));
        for (let i = 0; i < validRows.length; i++) {
          const row = validRows[i];
          let skuCandidate = generateNextSku(form.category_id, categories, [
            ...existingProducts,
            ...Array.from(usedSkus).map((s, idx) => ({ id: -1000 - idx, sku: s } as Product)),
          ]);
          usedSkus.add(skuCandidate.toUpperCase());

          const costVal = parseFloat(row.cost) || 0;
          const priceVal = parseFloat(row.price) || 0;
          const stockVal = parseFloat(row.stock) || 0;
          const isLast = i === validRows.length - 1;

          await onSave(
            {
              ...form,
              name: `${baseName} - ${row.label.trim()}`,
              sku: skuCandidate,
              cost_price: costVal,
              selling_price: priceVal,
              initial_stock: stockVal,
              current_stock: stockVal,
            },
            keepOpen || !isLast
          );
        }
        showToast(`Saved ${validRows.length} variants for "${baseName}"!`, 'success');
        if (keepOpen) {
          const nextSku = generateNextSku(form.category_id, categories, existingProducts);
          setForm(f => ({
            ...f,
            name: '',
            sku: nextSku,
            description: '',
            cost_price: 0,
            selling_price: 0,
            current_stock: 0,
            initial_stock: 0,
            image_path: null,
          }));
          setImagePreview(null);
          setVariantRows([
            { label: '', cost: '', price: '', stock: '' },
            { label: '', cost: '', price: '', stock: '' },
          ]);
        }
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Save failed');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (!isSupply && (form.selling_price ?? 0) <= 0) {
      setFormError('Selling price is required for Products. For internal supplies/ingredients, choose "Supply" type instead.');
      return;
    }

    let finalName = form.name.trim();
    if (isRice) {
      // Ensure the packaging variant suffix is cleanly formatted
      const base = finalName
        .replace(/\s*-\s*(per\s*kilo|kilo|5kg(\s*pack)?|25kg(\s*sako)?)/gi, '')
        .trim();
      if (ricePackaging === 'per_kilo') {
        finalName = `${base} - per Kilo`;
      } else if (ricePackaging === '5kg') {
        finalName = `${base} - 5kg Pack`;
      } else if (ricePackaging === '25kg') {
        finalName = `${base} - 25kg Sako`;
      }
    }

    setSaving(true);
    setFormError(null);
    try {
      const stockVal = form.current_stock ?? form.initial_stock ?? 0;
      await onSave(
        {
          ...form,
          name: finalName,
          initial_stock: product ? (form.initial_stock ?? stockVal) : stockVal,
          current_stock: stockVal,
        },
        keepOpen
      );
      if (keepOpen) {
        const nextSku = generateNextSku(form.category_id, categories, existingProducts);
        setForm(f => ({
          ...f,
          name: '',
          sku: nextSku,
          description: '',
          cost_price: 0,
          selling_price: 0,
          current_stock: 0,
          initial_stock: 0,
          image_path: null,
        }));
        setImagePreview(null);
        setBundleCost('');
        setBundleQty('');
        showToast(`Saved "${finalName}"! Ready for next item.`, 'success');
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    await submitProduct(false);
  }

  return (
    <AnchoredPopover
      isOpen={true}
      onClose={() => {
        if (!showCameraModal) onClose();
      }}
      width={showAdvanced ? 820 : 620}
      className="bg-surface-800 p-4 max-h-[90dvh] overflow-y-auto"
    >
        <div className="flex items-center justify-between mb-3 pb-2.5 border-b border-surface-700/60">
          <div className="flex items-center gap-3 flex-wrap">
            <h3 className="text-base sm:text-lg font-bold text-surface-100">{product ? 'Edit' : 'New'} {isSupply ? 'Supply / Item' : 'Product'}</h3>
            <div className="inline-flex rounded-xl bg-surface-900 p-0.5 border border-surface-700/70">
              <button
                type="button"
                onClick={() => setForm(f => ({ ...f, item_type: 'product' }))}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                  !isSupply ? 'bg-primary-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z" />
                </svg>
                <span>Product (POS)</span>
              </button>
              <button
                type="button"
                onClick={() => setForm(f => ({ ...f, item_type: 'supply', selling_price: 0 }))}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-all ${
                  isSupply ? 'bg-amber-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" />
                </svg>
                <span>Supply (Internal)</span>
              </button>
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-surface-400 hover:text-surface-200 hover:bg-surface-700 cursor-pointer">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {isSupply && (
          <p className="mb-3 text-[11px] text-amber-400/90 bg-amber-500/10 rounded-lg px-3 py-1.5 border border-amber-500/20 flex items-center gap-1.5">
            <svg className="w-4 h-4 shrink-0 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span><strong>Supply</strong> items do not appear on POS — reserved for ingredients and packaging materials.</span>
          </p>
        )}

        {formError && (
          <div className="mb-3 p-2.5 rounded-lg bg-danger-500/10 border border-danger-500/30 text-danger-500 text-xs">{formError}</div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {/* ── MARITES-STYLE QUICK ADD: Photo + Name + Dept/Category ── */}
          <div className="flex flex-col sm:flex-row gap-3 items-stretch">
            {/* Compact Photo Box */}
            <div
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                const file = e.dataTransfer.files?.[0];
                if (file && file.type.startsWith('image/')) {
                  handleImageFile(file);
                  return;
                }
                const html = e.dataTransfer.getData('text/html');
                if (html) {
                  const match = html.match(/<img[^>]+src=["']([^"']+)["']/i);
                  if (match && match[1]) {
                    handleImageUrl(match[1]);
                    return;
                  }
                }
                const uri = e.dataTransfer.getData('text/uri-list');
                if (uri && (uri.startsWith('http://') || uri.startsWith('https://'))) {
                  handleImageUrl(uri);
                }
              }}
              className={`flex flex-col items-center justify-center gap-1.5 p-2 rounded-xl border transition-all shrink-0 sm:w-32 ${
                isDragging
                  ? 'bg-primary-500/15 border-primary-500 border-dashed'
                  : 'bg-surface-900/60 border-surface-800/60'
              }`}
            >
              <div
                onClick={() => fileInputRef.current?.click()}
                className="relative w-16 h-16 rounded-xl bg-surface-800 border-2 border-dashed border-surface-600 hover:border-primary-500 flex items-center justify-center overflow-hidden group cursor-pointer transition-colors"
                title="Click, drag image, or Ctrl+V paste"
              >
                {imageLoading ? (
                  <div className="w-5 h-5 border-2 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
                ) : imagePreview && isValidImageUrl(imagePreview) ? (
                  <>
                    <img
                      src={imagePreview}
                      alt="Preview"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                      onError={() => {
                        setImagePreview(null);
                        setForm(f => ({ ...f, image_path: null }));
                      }}
                    />
                    <button
                      type="button"
                      onClick={handleRemoveImage}
                      className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 hover:bg-rose-600 text-white flex items-center justify-center cursor-pointer"
                      title="Remove picture"
                    >
                      <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                      </svg>
                    </button>
                  </>
                ) : (
                  <div className="flex flex-col items-center text-surface-400 group-hover:text-primary-400 text-center">
                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                    </svg>
                    <span className="text-[9px] font-bold mt-0.5">Photo / Paste</span>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowCameraModal(true)}
                className="w-full py-1 px-2 rounded-lg bg-surface-800 hover:bg-primary-600 text-surface-300 hover:text-white text-[10px] font-semibold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                title="Open camera to capture product photo"
              >
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
                <span>Camera</span>
              </button>
              {pasteNotice && (
                <span className="text-[9px] font-bold text-emerald-400 text-center leading-tight animate-fade-in">
                  {pasteNotice}
                </span>
              )}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (file) handleImageFile(file);
                }}
                className="hidden"
              />
            </div>

            {/* Name, Dept, Category */}
            <div className="flex-1 space-y-2.5">
              <FormField label="Product Name *">
                <input
                  type="text"
                  value={form.name}
                  onChange={e => setForm(f => ({ ...f, name: e.target.value }))}
                  className="form-input text-sm font-semibold"
                  placeholder={isRice ? "e.g., Buko Pandan" : isVegetables ? "e.g., Kamatis" : "e.g., Pork BBQ, Pancit Canton..."}
                  autoFocus
                  required
                />
              </FormField>

              <div className="grid grid-cols-2 gap-2.5">
                <FormField label="Business Department *">
                  <select
                    value={form.business_type || defaultDept || 'barbeque'}
                    onChange={e => handleDeptChange(e.target.value)}
                    className="form-input text-xs font-bold text-primary-300"
                  >
                    {departments.map(d => (
                      <option key={d.id} value={d.id}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </FormField>

                <FormField label="Category *">
                  <select
                    value={form.category_id}
                    onChange={e => {
                      const newCatId = Number(e.target.value);
                      setForm(f => {
                        const newSku = !product ? generateNextSku(newCatId, categories, existingProducts) : f.sku;
                        return { ...f, category_id: newCatId, sku: newSku };
                      });
                    }}
                    className="form-input text-xs font-medium"
                  >
                    {categories.filter(c => getDeptOfCategory(c) === (form.business_type || defaultDept || 'barbeque')).length === 0 ? (
                      <option value={0}>— No categories —</option>
                    ) : (
                      categories
                        .filter(c => getDeptOfCategory(c) === (form.business_type || defaultDept || 'barbeque'))
                        .map(c => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))
                    )}
                  </select>
                </FormField>
              </div>
            </div>
          </div>

          {/* ── Bigasan Mode Selector (if Rice dept) ── */}
          {isRice && (
            <div className="p-2.5 rounded-xl bg-yellow-500/10 border border-yellow-500/30 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-yellow-300 uppercase tracking-wider flex items-center gap-1.5">
                  <CategoryIcon name="rice" className="w-3.5 h-3.5 text-yellow-400" />
                  <span>Rice Packaging:</span>
                </span>
                <span className="text-[10px] text-yellow-400/80 bg-yellow-500/20 px-2 py-0.5 rounded-full font-semibold">Bigasan Mode</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'per_kilo', label: 'per kilo', desc: 'Decimal (kg)' },
                  { id: '5kg', label: '5kg Pack', desc: 'Whole pcs' },
                  { id: '25kg', label: '25kg Sako', desc: 'Whole pcs' },
                ].map(opt => {
                  const isSelected = ricePackaging === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectRicePackaging(opt.id as RicePackagingType)}
                      className={`p-2 rounded-xl border text-center cursor-pointer transition-all ${
                        isSelected ? 'border-yellow-400 bg-yellow-500/20 text-yellow-200 font-bold' : 'border-surface-800 bg-surface-900/60 text-surface-400 hover:border-surface-600'
                      }`}
                    >
                      <div className="text-xs">{opt.label}</div>
                      <div className="text-[9px] opacity-75">{opt.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* ── Gulayan Mode Selector (if Vegetables dept) ── */}
          {isVegetables && (
            <div className="p-2.5 rounded-xl bg-green-500/10 border border-green-500/30 flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold text-green-300 flex items-center gap-1.5">
                <CategoryIcon name="gulay" className="w-3.5 h-3.5 text-emerald-400" />
                <span>Selling Unit:</span>
              </span>
              <div className="flex gap-1.5">
                <button
                  type="button"
                  onClick={() => handleSelectVegUnit('kg')}
                  className={`px-3 py-1 rounded-lg border text-xs font-bold cursor-pointer ${form.unit === 'kg' ? 'border-green-400 bg-green-500/20 text-green-200' : 'border-surface-800 bg-surface-900 text-surface-400'}`}
                >
                  Per Kilo (kg)
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectVegUnit('pcs')}
                  className={`px-3 py-1 rounded-lg border text-xs font-bold cursor-pointer ${form.unit !== 'kg' ? 'border-green-400 bg-green-500/20 text-green-200' : 'border-surface-800 bg-surface-900 text-surface-400'}`}
                >
                  Pieces / Bundle (pcs)
                </button>
              </div>
            </div>
          )}

          {/* ── Variant Mode Toggle (for non-Rice, new Products) ── */}
          {!product && !isSupply && !isRice && (
            <div className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-surface-900/60 border border-surface-800/60">
              <div className="text-[11px]">
                <span className="font-bold text-surface-200">May Variants / Sizes / Flavors?</span>
                <span className="text-surface-400 ml-1.5 hidden sm:inline">(hal. Regular / Spicy, 100g / 150g — grouped sa POS)</span>
              </div>
              <button
                type="button"
                onClick={() => setHasVariants(v => !v)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors border ${
                  hasVariants
                    ? 'bg-primary-600 text-white border-primary-500'
                    : 'bg-surface-800 text-surface-300 border-surface-700 hover:bg-surface-700'
                }`}
              >
                {hasVariants ? '✓ Variants Enabled' : '+ Add Variants'}
              </button>
            </div>
          )}

          {/* ── VARIANT ROWS BUILDER OR SINGLE CORE NUMBERS ── */}
          {!product && !isSupply && !isRice && hasVariants ? (
            <div className="p-2.5 rounded-xl bg-surface-900/60 border border-primary-500/30 space-y-2">
              <div className="grid grid-cols-12 gap-1.5 text-[10px] font-bold text-surface-400 uppercase px-1">
                <span className="col-span-5">Variant / Size / Flavor *</span>
                <span className="col-span-2">Puhunan (₱)</span>
                <span className="col-span-2">Presyo (₱) *</span>
                <span className="col-span-2">Stock</span>
                <span className="col-span-1"></span>
              </div>
              <div className="space-y-1.5 max-h-40 overflow-y-auto pr-0.5">
                {variantRows.map((row, idx) => (
                  <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                    <input
                      type="text"
                      value={row.label}
                      onChange={e => {
                        const val = e.target.value;
                        setVariantRows(prev => prev.map((r, i) => i === idx ? { ...r, label: val } : r));
                      }}
                      placeholder={idx === 0 ? 'e.g. Regular (Green) 150g' : 'e.g. Spicy (Red) 150g'}
                      className="col-span-5 form-input text-xs py-1"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={row.cost}
                      onChange={e => {
                        const val = e.target.value;
                        setVariantRows(prev => prev.map((r, i) => i === idx ? { ...r, cost: val } : r));
                      }}
                      placeholder="0.00"
                      className="col-span-2 form-input text-xs py-1"
                    />
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={row.price}
                      onChange={e => {
                        const val = e.target.value;
                        setVariantRows(prev => prev.map((r, i) => i === idx ? { ...r, price: val } : r));
                      }}
                      placeholder="0.00"
                      className="col-span-2 form-input text-xs py-1 font-bold text-emerald-300"
                    />
                    <input
                      type="number"
                      min="0"
                      value={row.stock}
                      onChange={e => {
                        const val = e.target.value;
                        setVariantRows(prev => prev.map((r, i) => i === idx ? { ...r, stock: val } : r));
                      }}
                      placeholder="0"
                      className="col-span-2 form-input text-xs py-1"
                    />
                    <button
                      type="button"
                      disabled={variantRows.length <= 1}
                      onClick={() => setVariantRows(prev => prev.filter((_, i) => i !== idx))}
                      className="col-span-1 h-7 rounded-lg bg-surface-800 hover:bg-rose-500/20 text-surface-400 hover:text-rose-400 disabled:opacity-30 flex items-center justify-center cursor-pointer text-xs"
                      title="Remove variant row"
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setVariantRows(prev => [...prev, { label: '', cost: '', price: '', stock: '' }])}
                className="w-full py-1 rounded-lg bg-surface-800 hover:bg-surface-750 text-primary-300 text-[11px] font-bold border border-surface-700 cursor-pointer"
              >
                + Add Another Variant Row
              </button>
            </div>
          ) : (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 p-2.5 rounded-xl bg-surface-900/50 border border-surface-800/60">
            <FormField label="Puhunan / Cost (₱) *">
              <input
                type="number"
                step="0.01"
                min="0"
                value={form.cost_price === 0 ? '' : form.cost_price}
                placeholder="0.00"
                onFocus={e => e.target.select()}
                onClick={e => (e.target as HTMLInputElement).select()}
                onChange={e => {
                  const val = e.target.value === '' ? 0 : parseFloat(e.target.value) || 0;
                  setForm(f => ({ ...f, cost_price: val }));
                  if (isRice) {
                    setRicePricing(prev => ({
                      ...prev,
                      [ricePackaging]: { ...prev[ricePackaging], cost: val },
                    }));
                  }
                }}
                className="form-input text-xs font-bold"
                required
              />
            </FormField>

            {isSupply ? (
              <FormField label="Selling Price">
                <div className="form-input bg-surface-900/60 text-surface-500 italic text-xs flex items-center">
                  Not for POS
                </div>
              </FormField>
            ) : (
              <FormField label="Presyo / Price (₱) *">
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={form.selling_price === 0 ? '' : form.selling_price}
                  placeholder="0.00"
                  onFocus={e => e.target.select()}
                  onClick={e => (e.target as HTMLInputElement).select()}
                  onChange={e => {
                    const val = e.target.value === '' ? 0 : parseFloat(e.target.value) || 0;
                    setForm(f => ({ ...f, selling_price: val }));
                    if (isRice) {
                      setRicePricing(prev => ({
                        ...prev,
                        [ricePackaging]: { ...prev[ricePackaging], selling: val },
                      }));
                    }
                  }}
                  className="form-input text-xs font-bold text-emerald-300"
                  required
                />
              </FormField>
            )}

            <FormField label={`Stock (${form.unit || 'pcs'})`}>
              <input
                type="number"
                step={(isRice && ricePackaging === 'per_kilo') || (isVegetables && form.unit === 'kg') ? "0.01" : "1"}
                min="0"
                value={form.current_stock === 0 ? '' : (form.current_stock ?? 0)}
                placeholder="0"
                onFocus={e => e.target.select()}
                onClick={e => (e.target as HTMLInputElement).select()}
                onChange={e => {
                  const val = e.target.value === '' ? 0 : parseFloat(e.target.value) || 0;
                  setForm(f => ({
                    ...f,
                    current_stock: val,
                    initial_stock: product ? f.initial_stock : val,
                  }));
                  if (isRice) {
                    setRicePricing(prev => ({
                      ...prev,
                      [ricePackaging]: { ...prev[ricePackaging], currentStock: val, initialStock: product ? prev[ricePackaging].initialStock : val },
                    }));
                  }
                }}
                className="form-input text-xs font-bold"
              />
            </FormField>
          </div>
          )}

          {/* Live Profit / Tubo Strip */}
          {!isSupply && form.selling_price > 0 && form.cost_price > 0 && (
            <div className="text-[11px] font-bold text-emerald-400 flex items-center justify-between px-3 py-1.5 bg-emerald-500/10 border border-emerald-500/20 rounded-xl">
              <span>Tubo per {form.unit || 'pc'}: {formatCurrency(form.selling_price - form.cost_price)}</span>
              <span className="bg-emerald-500/20 px-2 py-0.5 rounded-full text-emerald-300">
                +{(((form.selling_price - form.cost_price) / form.selling_price) * 100).toFixed(1)}% margin
              </span>
            </div>
          )}

          {/* ── Progressive Disclosure Toggle (Marites-style More Options) ── */}
          <button
            type="button"
            onClick={() => setShowAdvanced(v => !v)}
            className="w-full py-1.5 px-3 rounded-xl bg-surface-900/70 hover:bg-surface-900 border border-surface-700/60 text-surface-300 text-[11px] font-semibold flex items-center justify-between cursor-pointer transition-colors"
          >
            <span>
              More Options (SKU, Price Tiers, Bulk Calc, Supplier, Unit, Par)
              {(form.price_tiers?.length ?? 0) > 0 && (
                <span className="ml-1.5 px-1.5 py-0.2 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                  {form.price_tiers!.length} tier{form.price_tiers!.length > 1 ? 's' : ''}
                </span>
              )}
            </span>
            <span className="text-primary-400 font-bold">{showAdvanced ? 'Hide ▲' : 'Show ▾'}</span>
          </button>

          {/* ── ADVANCED SECTION (Hidden by default for fast non-techy entry) ── */}
          {showAdvanced && (
            <div className="p-3 rounded-xl bg-surface-900/60 border border-surface-700/50 space-y-2.5 animate-fade-in">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <FormField label="SKU (Auto)">
                  <div className="flex gap-1">
                    <input
                      type="text"
                      value={form.sku}
                      onChange={e => setForm(f => ({ ...f, sku: e.target.value.toUpperCase() }))}
                      className="form-input flex-1 font-mono uppercase text-xs"
                      required
                    />
                    {!product && (
                      <button
                        type="button"
                        onClick={() => setForm(f => ({ ...f, sku: generateNextSku(f.category_id, categories, existingProducts) }))}
                        className="px-2 rounded-lg bg-surface-700 hover:bg-surface-600 text-surface-200 text-[10px] font-semibold cursor-pointer"
                        title="Regenerate SKU"
                      >
                        Auto
                      </button>
                    )}
                  </div>
                </FormField>

                <FormField label="Supplier">
                  <select
                    value={form.supplier_id ?? ''}
                    onChange={e => {
                      const sid = e.target.value;
                      const sup = suppliers.find(s => s.id === sid);
                      setForm(f => ({ ...f, supplier_id: sid, supplier_name: sup?.name ?? '' }));
                    }}
                    className="form-input text-xs"
                  >
                    <option value="">— In-house / None —</option>
                    {suppliers.map(s => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </FormField>

                {!isRice && !isVegetables ? (
                  <FormField label="Unit">
                    <select
                      value={form.unit || (isGroceries ? 'pcs' : 'sticks')}
                      onChange={e => setForm(f => ({ ...f, unit: e.target.value }))}
                      className="form-input text-xs cursor-pointer"
                    >
                      <option value="pcs">pcs (Piraso)</option>
                      <option value="pack">pack (Balot)</option>
                      <option value="sticks">sticks (Tuhog)</option>
                      <option value="bottle">bottle (Bote)</option>
                      <option value="can">can / lata</option>
                      <option value="box">box (Kahon)</option>
                    </select>
                  </FormField>
                ) : (
                  <FormField label="Target Par Stock">
                    <input
                      type="number"
                      min="0"
                      value={form.target_stock === 0 ? '' : (form.target_stock ?? 20)}
                      onChange={e => setForm(f => ({ ...f, target_stock: parseFloat(e.target.value) || 0 }))}
                      className="form-input text-xs"
                    />
                  </FormField>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {!isRice && !isVegetables && (
                  <FormField label="Target Par">
                    <input
                      type="number"
                      min="0"
                      value={form.target_stock === 0 ? '' : (form.target_stock ?? 20)}
                      onChange={e => setForm(f => ({ ...f, target_stock: parseFloat(e.target.value) || 0 }))}
                      className="form-input text-xs"
                    />
                  </FormField>
                )}
                <FormField label="Low Stock Limit">
                  <input
                    type="number"
                    min="0"
                    value={form.low_stock_threshold === 0 ? '' : (form.low_stock_threshold ?? 5)}
                    onChange={e => setForm(f => ({ ...f, low_stock_threshold: parseFloat(e.target.value) || 0 }))}
                    className="form-input text-xs"
                  />
                </FormField>
                {!isRice && !isVegetables && (
                  <>
                    <FormField label="Bulk Cost (₱)">
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={bundleCost}
                        onChange={e => {
                          const val = e.target.value === '' ? '' : parseFloat(e.target.value) || 0;
                          setBundleCost(val);
                          if (val !== '' && typeof bundleQty === 'number' && bundleQty > 0) {
                            setForm(f => ({ ...f, cost_price: parseFloat((val / bundleQty).toFixed(2)) }));
                          }
                        }}
                        placeholder="e.g. 235"
                        className="form-input text-xs"
                      />
                    </FormField>
                    <FormField label="Qty in Pack">
                      <input
                        type="number"
                        min="1"
                        value={bundleQty}
                        onChange={e => {
                          const val = e.target.value === '' ? '' : parseInt(e.target.value) || 0;
                          setBundleQty(val);
                          if (val !== '' && val > 0 && typeof bundleCost === 'number' && bundleCost > 0) {
                            setForm(f => ({
                              ...f,
                              cost_price: parseFloat((bundleCost / val).toFixed(2)),
                              current_stock: f.current_stock === 0 ? val : f.current_stock,
                              initial_stock: f.initial_stock === 0 ? val : f.initial_stock,
                            }));
                          }
                        }}
                        placeholder="e.g. 12"
                        className="form-input text-xs"
                      />
                    </FormField>
                  </>
                )}
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center gap-2.5">
                <input
                  type="text"
                  value={form.description ?? ''}
                  onChange={e => setForm(f => ({ ...f, description: e.target.value }))}
                  className="form-input text-xs flex-1"
                  placeholder="Optional notes or description..."
                />
                <label className="flex items-center gap-2 cursor-pointer shrink-0">
                  <input type="checkbox" checked={form.is_active ?? true} onChange={e => setForm(f => ({ ...f, is_active: e.target.checked }))} className="w-4 h-4 rounded bg-surface-700 border-surface-600 text-primary-600" />
                  <span className="text-surface-200 text-xs">{isSupply ? 'Active in Inventory' : 'Active in POS'}</span>
                </label>
              </div>

              {/* ── Marites-Style Quantity Price Tiers (Buy More, Save More) ── */}
              {!isSupply && (
                <div className="pt-2 border-t border-surface-800/80 space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-emerald-300">
                      Price Tiers (Bulk / Buy More Save More)
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setForm(f => ({
                          ...f,
                          price_tiers: [...(f.price_tiers || []), { min_qty: 5, price: Math.max(0, (f.selling_price || 0) - 2) }],
                        }))
                      }
                      className="px-2 py-0.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/30 text-[10px] font-bold cursor-pointer"
                    >
                      + Add Tier
                    </button>
                  </div>
                  {(form.price_tiers || []).length === 0 ? (
                    <p className="text-[10px] text-surface-500">
                      Optional: Maglagay ng mas mababang presyo pag maramihan (hal. 5+ pcs @ ₱23, 12+ pcs @ ₱20).
                    </p>
                  ) : (
                    <div className="space-y-1">
                      {(form.price_tiers || []).map((tier, tIdx) => (
                        <div key={tIdx} className="grid grid-cols-12 gap-1.5 items-center">
                          <div className="col-span-5 flex items-center gap-1.5">
                            <span className="text-[10px] text-surface-400 shrink-0">Min Qty:</span>
                            <input
                              type="number"
                              min="2"
                              step={form.unit === 'kg' ? '0.5' : '1'}
                              value={tier.min_qty || ''}
                              onChange={e => {
                                const v = parseFloat(e.target.value) || 0;
                                setForm(f => ({
                                  ...f,
                                  price_tiers: (f.price_tiers || []).map((t, i) => (i === tIdx ? { ...t, min_qty: v } : t)),
                                }));
                              }}
                              className="form-input text-xs py-1 flex-1"
                            />
                          </div>
                          <div className="col-span-6 flex items-center gap-1.5">
                            <span className="text-[10px] text-surface-400 shrink-0">Presyo (₱):</span>
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              value={tier.price || ''}
                              onChange={e => {
                                const v = parseFloat(e.target.value) || 0;
                                setForm(f => ({
                                  ...f,
                                  price_tiers: (f.price_tiers || []).map((t, i) => (i === tIdx ? { ...t, price: v } : t)),
                                }));
                              }}
                              className="form-input text-xs py-1 font-bold text-emerald-300 flex-1"
                            />
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              setForm(f => ({
                                ...f,
                                price_tiers: (f.price_tiers || []).filter((_, i) => i !== tIdx),
                              }))
                            }
                            className="col-span-1 h-7 rounded-lg bg-surface-800 hover:bg-rose-500/20 text-surface-400 hover:text-rose-400 flex items-center justify-center cursor-pointer text-xs"
                            title="Remove tier"
                          >
                            ×
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex gap-2 pt-2 border-t border-surface-700/60">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-xl bg-surface-700 text-surface-200 text-xs font-semibold hover:bg-surface-600 transition-colors cursor-pointer">
              Cancel
            </button>
            {!product && (
              <button
                type="button"
                disabled={saving}
                onClick={() => submitProduct(true)}
                className="px-3.5 py-2 rounded-xl bg-surface-700 hover:bg-surface-600 text-primary-300 border border-primary-500/30 text-xs font-bold disabled:opacity-50 transition-colors cursor-pointer"
              >
                Save & Add Next
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className={`flex-1 px-4 py-2 rounded-xl text-white text-xs font-bold disabled:opacity-50 transition-colors cursor-pointer shadow-lg ${
                isSupply
                  ? 'bg-amber-600 hover:bg-amber-500 shadow-amber-600/20'
                  : 'bg-primary-600 hover:bg-primary-500 shadow-primary-600/20'
              }`}
            >
              {saving ? 'Saving...' : product ? `Update ${isSupply ? 'Supply' : 'Product'}` : `Save ${isSupply ? 'Supply' : 'Product'}`}
            </button>
          </div>
        </form>

        <ProductCameraCaptureModal
          isOpen={showCameraModal}
          onClose={() => setShowCameraModal(false)}
          onCapture={handleImageFile}
        />
    </AnchoredPopover>
  );
}

function FormField({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-xs font-medium text-surface-300 mb-1">{label}</label>
      {children}
      {hint && <p className="text-[10px] text-surface-400 mt-1 leading-tight">{hint}</p>}
    </div>
  );
}
