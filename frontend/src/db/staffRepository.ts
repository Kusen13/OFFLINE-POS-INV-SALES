/**
 * Staff & Shift Repository
 * Offline-first repository for Employee PIN authentication,
 * Timecard Clock In/Out, Register Shifts (Shift In / Shift Out),
 * and In-POS Drawer Pay-Outs.
 */

import type { StaffMember, StaffTimecard, RegisterShift, DrawerPayOut, DrawerPayIn } from '../types/staff';
import { getTodayStr, nowISO } from '../utils/date';

const STORAGE_KEYS = {
  STAFF_MEMBERS: 'pos_staff_members',
  TIMECARDS: 'pos_staff_timecards',
  ACTIVE_SHIFT: 'pos_active_register_shift',
  SHIFTS_HISTORY: 'pos_register_shifts_history',
  PAY_OUTS: 'pos_drawer_pay_outs',
  PAY_INS: 'pos_drawer_pay_ins',
};

// Default seed staff matching typical retail shop structure
const DEFAULT_STAFF: StaffMember[] = [
  {
    id: 1,
    name: 'Angelo Delacruz (Owner)',
    role: 'owner',
    pin: '1234',
    is_active: true,
    phone: '0917-000-0001',
    created_at: '2026-10-19T00:00:00.000Z',
  },
  {
    id: 2,
    name: 'Maria Santos (Store Manager)',
    role: 'manager',
    pin: '8888',
    is_active: true,
    phone: '0917-000-0002',
    created_at: '2026-10-19T00:00:00.000Z',
  },
  {
    id: 3,
    name: 'Cashier Ana',
    role: 'cashier',
    pin: '1111',
    is_active: true,
    phone: '0917-000-0003',
    created_at: '2026-10-19T00:00:00.000Z',
  },
  {
    id: 4,
    name: 'Cashier Ben',
    role: 'cashier',
    pin: '2222',
    is_active: true,
    phone: '0917-000-0004',
    created_at: '2026-10-19T00:00:00.000Z',
  },
];

// ─────────────────────────────────────────────────────────────
// 1. Staff Members Management
// ─────────────────────────────────────────────────────────────

export function getAllStaff(): StaffMember[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.STAFF_MEMBERS);
    if (!raw) {
      localStorage.setItem(STORAGE_KEYS.STAFF_MEMBERS, JSON.stringify(DEFAULT_STAFF));
      return DEFAULT_STAFF;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_STAFF;
  } catch {
    return DEFAULT_STAFF;
  }
}

export function saveStaffMember(staff: Omit<StaffMember, 'id' | 'created_at'> & { id?: number }): StaffMember {
  const all = getAllStaff();
  let updated: StaffMember;

  if (staff.id) {
    updated = {
      ...staff,
      id: staff.id,
      created_at: all.find(s => s.id === staff.id)?.created_at || nowISO(),
    } as StaffMember;
    const index = all.findIndex(s => s.id === staff.id);
    if (index >= 0) all[index] = updated;
    else all.push(updated);
  } else {
    const maxId = all.reduce((max, s) => Math.max(max, s.id), 0);
    updated = {
      ...staff,
      id: maxId + 1,
      created_at: nowISO(),
    };
    all.push(updated);
  }

  localStorage.setItem(STORAGE_KEYS.STAFF_MEMBERS, JSON.stringify(all));
  window.dispatchEvent(new CustomEvent('pos_staff_updated', { detail: updated }));
  return updated;
}

export function authenticateStaffPin(pin: string): StaffMember | null {
  const all = getAllStaff();
  const cleanPin = pin.trim();
  const matched = all.find(s => s.is_active && s.pin === cleanPin);
  return matched || null;
}

// ─────────────────────────────────────────────────────────────
// 2. Time Clock (Attendance & Timecard)
// ─────────────────────────────────────────────────────────────

export function getTimecards(dateFilter?: string): StaffTimecard[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.TIMECARDS);
    const all: StaffTimecard[] = raw ? JSON.parse(raw) : [];
    if (dateFilter) {
      return all.filter(t => t.date === dateFilter);
    }
    return all.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
  } catch {
    return [];
  }
}

export function logTimecard(
  staff: StaffMember,
  type: 'CLOCK_IN' | 'CLOCK_OUT' | 'START_BREAK' | 'END_BREAK'
): StaffTimecard {
  const timecards = getTimecards();
  const today = getTodayStr();
  const record: StaffTimecard = {
    id: `tc-${Date.now()}-${staff.id}`,
    staff_id: staff.id,
    staff_name: staff.name,
    type,
    timestamp: nowISO(),
    date: today,
  };

  timecards.unshift(record);
  localStorage.setItem(STORAGE_KEYS.TIMECARDS, JSON.stringify(timecards.slice(0, 500))); // keep 500 records
  window.dispatchEvent(new CustomEvent('pos_timecard_logged', { detail: record }));
  return record;
}

// ─────────────────────────────────────────────────────────────
// 3. Register Shifts (Shift In / Shift Out)
// ─────────────────────────────────────────────────────────────

export function getActiveShift(): RegisterShift | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.ACTIVE_SHIFT);
    if (!raw) return null;
    const shift: RegisterShift = JSON.parse(raw);
    return shift.status === 'OPEN' ? shift : null;
  } catch {
    return null;
  }
}

export function getShiftsHistory(dateFilter?: string): RegisterShift[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SHIFTS_HISTORY);
    const all: RegisterShift[] = raw ? JSON.parse(raw) : [];
    if (dateFilter) {
      return all.filter(s => s.date === dateFilter);
    }
    return all.sort((a, b) => new Date(b.opened_at).getTime() - new Date(a.opened_at).getTime());
  } catch {
    return [];
  }
}

