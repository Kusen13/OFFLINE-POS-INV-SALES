/**
 * Dashboard Page - Business overview with metrics, charts, and quick actions
 */

import { useState, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import { AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { fetchDashboardSummary, fetchLowStockProducts, fetchDailyReport } from '../../api/endpoints';
import { formatCurrency } from '../../utils/currency';
import { useSyncStore } from '../../features/sync/syncStore';
import { getAllProducts, getAllCategories } from '../../db/productRepository';
import { getAllSales } from '../../db/salesRepository';
import { BusinessFilterRibbon } from '../../components/common/BusinessFilterRibbon';
import type { DashboardSummary, DailyReport } from '../../types/common';
import type { Product, Category } from '../../types/product';
import type { PendingSale } from '../../types/sale';

export function DashboardPage() {
  const [selectedBusiness, setSelectedBusiness] = useState<string>('all');
  const [, setSummary] = useState<DashboardSummary | null>(null);
  const [dailyReport, setDailyReport] = useState<DailyReport | null>(null);
  const [rawProducts, setRawProducts] = useState<Product[]>([]);
  const [rawSales, setRawSales] = useState<PendingSale[]>([]);
  const [rawCategories, setRawCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { pendingCount, failedCount } = useSyncStore();

  useEffect(() => {
    loadDashboard();
  }, []);

  async function loadDashboard() {
    setLoading(true);
    setError(null);

    try {
      const [summaryRes, lowStockRes, dailyRes, localProds, localSales, localCats] = await Promise.all([
        fetchDashboardSummary(),
        fetchLowStockProducts(),
        fetchDailyReport(),
        getAllProducts(),
        getAllSales(),
        getAllCategories(),
      ]);
      setSummary(summaryRes.data);
      setDailyReport(dailyRes.data);
      setRawProducts(localProds);
      setRawSales(localSales);
      setRawCategories(localCats);
      sendLowStockNotification(lowStockRes.data);
    } catch {
      // Offline fallback: load directly from local IndexedDB
      try {
        const [localProds, localSales, localCats] = await Promise.all([
          getAllProducts(),
          getAllSales(),
          getAllCategories(),
        ]);
        setRawProducts(localProds);
        setRawSales(localSales);
        setRawCategories(localCats);

        const todayStr = new Date().toISOString().slice(0, 10);
        const todaySales = localSales.filter(s => s.sold_at?.startsWith(todayStr));
        const todayTotal = todaySales.reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0);
        const physicalProds = localProds.filter(p => p.id !== 999 && p.item_type !== 'service');
        const lowStockItems = physicalProds.filter(
          p => p.is_active && (p.current_stock ?? 0) <= (p.low_stock_threshold || 10)
        );

        setSummary({
          today: { transactions: todaySales.length, sales: todayTotal },
          this_week: {
            transactions: localSales.length,
            sales: localSales.reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0),
          },
          this_month: {
            transactions: localSales.length,
            sales: localSales.reduce((sum, s) => sum + (Number(s.total_amount) || 0), 0),
          },
          low_stock_count: lowStockItems.length,
          total_products: physicalProds.length,
          pending_sync_failures: 0,
        });

        sendLowStockNotification(lowStockItems);
      } catch (localErr) {
        setError(localErr instanceof Error ? localErr.message : 'Failed to load dashboard');
      }
    } finally {
      setLoading(false);
    }
  }

  // Category map for quick business lookup
  const categoryMap = useMemo(() => {
    const map = new Map<number, Category>();
    rawCategories.forEach(c => map.set(c.id, c));
    return map;
  }, [rawCategories]);

  // Product map for quick lookup
  const productMap = useMemo(() => {
    const map = new Map<number, Product>();
    rawProducts.forEach(p => map.set(p.id, p));
    return map;
  }, [rawProducts]);

  // Resolve business for any product
  const getProductBusiness = (p?: Product): string => {
    if (!p) return 'groceries';
    if (p.business_type) return p.business_type;
    const cat = p.category_id ? categoryMap.get(p.category_id) : undefined;
    return cat?.business_type || 'groceries';
  };

  // Product count badge per business
  const businessProductCounts = useMemo(() => {
    const counts: Record<string, number> = { all: rawProducts.filter(p => p.id !== 999).length };
    rawProducts.forEach(p => {
      if (p.id === 999) return;
      const bType = getProductBusiness(p);
      counts[bType] = (counts[bType] || 0) + 1;
    });
    return counts;
  }, [rawProducts, categoryMap]);

  // Filtered physical products
  const filteredProducts = useMemo(() => {
    const physical = rawProducts.filter(p => p.id !== 999 && p.item_type !== 'service');
    if (selectedBusiness === 'all') return physical;
    return physical.filter(p => getProductBusiness(p) === selectedBusiness);
  }, [rawProducts, selectedBusiness, categoryMap]);

  // Filtered low stock products
  const filteredLowStock = useMemo(() => {
    return filteredProducts.filter(
      p => p.is_active && (p.current_stock ?? 0) <= (p.low_stock_threshold || 10)
    );
  }, [filteredProducts]);

  // Compute business-scoped metrics for today, week, month, chart, categories, and top sellers
  const computedData = useMemo(() => {
    const todayStr = new Date().toISOString().slice(0, 10);
    const now = new Date();
    const yesterdayDate = new Date(now);
    yesterdayDate.setDate(now.getDate() - 1);
    const yesterdayStr = yesterdayDate.toISOString().slice(0, 10);
    const startOfWeek = new Date(now);
    startOfWeek.setDate(now.getDate() - now.getDay());
    const weekStartStr = startOfWeek.toISOString().slice(0, 10);
    const monthStartStr = todayStr.slice(0, 7);

    let todaySalesRev = 0;
    let yesterdaySalesRev = 0;
    let todayOrdersCount = 0;
    let todayCost = 0;
    let weekSalesRev = 0;
    let weekOrdersCount = 0;
    let monthSalesRev = 0;
    let monthOrdersCount = 0;

    const hourlyMap: Record<number, { hour: number; sales: number; transactions: number }> = {};
    for (let h = 6; h <= 22; h++) {
      hourlyMap[h] = { hour: h, sales: 0, transactions: 0 };
    }

    const catMap: Record<number, { name: string; revenue: number; orders: number }> = {};
    rawCategories.forEach(c => {
      if (selectedBusiness === 'all' || (c.business_type || 'groceries') === selectedBusiness) {
        catMap[c.id] = { name: c.name, revenue: 0, orders: 0 };
      }
    });

    const topProdMap: Record<number, { id: number; name: string; qty: number; revenue: number }> = {};

    rawSales.forEach(sale => {
      const saleDate = sale.sold_at?.slice(0, 10) || '';
      const isToday = saleDate === todayStr;
      const isYesterday = saleDate === yesterdayStr;
      const isThisWeek = saleDate >= weekStartStr;
      const isThisMonth = saleDate.startsWith(monthStartStr);

      let saleRevForScope = 0;
      let saleCostForScope = 0;
      let hasMatchingItem = false;

      (sale.items || []).forEach((item: any) => {
        const prod = productMap.get(item.product_id);
        const bType = getProductBusiness(prod);

        if (selectedBusiness !== 'all' && bType !== selectedBusiness) {
          return;
        }

        hasMatchingItem = true;
        const lineRev = Number(item.line_total || ((item.price || item.unit_price || 0) * (item.quantity || 0)));
        const qty = Number(item.quantity || 0);
        const unitCost = Number(item.unit_cost || prod?.cost_price || 0);

        saleRevForScope += lineRev;
        saleCostForScope += unitCost * qty;

        if (isToday) {
          if (prod && prod.category_id && catMap[prod.category_id]) {
            catMap[prod.category_id].revenue += lineRev;
            catMap[prod.category_id].orders += 1;
          }

          if (item.product_id !== 999) {
            if (!topProdMap[item.product_id]) {
              topProdMap[item.product_id] = {
                id: item.product_id,
                name: item.product_name || prod?.name || 'Product',
                qty: 0,
                revenue: 0,
              };
            }
            topProdMap[item.product_id].qty += qty;
            topProdMap[item.product_id].revenue += lineRev;
          }
        }
      });

      if (!hasMatchingItem) return;

      if (isToday) {
        todaySalesRev += saleRevForScope;
        todayCost += saleCostForScope;
        todayOrdersCount += 1;

        const saleHour = sale.sold_at ? new Date(sale.sold_at).getHours() : 0;
        if (hourlyMap[saleHour]) {
          hourlyMap[saleHour].sales += saleRevForScope;
          hourlyMap[saleHour].transactions += 1;
        }
      }

      if (isYesterday) {
        yesterdaySalesRev += saleRevForScope;
      }

      if (isThisWeek) {
        weekSalesRev += saleRevForScope;
        weekOrdersCount += 1;
      }

      if (isThisMonth) {
        monthSalesRev += saleRevForScope;
        monthOrdersCount += 1;
      }
    });

    const breakdown = Object.values(catMap)
      .filter(c => c.revenue > 0)
      .sort((a, b) => b.revenue - a.revenue);

    const top5 = Object.values(topProdMap)
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 5);

    const hourlyList = Object.values(hourlyMap).filter(h => h.sales > 0 || (h.hour >= 8 && h.hour <= 20));

    return {
      today: { sales: todaySalesRev, transactions: todayOrdersCount },
      yesterdaySales: yesterdaySalesRev,
      this_week: { sales: weekSalesRev, transactions: weekOrdersCount },
      this_month: { sales: monthSalesRev, transactions: monthOrdersCount },
      gross_profit: Math.max(0, todaySalesRev - todayCost),
      total_cost: todayCost,
      catBreakdown: breakdown,
      topSelling: top5,
      hourlyData: hourlyList.map(h => ({
        hour: `${h.hour}:00`,
        sales: h.sales,
        transactions: h.transactions,
      })),
    };
  }, [rawSales, rawCategories, rawProducts, selectedBusiness, categoryMap, productMap]);

  // ── Browser Push Notifications for Low Stock ────────────────────────────
  async function requestNotificationPermission(): Promise<boolean> {
    if (!('Notification' in window)) return false;
    if (Notification.permission === 'granted') return true;
    if (Notification.permission === 'denied') return false;
    const perm = await Notification.requestPermission();
    return perm === 'granted';
  }

  async function sendLowStockNotification(items: Product[]) {
    if (!items.length) return;
    const today = new Date().toISOString().slice(0, 10);
    const lastNotifDay = localStorage.getItem('pos_lowstock_notif_day');
    if (lastNotifDay === today) return;

    const granted = await requestNotificationPermission();
    if (!granted) return;

    const outOfStock = items.filter(p => (p.current_stock ?? 0) === 0);
    const critical   = items.filter(p => (p.current_stock ?? 0) > 0 && (p.current_stock ?? 0) <= 3);
    const low        = items.filter(p => (p.current_stock ?? 0) > 3);

    const lines: string[] = [];
    if (outOfStock.length) lines.push(`OUT OF STOCK: ${outOfStock.map(p => p.name).join(', ')}`);
    if (critical.length)   lines.push(`CRITICAL: ${critical.map(p => `${p.name} (${p.current_stock})`).join(', ')}`);
    if (low.length)        lines.push(`LOW: ${low.slice(0, 3).map(p => p.name).join(', ')}${low.length > 3 ? ` +${low.length - 3} more` : ''}`);

    new Notification(`Low Stock Alert — ${items.length} item${items.length > 1 ? 's' : ''}`, {
      body: lines.join('\n'),
      icon: '/favicon.ico',
      badge: '/favicon.ico',
      tag: 'lowstock',
      requireInteraction: outOfStock.length > 0,
    });
    localStorage.setItem('pos_lowstock_notif_day', today);
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[300px]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 border-3 border-primary-500/30 border-t-primary-500 rounded-full animate-spin" />
          <p className="text-surface-400 text-xs font-semibold">Loading business dashboard...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="space-y-4 animate-fade-in p-4 max-w-lg mx-auto">
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-2xl p-6 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-danger-500/10 border border-danger-500/30 flex items-center justify-center text-danger-400 mb-2 mx-auto"><svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg></div>
          <p className="text-rose-400 font-bold text-sm">{error}</p>
          <p className="text-surface-400 text-xs">Verify local database status and network connectivity.</p>
          <button onClick={loadDashboard} className="px-4 py-2 rounded-xl bg-primary-600 text-white text-xs font-bold hover:bg-primary-500 transition-colors cursor-pointer shadow-xs">
            Retry
          </button>
        </div>
      </div>
    );
  }

  // Active metrics: use computedData (dynamically filtered by business) or fallback to server summary
  const activeTodaySales = computedData.today.sales;
  const activeTodayOrders = computedData.today.transactions;
  const activeMonthSales = computedData.this_month.sales;
  const activeMonthOrders = computedData.this_month.transactions;
  const activeGrossProfit = computedData.gross_profit;
  const activeTotalCost = computedData.total_cost;
  const activeTotalProducts = filteredProducts.length;
  const activeLowStockCount = filteredLowStock.length;
  const activeHourlyData = computedData.hourlyData;
  const activeCatBreakdown = computedData.catBreakdown;
  const activeTopSelling = computedData.topSelling;

  return (
    <div className="flex-1 min-h-0 flex flex-col space-y-2.5 sm:space-y-3.5 animate-fade-in">
      {/* ── ROW 1: Header Bar ── */}
      <div className="flex-shrink-0 flex items-center justify-between gap-2.5 flex-wrap">
        <div className="hidden lg:block">
          <h1 className="text-sm sm:text-base font-extrabold text-surface-100 flex items-center gap-1.5 tracking-tight">
            <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg> <span>Business Dashboard</span>
          </h1>
          <p className="hidden sm:block text-surface-400 text-[11px] sm:text-xs">
            Operations & Revenue Overview
          </p>
        </div>
        {/* Live POS Indicator */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="hidden sm:flex items-center gap-1.5 text-xs text-surface-400">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span className="font-semibold text-surface-300">Live POS Activity</span>
          </div>
        </div>
      </div>

      {/* Multi-business Department Ribbon Filter */}
      <BusinessFilterRibbon
        selectedBusiness={selectedBusiness}
        onChange={setSelectedBusiness}
        counts={businessProductCounts}
        className="w-full"
      />

      {/* Revenue & Key Metrics Cards - Compact 2x2 on Mobile, 4-col on Desktop */}
      <div className="flex-shrink-0 grid grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-2.5">
        <MetricCard
          label="Today's Sales"
          subLabel={
            computedData.yesterdaySales > 0
              ? `${activeTodaySales >= computedData.yesterdaySales ? '+' : ''}${(((activeTodaySales - computedData.yesterdaySales) / computedData.yesterdaySales) * 100).toFixed(0)}% vs yesterday`
              : `Yesterday: ${formatCurrency(computedData.yesterdaySales)}`
          }
          value={formatCurrency(activeTodaySales)}
          sub={`${activeTodayOrders} order${activeTodayOrders !== 1 ? 's' : ''}`}
          icon={<svg className="w-5 h-5 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>}
          gradient="from-primary-500/20 to-primary-700/20"
          border="border-primary-500/30"
        />
        <MetricCard
          label="Gross Profit"
          subLabel="Estimated Margin"
          value={formatCurrency(activeGrossProfit)}
          sub={`Cost: ${formatCurrency(activeTotalCost)}`}
          icon={<svg className="w-5 h-5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg>}
          gradient="from-emerald-500/20 to-emerald-700/20"
          border="border-emerald-500/30"
        />
        <MetricCard
          label="This Month Sales"
          subLabel="Monthly Revenue"
          value={formatCurrency(activeMonthSales)}
          sub={`${activeMonthOrders} orders`}
          icon={<svg className="w-5 h-5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg>}
          gradient="from-amber-500/20 to-amber-700/20"
          border="border-amber-500/30"
        />
        <MetricCard
          label="Total Products"
          subLabel="Tap to view low stock →"
          value={String(activeTotalProducts)}
          sub={`${activeLowStockCount} low stock`}
          to={activeLowStockCount > 0 ? '/inventory?filter=low' : '/inventory'}
          icon={<svg className="w-5 h-5 text-violet-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4" /></svg>}
          gradient="from-violet-500/20 to-violet-700/20"
          border="border-violet-500/30"
        />
      </div>

      {/* Quick Action Navigation for Daily Closing & Financial Reports */}
      <div className="flex-shrink-0 grid grid-cols-1 sm:grid-cols-2 gap-2 sm:gap-2.5">
        <div className="p-2.5 sm:p-3 rounded-xl bg-gradient-to-r from-primary-950/60 to-surface-850/80 border border-primary-500/30 flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center shrink-0"><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M3 6l3 1m0 0l-3 9a5.002 5.002 0 006.001 0M6 7l3 9M6 7l6-2m6 2l3-1m-3 1l-3 9a5.002 5.002 0 006.001 0M18 7l3 9m-3-9l-6-2m0-2v2m0 16V5m0 16H9m3 0h3" /></svg></div>
            <div className="min-w-0">
              <h4 className="text-xs sm:text-sm font-bold text-surface-100 truncate">Daily Closing & Balancing</h4>
              <p className="text-[11px] text-surface-400 truncate">Tray count, spoilage, and carry-over</p>
            </div>
          </div>
          <Link
            to="/closing"
            className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold transition-colors shadow-xs whitespace-nowrap shrink-0"
          >
            Closing →
          </Link>
        </div>

        <div className="p-2.5 sm:p-3 rounded-xl bg-gradient-to-r from-emerald-950/60 to-surface-850/80 border border-emerald-500/30 flex items-center justify-between gap-2 shadow-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-primary-500/20 text-primary-400 flex items-center justify-center shrink-0"><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" /></svg></div>
            <div className="min-w-0">
              <h4 className="text-xs sm:text-sm font-bold text-surface-100 truncate">Financial Reports & P&L</h4>
              <p className="text-[11px] text-surface-400 truncate">Monthly sales (Days 1-31) and Net Profit</p>
            </div>
          </div>
          <Link
            to="/reports"
            className="px-2.5 sm:px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors shadow-xs whitespace-nowrap shrink-0"
          >
            Reports →
          </Link>
        </div>
      </div>

      {/* Sales chart */}
      {activeHourlyData.length > 0 && (
        <div className="flex-shrink-0 bg-surface-850/60 rounded-2xl p-3 sm:p-4 border border-surface-800/40 shadow-xs">
          <div className="flex items-center justify-between mb-2 sm:mb-3">
            <h3 className="text-xs sm:text-sm font-bold text-surface-200 uppercase tracking-wider flex items-center gap-1.5">
              <svg className="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" /></svg> <span>Today's Sales by Hour</span>
            </h3>
          </div>
          <div className="h-[160px] sm:h-[210px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={activeHourlyData} margin={{ top: 5, right: 5, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#334155" opacity={0.6} />
                <XAxis dataKey="hour" tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={{ stroke: '#475569' }} tickLine={false} />
                <YAxis tick={{ fill: '#94a3b8', fontSize: 10 }} axisLine={{ stroke: '#475569' }} tickLine={false} tickFormatter={(v: number) => `₱${v}`} />
                <Tooltip
                  contentStyle={{ backgroundColor: '#1e293b', border: '1px solid #334155', borderRadius: '8px', color: '#e2e8f0', fontSize: '12px' }}
                  formatter={(value: unknown) => [formatCurrency(Number(value)), 'Sales']}
                  labelStyle={{ color: '#94a3b8' }}
                />
                <Area type="monotone" dataKey="sales" stroke="#3b82f6" strokeWidth={2} fill="url(#salesGradient)" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      {/* Quick status + low stock */}
      <div className="flex-shrink-0 grid grid-cols-1 lg:grid-cols-2 gap-2.5 sm:gap-3.5">
        {/* Sync status */}
        <div className="bg-surface-850/60 rounded-2xl p-3 sm:p-3.5 border border-surface-800/40 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs sm:text-sm font-bold text-surface-200 uppercase tracking-wider flex items-center gap-1.5">
                <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg> <span>Sync Status</span>
              </h3>
              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${
                pendingCount > 0 ? 'bg-warning-500/20 text-warning-400' : 'bg-success-500/20 text-success-400'
              }`}>
                {pendingCount > 0 ? `${pendingCount} Pending` : 'All Synced'}
              </span>
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-900/40">
                <span className="text-surface-300 text-xs">Pending Sales</span>
                <span className={`text-xs font-bold ${pendingCount > 0 ? 'text-warning-400' : 'text-success-400'}`}>{pendingCount}</span>
              </div>
              <div className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-900/40">
                <span className="text-surface-300 text-xs">Failed Syncs</span>
                <span className={`text-xs font-bold ${failedCount > 0 ? 'text-danger-400' : 'text-success-400'}`}>{failedCount}</span>
              </div>
            </div>
          </div>
          <Link to="/sync" className="block mt-2.5 px-3 py-1.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-200 text-xs text-center font-semibold border border-surface-800/60 transition-colors">
            View Sync Details →
          </Link>
        </div>

        {/* Low stock alerts */}
        <div className="bg-surface-850/60 rounded-2xl p-3 sm:p-3.5 border border-surface-800/40 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs sm:text-sm font-bold text-surface-200 uppercase tracking-wider flex items-center gap-1.5">
                <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg> <span>Low Stock Alerts</span>
              </h3>
              {filteredLowStock.length > 0 && (
                <span className="px-2 py-0.5 rounded-full bg-danger-500/20 text-danger-400 text-xs font-bold">
                  {filteredLowStock.length} items
                </span>
              )}
            </div>
            {filteredLowStock.length === 0 ? (
              <div className="text-center py-3">
                <div className="w-8 h-8 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto mb-1"><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg></div>
                <p className="text-surface-400 text-xs">All inventory stock levels are healthy!</p>
              </div>
            ) : (
              <div className="space-y-1 max-h-[140px] overflow-y-auto">
                {filteredLowStock.slice(0, 5).map(p => (
                  <div key={p.id} className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-900/40 hover:bg-surface-700/30 transition-colors">
                    <span className="text-surface-200 text-xs truncate flex-1">{p.name}</span>
                    <span className={`text-[10px] font-bold ml-2 px-1.5 py-0.2 rounded ${
                      p.current_stock === 0 ? 'bg-danger-500/20 text-danger-400' : 'bg-warning-500/20 text-warning-400'
                    }`}>
                      {p.current_stock} left
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="flex gap-1.5 mt-2.5">
            {'Notification' in window && Notification.permission !== 'granted' && (
              <button
                type="button"
                onClick={() => requestNotificationPermission()}
                className="flex-1 px-2 py-1.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/30 text-xs font-bold transition-colors cursor-pointer"
              >
                <span className="flex items-center gap-1"><svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" /></svg><span>Enable Notif</span></span>
              </button>
            )}
            <Link to="/inventory?filter=low" className="flex-1 block px-3 py-1.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-200 text-xs text-center font-semibold border border-surface-800/60 transition-colors">
              View Low Stock →
            </Link>
            <Link to="/reorder" className="px-3 py-1.5 rounded-xl bg-primary-600/20 hover:bg-primary-600/30 text-primary-300 border border-primary-500/30 text-xs text-center font-semibold transition-colors whitespace-nowrap">
              Restock →
            </Link>
          </div>
        </div>
      </div>

      {/* Category Sales Breakdown & Top Best Sellers */}
      <div className="flex-shrink-0 grid grid-cols-1 lg:grid-cols-2 gap-2.5 sm:gap-3.5">
        {/* Category Sales Breakdown — offline-first */}
        <div className="bg-surface-850/60 rounded-2xl p-3 sm:p-3.5 border border-surface-800/40 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs sm:text-sm font-bold text-surface-200 uppercase tracking-wider flex items-center gap-1.5">
                <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" /></svg> <span>Sales by Category (Today)</span>
              </h3>
            </div>
            {activeCatBreakdown.length === 0 ? (
              <p className="text-surface-400 text-xs py-4 text-center italic">No sales recorded for this selection today</p>
            ) : (
              (() => {
                const maxRev = activeCatBreakdown[0]?.revenue || 1;
                return (
                  <div className="space-y-2">
                    {activeCatBreakdown.map(cat => (
                      <div key={cat.name} className="flex items-center gap-2">
                        <span className="text-xs text-surface-300 w-28 shrink-0 truncate font-medium">{cat.name}</span>
                        <div className="flex-1 h-3 bg-surface-900/60 rounded-full overflow-hidden">
                          <div
                            className="h-full bg-gradient-to-r from-primary-500 to-primary-400 rounded-full transition-all duration-500"
                            style={{ width: `${Math.round((cat.revenue / maxRev) * 100)}%` }}
                          />
                        </div>
                        <span className="text-xs font-bold text-primary-300 shrink-0 w-24 text-right font-mono">{formatCurrency(cat.revenue)}</span>
                      </div>
                    ))}
                  </div>
                );
              })()
            )}
          </div>
          <Link to="/reports" className="block mt-2.5 px-3 py-1.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-200 text-xs text-center font-semibold border border-surface-800/60 transition-colors">
            View Category Analytics →
          </Link>
        </div>

        {/* Top 5 Best Sellers (Today) */}
        <div className="bg-surface-850/60 rounded-2xl p-3 sm:p-3.5 border border-surface-800/40 shadow-xs flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2.5">
              <h3 className="text-xs sm:text-sm font-bold text-surface-200 uppercase tracking-wider flex items-center gap-1.5">
                <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11.049 2.927c.3-.921 1.603-.921 1.902 0l1.519 4.674a1 1 0 00.95.69h4.915c.969 0 1.371 1.24.588 1.81l-3.976 2.888a1 1 0 00-.363 1.118l1.518 4.674c.3.922-.755 1.688-1.538 1.118l-3.976-2.888a1 1 0 00-1.176 0l-3.976 2.888c-.783.57-1.838-.197-1.538-1.118l1.518-4.674a1 1 0 00-.363-1.118l-3.976-2.888c-.784-.57-.38-1.81.588-1.81h4.914a1 1 0 00.951-.69l1.519-4.674z" /></svg> <span>Top Best Sellers</span>
              </h3>
            </div>
            {activeTopSelling.length === 0 ? (
              <p className="text-surface-400 text-xs py-4 text-center italic">No sales recorded today yet</p>
            ) : (
              <div className="space-y-2">
                {activeTopSelling.map((p, idx) => {
                  const medals = ['#1', '#2', '#3', '#4', '#5'];
                  return (
                    <div key={p.id} className="flex items-center justify-between py-1 px-2 rounded-lg bg-surface-900/40">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-sm shrink-0">{medals[idx] || `${idx + 1}.`}</span>
                        <span className="text-xs font-semibold text-surface-200 truncate">{p.name}</span>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-xs font-bold text-amber-300 font-mono">{p.qty} sold</span>
                        <span className="text-xs font-mono font-bold text-primary-400 w-16 text-right">{formatCurrency(p.revenue)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          <Link to="/reports" className="block mt-2.5 px-3 py-1.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-200 text-xs text-center font-semibold border border-surface-800/60 transition-colors">
            View All Reports →
          </Link>
        </div>
      </div>

      {/* Daily summary breakdown */}
      {dailyReport && (
        <div className="flex-shrink-0 bg-surface-850/60 rounded-2xl p-3 sm:p-3.5 border border-surface-800/40 shadow-xs">
          <h3 className="text-xs sm:text-sm font-bold text-surface-200 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" /></svg> <span>Today's Summary Breakdown</span>
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            <div className="p-2 rounded-xl bg-surface-900/80 border border-surface-800/40 text-center">
              <p className="text-surface-300 text-[10px] uppercase font-bold">Transactions</p>
              <p className="text-surface-500 text-[9px]">Receipts logged</p>
              <p className="text-surface-100 text-sm sm:text-base font-extrabold mt-0.5">{dailyReport.total_transactions}</p>
            </div>
            <div className="p-2 rounded-xl bg-surface-900/80 border border-surface-800/40 text-center">
              <p className="text-surface-300 text-[10px] uppercase font-bold">Revenue</p>
              <p className="text-surface-500 text-[9px]">Total revenue</p>
              <p className="text-primary-400 text-sm sm:text-base font-extrabold mt-0.5 truncate">{formatCurrency(dailyReport.total_sales)}</p>
            </div>
            <div className="p-2 rounded-xl bg-surface-900/80 border border-surface-800/40 text-center">
              <p className="text-surface-300 text-[10px] uppercase font-bold">Avg Basket</p>
              <p className="text-surface-500 text-[9px]">Average per order</p>
              <p className="text-amber-300 text-sm sm:text-base font-extrabold mt-0.5 truncate">{formatCurrency(dailyReport.avg_transaction)}</p>
            </div>
            <div className="p-2 rounded-xl bg-surface-900/80 border border-surface-800/40 text-center">
              <p className="text-surface-300 text-[10px] uppercase font-bold">Gross Profit</p>
              <p className="text-surface-500 text-[9px]">Gross margin</p>
              <p className="text-emerald-400 text-sm sm:text-base font-extrabold mt-0.5 truncate">{formatCurrency(dailyReport.gross_profit)}</p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function MetricCard({ label, subLabel, value, sub, icon, gradient, border, to }: {
  label: string; subLabel?: string; value: string; sub: string; icon: React.ReactNode; gradient: string; border: string; to?: string;
}) {
  const card = (
    <div className={`bg-gradient-to-br ${gradient} rounded-xl p-2.5 sm:p-3.5 border ${border} transition-all shadow-xs ${to ? 'hover:brightness-110 cursor-pointer' : ''}`}>
      <div className="flex items-start justify-between gap-1.5">
        <div className="min-w-0 flex-1">
          <p className="text-[11px] sm:text-xs text-surface-200 font-bold truncate leading-tight">{label}</p>
          {subLabel && (
            <p className="text-[9px] text-surface-400 font-normal truncate leading-tight">{subLabel}</p>
          )}
          <p className="text-base sm:text-xl font-black text-surface-50 mt-1 truncate font-mono">{value}</p>
          <p className="text-[10px] sm:text-xs text-surface-400 mt-0.5 truncate">{sub}</p>
        </div>
        <span className="text-xl sm:text-2xl shrink-0">{icon}</span>
      </div>
    </div>
  );
  return to ? <Link to={to} className="block">{card}</Link> : card;
}
