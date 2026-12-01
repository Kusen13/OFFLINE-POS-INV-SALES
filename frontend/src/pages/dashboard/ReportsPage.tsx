import { useState, useEffect, useMemo, useCallback } from 'react';
import { formatCurrency } from '../../utils/currency';
import { fetchProfitReport, fetchExpenses } from '../../api/endpoints';
import { getAllDailyClosings } from '../../db/closingRepository';
import { getAllExpenses } from '../../db/expenseRepository';
import { getAllReorderSheets } from '../../db/reorderRepository';
import { getAllProducts, getAllCategories } from '../../db/productRepository';
import { getAllSales } from '../../db/salesRepository';
import { CategoryIcon } from '../../components/common/CategoryIcon';
import type { BusinessType, BusinessDepartment } from '../../types/product';
import { getAllBusinessDepartments } from '../../utils/businessStorage';
import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
import { InfoTooltip } from '../../components/common/InfoTooltip';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from 'recharts';
import type { Expense } from '../../types/inventory';
import type { DailyClosing } from '../../types/closing';
import type { ReorderSheet } from '../../types/reorder';
import type { Product, Category } from '../../types/product';
import type { PendingSale } from '../../types/sale';

export function ReportsPage() {
  const todayStr = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const yesterdayStr = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return d.toISOString().slice(0, 10);
  }, []);

  // Filter state: 'month' (whole month) or 'day' (specific date)
  const [filterType, setFilterType] = useState<'month' | 'day'>('month');
  const [selectedMonth, setSelectedMonth] = useState(() => new Date().toISOString().slice(0, 7)); // YYYY-MM
  const [selectedDate, setSelectedDate] = useState<string>(todayStr); // YYYY-MM-DD

  const [loading, setLoading] = useState(true);
  const [closings, setClosings] = useState<DailyClosing[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [reorders, setReorders] = useState<ReorderSheet[]>([]);
  const [allProductsList, setAllProductsList] = useState<Product[]>([]);
  const [allCategoriesList, setAllCategoriesList] = useState<Category[]>([]);
  const [localSalesList, setLocalSalesList] = useState<PendingSale[]>([]);
  const [serverProfit, setServerProfit] = useState<{ total_revenue: number; total_cost: number; gross_profit: number } | null>(null);

  // Responsive & View States
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [activeTab, setActiveTab] = useState<'daily' | 'categories' | 'expenses' | 'sales_rush'>('daily');
  const [daySubView, setDaySubView] = useState<'products' | 'calendar'>('products');
  const [pageSize, setPageSize] = useState<number>(10);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [filterActiveOnly, setFilterActiveOnly] = useState<boolean>(false);

  // Business Department & Category Filter State
  const [departments, setDepartments] = useState<BusinessDepartment[]>(() => getAllBusinessDepartments());
  const [selectedDept, setSelectedDept] = useState<BusinessType>('barbeque');
  const [selectedCategory, setSelectedCategory] = useState<number | 'all'>('all');

  useEffect(() => {
    const handleDeptUpdated = () => setDepartments(getAllBusinessDepartments());
    window.addEventListener('pos_departments_updated', handleDeptUpdated);
    return () => window.removeEventListener('pos_departments_updated', handleDeptUpdated);
  }, []);

  const loadReportData = useCallback(async (monthStr: string) => {
    setLoading(true);
    try {
      const startDate = `${monthStr}-01`;
      const [year, month] = monthStr.split('-').map(Number);
      const lastDay = new Date(year, month, 0).getDate();
      const endDate = `${monthStr}-${String(lastDay).padStart(2, '0')}`;

      // 1. Fetch server profit report if available
      try {
        const profitRes = await fetchProfitReport(startDate, endDate);
        setServerProfit(profitRes.data);
      } catch {
        setServerProfit(null);
      }

      // 2. Fetch expenses for this month (server + offline IndexedDB)
      try {
        const expRes = await fetchExpenses({ date_from: startDate, date_to: endDate, per_page: 500 });
        setExpenses(expRes.data);
      } catch {
        const localExp = await getAllExpenses();
        const filtered = localExp.filter(e => e.expense_date.startsWith(monthStr));
        setExpenses(filtered);
      }

      // 3. Load daily closings from IndexedDB
      const allClosings = await getAllDailyClosings();
      const monthClosings = allClosings.filter(c => c.date.startsWith(monthStr));
      setClosings(monthClosings);

      // 4. Load reorder sheets for delivered/in-order cost
      const allReorders = await getAllReorderSheets();
      const monthReorders = allReorders.filter(r => r.order_date.startsWith(monthStr));
      setReorders(monthReorders);

      // 5. Load products, categories, and local sales for category analytics
      try {
        const [prods, cats, sales] = await Promise.all([
          getAllProducts(),
          getAllCategories(),
          getAllSales(),
        ]);
        setAllProductsList(prods);
        setAllCategoriesList(cats);
        setLocalSalesList(sales);
      } catch (localErr) {
        console.error('Failed to load local offline sales/products', localErr);
      }
    } catch (err) {
      console.error('Failed to load reports data', err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReportData(selectedMonth);
    setCurrentPage(1);
  }, [selectedMonth, loadReportData]);

  // Handle date change from Day input
  const handleDayChange = (newDate: string) => {
    setSelectedDate(newDate);
    setFilterType('day');
    const newMonth = newDate.slice(0, 7);
    if (newMonth !== selectedMonth) {
      setSelectedMonth(newMonth);
    }
  };

  const handleSelectToday = () => {
    handleDayChange(todayStr);
  };

  const handleSelectYesterday = () => {
    handleDayChange(yesterdayStr);
  };

  const handleSelectMonthMode = () => {
    setFilterType('month');
  };

  // Department-aware available categories
  const displayCategories = useMemo(() => {
    return allCategoriesList.filter(c => (c.business_type || 'groceries') === selectedDept);
  }, [allCategoriesList, selectedDept]);

  // Product metadata map (business_type, category_id)
  const prodInfoMap = useMemo(() => {
    const map = new Map<number, { business_type: BusinessType; category_id?: number }>();
    allProductsList.forEach(p => {
      const cat = allCategoriesList.find(c => c.id === p.category_id);
      map.set(p.id, {
        business_type: p.business_type || cat?.business_type || 'groceries',
        category_id: p.category_id,
      });
    });
    return map;
  }, [allProductsList, allCategoriesList]);

  // Aggregate daily calendar data for all days of the month (1 to 31), strictly scoped to selectedDept & selectedCategory
  const calendarDays = useMemo(() => {
    const [year, month] = selectedMonth.split('-').map(Number);
    const totalDaysInMonth = new Date(year, month, 0).getDate();
    const days = [];

    const matchesFilter = (productId: number) => {
      const info = prodInfoMap.get(productId);
      const bType = info?.business_type || 'groceries';
      if (bType !== selectedDept) return false;
      if (selectedCategory !== 'all' && info?.category_id !== selectedCategory) return false;
      return true;
    };

    const closingsByDate = new Map<string, DailyClosing>();
    closings.forEach(c => closingsByDate.set(c.date, c));

    const reordersByDate = new Map<string, ReorderSheet>();
    reorders.forEach(r => reordersByDate.set(r.order_date, r));

    const expensesByDate = new Map<string, number>();
    expenses.forEach(e => {
      if ((e.business_type || 'all') !== selectedDept) return;
      expensesByDate.set(e.expense_date, (expensesByDate.get(e.expense_date) || 0) + Number(e.amount));
    });

    const salesByDate = new Map<string, number>();
    const cogsByDate = new Map<string, number>();
    localSalesList.forEach(s => {
      const d = s.sold_at?.slice(0, 10);
      if (!d || !d.startsWith(selectedMonth)) return;
      (s.items || []).forEach(it => {
        if (!matchesFilter(it.product_id)) return;
        salesByDate.set(d, (salesByDate.get(d) || 0) + Number(it.line_total || 0));
        cogsByDate.set(d, (cogsByDate.get(d) || 0) + Number(it.unit_cost || 0) * Number(it.quantity || 0));
      });
    });

    for (let d = 1; d <= totalDaysInMonth; d++) {
      const dateStr = `${selectedMonth}-${String(d).padStart(2, '0')}`;
      const closing = closingsByDate.get(dateStr);
      const reorder = reordersByDate.get(dateStr);
      const dayOpex = expensesByDate.get(dateStr) || 0;

      let inOrderCost = 0;
      let unsoldCostValue = 0;
      let unsoldQty = 0;
      let unsoldRetailValue = 0;
      let sales = 0;
      let cogs = 0;
      let grossProfit = 0;
      let spoilageLoss = 0;

      const filteredClosingItems = (closing?.items || []).filter(it => matchesFilter(it.product_id));

      if (filteredClosingItems.length > 0) {
        inOrderCost = filteredClosingItems.reduce((sum, it) => sum + (Number(it.received_qty || 0) * Number(it.unit_cost || 0)), 0);
        unsoldCostValue = filteredClosingItems.reduce((sum, it) => sum + (Number(it.unsold_qty || 0) * Number(it.unit_cost || 0)), 0);
        unsoldQty = filteredClosingItems.reduce((sum, it) => sum + Number(it.unsold_qty || 0), 0);
        unsoldRetailValue = filteredClosingItems.reduce((sum, it) => sum + (Number(it.unsold_qty || 0) * Number(it.selling_price || 0)), 0);
        sales = filteredClosingItems.reduce((sum, it) => sum + Number(it.actual_revenue || 0), 0);
        cogs = filteredClosingItems.reduce((sum, it) => sum + Number(it.cogs || 0), 0);
        grossProfit = filteredClosingItems.reduce((sum, it) => sum + Number(it.gross_profit || 0), 0);
        spoilageLoss = filteredClosingItems.reduce((sum, it) => sum + Number(it.spoilage_loss || 0), 0);
      } else {
        sales = salesByDate.get(dateStr) || 0;
        cogs = cogsByDate.get(dateStr) || 0;
        grossProfit = sales - cogs;
      }

      // Fallback for inOrderCost if not detailed in closing items but reorder exists
      if (inOrderCost === 0 && reorder?.items?.length) {
        inOrderCost = reorder.items
          .filter(it => matchesFilter(it.product_id))
          .reduce((sum, it) => sum + (Number(it.order_qty || 0) * Number((it as any).cost_price ?? (it as any).unit_cost ?? 0)), 0);
      }

      const netIncome = grossProfit - (dayOpex + spoilageLoss);
      const cashOnHand = closing ? (closing.actual_cash_on_hand ?? closing.expected_cash_on_hand ?? 0) : 0;

      days.push({
        dayNumber: d,
        date: dateStr,
        sales,
        inOrderCost,
        cogs,
        unsoldCostValue,
        unsoldQty,
        unsoldRetailValue,
        grossProfit,
        opex: dayOpex,
        spoilageLoss,
        netIncome,
        cashOnHand,
        hasActivity: sales > 0 || inOrderCost > 0 || unsoldCostValue > 0 || dayOpex > 0 || spoilageLoss > 0,
      });
    }

    return days;
  }, [selectedMonth, closings, reorders, expenses, localSalesList, prodInfoMap, selectedDept, selectedCategory]);

  // Grand totals for the month (strictly scoped to selectedDept & selectedCategory)
  const monthSummary = useMemo(() => {
    const totalSales = calendarDays.reduce((s, d) => s + d.sales, 0);
    const totalCogs = calendarDays.reduce((s, d) => s + d.cogs, 0);
    const totalGrossProfit = totalSales - totalCogs;
    const totalInOrder = calendarDays.reduce((s, d) => s + d.inOrderCost, 0);
    const totalUnsoldCost = calendarDays.reduce((s, d) => s + d.unsoldCostValue, 0);
    const totalUnsoldQty = calendarDays.reduce((s, d) => s + d.unsoldQty, 0);
    const totalOpex = calendarDays.reduce((s, d) => s + d.opex, 0);
    const totalSpoilage = calendarDays.reduce((s, d) => s + d.spoilageLoss, 0);
    const totalNetIncome = totalGrossProfit - (totalOpex + totalSpoilage);
    const margin = totalSales > 0 ? (totalNetIncome / totalSales) * 100 : 0;

    return {
      totalSales,
      totalInOrder,
      totalCogs,
      totalUnsoldCost,
      totalUnsoldQty,
      totalGrossProfit,
      totalOpex,
      totalSpoilage,
      totalNetIncome,
      margin: margin.toFixed(1),
    };
  }, [calendarDays]);

  // Selected Day specific metrics
  const selectedDayMetrics = useMemo(() => {
    return calendarDays.find(d => d.date === selectedDate) || null;
  }, [calendarDays, selectedDate]);

  // Selected Day specific closing with items breakdown
  const selectedDayClosing = useMemo(() => {
    return closings.find(c => c.date === selectedDate) || null;
  }, [closings, selectedDate]);

  // Department and Category filtered closing items for Day view
  const displayedDayClosingItems = useMemo(() => {
    if (!selectedDayClosing?.items) return [];
    return selectedDayClosing.items.filter(it => {
      const info = prodInfoMap.get(it.product_id);
      const bType = info?.business_type || 'groceries';
      if (bType !== selectedDept) return false;
      if (selectedCategory !== 'all' && info?.category_id !== selectedCategory) return false;
      return true;
    });
  }, [selectedDayClosing, prodInfoMap, selectedDept, selectedCategory]);

  // Active Summary: Displays either Day totals or Month totals based on filterType
  const activeSummary = useMemo(() => {
    if (filterType === 'day') {
      if (!selectedDayMetrics) {
        return {
          totalSales: 0,
          totalInOrder: 0,
          totalCogs: 0,
          totalUnsoldCost: 0,
          totalUnsoldQty: 0,
          totalGrossProfit: 0,
          totalOpex: 0,
          totalSpoilage: 0,
          totalNetIncome: 0,
          margin: '0.0',
        };
      }
      const hasClosingItems = displayedDayClosingItems.length > 0;
      const sales = hasClosingItems ? displayedDayClosingItems.reduce((s, it) => s + it.actual_revenue, 0) : selectedDayMetrics.sales;
      const inOrder = hasClosingItems ? displayedDayClosingItems.reduce((s, it) => s + (it.received_qty * it.unit_cost), 0) : selectedDayMetrics.inOrderCost;
      const cogs = hasClosingItems ? displayedDayClosingItems.reduce((s, it) => s + it.cogs, 0) : selectedDayMetrics.cogs;
      const unsoldCost = hasClosingItems ? displayedDayClosingItems.reduce((s, it) => s + (it.unsold_qty * it.unit_cost), 0) : selectedDayMetrics.unsoldCostValue;
      const unsoldQty = hasClosingItems ? displayedDayClosingItems.reduce((s, it) => s + it.unsold_qty, 0) : selectedDayMetrics.unsoldQty;
      const gross = hasClosingItems ? displayedDayClosingItems.reduce((s, it) => s + it.gross_profit, 0) : selectedDayMetrics.grossProfit;
      const spoilage = hasClosingItems ? displayedDayClosingItems.reduce((s, it) => s + it.spoilage_loss, 0) : selectedDayMetrics.spoilageLoss;
      const opex = selectedDayMetrics.opex;
      const net = gross - (opex + spoilage);
      const margin = sales > 0 ? (net / sales) * 100 : 0;
      return {
        totalSales: sales,
        totalInOrder: inOrder,
        totalCogs: cogs,
        totalUnsoldCost: unsoldCost,
        totalUnsoldQty: unsoldQty,
        totalGrossProfit: gross,
        totalOpex: opex,
        totalSpoilage: spoilage,
        totalNetIncome: net,
        margin: margin.toFixed(1),
      };
    }
    return monthSummary;
  }, [filterType, selectedDayMetrics, monthSummary, displayedDayClosingItems]);

  // Filtered & Paginated Days for monthly view
  const displayedDays = useMemo(() => {
    return filterActiveOnly ? calendarDays.filter(d => d.hasActivity) : calendarDays;
  }, [calendarDays, filterActiveOnly]);

  const totalPages = Math.ceil(displayedDays.length / pageSize) || 1;
  const paginatedDays = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return displayedDays.slice(start, start + pageSize);
  }, [displayedDays, currentPage, pageSize]);

  // Group expenses by category (scoped to selectedDept & date/month)
  const expensesByCategory = useMemo(() => {
    const map = new Map<string, number>();
    const activeExpenses = expenses.filter(e => {
      if ((e.business_type || 'all') !== selectedDept) return false;
      return filterType === 'day'
        ? e.expense_date === selectedDate
        : e.expense_date.startsWith(selectedMonth);
    });

    activeExpenses.forEach(e => {
      map.set(e.category, (map.get(e.category) || 0) + Number(e.amount));
    });
    return Array.from(map.entries())
      .map(([category, amount]) => ({ category, amount }))
      .sort((a, b) => b.amount - a.amount);
  }, [expenses, filterType, selectedDate]);

  // Group sales by product category
  const salesByCategory = useMemo(() => {
    const targetSales = localSalesList.filter(s => {
      const d = s.sold_at?.slice(0, 10) || '';
      return filterType === 'day' ? d === selectedDate : d.startsWith(selectedMonth);
    });

    const catNameMap = new Map(allCategoriesList.map(c => [c.id, c.name]));
    const prodCatMap = new Map<number, string>();
    allProductsList.forEach(p => {
      const name = (p.category_id && catNameMap.get(p.category_id)) || p.category_name || 'Others';
      prodCatMap.set(p.id, name);
    });

    const map = new Map<string, {
      category: string;
      revenue: number;
      cost: number;
      itemsCount: number;
    }>();

    targetSales.forEach(s => {
      s.items?.forEach(it => {
        const prod = prodInfoMap.get(it.product_id);
        const bType = prod?.business_type || 'groceries';
        if (bType !== selectedDept) return;
        if (selectedCategory !== 'all' && prod?.category_id !== selectedCategory) return;

        const cat = prodCatMap.get(it.product_id) || 'Others';
        const lineRev = Number(it.line_total || 0);
        const lineCost = Number(it.unit_cost || 0) * Number(it.quantity || 0);
        const qty = Number(it.quantity || 0);

        const curr = map.get(cat) || { category: cat, revenue: 0, cost: 0, itemsCount: 0 };
        curr.revenue += lineRev;
        curr.cost += lineCost;
        curr.itemsCount += qty;
        map.set(cat, curr);
      });
    });

    const totalRev = Array.from(map.values()).reduce((sum, c) => sum + c.revenue, 0);

    return Array.from(map.values())
      .map(c => {
        const grossProfit = c.revenue - c.cost;
        const marginPct = c.revenue > 0 ? (grossProfit / c.revenue) * 100 : 0;
        const revPct = totalRev > 0 ? (c.revenue / totalRev) * 100 : 0;
        return {
          ...c,
          grossProfit,
          marginPct: marginPct.toFixed(1),
          revPct: revPct.toFixed(1),
        };
      })
      .sort((a, b) => b.revenue - a.revenue);
  }, [localSalesList, filterType, selectedDate, selectedMonth, allProductsList, allCategoriesList, prodInfoMap, selectedDept, selectedCategory]);

  // ── StoreHub Hourly Sales Rush & Velocity Analysis ────────────────
  const hourlyAnalysis = useMemo(() => {
    const targetSales = localSalesList.filter(s => {
      const d = s.sold_at?.slice(0, 10) || '';
      return filterType === 'day' ? d === selectedDate : d.startsWith(selectedMonth);
    });

    // 24 Hours (00:00 - 23:00)
    const hours = Array.from({ length: 24 }, (_, i) => ({
      hour: i,
      label: `${String(i).padStart(2, '0')}:00`,
      sales: 0,
      orders: 0,
      itemsCount: 0,
    }));

    let dineInSales = 0;
    let dineInOrders = 0;
    let takeoutSales = 0;
    let takeoutOrders = 0;
    let deliverySales = 0;
    let deliveryOrders = 0;

    for (const sale of targetSales) {
      if (!sale.sold_at) continue;
      const matchingItems = (sale.items || []).filter(it => {
        const info = prodInfoMap.get(it.product_id);
        const bType = info?.business_type || 'groceries';
        if (bType !== selectedDept) return false;
        if (selectedCategory !== 'all' && info?.category_id !== selectedCategory) return false;
        return true;
      });
      if (matchingItems.length === 0) continue;

      const deptSaleTotal = matchingItems.reduce((sum, it) => sum + Number(it.line_total || 0), 0);
      const deptItemsCount = matchingItems.reduce((sum, it) => sum + Number(it.quantity || 1), 0);

      const d = new Date(sale.sold_at);
      const h = d.getHours();
      if (h >= 0 && h < 24) {
        hours[h].sales += deptSaleTotal;
        hours[h].orders += 1;
        hours[h].itemsCount += deptItemsCount;
      }

      const type = sale.order_type || 'TAKEOUT';
      if (type === 'DINE_IN') {
        dineInSales += deptSaleTotal;
        dineInOrders += 1;
      } else if (type === 'DELIVERY') {
        deliverySales += deptSaleTotal;
        deliveryOrders += 1;
      } else {
        takeoutSales += deptSaleTotal;
        takeoutOrders += 1;
      }
    }

    const activeWindow = hours.filter(h => h.hour >= 6 && h.hour <= 23);
    const peak = hours.reduce((max, h) => (h.sales > max.sales ? h : max), hours[0]);

    return {
      chartData: activeWindow,
      allHours: hours,
      peakHour: peak,
      orderTypes: {
        dineIn: { sales: dineInSales, count: dineInOrders },
        takeout: { sales: takeoutSales, count: takeoutOrders },
        delivery: { sales: deliverySales, count: deliveryOrders },
      },
      totalSales: dineInSales + takeoutSales + deliverySales,
      totalOrders: dineInOrders + takeoutOrders + deliveryOrders,
    };
  }, [localSalesList, filterType, selectedDate, selectedMonth, prodInfoMap, selectedDept, selectedCategory]);

  // ── StoreHub Product Mix & Velocity Matrix ────────────────────────
  const productMix = useMemo(() => {
    const targetSales = localSalesList.filter(s => {
      const d = s.sold_at?.slice(0, 10) || '';
      return filterType === 'day' ? d === selectedDate : d.startsWith(selectedMonth);
    });

    const itemMap = new Map<number, {
      id: number;
      name: string;
      category: string;
      quantity: number;
      revenue: number;
      profit: number;
    }>();

    for (const sale of targetSales) {
      for (const item of sale.items || []) {
        const info = prodInfoMap.get(item.product_id);
        const bType = info?.business_type || 'groceries';
        if (bType !== selectedDept) continue;
        if (selectedCategory !== 'all' && info?.category_id !== selectedCategory) continue;
        const catName = allCategoriesList.find(c => c.id === info?.category_id)?.name || 'General';
        const qty = item.quantity || 0;
        const rev = item.line_total || (qty * item.unit_price) || 0;
        const cost = (item.unit_cost || 0) * qty;
        const profit = rev - cost;

        const existing = itemMap.get(item.product_id);
        if (existing) {
          existing.quantity += qty;
          existing.revenue += rev;
          existing.profit += profit;
        } else {
          itemMap.set(item.product_id, {
            id: item.product_id,
            name: item.product_name,
            category: catName,
            quantity: qty,
            revenue: rev,
            profit,
          });
        }
      }
    }

    const allSold = Array.from(itemMap.values());
    const topFastMoving = [...allSold].sort((a, b) => b.quantity - a.quantity).slice(0, 10);
    const topRevenue = [...allSold].sort((a, b) => b.revenue - a.revenue).slice(0, 10);

    const soldIds = new Set(itemMap.keys());
    const slowMoving = allProductsList
      .filter(p => p.is_active && !soldIds.has(p.id))
      .slice(0, 8)
      .map(p => ({
        id: p.id,
        name: p.name,
        category: allCategoriesList.find(c => c.id === p.category_id)?.name || 'General',
        stock: p.current_stock || 0,
      }));

    return {
      topFastMoving,
      topRevenue,
      slowMoving,
      uniqueCount: allSold.length,
    };
  }, [localSalesList, filterType, selectedDate, selectedMonth, allProductsList, allCategoriesList, prodInfoMap]);

  const [showPrintPreview, setShowPrintPreview] = useState(false);

  const handlePrint = () => {
    setShowPrintPreview(true);
  };

  const handleExportCSV = () => {
    if (filterType === 'day' && selectedDayClosing && selectedDayClosing.items && selectedDayClosing.items.length > 0) {
      // Export detailed item breakdown for this day
      const headers = [
        'Product Name',
        'SKU',
        'In-Order / Received Qty',
        'Unit Cost',
        'Sold Qty',
        'Unsold Qty',
        'Selling Price',
        'Unsold Cost Value',
        'Sales Revenue',
        'COGS',
        'Gross Profit',
        'Spoilage Qty',
        'Spoilage Loss',
      ];
      const rows = selectedDayClosing.items.map(it => [
        `"${it.product_name}"`,
        it.sku,
        it.received_qty,
        it.unit_cost.toFixed(2),
        it.sold_qty,
        it.unsold_qty,
        it.selling_price.toFixed(2),
        (it.unsold_qty * it.unit_cost).toFixed(2),
        it.actual_revenue.toFixed(2),
        it.cogs.toFixed(2),
        it.gross_profit.toFixed(2),
        it.spoilage_qty,
        it.spoilage_loss.toFixed(2),
      ]);

      const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
      const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.setAttribute('download', `Daily_PL_Report_${selectedDate}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      return;
    }

    // Export monthly statement
    const headers = [
      'Day',
      'Date',
      'Sales Revenue',
      'In-Order Cost',
      'COGS (Sold Cost)',
      'Unsold Stock Value (Cost)',
      'Unsold Qty',
      'Gross Profit',
      'OPEX',
      'Spoilage Loss',
      'Cash On-Hand',
      'Net Income',
    ];
    const rows = calendarDays.map(d => [
      d.dayNumber,
      d.date,
      d.sales.toFixed(2),
      d.inOrderCost.toFixed(2),
      d.cogs.toFixed(2),
      d.unsoldCostValue.toFixed(2),
      d.unsoldQty,
      d.grossProfit.toFixed(2),
      d.opex.toFixed(2),
      d.spoilageLoss.toFixed(2),
      d.cashOnHand.toFixed(2),
      d.netIncome.toFixed(2),
    ]);

    const csvContent = [headers.join(','), ...rows.map(r => r.join(','))].join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Monthly_P&L_Report_${selectedMonth}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="flex-1 min-h-0 flex flex-col space-y-2 sm:space-y-2.5 animate-fade-in w-full overflow-hidden">

      {/* FIX #4: Offline disclaimer — warns user that data may be incomplete when server is unreachable */}
      {!serverProfit && !loading && (
        <div className="flex items-center gap-2 p-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex-shrink-0">
          <svg className="w-4 h-4 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
          <span>
            <strong>Offline Mode:</strong> Data is based on local offline cache. Synchronize with server to ensure all branch transactions are fully consolidated.
          </span>
        </div>
      )}

      {/* Header Bar with Date Selection Tools */}
      <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-2">
        <div className="hidden lg:block">
          <h1 className="text-base sm:text-xl font-bold text-surface-50 flex items-center gap-1.5">
            <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg> <span>Financial Reports & P&L Statement</span>
          </h1>
          <p className="hidden sm:block text-surface-400 text-[11px] sm:text-xs">
            {filterType === 'day' ? (
              <span>
                Financial Statement for Date:{' '}
                <strong className="text-primary-300 font-mono">{selectedDate}</strong>
              </span>
            ) : (
              <span>
                Monthly Financial Statement for{' '}
                <strong className="text-primary-300 font-mono">{selectedMonth}</strong>
              </span>
            )}
          </p>
        </div>

        {/* Date Filter Selection Controls */}
        <div className="flex items-center justify-between gap-1.5 w-full sm:w-auto shrink-0">
          {/* Quick Date Pills: Today, Yesterday, Monthly */}
          <div className="grid grid-cols-3 sm:flex items-center bg-surface-900/90 p-0.5 rounded-lg border border-surface-800/40 shadow-xs flex-1 sm:flex-initial">
            <button
              type="button"
              onClick={handleSelectToday}
              className={`px-1.5 sm:px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                filterType === 'day' && selectedDate === todayStr
                  ? 'bg-primary-600 text-white shadow-xs'
                  : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              Today
            </button>
            <button
              type="button"
              onClick={handleSelectYesterday}
              className={`px-1.5 sm:px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                filterType === 'day' && selectedDate === yesterdayStr
                  ? 'bg-primary-600 text-white shadow-xs'
                  : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              Yesterday
            </button>
            <button
              type="button"
              onClick={handleSelectMonthMode}
              className={`px-1.5 sm:px-2 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap text-center ${
                filterType === 'month'
                  ? 'bg-primary-600 text-white shadow-xs'
                  : 'text-surface-400 hover:text-surface-200'
              }`}
            >
              Full Month
            </button>
          </div>

          {/* Mode Switcher & Specific Pickers */}
          <div className="flex items-center gap-1 shrink-0">
            {filterType === 'day' ? (
              <input
                type="date"
                value={selectedDate}
                onChange={e => handleDayChange(e.target.value)}
                className="text-[11px] sm:text-xs py-1 px-1.5 sm:px-2 rounded-lg bg-surface-900 border border-primary-500/60 text-surface-100 font-semibold cursor-pointer focus:outline-none focus:border-primary-500 shadow-xs w-[120px] sm:w-36 font-mono"
              />
            ) : (
              <input
                type="month"
                value={selectedMonth}
                onChange={e => setSelectedMonth(e.target.value)}
                className="text-[11px] sm:text-xs py-1 px-1.5 sm:px-2 rounded-lg bg-surface-900 border border-surface-800/80 text-surface-100 font-semibold cursor-pointer focus:outline-none focus:border-primary-500 shadow-xs w-[124px] sm:w-36 font-mono"
              />
            )}
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex-1 min-h-0 flex items-center justify-center py-20">
          <div className="flex flex-col items-center gap-2">
            <div className="w-8 h-8 border-2 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
            <p className="text-surface-400 text-xs">Computing financial statements and inventory valuation...</p>
          </div>
        </div>
      ) : (
        <>
          {/* ── ROW 2: Standard Business Filter Ribbon ── */}
          <div className="flex-shrink-0">
            <BusinessFilterRibbon
              selectedBusiness={selectedDept}
              showAllOption={false}
              onSelectBusiness={(deptId: string) => {
                setSelectedDept(deptId as any);
                setSelectedCategory('all');
              }}
            />
          </div>

          {/* ── ROW 3: Responsive Command Bar (Tabs, Category Selector, Quick Metrics, Tools) ── */}
          <div className="flex-shrink-0 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 flex-wrap">
            {/* Tab Switcher Pills (Single-line 4-col grid on mobile) */}
            <div className="grid grid-cols-4 sm:flex sm:items-center gap-0.5 bg-surface-900/90 p-0.5 rounded-lg border border-surface-800/60 shadow-xs w-full sm:w-auto">
              <button
                type="button"
                onClick={() => setActiveTab('daily')}
                className={`h-6 px-1 sm:px-2 text-[10px] sm:text-[11px] font-bold rounded-md transition-all cursor-pointer flex items-center justify-center sm:justify-start gap-1 min-w-0 truncate ${
                  activeTab === 'daily'
                    ? 'bg-primary-600 text-white shadow-xs'
                    : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                <svg className="hidden sm:block w-3.5 h-3.5 text-primary-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg>
                <span className="truncate sm:hidden">{filterType === 'day' ? selectedDate.slice(5) : 'Daily'}</span>
                <span className="truncate hidden sm:inline">{filterType === 'day' ? `Daily (${selectedDate.slice(5)})` : 'Daily P&L'}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('categories')}
                className={`h-6 px-1 sm:px-2 text-[10px] sm:text-[11px] font-bold rounded-md transition-all cursor-pointer flex items-center justify-center sm:justify-start gap-1 min-w-0 truncate ${
                  activeTab === 'categories'
                    ? 'bg-primary-600 text-white shadow-xs'
                    : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                <svg className="hidden sm:block w-3.5 h-3.5 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg>
                <span className="truncate sm:hidden">Cat ({salesByCategory.length})</span>
                <span className="truncate hidden sm:inline">By Category ({salesByCategory.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('expenses')}
                className={`h-6 px-1 sm:px-2 text-[10px] sm:text-[11px] font-bold rounded-md transition-all cursor-pointer flex items-center justify-center sm:justify-start gap-1 min-w-0 truncate ${
                  activeTab === 'expenses'
                    ? 'bg-primary-600 text-white shadow-xs'
                    : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                <svg className="hidden sm:block w-3.5 h-3.5 text-rose-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg>
                <span className="truncate sm:hidden">Exp ({expensesByCategory.length})</span>
                <span className="truncate hidden sm:inline">Expenses ({expensesByCategory.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('sales_rush')}
                className={`h-6 px-1 sm:px-2 text-[10px] sm:text-[11px] font-bold rounded-md transition-all cursor-pointer flex items-center justify-center sm:justify-start gap-1 min-w-0 truncate ${
                  activeTab === 'sales_rush'
                    ? 'bg-primary-600 text-white shadow-xs'
                    : 'text-surface-400 hover:text-surface-200'
                }`}
              >
                <svg className="hidden sm:block w-3.5 h-3.5 text-amber-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                <span className="truncate sm:hidden">Rush</span>
                <span className="truncate hidden sm:inline">Sales Rush</span>
              </button>
            </div>

            {/* Category Dropdown + Right Tools on the SAME line */}
            <div className="flex items-center justify-between gap-1.5 w-full sm:w-auto sm:flex-1">
              <select
                value={selectedCategory}
                onChange={e => setSelectedCategory(e.target.value === 'all' ? 'all' : Number(e.target.value))}
                className="h-7 px-2 rounded-lg bg-surface-900 border border-surface-800/60 text-surface-200 text-[11px] font-semibold focus:outline-none focus:border-primary-500 cursor-pointer shadow-xs flex-1 min-w-0 sm:flex-initial sm:max-w-[200px] truncate"
              >
                <option value="all">All Categories ({departments.find(d => d.id === selectedDept)?.label || ''})</option>
                {displayCategories.map(cat => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>

              {/* Inlined Metrics & Right Tools */}
              <div className="flex items-center gap-1.5 shrink-0 sm:ml-auto">
              <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden sm:flex">
                <span className="text-surface-400">Sales</span>
                <span className="text-surface-100 font-mono">{formatCurrency(activeSummary.totalSales)}</span>
              </span>
              <span className="h-7 px-2 rounded-lg bg-surface-850/70 border border-surface-800/40 flex items-center gap-1 text-[10px] font-bold shrink-0 hidden md:flex">
                <span className="text-surface-400">Net Profit</span>
                <span className="text-emerald-400 font-mono">{formatCurrency(activeSummary.totalNetIncome)} ({activeSummary.margin}%)</span>
              </span>

              {activeTab === 'daily' && (
                <div className="flex items-center bg-surface-900/90 p-0.5 rounded-lg border border-surface-800/60 shrink-0">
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
                    <span className="hidden sm:inline">Table</span>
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
                    <span className="hidden sm:inline">Cards</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={handleExportCSV}
                className="h-7 px-2.5 rounded-lg bg-surface-850 hover:bg-surface-800 text-surface-200 border border-surface-800/70 text-xs font-semibold flex items-center gap-1 shadow-xs cursor-pointer transition-colors whitespace-nowrap"
                title="Export CSV"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" /></svg>
                <span className="hidden xs:inline">CSV</span>
              </button>
              <button
                type="button"
                onClick={handlePrint}
                className="h-7 px-2.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-xs font-semibold shadow-xs shadow-primary-600/20 transition-all cursor-pointer whitespace-nowrap active:scale-95 flex items-center gap-1"
                title="Print report"
              >
                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" /></svg>
                <span className="hidden xs:inline">Print</span>
              </button>
            </div>
            </div>
          </div>

          {/* Summary KPI Cards - High Information Density (Mobile & Desktop) */}
          <div className="flex-shrink-0">
            {/* Mobile View: 2 Hero Cards + 6 Compact Badges */}
            <div className="sm:hidden flex flex-col gap-1.5">
              <div className="grid grid-cols-2 gap-1.5">
                <div className="p-2 rounded-lg bg-surface-850 border border-surface-800/40 shadow-xs">
                  <div className="flex items-center justify-between text-[10px] text-surface-400">
                    <span className="font-bold uppercase tracking-wider">Gross Sales</span>
                    <span className="text-[9px] text-surface-500">
                      {filterType === 'day' ? 'Daily' : 'Monthly'}
                    </span>
                  </div>
                  <p className="text-sm font-extrabold text-surface-100 mt-0.5 font-mono">
                    {formatCurrency(activeSummary.totalSales)}
                  </p>
                </div>
                <div className="p-2 rounded-lg bg-primary-950/60 border border-primary-500/40 shadow-xs">
                  <div className="flex items-center justify-between text-[10px] text-primary-300">
                    <span className="font-bold uppercase tracking-wider">Net Profit</span>
                    <span className="text-[9px] font-bold bg-primary-900/60 px-1 rounded border border-primary-600/30">
                      {activeSummary.margin}%
                    </span>
                  </div>
                  <p className="text-sm font-black text-primary-400 mt-0.5 font-mono">
                    {formatCurrency(activeSummary.totalNetIncome)}
                  </p>
                </div>
              </div>

              {/* 6 Micro Metrics in 2 rows of 3 */}
              <div className="grid grid-cols-3 gap-1">
                <div className="p-1 rounded bg-surface-850/90 border border-surface-800/40 text-center">
                  <span className="text-[8.5px] font-semibold text-indigo-400 block truncate">Purchases</span>
                  <p className="text-[11px] font-bold text-indigo-300 font-mono mt-0.5 truncate">{formatCurrency(activeSummary.totalInOrder)}</p>
                </div>
                <div className="p-1 rounded bg-surface-850/90 border border-surface-800/40 text-center">
                  <span className="text-[8.5px] font-semibold text-amber-400 block truncate">COGS</span>
                  <p className="text-[11px] font-bold text-amber-300 font-mono mt-0.5 truncate">{formatCurrency(activeSummary.totalCogs)}</p>
                </div>
                <div className="p-1 rounded bg-surface-850/90 border border-surface-800/40 text-center">
                  <span className="text-[8.5px] font-semibold text-sky-400 block truncate">Ending Stock</span>
                  <p className="text-[11px] font-bold text-sky-300 font-mono mt-0.5 truncate">{formatCurrency(activeSummary.totalUnsoldCost)}</p>
                </div>
                <div className="p-1 rounded bg-surface-850/90 border border-surface-800/40 text-center">
                  <span className="text-[8.5px] font-semibold text-emerald-400 block truncate">Gross Profit</span>
                  <p className="text-[11px] font-bold text-emerald-300 font-mono mt-0.5 truncate">{formatCurrency(activeSummary.totalGrossProfit)}</p>
                </div>
                <div className="p-1 rounded bg-surface-850/90 border border-surface-800/40 text-center">
                  <span className="text-[8.5px] font-semibold text-rose-400 block truncate">Operating Exp.</span>
                  <p className="text-[11px] font-bold text-rose-300 font-mono mt-0.5 truncate">{formatCurrency(activeSummary.totalOpex)}</p>
                </div>
                <div className="p-1 rounded bg-surface-850/90 border border-surface-800/40 text-center">
                  <span className="text-[8.5px] font-semibold text-danger-400 block truncate">Spoilage</span>
                  <p className="text-[11px] font-bold text-danger-300 font-mono mt-0.5 truncate">{formatCurrency(activeSummary.totalSpoilage)}</p>
                </div>
              </div>
            </div>

            {/* Desktop / Tablet View: 8 Sleek High-Density Metric Cards */}
            <div className="hidden sm:grid sm:grid-cols-4 lg:grid-cols-8 gap-1.5 lg:gap-2">
              {/* 1. Gross Sales */}
              <div className="p-2 rounded-xl bg-surface-850 border border-surface-800/40 shadow-xs flex flex-col justify-between">
                <div>
                  <span className="text-[10px] font-bold text-surface-400 uppercase tracking-tight block">Gross Sales</span>
                  <span className="text-[9px] text-surface-500 font-medium block -mt-0.5">Revenue</span>
                </div>
                <p className="text-sm lg:text-base font-extrabold text-surface-100 font-mono mt-0.5">
                  {formatCurrency(activeSummary.totalSales)}
                </p>
                <span className="text-[9.5px] text-surface-500 truncate">
                  {filterType === 'day' ? `Date: ${selectedDate.slice(5)}` : 'Monthly Total'}
                </span>
              </div>

              {/* 2. Total In-Order / Purchases */}
              <div className="p-2 rounded-xl bg-indigo-950/30 border border-indigo-500/30 shadow-xs flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-bold text-indigo-300 uppercase tracking-tight block">Purchases</span>
                    <span className="text-[9px] text-indigo-400/80 font-medium block -mt-0.5">Restock Orders</span>
                  </div>
                  <span className="text-[9px] text-indigo-400 font-bold">QTY</span>
                </div>
                <p className="text-sm lg:text-base font-extrabold text-indigo-300 font-mono mt-0.5">
                  {formatCurrency(activeSummary.totalInOrder)}
                </p>
                <span className="text-[9.5px] text-indigo-400/80 truncate">Purchased Goods Value</span>
              </div>

              {/* 3. COGS */}
              <div className="p-2 rounded-xl bg-surface-850 border border-surface-800/40 shadow-xs flex flex-col justify-between">
                <div>
                  <span className="text-[10px] font-bold text-amber-400 uppercase tracking-tight flex items-center gap-1">
                    COGS
                    <InfoTooltip text="Cost of Goods Sold — kabuuang puhunan ng mga items na nabenta." />
                  </span>
                  <span className="text-[9px] text-surface-500 font-medium block -mt-0.5">Puhunan ng Nabenta</span>
                </div>
                <p className="text-sm lg:text-base font-extrabold text-amber-300 font-mono mt-0.5">
                  {formatCurrency(activeSummary.totalCogs)}
                </p>
                <span className="text-[9.5px] text-surface-500 truncate">Direct Product Cost</span>
              </div>

              {/* 4. Unsold Value */}
              <div className="p-2 rounded-xl bg-sky-950/30 border border-sky-500/30 shadow-xs flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-bold text-sky-300 uppercase tracking-tight block">Ending Stock</span>
                    <span className="text-[9px] text-sky-400/80 font-medium block -mt-0.5">Unsold Asset</span>
                  </div>
                  <span className="text-[9px] text-sky-400 font-bold bg-sky-900/40 px-1 rounded">{activeSummary.totalUnsoldQty} pcs</span>
                </div>
                <p className="text-sm lg:text-base font-extrabold text-sky-300 font-mono mt-0.5">
                  {formatCurrency(activeSummary.totalUnsoldCost)}
                </p>
                <span className="text-[9.5px] text-sky-400/80 truncate">Freezer & Storage Value</span>
              </div>

              {/* 5. Gross Profit */}
              <div className="p-2 rounded-xl bg-surface-850 border border-surface-800/40 shadow-xs flex flex-col justify-between">
                <div>
                  <span className="text-[10px] font-bold text-emerald-400 uppercase tracking-tight flex items-center gap-1">
                    Gross Profit
                    <InfoTooltip text="Kita mula sa benta bago ibawas ang mga gastos ng tindahan (kuryente, upa, etc.)." />
                  </span>
                  <span className="text-[9px] text-surface-500 font-medium block -mt-0.5">Kita Bago Gastos</span>
                </div>
                <p className="text-sm lg:text-base font-extrabold text-emerald-300 font-mono mt-0.5">
                  {formatCurrency(activeSummary.totalGrossProfit)}
                </p>
                <span className="text-[9.5px] text-surface-500 truncate">Revenue minus COGS</span>
              </div>

              {/* 6. OPEX */}
              <div className="p-2 rounded-xl bg-surface-850 border border-surface-800/40 shadow-xs flex flex-col justify-between">
                <div>
                  <span className="text-[10px] font-bold text-rose-400 uppercase tracking-tight flex items-center gap-1">
                    Operating Exp.
                    <InfoTooltip text="Mga araw-araw na gastos ng tindahan tulad ng uling, plastik, upa, at kuryente." />
                  </span>
                  <span className="text-[9px] text-surface-500 font-medium block -mt-0.5">Gastos ng Tindahan</span>
                </div>
                <p className="text-sm lg:text-base font-extrabold text-rose-300 font-mono mt-0.5">
                  {formatCurrency(activeSummary.totalOpex)}
                </p>
                <span className="text-[9.5px] text-surface-500 truncate">Utilities, rent, supplies</span>
              </div>

              {/* 7. Spoilage */}
              <div className="p-2 rounded-xl bg-surface-850 border border-surface-800/40 shadow-xs flex flex-col justify-between">
                <div>
                  <span className="text-[10px] font-bold text-danger-400 uppercase tracking-tight block">Spoilage & Loss</span>
                  <span className="text-[9px] text-surface-500 font-medium block -mt-0.5">Waste & Damages</span>
                </div>
                <p className="text-sm lg:text-base font-extrabold text-danger-300 font-mono mt-0.5">
                  {formatCurrency(activeSummary.totalSpoilage)}
                </p>
                <span className="text-[9.5px] text-surface-500 truncate">Discarded / damaged stock</span>
              </div>

              {/* 8. Net Income */}
              <div className="p-2 rounded-xl bg-primary-950/50 border border-primary-500/40 shadow-xs flex flex-col justify-between">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="text-[10px] font-bold text-primary-300 uppercase tracking-tight flex items-center gap-1">
                      Net Profit
                      <InfoTooltip text="Malinis na kita pagkatapos ibawas lahat ng puhunan, gastos, at nasirang paninda." />
                    </span>
                    <span className="text-[9px] text-primary-400/80 font-medium block -mt-0.5">Malinis na Kita</span>
                  </div>
                  <span className="text-[9px] font-bold bg-primary-900/60 text-primary-300 px-1 rounded border border-primary-600/30">
                    {activeSummary.margin}%
                  </span>
                </div>
                <p className="text-sm lg:text-base font-black text-primary-400 font-mono mt-0.5">
                  {formatCurrency(activeSummary.totalNetIncome)}
                </p>
                <span className="text-[9.5px] text-primary-400/90 truncate">Net bottom line</span>
              </div>
            </div>
          </div>

          {/* Main Content Area: 100% Full-Width (Zero Horizontal Overflow, Maximum Space Usage) */}
          {activeTab === 'daily' ? (
            <div className="flex-1 min-h-0 bg-surface-850 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-xs">
              {/* Day Filter Active Banner with Subview switchers */}
              {filterType === 'day' && (
                <div className="px-3 py-1.5 bg-surface-900 border-b border-surface-800/40 flex items-center justify-between gap-2 flex-wrap text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-bold text-primary-300 flex items-center gap-1">
                      <svg className="w-3.5 h-3.5 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7V3m8 4V3m-9 8h10M5 21h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v12a2 2 0 002 2z" /></svg> Date: {selectedDate}
                    </span>
                    {selectedDayMetrics?.hasActivity ? (
                      <span className="text-[10px] text-emerald-400 bg-emerald-950/60 px-1.5 py-0.2 rounded border border-emerald-600/30">
                        Transactions Recorded
                      </span>
                    ) : (
                      <span className="text-[10px] text-surface-400 bg-surface-800 px-1.5 py-0.2 rounded">
                        No Activity
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1">
                    {selectedDayClosing?.items && selectedDayClosing.items.length > 0 && (
                      <div className="flex items-center bg-surface-800 p-0.5 rounded border border-surface-800/40">
                        <button
                          onClick={() => setDaySubView('products')}
                          className={`px-2 py-0.5 text-[10.5px] font-medium rounded transition-colors ${
                            daySubView === 'products'
                              ? 'bg-primary-600 text-white font-bold'
                              : 'text-surface-400 hover:text-surface-200'
                          }`}
                        >
                          Product Breakdown ({displayedDayClosingItems.length})
                        </button>
                        <button
                          onClick={() => setDaySubView('calendar')}
                          className={`px-2 py-0.5 text-[10.5px] font-medium rounded transition-colors ${
                            daySubView === 'calendar'
                              ? 'bg-primary-600 text-white font-bold'
                              : 'text-surface-400 hover:text-surface-200'
                          }`}
                        >
                          Monthly Calendar (1-31)
                        </button>
                      </div>
                    )}
                    <button
                      onClick={() => setFilterType('month')}
                      className="text-[10px] text-surface-400 hover:text-surface-200 underline ml-1 cursor-pointer"
                    >
                      Back to Monthly View
                    </button>
                  </div>
                </div>
              )}

              {/* View 1: Day Detailed Product Breakdown (If Day Filter is active & subview is 'products') */}
              {filterType === 'day' && daySubView === 'products' && selectedDayClosing?.items && displayedDayClosingItems.length > 0 ? (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
                    {viewMode === 'cards' ? (
                      /* Mobile Cards for Day Product Breakdown */
                      <div className="p-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                        {displayedDayClosingItems.map(it => (
                          <div
                            key={it.product_id}
                            className="p-2.5 rounded-xl border border-surface-800/40 bg-surface-900/80 shadow-xs flex flex-col justify-between"
                          >
                            <div className="flex items-center justify-between pb-1.5 border-b border-surface-800/80">
                              <div>
                                <h4 className="text-xs font-bold text-surface-100">{it.product_name}</h4>
                                <span className="text-[10px] text-surface-400 font-mono">{it.sku}</span>
                              </div>
                              <div className="text-right">
                                <span className="text-[9px] text-emerald-400 uppercase mr-1">Profit:</span>
                                <span className="text-xs font-bold text-emerald-300 font-mono">
                                  {formatCurrency(it.gross_profit)}
                                </span>
                              </div>
                            </div>

                            <div className="pt-2 grid grid-cols-2 gap-1.5 text-[10.5px]">
                              <div className="p-1 rounded bg-surface-800/50">
                                <span className="text-[9px] text-indigo-300 block truncate">Restocked</span>
                                <span className="font-bold text-indigo-200 font-mono">
                                  {it.received_qty} pcs ({formatCurrency(it.received_qty * it.unit_cost)})
                                </span>
                              </div>
                              <div className="p-1 rounded bg-surface-800/50">
                                <span className="text-[9px] text-sky-300 block truncate">Unsold</span>
                                <span className="font-bold text-sky-200 font-mono">
                                  {it.unsold_qty} pcs ({formatCurrency(it.unsold_qty * it.unit_cost)})
                                </span>
                              </div>
                              <div className="p-1 rounded bg-surface-800/50">
                                <span className="text-[9px] text-surface-400 block truncate">Sold ({it.sold_qty} pcs)</span>
                                <span className="font-bold text-surface-100 font-mono">{formatCurrency(it.actual_revenue)}</span>
                              </div>
                              <div className="p-1 rounded bg-surface-800/50">
                                <span className="text-[9px] text-amber-400 block truncate">Product COGS</span>
                                <span className="font-bold text-amber-300 font-mono">{formatCurrency(it.cogs)}</span>
                              </div>
                            </div>

                            {it.spoilage_qty > 0 && (
                              <div className="mt-1.5 pt-1 border-t border-surface-800/60 flex items-center justify-between text-[10px] text-danger-400">
                                <span>Spoilage: {it.spoilage_qty} pcs</span>
                                <span className="font-mono font-bold">-{formatCurrency(it.spoilage_loss)}</span>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      /* Table for Day Product Breakdown - Fixed widths, ZERO horizontal overflow */
                      <table className="w-full text-left md:min-w-[720px] border-collapse whitespace-nowrap">
                        <thead className="sticky top-0 bg-surface-900 border-b border-surface-800/40 z-10 shadow-xs">
                          <tr>
                            <th className="px-3 py-2 text-xs font-bold text-surface-400 uppercase tracking-tight">
                              Product Name
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-indigo-300 uppercase tracking-tight text-right">
                              Ordered
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-surface-300 uppercase tracking-tight text-right">
                              Sold
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-sky-300 uppercase tracking-tight text-right">
                              Unsold
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-surface-100 uppercase tracking-tight text-right">
                              Sales
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-amber-400 uppercase tracking-tight text-right">
                              COGS
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-emerald-400 uppercase tracking-tight text-right">
                              Gross Profit
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-danger-400 uppercase tracking-tight text-right hidden sm:table-cell">
                              Spoilage
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-700/30 font-mono text-[11px] sm:text-xs">
                          {displayedDayClosingItems.map(it => (
                            <tr key={it.product_id} className="hover:bg-surface-700/20 transition-colors">
                              <td className="px-2 py-1.5 font-sans font-medium text-surface-100 truncate">
                                <span>{it.product_name}</span>{' '}
                                <span className="text-[10px] text-surface-400 font-mono">({it.sku})</span>
                              </td>
                              <td className="px-1.5 py-1.5 text-right text-indigo-300 font-medium truncate">
                                {it.received_qty > 0 ? (
                                  <span>
                                    {it.received_qty} <span className="text-[9.5px] text-indigo-400/80 font-sans">({formatCurrency(it.received_qty * it.unit_cost)})</span>
                                  </span>
                                ) : (
                                  '—'
                                )}
                              </td>
                              <td className="px-1.5 py-1.5 text-right text-surface-200 truncate">
                                {it.sold_qty > 0 ? `${it.sold_qty} pcs` : '—'}
                              </td>
                              <td className="px-1.5 py-1.5 text-right text-sky-300 font-medium truncate">
                                {it.unsold_qty > 0 ? (
                                  <span>
                                    {it.unsold_qty} <span className="text-[9.5px] text-sky-400/80 font-sans">({formatCurrency(it.unsold_qty * it.unit_cost)})</span>
                                  </span>
                                ) : (
                                  '0'
                                )}
                              </td>
                              <td className="px-1.5 py-1.5 text-right text-surface-100 font-bold truncate">
                                {it.actual_revenue > 0 ? formatCurrency(it.actual_revenue) : '—'}
                              </td>
                              <td className="px-1.5 py-1.5 text-right text-amber-300/90 truncate">
                                {it.cogs > 0 ? formatCurrency(it.cogs) : '—'}
                              </td>
                              <td className="px-1.5 py-1.5 text-right text-emerald-300 font-bold truncate">
                                {it.gross_profit > 0 ? formatCurrency(it.gross_profit) : '—'}
                              </td>
                              <td className="px-2 py-1.5 text-right text-danger-300 truncate hidden sm:table-cell">
                                {it.spoilage_loss > 0 ? formatCurrency(it.spoilage_loss) : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Cash Drawer Reconciliation Summary at bottom */}
                  {selectedDayClosing.actual_cash_on_hand !== undefined && (
                    <div className="px-3 py-2 bg-surface-900 border-t border-surface-800/40 flex items-center justify-between gap-3 text-xs flex-wrap font-mono">
                      <div className="flex items-center gap-3">
                        <span className="text-surface-400 font-sans">Cash Drawer Reconciliation:</span>
                        <span>
                          Expected: <strong className="text-surface-200">{formatCurrency(selectedDayClosing.expected_cash_on_hand || 0)}</strong>
                        </span>
                        <span>
                          Actual Drawer Cash: <strong className="text-sky-300">{formatCurrency(selectedDayClosing.actual_cash_on_hand || 0)}</strong>
                        </span>
                      </div>
                      <div>
                        {selectedDayClosing.cash_discrepancy !== undefined && selectedDayClosing.cash_discrepancy !== 0 ? (
                          <span className={selectedDayClosing.cash_discrepancy > 0 ? 'text-emerald-400 font-bold' : 'text-danger-400 font-bold'}>
                            {selectedDayClosing.cash_discrepancy > 0 ? 'Overage: +' : 'Shortage: '}
                            {formatCurrency(selectedDayClosing.cash_discrepancy)}
                          </span>
                        ) : (
                          <span className="text-emerald-400 font-bold">Cash Drawer Balanced</span>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* View 2: Monthly Calendar Statement (1 to 31) - Full Width */
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                  <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
                    {viewMode === 'cards' ? (
                      /* Cards View - Zero Horizontal Scroll, 100% Space Efficient on Mobile/Tablet/Desktop */
                      <div className="p-2 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                        {paginatedDays.length === 0 ? (
                          <div className="col-span-full py-8 text-center text-xs text-surface-400">
                            No records found for the selected filter
                          </div>
                        ) : (
                          paginatedDays.map(day => (
                            <div
                              key={day.dayNumber}
                              onClick={() => {
                                setSelectedDate(day.date);
                                setFilterType('day');
                              }}
                              className={`p-2.5 rounded-xl border transition-all cursor-pointer hover:border-primary-500/50 ${
                                day.date === selectedDate && filterType === 'day'
                                  ? 'bg-primary-950/30 border-primary-500/80 ring-1 ring-primary-500/30'
                                  : day.hasActivity
                                  ? 'bg-surface-900/90 border-surface-800/40 shadow-xs'
                                  : 'bg-surface-900/30 border-surface-800/40 opacity-55'
                              }`}
                            >
                              {/* Card Header: Day + Net Profit */}
                              <div className="flex items-center justify-between pb-1.5 border-b border-surface-800/80">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-xs font-bold text-surface-200">
                                    Day {day.dayNumber}
                                  </span>
                                  <span className="text-[10px] text-surface-400 font-mono">
                                    ({day.date.slice(5)})
                                  </span>
                                  {day.hasActivity && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                                  )}
                                </div>
                                <div className="text-right">
                                  <span className="text-[9.5px] text-surface-400 uppercase mr-1">Net:</span>
                                  <span
                                    className={`text-xs font-bold font-mono ${
                                      day.hasActivity
                                        ? day.netIncome >= 0
                                          ? 'text-primary-400 font-black'
                                          : 'text-danger-400 font-black'
                                        : 'text-surface-500'
                                    }`}
                                  >
                                    {day.hasActivity ? formatCurrency(day.netIncome) : '—'}
                                  </span>
                                </div>
                              </div>

                              {day.hasActivity ? (
                                <div className="pt-1.5 space-y-1.5 text-[10.5px]">
                                  {/* Row 1: Sales & In-Order */}
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <div className="p-1 rounded bg-surface-800/50">
                                      <span className="text-[9px] text-surface-400 block truncate">Gross Sales</span>
                                      <span className="font-bold text-surface-100 font-mono block truncate">{formatCurrency(day.sales)}</span>
                                    </div>
                                    <div className="p-1 rounded bg-indigo-950/20 border border-indigo-500/20">
                                      <span className="text-[9px] text-indigo-300 block truncate">Purchases</span>
                                      <span className="font-bold text-indigo-300 font-mono block truncate">{formatCurrency(day.inOrderCost)}</span>
                                    </div>
                                  </div>

                                  {/* Row 2: COGS & Unsold Value */}
                                  <div className="grid grid-cols-2 gap-1.5">
                                    <div className="p-1 rounded bg-surface-800/50">
                                      <span className="text-[9px] text-amber-400/90 block truncate">Cost of Goods</span>
                                      <span className="font-bold text-amber-300 font-mono block truncate">{formatCurrency(day.cogs)}</span>
                                    </div>
                                    <div className="p-1 rounded bg-sky-950/20 border border-sky-500/20">
                                      <div className="flex items-center justify-between">
                                        <span className="text-[9px] text-sky-300 block truncate">Unsold Asset</span>
                                        {day.unsoldQty > 0 && <span className="text-[8.5px] text-sky-400 font-semibold">{day.unsoldQty} pcs</span>}
                                      </div>
                                      <span className="font-bold text-sky-300 font-mono block truncate">{formatCurrency(day.unsoldCostValue)}</span>
                                    </div>
                                  </div>

                                  {/* Row 3: GP, OPEX, Spoilage */}
                                  <div className="grid grid-cols-3 gap-1 text-[10px]">
                                    <div>
                                      <span className="text-emerald-400/90 block text-[9px] truncate">Gross Prof.</span>
                                      <span className="font-semibold text-emerald-300 font-mono block truncate">{formatCurrency(day.grossProfit)}</span>
                                    </div>
                                    <div>
                                      <span className="text-rose-400/90 block text-[9px] truncate">OPEX</span>
                                      <span className="font-semibold text-rose-300 font-mono block truncate">{formatCurrency(day.opex)}</span>
                                    </div>
                                    <div>
                                      <span className="text-danger-400/90 block text-[9px] truncate">Spoilage</span>
                                      <span className="font-semibold text-danger-300 font-mono block truncate">{formatCurrency(day.spoilageLoss)}</span>
                                    </div>
                                  </div>

                                  {/* Cash On-Hand reconciliation footer */}
                                  {day.cashOnHand > 0 && (
                                    <div className="pt-1 border-t border-surface-800/70 flex items-center justify-between text-[10px]">
                                      <span className="text-surface-400 flex items-center gap-1">Drawer Balance:</span>
                                      <span className="font-bold text-sky-400 font-mono">{formatCurrency(day.cashOnHand)}</span>
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <p className="text-[10px] text-surface-500 mt-2 italic text-center">No transactions or activity</p>
                              )}
                            </div>
                          ))
                        )}
                      </div>
                    ) : (
                      /* High-Density Full-Width Table - ZERO Horizontal Scrollbar */
                      <table className="w-full text-left md:min-w-[760px] border-collapse whitespace-nowrap">
                        <thead className="sticky top-0 bg-surface-900 border-b border-surface-800/40 z-10 shadow-xs">
                          <tr>
                            <th className="px-2.5 py-2 text-xs font-bold text-surface-400 uppercase tracking-tight">
                              Date
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-surface-300 uppercase tracking-tight text-right">
                              Sales
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-indigo-300 uppercase tracking-tight text-right hidden md:table-cell">
                              Orders
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-amber-400 uppercase tracking-tight text-right hidden sm:table-cell">
                              COGS
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-sky-300 uppercase tracking-tight text-right hidden lg:table-cell">
                              Unsold
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-emerald-400 uppercase tracking-tight text-right hidden sm:table-cell">
                              Gross Profit
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-rose-400 uppercase tracking-tight text-right hidden md:table-cell">
                              Expenses
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-danger-400 uppercase tracking-tight text-right hidden sm:table-cell">
                              Spoilage
                            </th>
                            <th className="px-2 py-2 text-xs font-bold text-sky-400 uppercase tracking-tight text-right hidden md:table-cell">
                              Cash Drawer
                            </th>
                            <th className="px-2.5 py-2 text-xs font-bold text-surface-200 uppercase tracking-tight text-right">
                              Net Income
                            </th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-surface-700/30 font-mono text-[11px] sm:text-xs">
                          {paginatedDays.length === 0 ? (
                            <tr>
                              <td colSpan={10} className="text-center py-8 text-xs text-surface-400">
                                No records found for the selected filter
                              </td>
                            </tr>
                          ) : (
                            paginatedDays.map(day => (
                              <tr
                                key={day.dayNumber}
                                onClick={() => {
                                  setSelectedDate(day.date);
                                  setFilterType('day');
                                }}
                                className={`hover:bg-surface-700/20 transition-colors cursor-pointer ${
                                  day.date === selectedDate && filterType === 'day'
                                    ? 'bg-primary-950/40 text-primary-200'
                                    : day.hasActivity
                                    ? 'bg-surface-850/80'
                                    : 'opacity-40'
                                }`}
                              >
                                {/* Day Column */}
                                <td className="px-2 py-1.5 font-sans font-semibold text-surface-200 whitespace-nowrap truncate">
                                  D{day.dayNumber}{' '}
                                  <span className="text-[10px] text-surface-400 font-normal">
                                    ({day.date.slice(5)})
                                  </span>
                                </td>

                                {/* Sales */}
                                <td className="px-1.5 py-1.5 text-right text-surface-100 font-semibold truncate">
                                  {day.sales > 0 ? formatCurrency(day.sales) : '—'}
                                </td>

                                {/* In-Order Cost */}
                                <td className="px-1.5 py-1.5 text-right text-indigo-300 font-medium truncate hidden md:table-cell">
                                  {day.inOrderCost > 0 ? formatCurrency(day.inOrderCost) : '—'}
                                </td>

                                {/* COGS */}
                                <td className="px-1.5 py-1.5 text-right text-amber-300/90 truncate hidden sm:table-cell">
                                  {day.cogs > 0 ? formatCurrency(day.cogs) : '—'}
                                </td>

                                {/* Unsold Inventory Value */}
                                <td className="px-1.5 py-1.5 text-right text-sky-300 font-medium truncate hidden lg:table-cell">
                                  {day.unsoldCostValue > 0 ? (
                                    <span title={`${day.unsoldQty} pcs natira (Retail: ${formatCurrency(day.unsoldRetailValue)})`}>
                                      {formatCurrency(day.unsoldCostValue)}
                                      {day.unsoldQty > 0 && (
                                        <span className="text-[9px] font-sans text-sky-400/80 ml-1">
                                          ({day.unsoldQty})
                                        </span>
                                      )}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </td>

                                {/* Gross Profit */}
                                <td className="px-1.5 py-1.5 text-right text-emerald-300 font-medium truncate hidden sm:table-cell">
                                  {day.grossProfit > 0 ? formatCurrency(day.grossProfit) : '—'}
                                </td>

                                {/* OPEX */}
                                <td className="px-1.5 py-1.5 text-right text-rose-300/90 truncate hidden md:table-cell">
                                  {day.opex > 0 ? formatCurrency(day.opex) : '—'}
                                </td>

                                {/* Spoilage Loss */}
                                <td className="px-1.5 py-1.5 text-right text-danger-300/90 truncate hidden sm:table-cell">
                                  {day.spoilageLoss > 0 ? formatCurrency(day.spoilageLoss) : '—'}
                                </td>

                                {/* Cash On Hand */}
                                <td className="px-1.5 py-1.5 text-right text-sky-400/90 truncate hidden md:table-cell">
                                  {day.cashOnHand > 0 ? formatCurrency(day.cashOnHand) : '—'}
                                </td>

                                {/* Net Income */}
                                <td className="px-2 py-1.5 text-right font-bold truncate">
                                  {day.hasActivity ? (
                                    <span
                                      className={
                                        day.netIncome >= 0 ? 'text-primary-400 font-black' : 'text-danger-400 font-black'
                                      }
                                    >
                                      {formatCurrency(day.netIncome)}
                                    </span>
                                  ) : (
                                    '—'
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>

                  {/* Single-Line Non-Wrapping Pagination Footer */}
                  <div className="flex items-center justify-between px-2.5 py-1.5 bg-surface-900 border-t border-surface-800/40 text-xs text-surface-300 flex-wrap gap-1.5 shrink-0">
                    {/* Left: Range and Active Filter Toggle */}
                    <div className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
                      <span className="text-[10.5px] text-surface-400 font-medium">
                        {displayedDays.length === 0
                          ? '0 of 0'
                          : `${(currentPage - 1) * pageSize + 1}-${Math.min(
                              currentPage * pageSize,
                              displayedDays.length
                            )} of ${displayedDays.length}`}
                      </span>
                      <button
                        onClick={() => {
                          setFilterActiveOnly(prev => !prev);
                          setCurrentPage(1);
                        }}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                          filterActiveOnly
                            ? 'bg-primary-950/70 border-primary-500/50 text-primary-300 font-bold'
                            : 'bg-surface-800/80 border-surface-800/40 text-surface-400 hover:text-surface-200'
                        }`}
                      >
                        {filterActiveOnly ? 'Active Days Only' : 'All Days (1-31)'}
                      </button>
                    </div>

                    {/* Right: Page Size & Navigation */}
                    <div className="flex items-center gap-1 sm:gap-1.5 whitespace-nowrap shrink-0">
                      <select
                        value={pageSize}
                        onChange={e => {
                          setPageSize(Number(e.target.value));
                          setCurrentPage(1);
                        }}
                        className="bg-surface-800 border border-surface-800/40 rounded px-1.5 py-0.5 text-[10.5px] text-surface-300 cursor-pointer"
                      >
                        <option value={7}>7 days</option>
                        <option value={10}>10 days</option>
                        <option value={15}>15 days</option>
                        <option value={31}>All (Full Month)</option>
                      </select>
                      <button
                        disabled={currentPage <= 1}
                        onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                        className="px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 disabled:opacity-40 disabled:cursor-not-allowed text-[10.5px] border border-surface-800/40 text-surface-200 cursor-pointer"
                      >
                        ← Prev
                      </button>
                      <span className="text-[10.5px] text-surface-400 font-medium px-0.5">
                        {currentPage}/{totalPages}
                      </span>
                      <button
                        disabled={currentPage >= totalPages}
                        onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                        className="px-2 py-0.5 rounded bg-surface-800 hover:bg-surface-700 disabled:opacity-40 disabled:cursor-not-allowed text-[10.5px] border border-surface-800/40 text-surface-200 cursor-pointer"
                      >
                        Next →
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ) : activeTab === 'categories' ? (
            /* Category Revenue & Margin Breakdown (100% Full-Width) */
            <div className="flex-1 min-h-0 bg-surface-850 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-xs p-3 sm:p-4">
              <div className="flex items-center justify-between pb-2 border-b border-surface-800/40">
                <div>
                  <h3 className="text-sm font-bold text-surface-100 flex items-center gap-1.5">
                    <svg className="w-3.5 h-3.5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg> Category Revenue & Profit Margins
                  </h3>
                  <p className="text-xs text-surface-400 mt-0.5">
                    {filterType === 'day' ? `Revenue share and gross margin by category for date: ${selectedDate}` : `Revenue share and gross margin by category for ${selectedMonth}`}
                  </p>
                </div>
                <span className="text-xs font-mono font-bold text-primary-400">
                  {formatCurrency(activeSummary.totalSales)} total sales
                </span>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto pt-3">
                {salesByCategory.length === 0 ? (
                  <div className="text-center py-12 text-surface-400 text-xs">
                    No sales recorded across categories for this period
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {salesByCategory.map(item => {
                      return (
                        <div key={item.category} className="p-3 rounded-xl bg-surface-900/70 border border-surface-800/40 flex flex-col justify-between hover:border-primary-500/40 transition-colors">
                          <div>
                            <div className="flex items-center justify-between text-xs font-medium">
                              <span className="text-surface-100 font-bold truncate flex items-center gap-1.5">
                                <CategoryIcon name={item.category} className="w-4 h-4 text-primary-400 shrink-0" />
                                <span>{item.category}</span>
                              </span>
                              <span className="font-extrabold text-primary-400 font-mono whitespace-nowrap">
                                {formatCurrency(item.revenue)}
                              </span>
                            </div>
                            
                            <div className="w-full h-1.5 rounded-full bg-surface-700/60 mt-2 overflow-hidden">
                              <div
                                className="h-full rounded-full bg-emerald-500 transition-all duration-300"
                                style={{ width: `${item.revPct}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[10px] text-surface-400 mt-1 font-mono">
                              <span>{item.itemsCount} sold</span>
                              <span>{item.revPct}% of total</span>
                            </div>
                          </div>

                          <div className="mt-3 pt-2 border-t border-surface-800/80 flex items-center justify-between text-[11px]">
                            <span className="text-surface-400">Est. Margin:</span>
                            <div className="flex items-baseline gap-1.5 font-mono">
                              <span className="font-bold text-emerald-400">{formatCurrency(item.grossProfit)}</span>
                              <span className="text-[10px] text-surface-500 font-medium">({item.marginPct}%)</span>
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : activeTab === 'sales_rush' ? (
            /* ── STOREHUB SALES RUSH & PRODUCT MIX INTELLIGENCE ── */
            <div className="flex-1 min-h-0 bg-surface-850 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-xs p-3 sm:p-4 space-y-4">
              {/* Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-surface-800/40 gap-2">
                <div>
                  <h3 className="text-sm font-bold text-surface-100 flex items-center gap-1.5">
                    <svg className="w-3.5 h-3.5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg> Hourly Sales Rush & Velocity Analysis
                  </h3>
                  <p className="text-xs text-surface-400 mt-0.5">
                    {filterType === 'day' ? `Rush hours and velocity matrix for date: ${selectedDate}` : `Peak hours and velocity matrix for ${selectedMonth}`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] px-2.5 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold font-mono">
                    Peak Hour: {hourlyAnalysis.peakHour.label} ({formatCurrency(hourlyAnalysis.peakHour.sales)})
                  </span>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto space-y-4 pr-1">
                {/* 1. Order Type Distribution Cards */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <div className="p-3 rounded-xl bg-surface-900 border border-surface-800 flex items-center justify-between">
                    <div>
                      <p className="text-[10px] font-bold text-surface-400 uppercase tracking-wider">Dine-In</p>
                      <p className="text-sm sm:text-base font-black text-emerald-400 mt-0.5 font-mono">
                        {formatCurrency(hourlyAnalysis.orderTypes.dineIn.sales)}
                      </p>
                      <p className="text-[10px] text-surface-400 font-mono">{hourlyAnalysis.orderTypes.dineIn.count} transactions</p>
                    </div>
                    <svg className="w-6 h-6 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" /></svg>
                  </div>
                  <div className="p-3 rounded-xl bg-surface-900 border border-surface-800 flex items-center justify-between">
                    <div>
                      <p className="text-[10px] font-bold text-surface-400 uppercase tracking-wider">Takeout</p>
                      <p className="text-sm sm:text-base font-black text-primary-400 mt-0.5 font-mono">
                        {formatCurrency(hourlyAnalysis.orderTypes.takeout.sales)}
                      </p>
                      <p className="text-[10px] text-surface-400 font-mono">{hourlyAnalysis.orderTypes.takeout.count} transactions</p>
                    </div>
                    <svg className="w-6 h-6 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 11V7a4 4 0 00-8 0v4M5 9h14l1 12H4L5 9z" /></svg>
                  </div>
                  <div className="p-3 rounded-xl bg-surface-900 border border-surface-800 flex items-center justify-between">
                    <div>
                      <p className="text-[10px] font-bold text-surface-400 uppercase tracking-wider">Delivery</p>
                      <p className="text-sm sm:text-base font-black text-amber-400 mt-0.5 font-mono">
                        {formatCurrency(hourlyAnalysis.orderTypes.delivery.sales)}
                      </p>
                      <p className="text-[10px] text-surface-400 font-mono">{hourlyAnalysis.orderTypes.delivery.count} transactions</p>
                    </div>
                    <svg className="w-6 h-6 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" /></svg>
                  </div>
                </div>

                {/* 2. Hourly Sales Bar Chart */}
                <div className="p-3.5 rounded-xl bg-surface-900 border border-surface-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-surface-200 flex items-center gap-1.5">
                      24-Hour Sales Rush Pattern (06:00 - 23:00)
                    </h4>
                    <span className="text-[10px] text-surface-400 font-mono">Total Volume: {formatCurrency(hourlyAnalysis.totalSales)}</span>
                  </div>
                  <div className="h-56 w-full pt-2">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={hourlyAnalysis.chartData} margin={{ top: 5, right: 10, left: -10, bottom: 0 }}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.4} />
                        <XAxis dataKey="label" stroke="#64748b" fontSize={10} tickLine={false} />
                        <YAxis stroke="#64748b" fontSize={10} tickLine={false} tickFormatter={(v: number) => `₱${v >= 1000 ? `${(v / 1000).toFixed(0)}k` : v}`} />
                        <Tooltip
                          contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', borderRadius: '0.75rem', fontSize: '11px' }}
                          formatter={(value: any) => [formatCurrency(Number(value) || 0), 'Sales']}
                          labelStyle={{ color: '#94a3b8', fontWeight: 'bold' }}
                        />
                        <Bar dataKey="sales" fill="#10b981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                {/* 3. Product Mix & Velocity Ranking */}
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                  {/* Top 10 Fast-Moving Best Sellers */}
                  <div className="p-3 rounded-xl bg-surface-900 border border-surface-800 space-y-2">
                    <div className="flex items-center justify-between pb-1 border-b border-surface-800">
                      <h4 className="text-xs font-bold text-surface-200 flex items-center gap-1.5">
                        Top 10 Fast-Moving Items (By Volume)
                      </h4>
                      <span className="text-[10px] text-emerald-400 font-bold">Best Sellers</span>
                    </div>
                    {productMix.topFastMoving.length === 0 ? (
                      <p className="text-xs text-surface-500 text-center py-6">No product sales recorded in this period.</p>
                    ) : (
                      <div className="divide-y divide-surface-800/60 font-mono text-xs">
                        {productMix.topFastMoving.map((item, idx) => (
                          <div key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] font-black shrink-0 ${
                                idx === 0 ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40' :
                                idx === 1 ? 'bg-slate-400/20 text-slate-300 border border-slate-400/40' :
                                idx === 2 ? 'bg-amber-700/20 text-amber-500 border border-amber-700/40' :
                                'bg-surface-800 text-surface-400'
                              }`}>
                                {idx + 1}
                              </span>
                              <div className="min-w-0">
                                <p className="text-surface-100 font-sans font-semibold text-xs truncate">{item.name}</p>
                                <p className="text-[10px] text-surface-500 font-sans">{item.category}</p>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-surface-100 font-bold">{item.quantity} sold</p>
                              <p className="text-[10px] text-emerald-400">{formatCurrency(item.revenue)}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Slow-Moving / Zero Movement Alert */}
                  <div className="p-3 rounded-xl bg-surface-900 border border-surface-800 space-y-2">
                    <div className="flex items-center justify-between pb-1 border-b border-surface-800">
                      <h4 className="text-xs font-bold text-surface-200 flex items-center gap-1.5">
                        Slow-Moving / Zero-Sale Items
                      </h4>
                      <span className="text-[10px] text-amber-400 font-bold">Needs Promo / Push</span>
                    </div>
                    {productMix.slowMoving.length === 0 ? (
                      <p className="text-xs text-surface-500 text-center py-6">All active catalog products have sales activity!</p>
                    ) : (
                      <div className="divide-y divide-surface-800/60 font-mono text-xs">
                        {productMix.slowMoving.map((item) => (
                          <div key={item.id} className="py-1.5 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-surface-200 font-sans font-medium text-xs truncate">{item.name}</p>
                              <p className="text-[10px] text-surface-500 font-sans">{item.category}</p>
                            </div>
                            <div className="text-right shrink-0">
                              <span className="text-[10px] px-2 py-0.5 rounded bg-amber-500/10 text-amber-400 border border-amber-500/20 font-sans font-bold">
                                {item.stock} in stock (0 sold)
                              </span>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Operating Expenses by Category Breakdown (100% Full-Width) */
            <div className="flex-1 min-h-0 bg-surface-850 rounded-xl border border-surface-800/40 flex flex-col overflow-hidden shadow-xs p-3 sm:p-4">
              <div className="flex items-center justify-between pb-2 border-b border-surface-800/40">
                <div>
                  <h3 className="text-sm font-bold text-surface-100 flex items-center gap-1.5">
                    <svg className="w-3.5 h-3.5 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" /></svg> Operating Expenses by Category (OPEX Breakdown)
                  </h3>
                  <p className="text-xs text-surface-400 mt-0.5">
                    {filterType === 'day' ? `Operating expenses for date ${selectedDate}: ` : `Total expenses for month (${selectedMonth}): `}
                    <span className="font-bold text-rose-300 font-mono">{formatCurrency(activeSummary.totalOpex)}</span>
                  </p>
                </div>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto pt-3">
                {expensesByCategory.length === 0 ? (
                  <div className="text-center py-12 text-surface-400 text-xs">
                    No operating expenses recorded for this period
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                    {expensesByCategory.map(item => {
                      const pct = activeSummary.totalOpex > 0 ? ((item.amount / activeSummary.totalOpex) * 100).toFixed(1) : '0';
                      return (
                        <div key={item.category} className="p-3 rounded-xl bg-surface-900/70 border border-surface-800/40 flex flex-col justify-between">
                          <div className="flex items-center justify-between text-xs font-medium">
                            <span className="text-surface-200 font-semibold truncate pr-2">{item.category}</span>
                            <span className="font-bold text-surface-100 font-mono whitespace-nowrap">{formatCurrency(item.amount)}</span>
                          </div>
                          <div className="w-full h-1.5 rounded-full bg-surface-700/60 mt-2 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-primary-500 transition-all duration-300"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[10px] text-surface-400 mt-1.5 block text-right font-mono">{pct}% of OPEX</span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          )}
        </>
      )}

      {/* ── PROFESSIONAL PRINT PREVIEW MODAL (White-Paper Accounting Layout) ── */}
      {showPrintPreview && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4 animate-fade-in">
          <div className="bg-surface-900 border border-surface-700 rounded-2xl max-w-4xl w-full max-h-[92vh] flex flex-col shadow-2xl overflow-hidden">
            {/* Modal Toolbar (Hidden when printing) */}
            <div className="px-4 py-2.5 bg-surface-950 border-b border-surface-800 flex items-center justify-between gap-2 shrink-0 no-print">
              <div className="min-w-0">
                <h3 className="text-xs sm:text-sm font-bold text-surface-100 truncate">
                  Print Preview — Financial & P&L Statement
                </h3>
                <p className="text-[10px] sm:text-[11px] text-surface-400 truncate">
                  Actual white-paper layout ({departments.find(d => d.id === selectedDept)?.label || selectedDept} • {filterType === 'day' ? selectedDate : selectedMonth})
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowPrintPreview(false)}
                  className="h-8 px-3 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 text-xs font-semibold cursor-pointer"
                >
                  Close
                </button>
                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-8 px-3.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold cursor-pointer flex items-center gap-1.5 shadow-xs"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" /></svg>
                  <span>Print Report</span>
                </button>
              </div>
            </div>

            {/* White-Paper Report Preview */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-6 bg-surface-950/90 flex justify-center">
              <div
                id="printable-report"
                className="bg-white text-gray-900 w-full max-w-[794px] p-6 sm:p-8 rounded-lg shadow-xl border border-gray-300 space-y-4 text-xs"
              >
                {/* Formal Management Letterhead */}
                {(() => {
                  let storeName = 'OFFLINE POS STORE';
                  let storeAddr = '';
                  let storePhone = '';
                  try {
                    const cfg = JSON.parse(localStorage.getItem('pos_app_settings') || '{}');
                    if (cfg.store_name) storeName = cfg.store_name;
                    if (cfg.store_address) storeAddr = cfg.store_address;
                    if (cfg.store_contact) storePhone = cfg.store_contact;
                  } catch {}
                  const deptLabel = departments.find(d => d.id === selectedDept)?.label || selectedDept;
                  const reportTitle =
                    activeTab === 'categories'
                      ? 'SALES BY CATEGORY REPORT'
                      : activeTab === 'expenses'
                      ? 'OPERATING EXPENSES REPORT'
                      : 'PROFIT & LOSS STATEMENT';
                  return (
                    <div className="border-b-2 border-gray-900 pb-3 flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                      <div>
                        <h2 className="text-base sm:text-lg font-extrabold uppercase tracking-tight text-gray-900">{storeName}</h2>
                        {(storeAddr || storePhone) && (
                          <p className="text-[11px] text-gray-600">
                            {[storeAddr, storePhone].filter(Boolean).join(' • ')}
                          </p>
                        )}
                      </div>
                      <div className="sm:text-right">
                        <p className="text-xs sm:text-sm font-bold uppercase tracking-wider text-gray-900">
                          {reportTitle}
                        </p>
                        <p className="text-[11px] text-gray-700 font-semibold">
                          Department: {deptLabel} | Period: {filterType === 'day' ? selectedDate : selectedMonth}
                        </p>
                        <p className="text-[10px] text-gray-500">
                          Generated: {new Date().toLocaleDateString()}
                        </p>
                      </div>
                    </div>
                  );
                })()}

                {/* Primary Management Report Table (Focused on Active Report Tab) */}
                {activeTab === 'categories' ? (
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b-2 border-gray-900 bg-gray-100 text-[10px] uppercase text-gray-800">
                        <th className="py-2 px-2">Category</th>
                        <th className="py-2 px-2 text-right">Items Sold</th>
                        <th className="py-2 px-2 text-right">Revenue</th>
                        <th className="py-2 px-2 text-right">COGS</th>
                        <th className="py-2 px-2 text-right">Gross Profit</th>
                        <th className="py-2 px-2 text-right">Margin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 font-mono">
                      {salesByCategory.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="py-8 text-center text-gray-500 font-sans">
                            No category sales recorded for this period.
                          </td>
                        </tr>
                      ) : (
                        salesByCategory.map(c => (
                          <tr key={c.category}>
                            <td className="py-1.5 px-2 font-sans font-semibold text-gray-900">{c.category}</td>
                            <td className="py-1.5 px-2 text-right">{c.itemsCount}</td>
                            <td className="py-1.5 px-2 text-right">{formatCurrency(c.revenue)}</td>
                            <td className="py-1.5 px-2 text-right">{formatCurrency(c.cost)}</td>
                            <td className="py-1.5 px-2 text-right font-semibold">{formatCurrency(c.grossProfit)}</td>
                            <td className="py-1.5 px-2 text-right">{c.marginPct}%</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-gray-900 bg-gray-100 font-mono font-bold text-gray-900">
                        <td className="py-2 px-2 font-sans uppercase">Total</td>
                        <td className="py-2 px-2 text-right">{salesByCategory.reduce((s, c) => s + c.itemsCount, 0)}</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(salesByCategory.reduce((s, c) => s + c.revenue, 0))}</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(salesByCategory.reduce((s, c) => s + c.cost, 0))}</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(salesByCategory.reduce((s, c) => s + c.grossProfit, 0))}</td>
                        <td className="py-2 px-2 text-right">—</td>
                      </tr>
                    </tfoot>
                  </table>
                ) : activeTab === 'expenses' ? (
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b-2 border-gray-900 bg-gray-100 text-[10px] uppercase text-gray-800">
                        <th className="py-2 px-2">Expense Category</th>
                        <th className="py-2 px-2 text-right">Amount</th>
                        <th className="py-2 px-2 text-right">% Share</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 font-mono">
                      {expensesByCategory.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="py-8 text-center text-gray-500 font-sans">
                            No operating expenses recorded for this period.
                          </td>
                        </tr>
                      ) : (
                        expensesByCategory.map(item => {
                          const pct = activeSummary.totalOpex > 0 ? ((item.amount / activeSummary.totalOpex) * 100).toFixed(1) : '0.0';
                          return (
                            <tr key={item.category}>
                              <td className="py-1.5 px-2 font-sans font-semibold text-gray-900">{item.category}</td>
                              <td className="py-1.5 px-2 text-right">{formatCurrency(item.amount)}</td>
                              <td className="py-1.5 px-2 text-right">{pct}%</td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-gray-900 bg-gray-100 font-mono font-bold text-gray-900">
                        <td className="py-2 px-2 font-sans uppercase">Total Operating Expenses</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalOpex)}</td>
                        <td className="py-2 px-2 text-right">100.0%</td>
                      </tr>
                    </tfoot>
                  </table>
                ) : filterType === 'month' ? (
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead>
                      <tr className="border-b-2 border-gray-900 bg-gray-100 text-[10px] uppercase text-gray-800">
                        <th className="py-2 px-2">Date</th>
                        <th className="py-2 px-2 text-right">Gross Sales</th>
                        <th className="py-2 px-2 text-right">COGS</th>
                        <th className="py-2 px-2 text-right">Gross Profit</th>
                        <th className="py-2 px-2 text-right">OPEX</th>
                        <th className="py-2 px-2 text-right">Spoilage</th>
                        <th className="py-2 px-2 text-right">Net Income</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-200 font-mono">
                      {calendarDays.filter(d => d.hasActivity).length === 0 ? (
                        <tr>
                          <td colSpan={7} className="py-8 text-center text-gray-500 font-sans">
                            No transactions recorded for this department and month.
                          </td>
                        </tr>
                      ) : (
                        calendarDays.filter(d => d.hasActivity).map(d => (
                          <tr key={d.date}>
                            <td className="py-1.5 px-2 font-sans font-semibold text-gray-900">{d.date}</td>
                            <td className="py-1.5 px-2 text-right">{formatCurrency(d.sales)}</td>
                            <td className="py-1.5 px-2 text-right">{formatCurrency(d.cogs)}</td>
                            <td className="py-1.5 px-2 text-right">{formatCurrency(d.grossProfit)}</td>
                            <td className="py-1.5 px-2 text-right">{formatCurrency(d.opex)}</td>
                            <td className="py-1.5 px-2 text-right">{formatCurrency(d.spoilageLoss)}</td>
                            <td className="py-1.5 px-2 text-right font-bold text-gray-900">{formatCurrency(d.netIncome)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                    <tfoot>
                      <tr className="border-t-2 border-gray-900 bg-gray-100 font-mono font-bold text-gray-900">
                        <td className="py-2 px-2 font-sans uppercase">Total ({activeSummary.margin}% Net)</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalSales)}</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalCogs)}</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalGrossProfit)}</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalOpex)}</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalSpoilage)}</td>
                        <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalNetIncome)}</td>
                      </tr>
                    </tfoot>
                  </table>
                ) : (
                  <div className="space-y-3">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b-2 border-gray-900 bg-gray-100 text-[10px] uppercase text-gray-800">
                          <th className="py-2 px-2">Product / Item</th>
                          <th className="py-2 px-2 text-right">Sold</th>
                          <th className="py-2 px-2 text-right">Unsold</th>
                          <th className="py-2 px-2 text-right">Sales</th>
                          <th className="py-2 px-2 text-right">COGS</th>
                          <th className="py-2 px-2 text-right">Spoilage</th>
                          <th className="py-2 px-2 text-right">Gross Profit</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-200 font-mono">
                        {displayedDayClosingItems.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="py-8 text-center text-gray-500 font-sans">
                              No itemized closing records for {selectedDate}.
                            </td>
                          </tr>
                        ) : (
                          displayedDayClosingItems.map(it => (
                            <tr key={it.product_id}>
                              <td className="py-1.5 px-2 font-sans font-semibold text-gray-900">{it.product_name}</td>
                              <td className="py-1.5 px-2 text-right">{it.sold_qty}</td>
                              <td className="py-1.5 px-2 text-right">{it.unsold_qty}</td>
                              <td className="py-1.5 px-2 text-right">{formatCurrency(it.actual_revenue)}</td>
                              <td className="py-1.5 px-2 text-right">{formatCurrency(it.cogs)}</td>
                              <td className="py-1.5 px-2 text-right">{formatCurrency(it.spoilage_loss)}</td>
                              <td className="py-1.5 px-2 text-right font-bold text-gray-900">{formatCurrency(it.gross_profit)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-gray-900 bg-gray-100 font-mono font-bold text-gray-900">
                          <td className="py-2 px-2 font-sans uppercase">Subtotal</td>
                          <td className="py-2 px-2 text-right">{displayedDayClosingItems.reduce((s, it) => s + it.sold_qty, 0)}</td>
                          <td className="py-2 px-2 text-right">{activeSummary.totalUnsoldQty}</td>
                          <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalSales)}</td>
                          <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalCogs)}</td>
                          <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalSpoilage)}</td>
                          <td className="py-2 px-2 text-right">{formatCurrency(activeSummary.totalGrossProfit)}</td>
                        </tr>
                      </tfoot>
                    </table>

                    {/* Concise Accounting Net Income Reconciliation */}
                    <div className="flex justify-end">
                      <table className="w-64 text-[11px] border border-gray-300">
                        <tbody className="divide-y divide-gray-200 font-mono">
                          <tr>
                            <td className="py-1 px-2 font-sans text-gray-600">Gross Profit</td>
                            <td className="py-1 px-2 text-right">{formatCurrency(activeSummary.totalGrossProfit)}</td>
                          </tr>
                          <tr>
                            <td className="py-1 px-2 font-sans text-gray-600">Less: Operating Expenses</td>
                            <td className="py-1 px-2 text-right">({formatCurrency(activeSummary.totalOpex)})</td>
                          </tr>
                          <tr>
                            <td className="py-1 px-2 font-sans text-gray-600">Less: Spoilage Loss</td>
                            <td className="py-1 px-2 text-right">({formatCurrency(activeSummary.totalSpoilage)})</td>
                          </tr>
                          <tr className="bg-gray-100 font-bold border-t-2 border-gray-900">
                            <td className="py-1.5 px-2 font-sans text-gray-900">NET INCOME ({activeSummary.margin}%)</td>
                            <td className="py-1.5 px-2 text-right text-gray-900">{formatCurrency(activeSummary.totalNetIncome)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Formal Management Sign-off */}
                <div className="pt-8 grid grid-cols-2 gap-10 text-[11px] text-gray-700">
                  <div>
                    <p className="mb-7 font-semibold">Prepared by:</p>
                    <div className="border-t border-gray-600 pt-1 text-[10px] text-gray-500">Staff / Cashier Signature & Date</div>
                  </div>
                  <div>
                    <p className="mb-7 font-semibold">Reviewed & Approved by:</p>
                    <div className="border-t border-gray-600 pt-1 text-[10px] text-gray-500">Management / Owner Signature</div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
