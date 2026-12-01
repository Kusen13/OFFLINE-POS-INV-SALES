/**
 * Master Expense Report & Audit Ledger
 * Pangkalahatang talaan, pagsusuri, at audit trail ng lahat ng operational expenses,
 * pondo, at petty cash ng tindahan.
 */

import { useState, useEffect, useCallback, useMemo } from 'react';
import { fetchExpenses, createExpense, updateExpense, deleteExpense } from '../../api/endpoints';
import { replaceAllExpenses, getAllExpenses, saveLocalExpense, deleteLocalExpense } from '../../db/expenseRepository';
import { addPendingMutation, removeMutationByTempId } from '../../db/mutationRepository';
import { useSyncStore } from '../../features/sync/syncStore';
import { formatCurrency } from '../../utils/currency';
import { formatDate, getTodayStr, SYSTEM_START_DATE } from '../../utils/date';
import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import type { Expense } from '../../types/inventory';
import { showToast } from '../../utils/uiFeedback';
import { AnchoredPopover } from '../../components/common/AnchoredPopover';

export function ExpensesPage() {
  const [allExpenses, setAllExpenses] = useState<(Expense & { is_pending?: boolean })[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [noticeMsg, setNoticeMsg] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<Expense | null>(null);
  const [deleteConfirm, setDeleteConfirm] = useState<Expense | null>(null);

  // Filters
  const [selectedBusiness, setSelectedBusiness] = useState<string>('all');
  const [dateFrom, setDateFrom] = useState(() => {
    const today = getTodayStr();
    return today < SYSTEM_START_DATE ? SYSTEM_START_DATE : today;
  });
  const [dateTo, setDateTo] = useState(() => {
    const today = getTodayStr();
    return today < SYSTEM_START_DATE ? SYSTEM_START_DATE : today;
  });
  const [selectedCategory, setSelectedCategory] = useState<string>('ALL');
  const [selectedSource, setSelectedSource] = useState<'ALL' | 'DRAWER' | 'POCKET'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);

  // Quick-add pills toggle
  const [showQuickPills, setShowQuickPills] = useState(false);

  const loadExpenses = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      // 1. Fetch comprehensive list from server (up to 1,000 for full reporting)
      const res = await fetchExpenses({
        page: 1,
        per_page: 1000,
      });
      if (res.data && res.data.length > 0) {
        await replaceAllExpenses(res.data);
      }
      const localAll = await getAllExpenses();
      setAllExpenses(localAll);
    } catch {
      // 2. Offline fallback: read from IndexedDB
      try {
        const localAll = await getAllExpenses();
        setAllExpenses(localAll);
      } catch (localErr) {
        setError(localErr instanceof Error ? localErr.message : 'Failed to load expense records');
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadExpenses();
  }, [loadExpenses]);

  // Date Preset Handlers
  const handleSetPreset = (preset: 'today' | 'yesterday' | 'this_week' | 'this_month' | 'all') => {
    const today = getTodayStr();
    setCurrentPage(1);

    if (preset === 'today') {
      const start = today < SYSTEM_START_DATE ? SYSTEM_START_DATE : today;
      setDateFrom(start);
      setDateTo(start);
    } else if (preset === 'yesterday') {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      const yStr = d.toISOString().split('T')[0];
      const start = yStr < SYSTEM_START_DATE ? SYSTEM_START_DATE : yStr;
      setDateFrom(start);
      setDateTo(start);
    } else if (preset === 'this_week') {
      const now = new Date();
      const day = now.getDay();
      const diff = now.getDate() - day + (day === 0 ? -6 : 1); // Monday
      const monday = new Date(now.setDate(diff)).toISOString().split('T')[0];
      const start = monday < SYSTEM_START_DATE ? SYSTEM_START_DATE : monday;
      setDateFrom(start);
      setDateTo(today);
    } else if (preset === 'this_month') {
      const now = new Date();
      const firstOfMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
      const start = firstOfMonth < SYSTEM_START_DATE ? SYSTEM_START_DATE : firstOfMonth;
      setDateFrom(start);
      setDateTo(today);
    } else if (preset === 'all') {
      setDateFrom('');
      setDateTo('');
    }
  };

  // Business counts badge mapping
  const businessCounts = useMemo(() => {
    const counts: Record<string, number> = { all: allExpenses.length };
    allExpenses.forEach(e => {
      const b = e.business_type || 'all';
      counts[b] = (counts[b] || 0) + 1;
    });
    return counts;
  }, [allExpenses]);

  // Filtered expenses based on all criteria
  const filteredExpenses = useMemo(() => {
    return allExpenses.filter(exp => {
      // Business filter
      if (selectedBusiness !== 'all') {
        const b = exp.business_type || 'all';
        if (b !== selectedBusiness) return false;
      }

      // Date range filter
      if (dateFrom && exp.expense_date < dateFrom) return false;
      if (dateTo && exp.expense_date > dateTo) return false;

      // Category filter
      if (selectedCategory !== 'ALL' && exp.category !== selectedCategory) return false;

      // Source filter
      const isDrawer = exp.description.includes('[Petty Cash]');
      if (selectedSource === 'DRAWER' && !isDrawer) return false;
      if (selectedSource === 'POCKET' && isDrawer) return false;

      // Search keyword
      if (searchQuery.trim()) {
        const query = searchQuery.toLowerCase().trim();
        const desc = exp.description.toLowerCase();
        const cat = exp.category.toLowerCase();
        if (!desc.includes(query) && !cat.includes(query)) return false;
      }

      return true;
    });
  }, [allExpenses, selectedBusiness, dateFrom, dateTo, selectedCategory, selectedSource, searchQuery]);

  // Pagination slice
  const totalPages = Math.max(1, Math.ceil(filteredExpenses.length / itemsPerPage));
  const paginatedExpenses = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredExpenses.slice(start, start + itemsPerPage);
  }, [filteredExpenses, currentPage, itemsPerPage]);

  // KPI Calculations
  const todayStr = getTodayStr();
  const todayItems = useMemo(() => allExpenses.filter(e => e.expense_date === todayStr), [allExpenses, todayStr]);
  const todayTotal = useMemo(() => todayItems.reduce((s, e) => s + (Number(e.amount) || 0), 0), [todayItems]);

  const filteredTotal = useMemo(
    () => filteredExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0),
    [filteredExpenses]
  );
  const allTimeTotal = useMemo(
    () => allExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0),
    [allExpenses]
  );

  const topCategory = useMemo(() => {
    const map = new Map<string, number>();
    filteredExpenses.forEach(e => {
      map.set(e.category, (map.get(e.category) || 0) + (Number(e.amount) || 0));
    });
    let maxCat = 'No Data';
    let maxAmt = 0;
    map.forEach((amt, cat) => {
      if (amt > maxAmt) {
        maxAmt = amt;
        maxCat = cat;
      }
    });
    return { name: maxCat, amount: maxAmt };
  }, [filteredExpenses]);

  // Category badge colors
  const getCategoryColor = (cat: string) => {
    switch (cat.toLowerCase()) {
      case 'supplies':
        return 'bg-blue-500/20 text-blue-300 border-blue-500/30';
      case 'meals':
      case 'food':
        return 'bg-amber-500/20 text-amber-300 border-amber-500/30';
      case 'transportation':
        return 'bg-teal-500/20 text-teal-300 border-teal-500/30';
      case 'utilities':
        return 'bg-purple-500/20 text-purple-300 border-purple-500/30';
      case 'rent':
        return 'bg-rose-500/20 text-rose-300 border-rose-500/30';
      case 'salary':
        return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
      case 'maintenance':
        return 'bg-orange-500/20 text-orange-300 border-orange-500/30';
      default:
        return 'bg-surface-700/60 text-surface-300 border-surface-600/40';
    }
  };

  // Quick Templates
  const quickTemplates = [
    { label: 'Yelo', category: 'Supplies', desc: 'Yelo (Ice)', amount: 30 },
    { label: 'Plastic Bags', category: 'Supplies', desc: 'Plastic Bags / Sando', amount: 25 },
    { label: 'Merienda', category: 'Meals', desc: 'Staff Merienda', amount: 100 },
    { label: 'Charcoal / Gas', category: 'Supplies', desc: 'Charcoal (Uling)', amount: 100 },
    { label: 'Pamasahe', category: 'Transportation', desc: 'Pamasahe / Delivery', amount: 50 },
    { label: 'Paload', category: 'Utilities', desc: 'Mobile Load / Internet', amount: 50 },
    { label: 'Store Rent', category: 'Rent', desc: 'Daily Store Rent', amount: 400 },
    { label: 'Kuryente', category: 'Utilities', desc: 'Kuryente / Electricity', amount: 300 },
  ];

  const handleQuickAdd = (tpl: typeof quickTemplates[0]) => {
    setEditing({
      id: 0,
      category: tpl.category,
      description: `[Petty Cash] ${tpl.desc}`,
      amount: tpl.amount,
      expense_date: getTodayStr(),
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    setShowForm(true);
  };

  // Export to CSV
  const handleExportCSV = () => {
    if (filteredExpenses.length === 0) {
      showToast('No expense records available to export.', 'warning');
      return;
    }

    const headers = ['#', 'Date', 'Category', 'Description', 'Funding Source', 'Amount (PHP)'];
    const rows = filteredExpenses.map((exp, idx) => {
      const isDrawer = exp.description.includes('[Petty Cash]');
      const cleanDesc = exp.description.replace('[Petty Cash]', '').replace('[Bulsa]', '').trim();
      return [
        idx + 1,
        exp.expense_date,
        `"${exp.category.replace(/"/g, '""')}"`,
        `"${cleanDesc.replace(/"/g, '""')}"`,
        isDrawer ? 'Cash Drawer (Petty Cash)' : 'External Fund / Bank',
        Number(exp.amount).toFixed(2),
      ];
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map(r => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const fromStr = dateFrom || 'start';
    const toStr = dateTo || 'Today';
    link.href = url;
    link.setAttribute('download', `Expense_Report_${fromStr}_to_${toStr}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  async function handleSave(data: { category: string; business_type?: string; description: string; amount: number; expense_date: string }) {
    try {
      if (editing) {
        if (editing.id > 0) {
          try {
            await updateExpense(editing.id, data);
            await saveLocalExpense({ ...editing, ...data });
          } catch {
            await saveLocalExpense({ ...editing, ...data, is_pending: true });
            await addPendingMutation({
              entity: 'expense',
              action: 'update',
              payload: data,
              entityId: editing.id,
            });
            setNoticeMsg('Updated offline! Will automatically sync when server is connected.');
          }
        } else {
          await saveLocalExpense({ ...editing, ...data, is_pending: true });
          setNoticeMsg('Updated offline! Will automatically sync when server is connected.');
        }
      } else {
        try {
          const res = await createExpense(data);
          if (res.data) {
            await saveLocalExpense(res.data);
          }
        } catch {
          const tempId = -Date.now();
          const newExp: Expense & { is_pending?: boolean } = {
            id: tempId,
            category: data.category,
            business_type: data.business_type || 'all',
            description: data.description,
            amount: data.amount,
            expense_date: data.expense_date,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            is_pending: true,
          };
          await saveLocalExpense(newExp);
          await addPendingMutation({
            entity: 'expense',
            action: 'create',
            payload: data,
            tempId,
          });
          setNoticeMsg('Saved offline! Will automatically sync when server is connected.');
        }
      }
      useSyncStore.getState().refreshCounts();
    } catch (err) {
      console.error('Save error:', err);
    } finally {
      setShowForm(false);
      setEditing(null);
      loadExpenses();
    }
  }

  async function handleDelete() {
    if (!deleteConfirm) return;
    try {
      if (deleteConfirm.id > 0) {
        try {
          await deleteExpense(deleteConfirm.id);
          await deleteLocalExpense(deleteConfirm.id);
        } catch {
          await deleteLocalExpense(deleteConfirm.id);
          await addPendingMutation({
            entity: 'expense',
            action: 'delete',
            payload: {},
            entityId: deleteConfirm.id,
          });
          setNoticeMsg('Deleted offline! Will automatically sync when connected to server.');
        }
      } else {
        await deleteLocalExpense(deleteConfirm.id);
        await removeMutationByTempId(deleteConfirm.id);
      }
      useSyncStore.getState().refreshCounts();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete expense', 'error');
    } finally {
      setDeleteConfirm(null);
      loadExpenses();
    }
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2 p-1 sm:p-2 animate-fade-in">

      {/* ── ROW 1: Compact Title & Period Quick-Tabs ── */}
      <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
        <div className="flex items-center justify-between sm:justify-start gap-2 w-full sm:w-auto">
          <div className="flex items-center gap-1.5 min-w-0">
            <svg className="w-4 h-4 text-primary-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>
            <h1 className="text-sm sm:text-base font-extrabold text-surface-100 tracking-tight truncate">
              Expenses
            </h1>
          </div>

          {/* Mobile Action Buttons inline with Title */}
          <div className="flex sm:hidden items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleExportCSV}
              className="h-7 px-2 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-200 border border-surface-800/60 text-[11px] font-bold transition-all shadow-xs flex items-center gap-1 cursor-pointer active:scale-95"
              title="Export CSV report"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
              <span>CSV</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditing(null);
                setShowForm(true);
              }}
              className="h-7 px-2.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-[11px] font-bold transition-all shadow-xs flex items-center gap-1 cursor-pointer active:scale-95"
            >
              <span>+ Expense</span>
            </button>
          </div>

          {/* Desktop Inlined Period Preset Tabs */}
          <div className="hidden sm:flex items-center gap-1 bg-surface-900/90 p-0.5 rounded-lg border border-surface-800/60 ml-1">
            <button
              type="button"
              onClick={() => handleSetPreset('today')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-all ${
                dateFrom === todayStr && dateTo === todayStr
                  ? 'bg-primary-600 text-white shadow-xs'
                  : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={() => handleSetPreset('yesterday')}
              className="px-2 py-0.5 rounded text-[10px] font-bold text-surface-400 hover:text-surface-200 cursor-pointer transition-all"
            >
              Yesterday
            </button>
            <button
              type="button"
              onClick={() => handleSetPreset('this_week')}
              className="px-2 py-0.5 rounded text-[10px] font-bold text-surface-400 hover:text-surface-200 cursor-pointer transition-all"
            >
              This Week
            </button>
            <button
              type="button"
              onClick={() => handleSetPreset('this_month')}
              className="px-2 py-0.5 rounded text-[10px] font-bold text-surface-400 hover:text-surface-200 cursor-pointer transition-all"
            >
              This Month
            </button>
            <button
              type="button"
              onClick={() => handleSetPreset('all')}
              className={`px-2 py-0.5 rounded text-[10px] font-bold cursor-pointer transition-all ${
                !dateFrom && !dateTo
                  ? 'bg-primary-600 text-white shadow-xs'
                  : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              All Time
            </button>
          </div>
        </div>

        {/* Mobile Full-Width Period Preset Tabs */}
        <div className="grid grid-cols-4 sm:hidden items-center gap-0.5 bg-surface-900/90 p-0.5 rounded-lg border border-surface-800/60 w-full">
          <button
            type="button"
            onClick={() => handleSetPreset('today')}
            className={`h-6 px-1 rounded text-[10px] font-bold cursor-pointer transition-all text-center ${
              dateFrom === todayStr && dateTo === todayStr
                ? 'bg-primary-600 text-white shadow-xs'
                : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            Today
          </button>
          <button
            type="button"
            onClick={() => handleSetPreset('yesterday')}
            className="h-6 px-1 rounded text-[10px] font-bold text-surface-400 hover:text-surface-200 cursor-pointer transition-all text-center"
          >
            Yesterday
          </button>
          <button
            type="button"
            onClick={() => handleSetPreset('this_month')}
            className="h-6 px-1 rounded text-[10px] font-bold text-surface-400 hover:text-surface-200 cursor-pointer transition-all text-center"
          >
            This Month
          </button>
          <button
            type="button"
            onClick={() => handleSetPreset('all')}
            className={`h-6 px-1 rounded text-[10px] font-bold cursor-pointer transition-all text-center ${
              !dateFrom && !dateTo
                ? 'bg-primary-600 text-white shadow-xs'
                : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            All Time
          </button>
        </div>

        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={handleExportCSV}
            className="h-7 px-2.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-200 hover:text-white border border-surface-800/60 text-[11px] font-bold transition-all shadow-xs flex items-center gap-1 cursor-pointer active:scale-95"
            title="Export CSV report"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
            <span className="hidden sm:inline">Export</span> CSV
          </button>

          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setShowForm(true);
            }}
            className="h-7 px-3 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-[11px] font-bold transition-all shadow-xs flex items-center gap-1 cursor-pointer active:scale-95"
          >
            <span>Record Expense</span>
          </button>
        </div>
      </div>

      {/* ── ROW 2: Multi-business Department Ribbon Filter ── */}
      <BusinessFilterRibbon
        selectedBusiness={selectedBusiness}
        onChange={setSelectedBusiness}
        counts={businessCounts}
        className="w-full shrink-0"
      />

      {/* ── ROW 3: Responsive Search, Filter Dropdowns & Metrics (No clipping) ── */}
      <div className="flex-shrink-0 flex items-center gap-1.5 flex-wrap">
        {/* Search Input */}
        <div className="relative flex-1 min-w-[130px] max-w-xs">
          <svg className="absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
          </svg>
          <input
            type="text"
            value={searchQuery}
            placeholder="Search expense, ref, staff..."
            onChange={e => {
              setSearchQuery(e.target.value);
              setCurrentPage(1);
            }}
            className="w-full h-7 pl-7 pr-6 text-[11px] rounded-lg bg-surface-900 border border-surface-800/60 text-surface-100 placeholder-surface-500 focus:outline-none focus:border-primary-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-surface-400 hover:text-white text-xs cursor-pointer"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
            </button>
          )}
        </div>

        {/* Category Dropdown */}
        <select
          value={selectedCategory}
          onChange={e => {
            setSelectedCategory(e.target.value);
            setCurrentPage(1);
          }}
          className="h-7 px-2 rounded-lg bg-surface-900 border border-surface-800/60 text-surface-200 text-[11px] font-semibold focus:outline-none cursor-pointer shrink-0 max-w-[140px] truncate"
        >
          <option value="ALL">All Categories</option>
          <option value="Supplies">Supplies</option>
          <option value="Meals">Meals / Food</option>
          <option value="Transportation">Transportation</option>
          <option value="Utilities">Utilities</option>
          <option value="Rent">Rent</option>
          <option value="Maintenance">Maintenance</option>
          <option value="Salary">Salary</option>
          <option value="Equipment">Equipment</option>
          <option value="Other">Other Misc</option>
        </select>

        {/* Source Dropdown */}
        <select
          value={selectedSource}
          onChange={e => {
            setSelectedSource(e.target.value as any);
            setCurrentPage(1);
          }}
          className="h-7 px-2 rounded-lg bg-surface-900 border border-surface-800/60 text-surface-200 text-[11px] font-semibold focus:outline-none cursor-pointer shrink-0 max-w-[130px] truncate"
        >
          <option value="ALL">All Sources</option>
          <option value="DRAWER">Drawer (Petty Cash)</option>
          <option value="POCKET">External Fund / Bank</option>
        </select>

        {/* Date Pickers */}
        <div className="flex items-center gap-1 bg-surface-900 px-2 py-0.5 rounded-lg border border-surface-800/60 shrink-0">
          <span className="text-[10px] text-surface-400 font-bold">From:</span>
          <input
            type="date"
            value={dateFrom}
            min={SYSTEM_START_DATE}
            onChange={e => {
              const val = e.target.value && e.target.value < SYSTEM_START_DATE ? SYSTEM_START_DATE : e.target.value;
              setDateFrom(val);
              setCurrentPage(1);
            }}
            className="bg-transparent text-[11px] text-surface-100 font-semibold focus:outline-none cursor-pointer w-[95px]"
          />
        </div>

        <div className="flex items-center gap-1 bg-surface-900 px-2 py-0.5 rounded-lg border border-surface-800/60 shrink-0">
          <span className="text-[10px] text-surface-400 font-bold">To:</span>
          <input
            type="date"
            value={dateTo}
            min={SYSTEM_START_DATE}
            onChange={e => {
              const val = e.target.value && e.target.value < SYSTEM_START_DATE ? SYSTEM_START_DATE : e.target.value;
              setDateTo(val);
              setCurrentPage(1);
            }}
            className="bg-transparent text-[11px] text-surface-100 font-semibold focus:outline-none cursor-pointer w-[95px]"
          />
        </div>

        {/* Inlined Metrics Summary Pills + Templates Toggle on 1 Slim Row */}
        <div className="flex items-center justify-between gap-1.5 w-full sm:w-auto sm:flex-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
              <span className="text-surface-400">Today</span>
              <span className="text-amber-300 font-mono">{formatCurrency(todayTotal)}</span>
              <span className="text-surface-500 hidden sm:inline">({todayItems.length})</span>
            </span>
            <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0">
              <span className="text-surface-400">Period</span>
              <span className="text-rose-400 font-mono">{formatCurrency(filteredTotal)}</span>
              <span className="text-surface-500 hidden sm:inline">({filteredExpenses.length})</span>
            </span>
            <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden md:flex">
              <span className="text-surface-400">Top Driver</span>
              <span className="text-surface-200 truncate max-w-[80px]">{topCategory.name}</span>
            </span>
            <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden lg:flex">
              <span className="text-surface-400">Lifetime</span>
              <span className="text-surface-200 font-mono">{formatCurrency(allTimeTotal)}</span>
            </span>
          </div>

          {/* Quick Templates Toggle */}
          <button
            type="button"
            onClick={() => setShowQuickPills(p => !p)}
            className={`h-7 px-2 rounded-lg border text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0 transition-colors ${
              showQuickPills 
                ? 'bg-primary-600 text-white border-primary-500' 
                : 'bg-surface-900 border-surface-800/60 text-surface-400 hover:text-surface-200'
            }`}
          >
            <span className="flex items-center gap-1"><svg className="w-3.5 h-3.5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg><span>Templates</span></span>
            <span>{showQuickPills ? '▲' : '▼'}</span>
          </button>
        </div>
      </div>

      {/* Collapsible Quick-Add Template Pills */}
      {showQuickPills && (
        <div className="flex-shrink-0 p-2 rounded-xl bg-surface-900/90 border border-surface-800/60 flex flex-wrap gap-1.5 animate-fade-in">
          {quickTemplates.map(tpl => (
            <button
              key={tpl.desc}
              type="button"
              onClick={() => handleQuickAdd(tpl)}
              className="px-2 py-1 rounded-lg bg-surface-950 hover:bg-surface-800 border border-surface-800 hover:border-primary-500/50 text-surface-200 text-[11px] font-medium transition-all shadow-xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
            >
              <span>{tpl.label}</span>
              <span className="text-emerald-400 font-bold">({formatCurrency(tpl.amount)})</span>
            </button>
          ))}
        </div>
      )}

      {noticeMsg && (
        <div className="flex-shrink-0 bg-primary-500/10 border border-primary-500/30 rounded-xl p-2 flex items-center justify-between text-xs text-primary-300 font-medium">
          <span>{noticeMsg}</span>
          <button onClick={() => setNoticeMsg(null)} className="text-surface-400 hover:text-white ml-2 cursor-pointer"><svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg></button>
        </div>
      )}

      {error && (
        <div className="flex-shrink-0 bg-danger-500/10 border border-danger-500/30 rounded-xl p-2">
          <p className="text-danger-500 text-xs">{error}</p>
        </div>
      )}

      {/* ── MAIN DATA TABLE (EXPENSE AUDIT LEDGER) ── */}
      <div className="flex-1 min-h-[240px] sm:min-h-0 bg-surface-900 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-sm">
        {loading ? (
          <div className="flex-1 flex flex-col items-center justify-center py-16">
            <div className="w-8 h-8 border-3 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
            <p className="text-xs text-surface-400 mt-2">Loading complete audit ledger...</p>
          </div>
        ) : filteredExpenses.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center py-16 text-center">
            <div className="w-12 h-12 rounded-2xl bg-surface-800 border border-surface-700/60 flex items-center justify-center text-surface-400 mb-2 mx-auto"><svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg></div>
            <p className="text-surface-300 font-bold text-sm">No expenses found</p>
            <p className="text-surface-500 text-xs mt-1">
              Try adjusting the date range or click "+ Record Expense" above.
            </p>
          </div>
        ) : (
          <>
            <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-surface-950 border-b border-surface-800/70 z-10 shadow-xs">
                  <tr>
                    <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase w-10 hidden md:table-cell">
                      #
                    </th>
                    <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase hidden sm:table-cell">
                      Date
                    </th>
                    <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase hidden lg:table-cell">
                      Department
                    </th>
                    <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase hidden md:table-cell">
                      Category
                    </th>
                    <th className="px-2.5 sm:px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase">
                      Description
                    </th>
                    <th className="px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase hidden md:table-cell">
                      Source
                    </th>
                    <th className="px-2.5 sm:px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase text-right">
                      Amount
                    </th>
                    <th className="px-2.5 sm:px-3 py-2.5 text-[11px] font-bold text-surface-400 uppercase text-right w-16 sm:w-20">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-surface-800/60 text-xs">
                  {paginatedExpenses.map((exp, index) => {
                    const rowNumber = (currentPage - 1) * itemsPerPage + index + 1;
                    const isDrawer = exp.description.includes('[Petty Cash]');
                    const cleanDesc = exp.description.replace('[Petty Cash]', '').replace('[Bulsa]', '').trim();

                    return (
                      <tr key={exp.id} className="hover:bg-surface-800/40 transition-colors">
                        <td className="px-3 py-2 text-surface-500 font-mono text-[11px] hidden md:table-cell">
                          {rowNumber}
                        </td>
                        <td className="px-3 py-2 font-semibold text-surface-200 hidden sm:table-cell">
                          {formatDate(exp.expense_date)}
                        </td>
                        <td className="px-3 py-2 hidden lg:table-cell">
                          <span className="px-2 py-0.5 rounded-lg bg-surface-800 text-surface-300 border border-surface-800/40 text-[10px] font-bold inline-flex items-center gap-1">
                            {(() => {
                              const bType = exp.business_type || 'all';
                              const depts = getAllBusinessDepartments();
                              const found = depts.find(d => d.id === bType);
                              return (
                                <>
                                  <span>{found ? found.name : 'Store'}</span>
                                  <span>{found ? found.label : 'General'}</span>
                                </>
                              );
                            })()}
                          </span>
                        </td>
                        <td className="px-3 py-2 hidden md:table-cell">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${getCategoryColor(
                              exp.category
                            )}`}
                          >
                            {exp.category}
                          </span>
                        </td>
                        <td className="px-2 sm:px-3 py-2 font-medium text-surface-100 max-w-[145px] sm:max-w-[280px]">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="truncate">{cleanDesc || exp.category}</span>
                            {(exp.is_pending || exp.id < 0) && (
                              <span className="px-1 py-0.2 rounded bg-warning-500/20 text-warning-400 text-[9px] font-bold">
                                Pending Sync
                              </span>
                            )}
                          </div>
                          <div className="md:hidden text-[10px] text-surface-400 mt-0.5 truncate">
                            {formatDate(exp.expense_date)} • {exp.category} • {isDrawer ? 'Petty Cash' : 'Bank'}
                          </div>
                        </td>
                        <td className="px-3 py-2 hidden md:table-cell">
                          {isDrawer ? (
                            <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px] font-bold inline-flex items-center gap-1">
                              <svg className="w-3.5 h-3.5 text-emerald-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg> Cash Drawer (Petty Cash)
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-lg bg-sky-500/15 text-sky-300 border border-sky-500/30 text-[10px] font-bold inline-flex items-center gap-1">
                              <svg className="w-3.5 h-3.5 text-sky-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg> External / Bank
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-black text-rose-400 text-sm">
                          -{formatCurrency(exp.amount)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditing(exp);
                                setShowForm(true);
                              }}
                              className="p-1 rounded text-surface-400 hover:text-primary-400 hover:bg-surface-800 transition-colors cursor-pointer"
                              title="Edit expense"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" /></svg>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeleteConfirm(exp)}
                              className="p-1 rounded text-surface-400 hover:text-rose-400 hover:bg-surface-800 transition-colors cursor-pointer"
                              title="Delete expense"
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
            </div>

            {/* ── TABLE FOOTER: SUMMARY & PAGINATION ── */}
            <div className="flex-shrink-0 px-3 py-2 bg-surface-950 border-t border-surface-800/70 flex items-center justify-between flex-wrap gap-2 text-xs">
              <div className="flex items-center gap-2 text-surface-400">
                <span>
                  Showing <strong>{paginatedExpenses.length}</strong> of <strong>{filteredExpenses.length}</strong> records
                </span>
                <span className="text-surface-600">•</span>
                <span>
                  Total Amount: <strong className="text-rose-400 font-extrabold">{formatCurrency(filteredTotal)}</strong>
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <select
                  value={itemsPerPage}
                  onChange={e => {
                    setItemsPerPage(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="bg-surface-900/80 border border-surface-800/40 rounded px-1.5 py-0.5 text-[11px] text-surface-300 cursor-pointer"
                >
                  <option value={15}>15 bawat pahina</option>
                  <option value={25}>25 bawat pahina</option>
                  <option value={50}>50 bawat pahina</option>
                  <option value={100}>100 bawat pahina</option>
                </select>

                <button
                  type="button"
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                  className="px-2 py-0.5 rounded bg-surface-900 hover:bg-surface-800 disabled:opacity-40 disabled:cursor-not-allowed border border-surface-800/40 text-surface-200 text-xs font-bold cursor-pointer"
                >
                  ← Bago
                </button>

                <span className="text-[11px] text-surface-300 font-bold px-1">
                  {currentPage} / {totalPages}
                </span>

                <button
                  type="button"
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages}
                  className="px-2 py-0.5 rounded bg-surface-900 hover:bg-surface-800 disabled:opacity-40 disabled:cursor-not-allowed border border-surface-800/40 text-surface-200 text-xs font-bold cursor-pointer"
                >
                  Sunod →
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* ── MODAL: ADD / EDIT EXPENSE ── */}
      {showForm && (
        <ExpenseFormModal
          expense={editing}
          initialBusiness={selectedBusiness}
          onSave={handleSave}
          onClose={() => {
            setShowForm(false);
            setEditing(null);
          }}
        />
      )}

      {/* ── ANCHORED POPOVER: DELETE CONFIRMATION ── */}
      <AnchoredPopover
        isOpen={Boolean(deleteConfirm)}
        onClose={() => setDeleteConfirm(null)}
        width={320}
        className="space-y-2.5"
      >
        {deleteConfirm && (
          <>
              <div className="flex items-center gap-2">
                <svg className="w-5 h-5 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
                <h3 className="text-sm font-bold text-surface-100">Delete Expense?</h3>
              </div>
              <p className="text-surface-300 text-xs">
                Are you sure you want to delete this expense record?
              </p>
              <div className="p-2 rounded-xl bg-surface-950 border border-surface-800 space-y-0.5">
                <p className="text-xs font-bold text-surface-200">
                  {deleteConfirm.description.replace('[Petty Cash]', '').replace('[Bulsa]', '').trim()}
                </p>
                <p className="text-xs font-black text-rose-400">
                  {formatCurrency(deleteConfirm.amount)} • {formatDate(deleteConfirm.expense_date)}
                </p>
              </div>
              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setDeleteConfirm(null)}
                  className="flex-1 px-3 py-1.5 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-bold cursor-pointer border border-surface-800/40 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleDelete}
                  className="flex-1 px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold cursor-pointer transition-colors shadow-md active:scale-95"
                >
                  Yes, Delete
                </button>
              </div>
          </>
        )}
      </AnchoredPopover>
    </div>
  );
}

function ExpenseFormModal({
  expense,
  initialBusiness = 'all',
  onSave,
  onClose,
}: {
  expense: Expense | null;
  initialBusiness?: string;
  onSave: (data: { category: string; business_type?: string; description: string; amount: number; expense_date: string }) => Promise<void>;
  onClose: () => void;
}) {
  const [businessType, setBusinessType] = useState(() => {
    return expense?.business_type ?? (initialBusiness !== 'all' ? initialBusiness : 'all');
  });
  const [category, setCategory] = useState(expense?.category ?? 'Supplies');
  const [description, setDescription] = useState(
    expense?.description?.replace('[Petty Cash]', '').replace('[Bulsa]', '').trim() ?? ''
  );
  const [amount, setAmount] = useState(expense?.amount ?? 0);
  const [isFromDrawer, setIsFromDrawer] = useState(() => {
    return expense ? (expense.description?.includes('[Petty Cash]') ?? true) : true;
  });
  const [expenseDate, setExpenseDate] = useState(() => {
    const d = expense?.expense_date ?? getTodayStr();
    return d < SYSTEM_START_DATE ? SYSTEM_START_DATE : d;
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const expenseCategories = [
    'Supplies',
    'Meals',
    'Transportation',
    'Utilities',
    'Rent',
    'Salary',
    'Maintenance',
    'Equipment',
    'Marketing',
    'Other',
  ];

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!description.trim() || amount <= 0) {
      setFormError('Please provide a valid expense description and amount.');
      return;
    }
    setSaving(true);
    setFormError('');
    try {
      const cleanDesc = description.replace('[Petty Cash]', '').replace('[Bulsa]', '').trim();
      const finalDesc = isFromDrawer ? `[Petty Cash] ${cleanDesc}` : cleanDesc;
      await onSave({ category, business_type: businessType, description: finalDesc, amount, expense_date: expenseDate });
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save expense');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AnchoredPopover
      isOpen={true}
      onClose={onClose}
      width={460}
      className="space-y-2.5"
    >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2">
            <svg className="w-4 h-4 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
            <h3 className="text-sm font-bold text-surface-100">
              {expense ? 'Edit Expense' : 'Record New Expense'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-surface-800 hover:bg-surface-700 text-surface-400 hover:text-white flex items-center justify-center text-xs transition-colors cursor-pointer"
          >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        {formError && (
          <div className="mb-4 p-2.5 rounded-xl bg-danger-500/10 border border-danger-500/30 text-danger-400 text-xs">
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-2.5">
          {/* Fund Source Toggle */}
          <div>
            <label className="block text-[10px] font-bold text-surface-400 uppercase tracking-wide mb-1">
              Source of Funds
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setIsFromDrawer(true)}
                className={`py-1.5 px-2.5 rounded-xl border text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  isFromDrawer
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/50 shadow-xs'
                    : 'bg-surface-950 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                <svg className="w-3.5 h-3.5 text-emerald-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
                <span>Cash Drawer</span>
              </button>
              <button
                type="button"
                onClick={() => setIsFromDrawer(false)}
                className={`py-1.5 px-2.5 rounded-xl border text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
                  !isFromDrawer
                    ? 'bg-sky-500/15 text-sky-300 border-sky-500/50 shadow-xs'
                    : 'bg-surface-950 text-surface-400 border-surface-800 hover:text-surface-200'
                }`}
              >
                <svg className="w-3.5 h-3.5 text-sky-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" /></svg>
                <span>External / Bank</span>
              </button>
            </div>
          </div>

          {/* Business Department & Category (2-col) */}
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[10px] font-bold text-surface-400 uppercase tracking-wide mb-1">
                Business Dept
              </label>
              <select
                value={businessType}
                onChange={e => setBusinessType(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-surface-950 border border-surface-800/40 text-surface-100 text-xs font-semibold focus:border-primary-500 focus:outline-none cursor-pointer"
              >
                <option value="all">All / General Store</option>
                {getAllBusinessDepartments().map(d => (
                  <option key={d.id} value={d.id}>
                    {d.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[10px] font-bold text-surface-400 uppercase tracking-wide mb-1">
                Category
              </label>
              <select
                value={category}
                onChange={e => setCategory(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-surface-950 border border-surface-800/40 text-surface-100 text-xs font-semibold focus:border-primary-500 focus:outline-none cursor-pointer"
              >
                {expenseCategories.map(c => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Description */}
          <div>
            <label className="block text-[11px] font-bold text-surface-400 uppercase tracking-wide mb-1">
              Description / Purpose *
            </label>
            <input
              type="text"
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="e.g. Ice, packaging bags, delivery fuel, supplies..."
              className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-surface-800/40 text-surface-100 text-xs font-medium focus:border-primary-500 focus:outline-none"
              required
            />
          </div>

          {/* Amount & Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div>
              <label className="block text-[11px] font-bold text-surface-400 uppercase tracking-wide mb-1">
                Amount (₱) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                value={amount || ''}
                placeholder="0.00"
                onFocus={e => e.target.select()}
                onClick={e => (e.target as HTMLInputElement).select()}
                onChange={e => setAmount(parseFloat(e.target.value) || 0)}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-surface-800/40 text-surface-100 font-bold text-sm focus:border-primary-500 focus:outline-none"
                required
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-surface-400 uppercase tracking-wide mb-1">
                Date
              </label>
              <input
                type="date"
                value={expenseDate}
                min={SYSTEM_START_DATE}
                onChange={e => {
                  const val = e.target.value;
                  setExpenseDate(val < SYSTEM_START_DATE ? SYSTEM_START_DATE : val);
                }}
                className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-surface-800/40 text-surface-100 text-xs font-semibold focus:border-primary-500 focus:outline-none cursor-pointer"
              />
            </div>
          </div>

          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 px-3 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-bold cursor-pointer border border-surface-800/40 transition-colors"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="flex-1 px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer transition-colors shadow-md active:scale-95"
            >
              {saving ? 'Saving...' : expense ? 'Update Expense' : 'Save Expense'}
            </button>
          </div>
        </form>
    </AnchoredPopover>
  );
}
