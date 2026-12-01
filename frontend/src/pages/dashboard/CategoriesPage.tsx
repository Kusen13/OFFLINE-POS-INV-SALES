import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
/**
 * Categories Page - Category management with CRUD and Dynamic Business Line Scoping
 * 
 * Strict Department Isolation:
 * - NO "Lahat" button: Every view is strictly scoped to one Business Line at a time
 * - Custom Business Lines support (e.g. Kapehan, Bakery) via [ + Bagong Negosyo ]
 * - Auto-preselects active Business Department when creating a new category
 */

import { useState, useEffect, useMemo, useCallback } from 'react';
import { fetchCategories, createCategory, updateCategory, deleteCategory } from '../../api/endpoints';
import { replaceAllCategories, getAllCategories, saveLocalCategory, deleteLocalCategory } from '../../db/productRepository';
import { addPendingMutation, removeMutationByTempId } from '../../db/mutationRepository';
import { useSyncStore } from '../../features/sync/syncStore';
import type { Category, BusinessType, BusinessDepartment } from '../../types/product';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import { BusinessDepartmentModal } from '../../components/categories/BusinessDepartmentModal';
import { showToast, confirmAction } from '../../utils/uiFeedback';
import { AnchoredPopover } from '../../components/common/AnchoredPopover';
import { CategoryIcon } from '../../components/common/CategoryIcon';

