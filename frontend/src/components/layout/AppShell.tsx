/**
 * AppShell - Main layout wrapper for both desktop and mobile
 * Unified, professional navigation with descriptions, badges, and status bar
 */

import { Outlet, NavLink, useLocation } from 'react-router-dom';
import { useState, useEffect, useMemo } from 'react';
import { SyncStatusBar } from '../SyncStatusBar';
import { NAV_ITEMS, NAV_GROUPS, ROLE_HIERARCHY } from './navItems';
import { NavIcon } from './NavIcon';
import { useAuthStore } from '../../features/security/authStore';
import { StaffLockModal } from '../pos/StaffLockModal';
import { useStoreProfile } from '../../hooks/useStoreProfile';
import { GlobalFeedbackOverlay } from '../common/GlobalFeedbackOverlay';
import { AnchoredPopover } from '../common/AnchoredPopover';
import { confirmAction } from '../../utils/uiFeedback';

export function AppShell() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pos_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });
  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('pos_sidebar_collapsed', String(next));
      } catch {}
      return next;
    });
  };
  const location = useLocation();
  const { storeName, storeSubtitle, storeLogo } = useStoreProfile();

  // Role-Based Security Store
  const { isOwner, isManager, isCashier, currentStaff, lockToCashier, unlockToOwner } = useAuthStore();
  const [isStaffLockOpen, setIsStaffLockOpen] = useState(false);
  const [isPinModalOpen, setIsPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const handleUnlockSubmit = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (unlockToOwner(pinInput)) {
      setIsPinModalOpen(false);
      setPinInput('');
      setPinError('');
    } else {
      setPinError('Incorrect PIN. Please try again.');
      setPinInput('');
    }
  };

  // Listen for custom toggle from POS mobile header or other pages
  useEffect(() => {
    const handleToggle = () => setSidebarOpen(prev => !prev);
    const handleClose = () => setSidebarOpen(false);
    window.addEventListener('toggle_pos_sidebar', handleToggle);
    window.addEventListener('close_pos_sidebar', handleClose);
    return () => {
      window.removeEventListener('toggle_pos_sidebar', handleToggle);
      window.removeEventListener('close_pos_sidebar', handleClose);
    };
  }, []);

  // Close sidebar on route change
  useEffect(() => {
    setSidebarOpen(false);
  }, [location.pathname]);

  const currentItem = useMemo(() => {
    return NAV_ITEMS.find(item => item.path === location.pathname) || {
      path: location.pathname,
      label: 'POS & Inventory',
      icon: 'cart',
      desc: 'Point of Sale & Cafeteria System',
    };
  }, [location.pathname]);

  // Active route's group
  const activeGroup = useMemo(() => {
    const item = NAV_ITEMS.find(it => it.path === location.pathname);
    return item?.group || 'SALES';
  }, [location.pathname]);

  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() => {
    return {
      SALES: true,
      OPERATIONS: true,
      CATALOG: false,
      FINANCE: false,
      SYSTEM: false,
    };
  });

  // Ensure active group is expanded when navigating
  useEffect(() => {
    if (activeGroup) {
      setOpenGroups(prev => ({
        ...prev,
        [activeGroup]: true,
      }));
    }
  }, [activeGroup]);

  const toggleGroup = (key: string) => {
    setOpenGroups(prev => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  return (
    <div className="flex h-dvh overflow-hidden bg-surface-950">
      {/* Mobile / Narrow screen sidebar overlay backdrop */}
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm lg:hidden transition-opacity duration-200"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Sidebar - slide-out drawer on mobile/tablet, collapsible rail on desktop/tablet (lg:) */}
      <aside
        className={`
          fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] bg-surface-900 border-r border-surface-800/80 flex flex-col
          transform transition-all duration-200 ease-out shadow-2xl lg:shadow-none
          lg:static lg:translate-x-0 lg:shrink-0
          ${sidebarCollapsed ? 'lg:w-[72px]' : 'lg:w-72'}
          ${sidebarOpen ? 'translate-x-0' : '-translate-x-full'}
        `}
      >
        {/* Header / Brand (Logo clickable on desktop/tablet to collapse/expand) */}
        <div className={`safe-area-top flex items-center border-b border-surface-800/60 flex-shrink-0 ${sidebarCollapsed ? 'lg:justify-center lg:px-2 lg:py-3.5 px-5 py-4 justify-between' : 'justify-between px-5 py-4'}`}>
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={sidebarCollapsed ? 'Expand sidebar menu' : 'Collapse sidebar to icons'}
            className={`hidden lg:flex items-center gap-3 min-w-0 text-left group cursor-pointer rounded-xl transition-all ${sidebarCollapsed ? 'justify-center p-1 hover:bg-surface-800/70' : 'flex-1 -ml-1.5 p-1.5 hover:bg-surface-800/50'}`}
          >
            {storeLogo ? (
              <img
                src={storeLogo}
                alt={storeName}
                className="w-9 h-9 rounded-xl object-cover border border-surface-800/60 shrink-0 shadow-xs group-hover:border-primary-500/50 transition-colors"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-primary-600 border border-primary-500/40 flex items-center justify-center text-white font-black text-base shadow-xs shrink-0 group-hover:bg-primary-500 transition-colors">
                {storeName ? storeName.charAt(0).toUpperCase() : 'P'}
              </div>
            )}
            {!sidebarCollapsed && (
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-surface-50 truncate leading-snug">{storeName}</h2>
                <p className="text-[11px] text-surface-400 truncate leading-none mt-0.5">{storeSubtitle}</p>
              </div>
            )}
          </button>

          {/* Mobile non-collapsing brand header */}
          <div className="flex lg:hidden items-center gap-3 min-w-0">
            {storeLogo ? (
              <img
                src={storeLogo}
                alt={storeName}
                className="w-9 h-9 rounded-xl object-cover border border-surface-800/60 shrink-0 shadow-xs"
              />
            ) : (
              <div className="w-9 h-9 rounded-xl bg-primary-600 border border-primary-500/40 flex items-center justify-center text-white font-black text-base shadow-xs shrink-0">
                {storeName ? storeName.charAt(0).toUpperCase() : 'P'}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <h2 className="text-sm font-bold text-surface-50 truncate leading-snug">{storeName}</h2>
              <p className="text-[11px] text-surface-400 truncate leading-none mt-0.5">{storeSubtitle}</p>
            </div>
          </div>

          {/* Close button for drawer mode on mobile */}
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            className="p-1.5 rounded-lg text-surface-400 hover:text-surface-100 hover:bg-surface-800 lg:hidden cursor-pointer transition-colors"
            aria-label="Close sidebar"
          >
            <svg className="w-5 h-5 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Navigation Drawer Accordion List */}
        <nav className={`flex-1 py-3 overflow-y-auto ${sidebarCollapsed ? 'lg:px-2 lg:space-y-1.5 px-3 space-y-3' : 'px-3 space-y-3'}`}>
          {NAV_GROUPS.map((group, groupIdx) => {
            const userRoleWeight = ROLE_HIERARCHY[currentStaff.role] || (isOwner ? 3 : isManager ? 2 : 1);
            const groupItems = NAV_ITEMS.filter(
              (item) => item.group === group.key && !item.hideFromSidebar && userRoleWeight >= (ROLE_HIERARCHY[item.minRole] || 1)
            );
            if (groupItems.length === 0) return null;

            const isOpen = openGroups[group.key] ?? false;
            const hasActiveRoute = groupItems.some(it => it.path === location.pathname);

            return (
              <div key={group.key} className="space-y-1">
                {/* Divider when collapsed on desktop */}
                {sidebarCollapsed && groupIdx > 0 && (
                  <div className="hidden lg:block border-t border-surface-800/70 my-1.5 mx-2" />
                )}

                {/* Group Section Header (hidden on desktop when collapsed) */}
                <button
                  type="button"
                  onClick={() => toggleGroup(group.key)}
                  className={`${sidebarCollapsed ? 'lg:hidden' : ''} w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer select-none ${
                    hasActiveRoute
                      ? 'text-surface-200'
                      : 'text-surface-400 hover:text-surface-200 hover:bg-surface-800/40'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <NavIcon name={group.icon} className={`w-3.5 h-3.5 shrink-0 ${hasActiveRoute ? 'text-primary-400' : 'text-surface-400'}`} />
                    <span className="tracking-wider uppercase text-[10px] font-bold truncate">{group.label}</span>
                  </div>
                  <svg
                    className={`w-3.5 h-3.5 shrink-0 text-surface-500 transition-transform duration-200 ${isOpen ? 'rotate-90 text-primary-400' : ''}`}
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
                  </svg>
                </button>

                {/* Drawer Items (always visible as icon rail on desktop when collapsed) */}
                {(isOpen || sidebarCollapsed) && (
                  <div className={`space-y-0.5 ${sidebarCollapsed ? 'lg:pl-0 pl-1.5' : 'pl-1.5'} ${!isOpen && sidebarCollapsed ? 'hidden lg:block' : ''}`}>
                    {groupItems.map((item) => {
                      const isActive = location.pathname === item.path;
                      return (
                        <NavLink
                          key={item.path}
                          to={item.path}
                          title={item.label}
                          onClick={() => setSidebarOpen(false)}
                          className={`flex items-center rounded-lg text-xs font-medium transition-all duration-150 ${
                            sidebarCollapsed
                              ? 'lg:justify-center lg:w-10 lg:h-10 lg:mx-auto lg:px-0 gap-2.5 px-2.5 py-1.5'
                              : 'gap-2.5 px-2.5 py-1.5'
                          } ${
                            isActive
                              ? 'bg-primary-600 text-white font-semibold shadow-xs'
                              : 'text-surface-300 hover:bg-surface-800/80 hover:text-surface-100'
                          }`}
                        >
                          <NavIcon name={item.icon} className={`w-4 h-4 shrink-0 ${isActive ? 'text-white' : 'text-surface-400'}`} />
                          <span className={`truncate flex-1 text-left ${sidebarCollapsed ? 'lg:hidden' : ''}`}>{item.label}</span>
                        </NavLink>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </nav>

        {/* Footer / User Profile & System Status */}
        <div className={`border-t border-surface-800/80 bg-surface-950/60 space-y-2 flex-shrink-0 safe-area-bottom ${sidebarCollapsed ? 'lg:p-2 p-3' : 'p-3'}`}>
          {/* Pinned User Role Card (Compact Avatar when collapsed) */}
          {sidebarCollapsed ? (
            <div className="hidden lg:flex flex-col items-center gap-2">
              <button
                type="button"
                onClick={() => setIsStaffLockOpen(true)}
                title={`${currentStaff.name} (${currentStaff.role}) — Click to switch staff`}
                className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer border transition-colors ${
                  isOwner ? 'bg-amber-500/15 text-amber-400 border-amber-500/30 hover:bg-amber-500/25' :
                  isManager ? 'bg-purple-500/15 text-purple-400 border-purple-500/30 hover:bg-purple-500/25' :
                  'bg-primary-500/15 text-primary-400 border-primary-500/30 hover:bg-primary-500/25'
                }`}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                </svg>
              </button>
              <div
                title={isOnline ? 'Online / Synced' : 'Offline Mode'}
                className={`w-10 h-7 rounded-lg border flex items-center justify-center ${
                  isOnline
                    ? 'bg-success-500/15 border-success-500/30'
                    : 'bg-danger-500/15 border-danger-500/30'
                }`}
              >
                <span className={`w-2 h-2 rounded-full ${isOnline ? 'bg-success-500' : 'bg-danger-500 animate-pulse'}`} />
              </div>
            </div>
          ) : null}

          <div className={`${sidebarCollapsed ? 'lg:hidden' : ''} space-y-2`}>
            <div className="flex items-center justify-between p-2 rounded-xl bg-surface-900 border border-surface-800">
              <div className="flex items-center gap-2 min-w-0">
                <span className={`w-6 h-6 rounded-md flex items-center justify-center text-xs shrink-0 ${
                  isOwner ? 'bg-amber-500/10 text-amber-400 border border-amber-500/20' :
                  isManager ? 'bg-purple-500/10 text-purple-400 border border-purple-500/20' :
                  'bg-primary-500/10 text-primary-400 border border-primary-500/20'
                }`}>
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                  </svg>
                </span>
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-surface-100 truncate leading-none">{currentStaff.name}</p>
                  <p className="text-[10px] text-surface-400 truncate mt-0.5 uppercase font-medium">
                    {currentStaff.role} • {isCashier ? 'Frontline' : 'Supervisor'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsStaffLockOpen(true)}
                className="px-2 py-1 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 hover:text-surface-100 text-[10px] font-semibold border border-surface-700 transition-colors cursor-pointer shrink-0"
                title="Fast switch cashier or lock terminal"
              >
                Switch
              </button>
            </div>

            <SyncStatusBar compact />
            <div className="flex items-center justify-between text-[10px] text-surface-500 font-mono">
              <span>Offline POS v1.2</span>
              <button
                type="button"
                onClick={async () => {
                  if ('serviceWorker' in navigator) {
                    try {
                      const regs = await navigator.serviceWorker.getRegistrations();
                      for (const reg of regs) await reg.unregister();
                    } catch (_) {}
                  }
                  if ('caches' in window) {
                    try {
                      const keys = await caches.keys();
                      for (const key of keys) await caches.delete(key);
                    } catch (_) {}
                  }
                  window.location.reload();
                }}
                className="inline-flex items-center gap-1 text-primary-400 hover:text-primary-300 underline cursor-pointer font-sans text-[11px] font-semibold"
                title="Reload the latest version of the application"
              >
                <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
                </svg>
                Check for Updates
              </button>
            </div>
          </div>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Dynamic Mobile Header (only shown on mobile when NOT on POS page) */}
        {location.pathname !== '/pos' && (
          <header className="safe-area-top flex items-center justify-between gap-2 px-2.5 sm:px-3 pb-2 bg-surface-900 border-b border-surface-800/60 lg:hidden flex-shrink-0 shadow-xs">
            <div className="flex items-center gap-1.5 min-w-0 flex-1">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSidebarOpen(prev => !prev);
                }}
                className="p-1.5 -ml-1 rounded-xl text-surface-300 hover:bg-surface-800 hover:text-surface-100 active:scale-95 transition-all cursor-pointer shrink-0 flex items-center justify-center"
                aria-label="Toggle navigation menu"
              >
                <svg className="w-5 h-5 pointer-events-none" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
                </svg>
              </button>
              <div className="min-w-0 flex-1 flex items-center gap-1.5">
                <NavIcon name={currentItem.icon} className="w-3.5 h-3.5 text-primary-400 shrink-0" />
                <span className="font-display text-[11px] sm:text-sm font-bold text-surface-100 truncate tracking-tight">{currentItem.label}</span>
              </div>
            </div>

            {/* Mobile Header Right: Sync Status & Role Switcher */}
            <div className="flex items-center gap-1.5 shrink-0">
              <SyncStatusBar compact />
              <button
                type="button"
                onClick={async () => {
                  if (isOwner) {
                    const ok = await confirmAction({
                      title: 'Switch to Cashier Mode',
                      message: 'Lock administrator access and switch back to Cashier Mode?',
                      confirmLabel: 'Lock to Cashier',
                      variant: 'warning',
                    });
                    if (ok) lockToCashier();
                  } else {
                    setPinError('');
                    setPinInput('');
                    setIsPinModalOpen(true);
                  }
                }}
                className="px-2 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer shrink-0 bg-surface-800 text-surface-200 border-surface-800/60 hover:bg-surface-700"
              >
                {isOwner ? 'Admin' : 'Cashier'}
              </button>
            </div>
          </header>
        )}

        {/* Prominent Offline Mode Banner */}
        {!isOnline && (
          <div className="bg-amber-950/80 border-b border-amber-500/30 px-3 py-1.5 flex items-center justify-center gap-2 text-[11px] font-medium text-amber-200 shrink-0">
            <span className="w-2 h-2 rounded-full bg-amber-400 animate-pulse shrink-0" />
            <span>
              <strong>Offline Mode:</strong> Walang internet connection — lahat ng benta at stock changes ay ligtas na naka-save sa device na ito.
            </span>
          </div>
        )}

        {/* Page content */}
        <main className={`flex-1 min-h-0 overflow-y-auto overflow-x-hidden flex flex-col ${location.pathname === '/pos' ? 'p-0' : 'p-2 sm:p-3 lg:p-4'}`}>
          <Outlet />
        </main>
      </div>

      {/* 4-Digit Owner / Manager PIN Unlock Anchored Popover */}
      <AnchoredPopover
        isOpen={isPinModalOpen}
        onClose={() => {
          setIsPinModalOpen(false);
          setPinInput('');
          setPinError('');
        }}
        width={290}
        className="space-y-3 text-center"
      >
            <div className="w-12 h-12 rounded-2xl bg-primary-500/10 text-primary-400 border border-primary-500/20 flex items-center justify-center mx-auto shadow-sm">
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </div>
            <div>
              <h3 className="text-base font-black text-surface-100">Unlock Administrator Access</h3>
              <p className="text-[11px] text-surface-400 mt-0.5">
                Enter 4-digit Manager PIN (Default: 1234)
              </p>
            </div>

            <form onSubmit={handleUnlockSubmit} className="space-y-3">
              <input
                type="password"
                inputMode="numeric"
                maxLength={8}
                autoFocus
                value={pinInput}
                onChange={e => setPinInput(e.target.value)}
                placeholder="● ● ● ●"
                className="w-full py-2.5 px-3 rounded-xl bg-surface-950 border border-surface-800 text-surface-100 font-mono text-center text-2xl tracking-[0.4em] focus:border-amber-400 focus:outline-none"
              />

              {pinError && (
                <p className="text-xs text-rose-400 font-medium">{pinError}</p>
              )}

              {/* Quick Numpad for Touchscreens */}
              <div className="grid grid-cols-3 gap-1.5 pt-1">
                {['1', '2', '3', '4', '5', '6', '7', '8', '9', 'C', '0', 'backspace'].map(k => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => {
                      if (k === 'C') setPinInput('');
                      else if (k === 'backspace') setPinInput(p => p.slice(0, -1));
                      else setPinInput(p => (p.length < 8 ? p + k : p));
                    }}
                    className="h-10 rounded-xl bg-surface-850 hover:bg-surface-800 text-surface-200 font-bold text-sm transition-colors cursor-pointer active:scale-95 border border-surface-800/50"
                  >
                    {k}
                  </button>
                ))}
              </div>

              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setIsPinModalOpen(false);
                    setPinInput('');
                    setPinError('');
                  }}
                  className="flex-1 py-2 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-300 text-xs font-bold cursor-pointer border border-surface-800/60 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!pinInput}
                  className="flex-1 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-40 text-white text-xs font-bold transition-all shadow-md cursor-pointer active:scale-95"
                >
                  Unlock
                </button>
              </div>
            </form>
      </AnchoredPopover>
    
      <StaffLockModal isOpen={isStaffLockOpen} onClose={() => setIsStaffLockOpen(false)} canDismiss={true} />
      <GlobalFeedbackOverlay />
</div>
  );
}
