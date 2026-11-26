/**
 * Staff & Role-Based Access Control (RBAC) Types
 * Modeled after StoreHub Enterprise Architecture
 */

export type StaffRole = 'owner' | 'manager' | 'cashier';

export interface StaffMember {
  id: number;
  name: string;
  role: StaffRole;
  pin: string; // 4-digit PIN
  is_active: boolean;
  phone?: string;
  created_at: string;
}

export interface StaffTimecard {
  id: string; // uuid
  staff_id: number;
  staff_name: string;
  type: 'CLOCK_IN' | 'CLOCK_OUT' | 'START_BREAK' | 'END_BREAK';
  timestamp: string; // ISO 8601
  date: string; // YYYY-MM-DD
}

export interface RegisterShift {
  id: string; // shift-YYYY-MM-DD-staffId-timestamp
  shift_number: number;
  date: string; // YYYY-MM-DD
  staff_id: number;
  staff_name: string;
  opened_at: string; // ISO 8601
  closed_at?: string; // ISO 8601
  starting_float: number;
  cash_sales: number;
  non_cash_sales: number;
  credit_sales: number;
  pay_outs: number;
  pay_ins?: number;
  expected_cash: number;
  actual_cash?: number;
  discrepancy?: number;
  discrepancy_reason?: string;
  discrepancy_note?: string;
  authorized_by?: string;
  status: 'OPEN' | 'CLOSED';
  denominations?: Record<string, number>;
}

export interface DrawerPayOut {
  id: string;
  shift_id: string;
  staff_id: number;
  staff_name: string;
  amount: number;
  reason: string;
  timestamp: string;
}

export interface DrawerPayIn {
  id: string;
  shift_id: string;
  staff_id: number;
  staff_name: string;
  amount: number;
  reason: string;
  timestamp: string;
}