export function openRegisterShift(staff: StaffMember, startingFloat: number): RegisterShift {
  const today = getTodayStr();
  const history = getShiftsHistory(today);
  const shiftNumber = history.length + 1;

  const newShift: RegisterShift = {
    id: `shift-${today}-${staff.id}-${Date.now()}`,
    shift_number: shiftNumber,
    date: today,
    staff_id: staff.id,
    staff_name: staff.name,
    opened_at: nowISO(),
    starting_float: Math.max(0, startingFloat),
    cash_sales: 0,
    non_cash_sales: 0,
    credit_sales: 0,
    pay_outs: 0,
    expected_cash: Math.max(0, startingFloat),
    status: 'OPEN',
  };

  localStorage.setItem(STORAGE_KEYS.ACTIVE_SHIFT, JSON.stringify(newShift));
  window.dispatchEvent(new CustomEvent('pos_shift_updated', { detail: newShift }));
  return newShift;
}

export function updateActiveShiftSales(cashAmount: number, nonCashAmount: number, creditAmount = 0) {
  const active = getActiveShift();
  if (!active) return;

  active.cash_sales += cashAmount;
  active.non_cash_sales += nonCashAmount;
  active.credit_sales += creditAmount;
  active.expected_cash = active.starting_float + active.cash_sales + (active.pay_ins || 0) - active.pay_outs;

  localStorage.setItem(STORAGE_KEYS.ACTIVE_SHIFT, JSON.stringify(active));
  window.dispatchEvent(new CustomEvent('pos_shift_updated', { detail: active }));
}

export function recordDrawerPayIn(shiftId: string, staff: StaffMember, amount: number, reason: string): DrawerPayIn {
  const cleanAmount = Math.max(0, amount);
  const payIn: DrawerPayIn = {
    id: `payin-${Date.now()}`,
    shift_id: shiftId,
    staff_id: staff.id,
    staff_name: staff.name,
    amount: cleanAmount,
    reason: reason.trim(),
    timestamp: nowISO(),
  };

  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PAY_INS);
    const list: DrawerPayIn[] = raw ? JSON.parse(raw) : [];
    list.unshift(payIn);
    localStorage.setItem(STORAGE_KEYS.PAY_INS, JSON.stringify(list.slice(0, 300)));
  } catch {}

  const active = getActiveShift();
  if (active && active.id === shiftId) {
    active.pay_ins = (active.pay_ins || 0) + cleanAmount;
    active.expected_cash = active.starting_float + active.cash_sales + active.pay_ins - active.pay_outs;
    localStorage.setItem(STORAGE_KEYS.ACTIVE_SHIFT, JSON.stringify(active));
    window.dispatchEvent(new CustomEvent('pos_shift_updated', { detail: active }));
  }

  window.dispatchEvent(new CustomEvent('pos_payin_recorded', { detail: payIn }));
  return payIn;
}

export function recordDrawerPayOut(shiftId: string, staff: StaffMember, amount: number, reason: string): DrawerPayOut {
  const cleanAmount = Math.max(0, amount);
  const payOut: DrawerPayOut = {
    id: `payout-${Date.now()}`,
    shift_id: shiftId,
    staff_id: staff.id,
    staff_name: staff.name,
    amount: cleanAmount,
    reason: reason.trim(),
    timestamp: nowISO(),
  };

  // 1. Update pay-outs list
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.PAY_OUTS);
    const list: DrawerPayOut[] = raw ? JSON.parse(raw) : [];
    list.unshift(payOut);
    localStorage.setItem(STORAGE_KEYS.PAY_OUTS, JSON.stringify(list.slice(0, 300)));
  } catch {}

  // 2. Deduct from active shift expected cash
  const active = getActiveShift();
  if (active && active.id === shiftId) {
    active.pay_outs += cleanAmount;
    active.expected_cash = active.starting_float + active.cash_sales + (active.pay_ins || 0) - active.pay_outs;
    localStorage.setItem(STORAGE_KEYS.ACTIVE_SHIFT, JSON.stringify(active));
    window.dispatchEvent(new CustomEvent('pos_shift_updated', { detail: active }));
  }

  window.dispatchEvent(new CustomEvent('pos_payout_recorded', { detail: payOut }));
  return payOut;
}

export function closeRegisterShift(
  shiftId: string,
  actualCash: number,
  denominations?: Record<string, number>,
  discrepancyReason?: string,
  discrepancyNote?: string,
  authorizedBy?: string
): RegisterShift | null {
  const active = getActiveShift();
  if (!active || active.id !== shiftId) return null;

  const expectedCash = active.starting_float + active.cash_sales + (active.pay_ins || 0) - active.pay_outs;
  const discrepancy = actualCash - expectedCash;

  const closedShift: RegisterShift = {
    ...active,
    closed_at: nowISO(),
    expected_cash: expectedCash,
    actual_cash: actualCash,
    discrepancy,
    discrepancy_reason: discrepancyReason,
    discrepancy_note: discrepancyNote,
    authorized_by: authorizedBy,
    denominations,
    status: 'CLOSED',
  };

  // 1. Clear active shift
  localStorage.removeItem(STORAGE_KEYS.ACTIVE_SHIFT);

  // 2. Append to shift history
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.SHIFTS_HISTORY);
    const history: RegisterShift[] = raw ? JSON.parse(raw) : [];
    history.unshift(closedShift);
    localStorage.setItem(STORAGE_KEYS.SHIFTS_HISTORY, JSON.stringify(history.slice(0, 200)));
  } catch {}

  window.dispatchEvent(new CustomEvent('pos_shift_closed', { detail: closedShift }));
  return closedShift;
}

