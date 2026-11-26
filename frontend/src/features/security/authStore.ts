/**
 * Security & Role-Based Access Control (RBAC) Store
 * Modeled after StoreHub Enterprise Architecture
 * Supports 3-Tier Roles: Owner, Manager, Cashier
 * Individual 4-Digit PIN Authentication & Active Shift State
 */

import { create } from 'zustand';
import type { StaffMember, StaffRole, RegisterShift } from '../../types/staff';
import {
  getAllStaff,
  authenticateStaffPin,
  getActiveShift,
} from '../../db/staffRepository';

export function getStoredManagerPin(): string {
  try {
    const s = JSON.parse(localStorage.getItem('pos_app_settings') || '{}');
    if (s.manager_pin) return s.manager_pin;
  } catch {}
  const staff = getAllStaff();
  const manager = staff.find(s => s.role === 'manager' && s.is_active);
  if (manager) return manager.pin;
  const owner = staff.find(s => s.role === 'owner' && s.is_active);
  return owner?.pin || '1234';
}

interface AuthState {
  currentStaff: StaffMember;
  role: StaffRole;
  isOwner: boolean;
  isManager: boolean;
  isCashier: boolean;
  isTerminalLocked: boolean;
  activeShift: RegisterShift | null;
  blindCountEnabled: boolean;
  hideCostFromCashier: boolean;
  activeCashierName: string;

  // Actions
  unlockWithPin: (pin: string) => StaffMember | null;
  lockTerminal: () => void;
  switchStaff: (staff: StaffMember) => void;
  verifyManagerPin: (pin: string) => boolean;
  refreshActiveShift: () => void;

  // Compatibility helpers
  setBlindCount: (enabled: boolean) => void;
  setHideCost: (enabled: boolean) => void;
  verifyPin: (pin: string) => boolean;
  lockToCashier: () => void;
  unlockToOwner: (pin: string) => boolean;
  setActiveCashier: (name: string) => void;
}

export const useAuthStore = create<AuthState>((set, get) => {
  const staffList = getAllStaff();
  const storedStaffId = Number(localStorage.getItem('pos_current_staff_id'));
  const foundStaff = staffList.find(s => s.id === storedStaffId) || staffList[0] || {
    id: 1,
    name: 'Angelo Delacruz (Owner)',
    role: 'owner' as StaffRole,
    pin: '1234',
    is_active: true,
    created_at: '2026-10-19T00:00:00.000Z',
  };

  const initialRole: StaffRole = (localStorage.getItem('pos_current_role') as StaffRole) || foundStaff.role;
  const initialShift = getActiveShift();
  const initialBlindCount = localStorage.getItem('pos_blind_count_enabled') !== 'false';
  const initialHideCost = localStorage.getItem('pos_hide_cost_from_cashier') !== 'false';
  const isLocked = localStorage.getItem('pos_terminal_locked') === 'true';

  return {
    currentStaff: foundStaff,
    role: initialRole,
    isOwner: initialRole === 'owner',
    isManager: initialRole === 'manager' || initialRole === 'owner',
    isCashier: initialRole === 'cashier',
    isTerminalLocked: isLocked,
    activeShift: initialShift,
    blindCountEnabled: initialBlindCount,
    hideCostFromCashier: initialHideCost,
    activeCashierName: foundStaff.name,

    unlockWithPin: (pin: string) => {
      const matched = authenticateStaffPin(pin);
      if (!matched) return null;

      localStorage.setItem('pos_current_staff_id', String(matched.id));
      localStorage.setItem('pos_current_role', matched.role);
      localStorage.setItem('pos_terminal_locked', 'false');

      set({
        currentStaff: matched,
        role: matched.role,
        isOwner: matched.role === 'owner',
        isManager: matched.role === 'manager' || matched.role === 'owner',
        isCashier: matched.role === 'cashier',
        isTerminalLocked: false,
        activeCashierName: matched.name,
      });

      return matched;
    },

    lockTerminal: () => {
      localStorage.setItem('pos_terminal_locked', 'true');
      set({ isTerminalLocked: true });
    },

    switchStaff: (staff: StaffMember) => {
      localStorage.setItem('pos_current_staff_id', String(staff.id));
      localStorage.setItem('pos_current_role', staff.role);
      localStorage.setItem('pos_terminal_locked', 'false');

      set({
        currentStaff: staff,
        role: staff.role,
        isOwner: staff.role === 'owner',
        isManager: staff.role === 'manager' || staff.role === 'owner',
        isCashier: staff.role === 'cashier',
        isTerminalLocked: false,
        activeCashierName: staff.name,
      });
    },

    verifyManagerPin: (pin: string) => {
      const clean = pin.trim();
      const staffList = getAllStaff();
      const isAllowed = staffList.some(
        s => (s.role === 'manager' || s.role === 'owner') && s.is_active && s.pin === clean
      );
      if (isAllowed) return true;
      return clean === getStoredManagerPin();
    },

    refreshActiveShift: () => {
      set({ activeShift: getActiveShift() });
    },

    // Compatibility helpers
    setBlindCount: (enabled: boolean) => {
      localStorage.setItem('pos_blind_count_enabled', String(enabled));
      set({ blindCountEnabled: enabled });
    },

    setHideCost: (enabled: boolean) => {
      localStorage.setItem('pos_hide_cost_from_cashier', String(enabled));
      set({ hideCostFromCashier: enabled });
    },

    verifyPin: (pin: string) => {
      return get().verifyManagerPin(pin);
    },

    lockToCashier: () => {
      localStorage.setItem('pos_current_role', 'cashier');
      const staffList = getAllStaff();
      const cashier = staffList.find(s => s.role === 'cashier' && s.is_active) || {
        id: 3,
        name: 'Cashier Ana',
        role: 'cashier' as StaffRole,
        pin: '1111',
        is_active: true,
        created_at: '2026-10-19T00:00:00.000Z',
      };
      set({
        role: 'cashier',
        isOwner: false,
        isManager: false,
        isCashier: true,
        currentStaff: cashier,
        activeCashierName: cashier.name,
      });
    },

    unlockToOwner: (pin: string) => {
      if (get().verifyManagerPin(pin)) {
        localStorage.setItem('pos_current_role', 'owner');
        const staffList = getAllStaff();
        const owner = staffList.find(s => s.role === 'owner' && s.is_active) || staffList[0];
        set({
          role: 'owner',
          isOwner: true,
          isManager: true,
          isCashier: false,
          currentStaff: owner,
          activeCashierName: owner.name,
        });
        return true;
      }
      return false;
    },

    setActiveCashier: (name: string) => {
      localStorage.setItem('pos_active_cashier_name', name);
      set({ activeCashierName: name });
    },
  };
});
