import { Routes, Route, Navigate } from 'react-router-dom';
import { useEffect } from 'react';
import { AppShell } from './components/layout/AppShell';
import { POSPage } from './pages/pos/POSPage';
import { DashboardPage } from './pages/dashboard/DashboardPage';
import { ProductsPage } from './pages/dashboard/ProductsPage';
import { CategoriesPage } from './pages/dashboard/CategoriesPage';
import { InventoryPage } from './pages/dashboard/InventoryPage';
import { SuppliersPage } from './pages/dashboard/SuppliersPage';
import { DailyClosingPage } from './pages/dashboard/DailyClosingPage';
import { ReorderPage } from './pages/dashboard/ReorderPage';
import { SalesHistoryPage } from './pages/dashboard/SalesHistoryPage';
import { CustomersPage } from './pages/dashboard/CustomersPage';
import { ExpensesPage } from './pages/dashboard/ExpensesPage';
import { BillsPage } from './pages/dashboard/BillsPage';
import { ReportsPage } from './pages/dashboard/ReportsPage';
import { SyncPage } from './pages/dashboard/SyncPage';
import { PricePage } from './pages/dashboard/PricePage';
import { SettingsPage } from './pages/dashboard/SettingsPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { RoleProtectedRoute } from './components/common/RoleProtectedRoute';
import { useAuthStore } from './features/security/authStore';
import { useSyncStore } from './features/sync/syncStore';
import { seedDefaultData } from './db/seedData';
import { clearFailedSales } from './db/salesRepository';
import { clearFailedMutations } from './db/mutationRepository';

function App() {
  const refreshCounts = useSyncStore(s => s.refreshCounts);
  const checkServer = useSyncStore(s => s.checkServer);
  const syncProducts = useSyncStore(s => s.syncProducts);
  const syncExpenses = useSyncStore(s => s.syncExpenses);
  const performSync = useSyncStore(s => s.performSync);

  // Periodic background auto-sync + auto-prime offline IndexedDB cache
  useEffect(() => {
    // Seed default suppliers + order items on first run (non-blocking)
    seedDefaultData().catch(() => {});

    // Automatically purge any stuck failed sales or mutations from earlier test attempts
    Promise.all([
      clearFailedSales(),
      clearFailedMutations(),
    ]).then(([s, m]) => {
      if (s > 0 || m > 0) {
        refreshCounts();
      }
    }).catch(() => {});

    let isSyncing = false;
    let lastAutoSyncAt = 0;

    const runAutoSync = async (force = false) => {
      const now = Date.now();
      // Throttle: don't auto-sync if one ran less than 30 seconds ago unless forced
      if (!force && now - lastAutoSyncAt < 30000) return;
      if (isSyncing) return;

      isSyncing = true;
      lastAutoSyncAt = now;
      try {
        const reachable = await checkServer();
        if (reachable) {
          // If there are pending sales or mutations from offline moments, auto-flush them now!
          const counts = useSyncStore.getState();
          if (counts.pendingCount > 0) {
            await performSync();
          } else {
            // Periodic background catalog refresh
            await syncProducts();
            await syncExpenses();
          }
          await refreshCounts();
        }
      } catch (_) {
        // Silently skip if offline or connection hiccup
      } finally {
        isSyncing = false;
      }
    };

    // 1. Initial run on mount
    refreshCounts();
    runAutoSync(true);

    // 2. Poll every 60 seconds in background (safe, non-glitchy interval)
    const timer = setInterval(() => runAutoSync(false), 60000);

    // 3. Auto-flush when device reconnects to Wi-Fi / network
    const handleOnline = () => {
      runAutoSync(true);
    };

    // 4. Check on screen unlock or returning to app (throttled)
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        runAutoSync(false);
      }
    };

    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(timer);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [refreshCounts, checkServer, syncProducts, syncExpenses, performSync]);

  return (
    <Routes>
      {/* All Application Pages Wrapped in Unified AppShell */}
      <Route element={<AppShell />}>
        {/* Cashier & Frontline Accessible Routes */}
        <Route path="/pos" element={<POSPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/sales" element={<SalesHistoryPage />} />
        <Route path="/sync" element={<SyncPage />} />

        {/* Manager & Supervisor Accessible Routes */}
        <Route path="/closing" element={<RoleProtectedRoute minRole="manager"><DailyClosingPage /></RoleProtectedRoute>} />
        <Route path="/reorder" element={<RoleProtectedRoute minRole="manager"><ReorderPage /></RoleProtectedRoute>} />
        <Route path="/products" element={<RoleProtectedRoute minRole="manager"><ProductsPage /></RoleProtectedRoute>} />
        <Route path="/categories" element={<RoleProtectedRoute minRole="manager"><CategoriesPage /></RoleProtectedRoute>} />
        <Route path="/inventory" element={<RoleProtectedRoute minRole="manager"><InventoryPage /></RoleProtectedRoute>} />
        <Route path="/suppliers" element={<RoleProtectedRoute minRole="manager"><SuppliersPage /></RoleProtectedRoute>} />
        <Route path="/prices" element={<RoleProtectedRoute minRole="manager"><PricePage /></RoleProtectedRoute>} />
        <Route path="/expenses" element={<RoleProtectedRoute minRole="manager"><ExpensesPage /></RoleProtectedRoute>} />

        {/* Store Owner Only Routes */}
        <Route path="/dashboard" element={<RoleProtectedRoute minRole="owner"><DashboardPage /></RoleProtectedRoute>} />
        <Route path="/reports" element={<RoleProtectedRoute minRole="owner"><ReportsPage /></RoleProtectedRoute>} />
        <Route path="/bills" element={<RoleProtectedRoute minRole="owner"><BillsPage /></RoleProtectedRoute>} />
        <Route path="/settings" element={<RoleProtectedRoute minRole="owner"><SettingsPage /></RoleProtectedRoute>} />
      </Route>

      {/* Default redirect - mobile/cashier to POS, manager to closing, owner to dashboard */}
      <Route path="/" element={<SmartRedirect />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}

/**
 * Redirect based on user role and screen size:
 * Cashier → POS
 * Manager → Daily Closing (Operations)
 * Owner → Dashboard (or POS on mobile)
 */
function SmartRedirect() {
  const { currentStaff } = useAuthStore();
  const isMobile = window.innerWidth < 1024;
  if (isMobile) return <Navigate to="/pos" replace />;
  if (currentStaff.role === 'cashier') return <Navigate to="/pos" replace />;
  if (currentStaff.role === 'manager') return <Navigate to="/closing" replace />;
  return <Navigate to="/dashboard" replace />;
}

export default App;
