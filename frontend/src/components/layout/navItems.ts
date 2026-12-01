import type { StaffRole } from '../../types/staff';

export interface NavItem {
  path: string;
  label: string;
  icon: string;
  desc?: string;
  group?: 'SALES' | 'OPERATIONS' | 'CATALOG' | 'FINANCE' | 'SYSTEM';
  hideFromSidebar?: boolean;
  minRole: StaffRole;
  ownerOnly?: boolean; // Kept for backwards compatibility
}

export const ROLE_HIERARCHY: Record<StaffRole, number> = {
  cashier: 1,
  manager: 2,
  owner: 3,
};

export const NAV_ITEMS: NavItem[] = [
  // ── 1. POS & Sales (Cashier Accessible) ───────────────────────
  { path: '/pos',       label: 'Cashier Register',                 icon: 'pos', desc: 'Punch orders, cash float & checkout', minRole: 'cashier', group: 'SALES' },
  { path: '/customers', label: 'Suki & Credit Ledger',             icon: 'customers', desc: 'Customer accounts & utang payments', minRole: 'cashier', group: 'SALES' },
  { path: '/sales',     label: 'Sales & Receipts',                 icon: 'sales', desc: 'Past receipts, voids & refunds', minRole: 'cashier', group: 'SALES' },

  // ── 2. Register Shifts & Operations (Manager & Owner) ────────
  { path: '/closing',   label: 'End-of-Day Closing & Cash Count',  icon: 'closing', desc: 'Shift cash count, spoilage & daily summary', minRole: 'manager', group: 'OPERATIONS' },
  { path: '/reorder',   label: 'Order & Restock (Suppliers)',      icon: 'reorder', desc: 'Plan supplier orders & restocking', minRole: 'manager', group: 'OPERATIONS' },

  // ── 3. Catalog & Inventory (Manager & Owner) ──────────────────
  { path: '/products',  label: 'Products & Pricing',               icon: 'products', desc: 'Items, variants, barcodes & prices', minRole: 'manager', group: 'CATALOG' },
  { path: '/inventory', label: 'Stock & Inventory Count',          icon: 'inventory', desc: 'Stock levels, stock-in, spoilage & repack', minRole: 'manager', group: 'CATALOG' },
  { path: '/suppliers', label: 'Suppliers Directory',              icon: 'suppliers', desc: 'Supplier contacts & delivery info', minRole: 'manager', group: 'CATALOG' },
  { path: '/prices',    label: 'Price Updates',                    icon: 'prices', desc: 'Bulk price editor', minRole: 'manager', group: 'CATALOG', hideFromSidebar: true },
  { path: '/categories',label: 'Categories',                       icon: 'categories', desc: 'Menu grouping & sorting', minRole: 'manager', group: 'CATALOG', hideFromSidebar: true },

  // ── 4. Finance & Owner Analytics ──────────────────────────────
  // Cash Out / Store Expenses logged by Manager
  { path: '/expenses',  label: 'Store Expenses (Cash Out)',        icon: 'expenses', desc: 'Petty cash & daily store expenses', minRole: 'manager', group: 'FINANCE' },
  // Executive Dashboard, Financial P&L, Bills are strictly Owner-Only
  { path: '/dashboard', label: 'Owner Overview',                   icon: 'dashboard', desc: 'Daily sales, alerts & quick actions', minRole: 'owner', group: 'FINANCE', ownerOnly: true },
  { path: '/reports',   label: 'Sales & Profit Reports',           icon: 'reports', desc: 'Daily income, margins & net profit', minRole: 'owner', group: 'FINANCE', ownerOnly: true },
  { path: '/bills',     label: 'Bills & Capital Fund',             icon: 'bills', desc: 'Monthly bills, rent & capital tracking', minRole: 'owner', group: 'FINANCE', ownerOnly: true },

  // ── 5. System (Sync is for all; Settings is strictly Owner-Only) ──
  { path: '/sync',      label: 'Offline & Sync Status',            icon: 'sync', desc: 'Saved offline records & connection status', minRole: 'cashier', group: 'SYSTEM' },
  { path: '/settings',  label: 'Store Settings & Security',        icon: 'settings', desc: 'Store profile, receipt, PINs & backups', minRole: 'owner', group: 'SYSTEM', ownerOnly: true },
];

export const NAV_GROUPS = [
  { key: 'SALES' as const,      label: 'POS & Sales',             icon: 'sales' },
  { key: 'OPERATIONS' as const, label: 'Shifts & Operations',     icon: 'operations' },
  { key: 'CATALOG' as const,    label: 'Catalog & Inventory',     icon: 'catalog' },
  { key: 'FINANCE' as const,    label: 'Finance & Analytics',     icon: 'finance' },
  { key: 'SYSTEM' as const,     label: 'System & Hardware',       icon: 'system' },
];
