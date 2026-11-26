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
  { path: '/pos',       label: 'POS Register',                     icon: 'pos', desc: 'Punch orders, cash float & checkout', minRole: 'cashier', group: 'SALES' },
  { path: '/customers', label: 'Customer Accounts & Credit',       icon: 'customers', desc: 'Customer ledgers & debt collection', minRole: 'cashier', group: 'SALES' },
  { path: '/sales',     label: 'Transaction History',              icon: 'sales', desc: 'Receipt records, voids & refunds', minRole: 'cashier', group: 'SALES' },

  // ── 2. Register Shifts & Operations (Manager & Owner) ────────
  { path: '/closing',   label: 'Shift & Day Closing (Z-Reading)',  icon: 'closing', desc: 'Shift audits, cash count & Z-Reading', minRole: 'manager', group: 'OPERATIONS' },
  { path: '/reorder',   label: 'Purchase Orders & Restock',        icon: 'reorder', desc: 'Supplier orders & replenishment', minRole: 'manager', group: 'OPERATIONS' },

  // ── 3. Catalog & Inventory (Manager & Owner) ──────────────────
  { path: '/products',  label: 'Product Catalog',                  icon: 'products', desc: 'Products, variants & pricing', minRole: 'manager', group: 'CATALOG' },
  { path: '/inventory', label: 'Inventory & Stock Take',           icon: 'inventory', desc: 'Stock take, spoilage & movements', minRole: 'manager', group: 'CATALOG' },
  { path: '/suppliers', label: 'Suppliers Directory',              icon: 'suppliers', desc: 'Vendors directory & contacts', minRole: 'manager', group: 'CATALOG' },
  { path: '/prices',    label: 'Price Updates',                    icon: 'prices', desc: 'Bulk price editor', minRole: 'manager', group: 'CATALOG', hideFromSidebar: true },
  { path: '/categories',label: 'Categories',                       icon: 'categories', desc: 'Menu grouping & sorting', minRole: 'manager', group: 'CATALOG', hideFromSidebar: true },

  // ── 4. Finance & BackOffice Analytics ─────────────────────────
  // Cash Out / Store Expenses logged by Manager
  { path: '/expenses',  label: 'Cash Out & Store Expenses',        icon: 'expenses', desc: 'Petty cash & operational expense logs', minRole: 'manager', group: 'FINANCE' },
  // Executive Dashboard, Financial P&L, Bills are strictly Owner-Only
  { path: '/dashboard', label: 'BackOffice Dashboard',             icon: 'dashboard', desc: 'Executive KPIs, analytics & charts', minRole: 'owner', group: 'FINANCE', ownerOnly: true },
  { path: '/reports',   label: 'BackOffice Reports & P&L',         icon: 'reports', desc: 'Income statement, margins & net profit', minRole: 'owner', group: 'FINANCE', ownerOnly: true },
  { path: '/bills',     label: 'Capital & Bills Allocation',       icon: 'bills', desc: 'Operating bills & capital fund', minRole: 'owner', group: 'FINANCE', ownerOnly: true },

  // ── 5. System (Sync is for all; Settings is strictly Owner-Only) ──
  { path: '/sync',      label: 'Sync Center',                      icon: 'sync', desc: 'Offline queue & server heartbeat', minRole: 'cashier', group: 'SYSTEM' },
  { path: '/settings',  label: 'BackOffice Settings',              icon: 'settings', desc: 'Store profile, hardware & system security', minRole: 'owner', group: 'SYSTEM', ownerOnly: true },
];

export const NAV_GROUPS = [
  { key: 'SALES' as const,      label: 'POS & Sales',             icon: 'sales' },
  { key: 'OPERATIONS' as const, label: 'Shifts & Operations',     icon: 'operations' },
  { key: 'CATALOG' as const,    label: 'Catalog & Inventory',     icon: 'catalog' },
  { key: 'FINANCE' as const,    label: 'Finance & Analytics',     icon: 'finance' },
  { key: 'SYSTEM' as const,     label: 'System & Hardware',       icon: 'system' },
];