export function CategoriesPage() {
  const [categories, setCategories] = useState<(Category & { is_pending?: boolean })[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Category | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<Category | null>(null);

  // Dynamic Business Departments
  const [departments, setDepartments] = useState<BusinessDepartment[]>(() => getAllBusinessDepartments());
  const [selectedDept, setSelectedDept] = useState<BusinessType>('barbeque');
  const [showDeptModal, setShowDeptModal] = useState(false);
  const [deptToEdit, setDeptToEdit] = useState<BusinessDepartment | null>(null);

  // Listen for dynamic business line updates (from modal or other tabs)
  useEffect(() => {
    const handleDeptUpdated = () => {
      const updated = getAllBusinessDepartments();
      setDepartments(updated);
    };
    window.addEventListener('pos_departments_updated', handleDeptUpdated);
    return () => window.removeEventListener('pos_departments_updated', handleDeptUpdated);
  }, []);

  const loadCategories = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchCategories(true);
      await replaceAllCategories(res.data);
      const localAll = await getAllCategories();
      const pendingItems = localAll.filter(c => c.id < 0 || c.is_pending);
      setCategories([...pendingItems, ...res.data]);
    } catch {
      // Fallback to local IndexedDB
      try {
        const local = await getAllCategories();
        setCategories(local);
      } catch (localErr) {
        setError(localErr instanceof Error ? localErr.message : 'Failed to load categories');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCategories();
  }, [loadCategories]);

  async function handleSave(data: { name: string; business_type: BusinessType; description: string; sort_order: number }) {
    try {
      if (editing) {
        if (editing.id > 0) {
          try {
            await updateCategory(editing.id, data);
            await saveLocalCategory({ ...editing, ...data });
          } catch {
            await saveLocalCategory({ ...editing, ...data, is_pending: true });
            await addPendingMutation({
              entity: 'category',
              action: 'update',
              payload: data,
              entityId: editing.id,
            });
            setNoticeMsg('Updated offline! It will sync automatically when connected to the laptop.');
          }
        } else {
          // Editing offline-created item
          await saveLocalCategory({ ...editing, ...data, is_pending: true });
          setNoticeMsg('Updated offline! It will sync automatically when connected to the laptop.');
        }
      } else {
        // Create category
        try {
          const res = await createCategory(data);
          if (res.data) {
            await saveLocalCategory(res.data);
          }
        } catch {
          const tempId = -Date.now();
          const newCat: Category & { is_pending?: boolean } = {
            id: tempId,
            name: data.name,
            business_type: data.business_type,
            description: data.description,
            sort_order: data.sort_order,
            is_active: true,
            product_count: 0,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            is_pending: true,
          };
          await saveLocalCategory(newCat);
          await addPendingMutation({
            entity: 'category',
            action: 'create',
            payload: data,
            tempId,
          });
          setNoticeMsg('Saved offline! It will sync automatically when connected to the laptop.');
        }
      }
      useSyncStore.getState().refreshCounts();
    } catch (err) {
      console.error('Save category error:', err);
    } finally {
      setShowForm(false);
      setEditing(null);
      loadCategories();
    }
  }

  async function handleDelete() {
    if (!deleteConfirm) return;
    try {
      if (deleteConfirm.id > 0) {
        try {
          await deleteCategory(deleteConfirm.id);
          await deleteLocalCategory(deleteConfirm.id);
        } catch {
          await deleteLocalCategory(deleteConfirm.id);
          await addPendingMutation({
            entity: 'category',
            action: 'delete',
            payload: {},
            entityId: deleteConfirm.id,
          });
          setNoticeMsg('Deleted offline! It will sync automatically when connected to the laptop.');
        }
      } else {
        await deleteLocalCategory(deleteConfirm.id);
        await removeMutationByTempId(deleteConfirm.id);
      }
      useSyncStore.getState().refreshCounts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setDeleteConfirm(null);
      loadCategories();
    }
  }

  const [search, setSearch] = useState('');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(() =>
    typeof window !== 'undefined' && window.innerWidth < 1024 ? 'cards' : 'table'
  );

  // Helper to resolve business department of a category (defaulting by legacy names if unset)
  const getDeptOfCategory = useCallback((cat: Category): BusinessType => {
    if (cat.business_type) return cat.business_type;
    const n = cat.name.toLowerCase();
    if (n.includes('bbq') || n.includes('ihaw') || n.includes('barbeque')) return 'barbeque';
    if (n.includes('rice') || n.includes('bigas')) return 'rice';
    if (n.includes('gulay') || n.includes('vegetable')) return 'vegetables';
    return 'groceries';
  }, []);

  // User preference: default to only listing categories that have products!
  const [onlyWithProducts, setOnlyWithProducts] = useState(true);
  const [cleaningUp, setCleaningUp] = useState(false);

  // Strict Department Scoping (No "Lahat" button)
  const allDeptCategories = useMemo(() => {
    return categories.filter(c => getDeptOfCategory(c) === selectedDept);
  }, [categories, selectedDept, getDeptOfCategory]);

  const deptCategories = useMemo(() => {
    if (!onlyWithProducts) return allDeptCategories;
    return allDeptCategories.filter(c => (c.product_count ?? 0) > 0);
  }, [allDeptCategories, onlyWithProducts]);

  const filteredCategories = useMemo(() => {
    if (!search.trim()) return deptCategories;
    const q = search.toLowerCase();
    return deptCategories.filter(c =>
      c.name.toLowerCase().includes(q) || (c.description && c.description.toLowerCase().includes(q))
    );
  }, [deptCategories, search]);

  const totalProducts = allDeptCategories.reduce((sum, c) => sum + (c.product_count ?? 0), 0);
  const activeCount = allDeptCategories.filter(c => (c.product_count ?? 0) > 0).length;
  const emptyCategoriesInDept = allDeptCategories.filter(c => (c.product_count ?? 0) === 0);
  const activeDeptInfo = departments.find(d => d.id === selectedDept) || departments[0];

  async function handleCleanupEmptyCategories() {
    if (emptyCategoriesInDept.length === 0) {
      showToast('No empty categories found in ' + activeDeptInfo?.label, 'info');
      return;
    }
    const ok = await confirmAction({
      title: 'Remove Empty Categories?',
      message: `Are you sure you want to remove ${emptyCategoriesInDept.length} empty categories with no products in ${activeDeptInfo?.label}?`,
      confirmLabel: 'Remove',
      variant: 'danger',
    });
    if (!ok) {
      return;
    }
    setCleaningUp(true);
    try {
      for (const cat of emptyCategoriesInDept) {
        if (cat.id > 0) {
          try {
            await deleteCategory(cat.id);
          } catch (_) {}
        }
        await deleteLocalCategory(cat.id);
      }
      setNoticeMsg(`Successfully removed ${emptyCategoriesInDept.length} empty categories without products!`);
      await loadCategories();
      useSyncStore.getState().refreshCounts();
    } catch (err) {
      showToast('Failed to delete empty categories: ' + String(err), 'error');
    } finally {
      setCleaningUp(false);
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col space-y-2.5 sm:space-y-3.5 animate-fade-in">
      {/* ── ROW 1: Standard Compact Page Header ── */}
      <div className="flex-shrink-0 flex items-center justify-between gap-2 flex-wrap sm:flex-nowrap">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <h1 className="text-sm sm:text-base font-extrabold text-surface-100 tracking-tight flex items-center gap-1.5 whitespace-nowrap">
            <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
            </svg>
            <span>Categories & Departments</span>
          </h1>

          {/* Inlined Scope Tabs */}
          <div className="inline-flex items-center bg-surface-900/80 p-0.5 rounded-lg border border-surface-800/50 shrink-0">
            <button
              type="button"
              onClick={() => setOnlyWithProducts(false)}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                !onlyWithProducts ? 'bg-surface-700 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              All ({allDeptCategories.length})
            </button>
            <button
              type="button"
              onClick={() => setOnlyWithProducts(true)}
              className={`px-2 py-0.5 rounded text-[10px] font-bold transition-all cursor-pointer whitespace-nowrap ${
                onlyWithProducts ? 'bg-emerald-600 text-white shadow-xs' : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              Active ({activeCount})
            </button>
          </div>
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-1.5 shrink-0 ml-auto">
          {emptyCategoriesInDept.length > 0 && (
            <button
              onClick={handleCleanupEmptyCategories}
              disabled={cleaningUp}
              className="h-7 px-2.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shadow-xs flex items-center gap-1"
              title="Remove empty categories without products"
            >
              <span>Clean Empty ({emptyCategoriesInDept.length})</span>
            </button>
          )}

          <button
            onClick={() => setShowDeptModal(true)}
            className="h-7 px-2.5 rounded-lg bg-surface-850 hover:bg-surface-800 text-surface-200 border border-surface-800/70 text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shadow-xs flex items-center gap-1"
            title="Manage Business Lines & Departments"
          >
            <span>Business Lines</span>
          </button>

          <button
            onClick={() => { setEditing(null); setShowForm(true); }}
            className="h-7 px-3 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-[11px] font-semibold shadow-xs transition-all cursor-pointer whitespace-nowrap flex items-center gap-1 active:scale-95"
          >
            <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
            </svg>
            <span>Add Category</span>
          </button>
        </div>
      </div>

      {noticeMsg && (
        <div className="flex-shrink-0 bg-primary-500/10 border border-primary-500/30 rounded-xl px-3 py-2 flex items-center justify-between text-xs text-primary-300 font-medium">
          <span>{noticeMsg}</span>
          <button onClick={() => setNoticeMsg(null)} className="text-surface-400 hover:text-white ml-2 cursor-pointer p-0.5">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>
      )}

      {error && (
        <div className="flex-shrink-0 bg-danger-500/10 border border-danger-500/30 rounded-xl p-3">
          <p className="text-danger-500 text-xs sm:text-sm flex items-center gap-1.5">
            <svg className="w-4 h-4 text-danger-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>{error}</span>
          </p>
        </div>
      )}

      {/* ── ROW 2: Standard Business Filter Ribbon ── */}
      <div className="flex-shrink-0">
        <BusinessFilterRibbon
          selectedBusiness={selectedDept}
          showAllOption={false}
          onSelectBusiness={(deptId) => setSelectedDept(deptId as any)}
        />
      </div>

      {/* ── ROW 3: Responsive Search & Inlined Metrics Bar (No clipping) ── */}
      <div className="flex-shrink-0 flex items-center gap-1.5 flex-wrap">
        <div className="relative flex-1 min-w-[130px] max-w-xs">
          <svg className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={`Search categories in ${activeDeptInfo?.label || 'Department'}...`}
            className="w-full h-7 pl-7 pr-3 text-[11px] rounded-lg bg-surface-900/80 border border-surface-800/50 text-surface-100 placeholder-surface-500 focus:outline-none focus:border-primary-500"
          />
        </div>

        {/* Inlined Metrics Pills */}
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Total</span>
          <span className="text-surface-100 font-mono">{allDeptCategories.length} Categories</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
          <span className="text-surface-400">Active</span>
          <span className="text-emerald-400 font-mono">{activeCount}</span>
        </span>
        <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden sm:flex">
          <span className="text-surface-400">Products</span>
          <span className="text-primary-400 font-mono">{totalProducts}</span>
        </span>

        {/* Inlined View Switcher (Cards vs Table) */}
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
{/* Main Table / Cards Card Container */}
      <div className="flex-1 min-h-[240px] sm:min-h-0 bg-surface-800/50 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-sm">
        {/* Content Container */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {loading ? (
            <div className="flex-1 min-h-0 flex items-center justify-center py-16">
              <div className="flex flex-col items-center gap-2">
                <div className="w-8 h-8 border-3 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
                <p className="text-xs text-surface-400">Loading categories...</p>
              </div>
            </div>
          ) : filteredCategories.length === 0 ? (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center py-12 text-center p-4">
              <div className="w-10 h-10 rounded-full bg-surface-800 text-surface-400 flex items-center justify-center mb-2">
                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                </svg>
              </div>
              <p className="text-surface-300 font-medium text-xs sm:text-sm">
                {search ? 'No categories found' : `No categories registered for ${activeDeptInfo?.label}`}
              </p>
              <p className="text-surface-500 text-[11px] mt-0.5 mb-3">
                {search ? 'Try using a different search keyword' : `Add your first category for ${activeDeptInfo?.label}`}
              </p>
              {!search && (
                <button
                  onClick={() => { setEditing(null); setShowForm(true); }}
                  className="px-3.5 py-1.5 rounded-lg bg-primary-600 text-white text-xs font-semibold hover:bg-primary-500 transition-colors cursor-pointer"
                >
                  + Add Category to {activeDeptInfo?.label}
                </button>
              )}
            </div>
          ) : viewMode === 'cards' ? (
            /* Cards View */
            <div className="p-3 sm:p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {filteredCategories.map(cat => (
                <div
                  key={cat.id}
                  className="bg-surface-900/60 rounded-xl p-3.5 border border-surface-800/40 hover:border-primary-500/40 transition-all flex flex-col justify-between group shadow-xs"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <h4 className="text-sm font-bold text-surface-100 group-hover:text-primary-400 transition-colors truncate">
                            {cat.name}
                          </h4>
                          {(cat.is_pending || cat.id < 0) && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30">
                              Pending Sync
                            </span>
                          )}
                        </div>
                        {cat.description ? (
                          <p className="text-surface-400 text-xs mt-1 line-clamp-2">{cat.description}</p>
                        ) : (
                          <p className="text-surface-500 text-xs mt-1 italic">No description</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          onClick={() => { setEditing(cat); setShowForm(true); }}
                          className="p-1.5 rounded-lg text-surface-300 hover:text-primary-400 bg-surface-800 hover:bg-surface-700 border border-surface-800/40 transition-colors cursor-pointer"
                          title="Edit Category"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                          </svg>
                        </button>
                        <button
                          onClick={() => setDeleteConfirm(cat)}
                          className="p-1.5 rounded-lg text-surface-300 hover:text-danger-400 bg-surface-800 hover:bg-surface-700 border border-surface-800/40 transition-colors cursor-pointer"
                          title="Delete Category"
                        >
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
                          </svg>
                        </button>
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-surface-800/40 text-[11px]">
                    <span className="px-2 py-0.5 rounded-md bg-primary-500/10 text-primary-400 font-semibold border border-primary-500/20">
                      {cat.product_count ?? 0} products
                    </span>
                    <span className="text-surface-400 font-medium">
                      Order: <strong className="text-surface-200">{cat.sort_order}</strong>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* Table View */
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="sticky top-0 bg-surface-900/95 z-10 backdrop-blur-xs border-b border-surface-800/70 text-[10px] font-bold text-surface-400 uppercase tracking-wider">
                    <th className="px-3 py-2 w-16 text-center hidden md:table-cell">Order</th>
                    <th className="px-3 py-2">Category Name</th>
                    <th className="px-3 py-2 hidden md:table-cell">Business Line</th>
                    <th className="px-3 py-2 hidden lg:table-cell">Description</th>
                    <th className="px-3 py-2 text-center">Products</th>
                    <th className="px-3 py-2 text-center hidden sm:table-cell">Status</th>
                    <th className="px-3 py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-700/40 font-medium text-surface-200">
                  {filteredCategories.map(cat => {
                    const dept = departments.find(d => d.id === getDeptOfCategory(cat));
                    return (
                      <tr key={cat.id} className="hover:bg-surface-700/30 transition-colors">
                        <td className="px-3 py-2 text-center text-surface-400 font-mono hidden md:table-cell">
                          {cat.sort_order}
                        </td>
                        <td className="px-2.5 sm:px-3 py-2 font-bold text-surface-100 max-w-[155px] sm:max-w-none">
                          <div className="truncate">{cat.name}</div>
                          <div className="md:hidden text-[10px] font-normal text-surface-400 mt-0.5 truncate">
                            #{cat.sort_order} • {dept?.label || cat.business_type} • {(cat.is_pending || cat.id < 0) ? 'Pending' : 'Active'}
                          </div>
                        </td>
                        <td className="px-3 py-2 hidden md:table-cell">
                          <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold border ${dept?.badgeBg || 'bg-surface-700 text-surface-300 border-surface-600'}`}>
                            <span>{dept?.label || cat.business_type}</span>
                          </span>
                        </td>
                        <td className="px-3 py-2 text-surface-400 max-w-xs truncate hidden lg:table-cell">
                          {cat.description || <span className="italic text-surface-600">—</span>}
                        </td>
                        <td className="px-3 py-2 text-center">
                          <span className="px-2 py-0.5 rounded-md bg-primary-500/10 text-primary-400 font-bold border border-primary-500/20">
                            {cat.product_count ?? 0}
                          </span>
                        </td>
                        <td className="px-3 py-2 text-center hidden sm:table-cell">
                          {(cat.is_pending || cat.id < 0) ? (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30 whitespace-nowrap">
                              Pending Sync
                            </span>
                          ) : (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 whitespace-nowrap">
                              Active
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              onClick={() => { setEditing(cat); setShowForm(true); }}
                              className="p-1 rounded text-surface-300 hover:text-primary-400 hover:bg-surface-700 transition-colors cursor-pointer"
                              title="Edit Category"
                            >
                              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                              </svg>
                            </button>
                            <button
                              onClick={() => setDeleteConfirm(cat)}
                              className="p-1 rounded text-surface-300 hover:text-danger-400 hover:bg-surface-700 transition-colors cursor-pointer"
                              title="Delete Category"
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
            </div>
          )}
        </div>

        {/* Pinned Card Footer */}
        <div className="flex-shrink-0 px-3 py-2 bg-surface-900/90 border-t border-surface-800/40 flex items-center justify-between text-[11px] text-surface-400">
          <span className="truncate">
            {activeDeptInfo?.label} Categories: <strong className="text-surface-200">{filteredCategories.length}</strong>
          </span>
          <span className="truncate ml-2">
            Total Products: <strong className="text-primary-400">{totalProducts}</strong>
          </span>
        </div>
      </div>

      {/* Form modal */}
      {showForm && (
        <CategoryFormModal
          category={editing}
          defaultDept={selectedDept}
          departments={departments}
          onSave={handleSave}
          onClose={() => { setShowForm(false); setEditing(null); }}
        />
      )}

      {/* Business Department Management Modal */}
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
            if (activeId) setSelectedDept(activeId);
            setDeptToEdit(null);
          }}
        />
      )}

      {/* Delete confirmation */}
      <AnchoredPopover
        isOpen={Boolean(deleteConfirm)}
        onClose={() => setDeleteConfirm(null)}
        width={310}
        className="space-y-3"
      >
        {deleteConfirm && (
          <>
            <h3 className="text-sm font-bold text-surface-100">Delete Category?</h3>
            <p className="text-surface-400 text-xs">
              Delete <strong className="text-surface-200">{deleteConfirm.name}</strong>? Products in this category will become uncategorized.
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

function CategoryFormModal({ category, defaultDept, departments, onSave, onClose }: {
  category: Category | null;
  defaultDept: BusinessType;
  departments: BusinessDepartment[];
  onSave: (data: { name: string; business_type: BusinessType; description: string; sort_order: number }) => Promise<void>;
  onClose: () => void;
}) {
  const [name, setName] = useState(category?.name ?? '');
  const [businessType, setBusinessType] = useState<BusinessType>(category?.business_type || defaultDept);
  const [description, setDescription] = useState(category?.description ?? '');
  const [sortOrder, setSortOrder] = useState(category?.sort_order ?? 0);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) { setFormError('Name is required'); return; }
    setSaving(true);
    setFormError('');
    try {
      await onSave({
        name: name.trim(),
        business_type: businessType,
        description: description.trim(),
        sort_order: sortOrder,
      });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AnchoredPopover
      isOpen={true}
      onClose={onClose}
      width={380}
      className="max-h-[82dvh] overflow-y-auto"
    >
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-base font-bold text-surface-100">{category ? 'Edit Category' : 'New Category'}</h3>
          <button type="button" onClick={onClose} className="p-1 rounded-lg text-surface-400 hover:text-surface-200 hover:bg-surface-700 cursor-pointer">
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>
        {formError && <div className="mb-4 p-3 rounded-lg bg-danger-500/10 border border-danger-500/30 text-danger-500 text-sm">{formError}</div>}
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Business Line Selector */}
          <div>
            <label className="block text-xs font-medium text-surface-400 mb-1.5">Business Line / Department *</label>
            <div className="grid grid-cols-2 gap-2">
              {departments.map(dept => {
                const isSelected = businessType === dept.id;
                return (
                  <button
                    key={dept.id}
                    type="button"
                    onClick={() => setBusinessType(dept.id)}
                    className={`flex items-center gap-2 p-2 rounded-xl border text-xs font-bold transition-all text-left cursor-pointer ${
                      isSelected
                        ? `${dept.activeColor} border-white/20 shadow-xs`
                        : 'bg-surface-900 border-surface-800/70 text-surface-300 hover:border-surface-600'
                    }`}
                  >
                    <CategoryIcon name={dept.icon || dept.id} className="w-4 h-4 shrink-0" />
                    <span className="truncate">{dept.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-surface-400 mb-1.5">Category Name *</label>
            <input
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              className="form-input"
              placeholder="e.g., Hot Beverages, Pork Skewers"
              required
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-surface-400 mb-1.5">Description</label>
            <textarea value={description} onChange={e => setDescription(e.target.value)} className="form-input" rows={2} placeholder="Optional description" />
          </div>
          <div>
            <label className="block text-xs font-medium text-surface-400 mb-1.5">Sort Order</label>
            <input
              type="number"
              min="0"
              value={sortOrder === 0 ? '' : sortOrder}
              placeholder="0"
              onFocus={e => e.target.select()}
              onClick={e => (e.target as HTMLInputElement).select()}
              onChange={e => setSortOrder(parseInt(e.target.value) || 0)}
              className="form-input"
            />
          </div>
          <div className="flex gap-3 pt-2">
            <button type="button" onClick={onClose} className="flex-1 px-4 py-2.5 rounded-xl bg-surface-700 text-surface-200 text-sm font-medium hover:bg-surface-600 transition-colors">Cancel</button>
            <button type="submit" disabled={saving} className="flex-1 px-4 py-2.5 rounded-xl bg-primary-600 text-white text-sm font-semibold hover:bg-primary-500 disabled:opacity-50 transition-colors">
              {saving ? 'Saving...' : category ? 'Update' : 'Create'}
            </button>
          </div>
        </form>
    </AnchoredPopover>
  );
}
