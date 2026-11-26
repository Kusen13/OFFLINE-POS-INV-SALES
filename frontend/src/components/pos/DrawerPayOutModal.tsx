/**
 * StoreHub Cash Management Modal
 * Supports both:
 * 1. Cash Out (Petty Cash expense deducted from drawer)
 * 2. Cash In (Float top-up / small bills added to drawer during shift)
 */

import { useState } from 'react';
import { useAuthStore } from '../../features/security/authStore';
import { recordDrawerPayOut, recordDrawerPayIn } from '../../db/staffRepository';
import { saveLocalExpense } from '../../db/expenseRepository';
import { getTodayStr } from '../../utils/date';
import { formatCurrency } from '../../utils/currency';

interface DrawerCashModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSuccess?: () => void;
  initialMode?: 'pay_out' | 'pay_in';
}

const COMMON_PAY_OUT_REASONS = [
  'Ice / Yelo',
  'Packaging / Plastic Bags',
  'Store Supplies',
  'Delivery Fuel / Fare',
  'Drinking Water Refill',
  'Staff Meal / Snack',
  'Other Operational Expense',
];

const COMMON_PAY_IN_REASONS = [
  'Change Float Replenishment',
  'Small Bills & Coins Top-up',
  'Vault Cash Transfer',
  'Owner Cash Injection',
  'Other Cash In',
];

export function DrawerPayOutModal({
  isOpen,
  onClose,
  onSuccess,
  initialMode = 'pay_out',
}: DrawerCashModalProps) {
  const { currentStaff, activeShift } = useAuthStore();
  const [mode, setMode] = useState<'pay_out' | 'pay_in'>(initialMode);
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState(mode === 'pay_out' ? COMMON_PAY_OUT_REASONS[0] : COMMON_PAY_IN_REASONS[0]);
  const [customNote, setCustomNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleModeSwitch = (newMode: 'pay_out' | 'pay_in') => {
    setMode(newMode);
    setReason(newMode === 'pay_out' ? COMMON_PAY_OUT_REASONS[0] : COMMON_PAY_IN_REASONS[0]);
    setErrorMsg(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanAmount = parseFloat(amount) || 0;
    if (cleanAmount <= 0) {
      setErrorMsg('Please enter a valid cash amount greater than ₱0.');
      return;
    }
    if (!activeShift) {
      setErrorMsg('No active register shift found. Please open a shift first.');
      return;
    }

    setSubmitting(true);
    try {
      const fullReason = customNote ? `${reason} (${customNote})` : reason;

      if (mode === 'pay_out') {
        // 1. Record Pay-Out in Shift drawer
        recordDrawerPayOut(activeShift.id, currentStaff, cleanAmount, fullReason);

        // 2. Mirror into central expenses repository
        try {
          await saveLocalExpense({
            id: Date.now(),
            expense_date: getTodayStr(),
            category: 'Operations',
            description: `[Petty Cash] Cash Out: ${fullReason} (Cashier: ${currentStaff.name})`,
            amount: cleanAmount,
          } as any);
        } catch (err) {
          console.warn('Could not mirror to expense repository:', err);
        }
      } else {
        // Record Pay-In in Shift drawer
        recordDrawerPayIn(activeShift.id, currentStaff, cleanAmount, fullReason);
      }

      if (onSuccess) onSuccess();
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to record transaction.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs animate-fade-in select-none">
      <div className="bg-surface-900 border border-surface-750 rounded-3xl p-5 max-w-sm w-full shadow-2xl space-y-4">
        
        {/* Header with Mode Switcher */}
        <div className="flex items-center justify-between pb-2 border-b border-surface-800">
          <div>
            <h3 className="text-sm font-bold text-surface-100 flex items-center gap-1.5">
              <svg className={`w-4 h-4 ${mode === 'pay_out' ? 'text-rose-400' : 'text-emerald-400'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                {mode === 'pay_out' ? (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                ) : (
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
                )}
              </svg>
              <span>{mode === 'pay_out' ? 'Cash Out (Petty Cash)' : 'Cash In (Float Top-up)'}</span>
            </h3>
            <p className="text-[11px] text-surface-400 mt-0.5">
              {mode === 'pay_out'
                ? 'Deduct petty cash expense from drawer'
                : 'Add change/coins to drawer during shift'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-surface-400 hover:text-surface-200 hover:bg-surface-800 transition-colors cursor-pointer"
            aria-label="Close"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Tab Toggle: Cash Out vs Cash In */}
        <div className="grid grid-cols-2 p-1 bg-surface-950 rounded-xl border border-surface-800 text-xs font-bold">
          <button
            type="button"
            onClick={() => handleModeSwitch('pay_out')}
            className={`py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              mode === 'pay_out'
                ? 'bg-rose-600 text-white shadow-xs'
                : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 10l7-7m0 0l7 7m-7-7v18" />
            </svg>
            <span>Cash Out</span>
          </button>
          <button
            type="button"
            onClick={() => handleModeSwitch('pay_in')}
            className={`py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
              mode === 'pay_in'
                ? 'bg-emerald-600 text-white shadow-xs'
                : 'text-surface-400 hover:text-surface-200'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
            </svg>
            <span>Cash In</span>
          </button>
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
            <svg className="w-4 h-4 shrink-0 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Current Drawer Status */}
        {activeShift && (
          <div className="p-2.5 rounded-xl bg-surface-950 border border-surface-800 text-xs flex justify-between items-center">
            <span className="text-surface-400">Current Expected in Drawer:</span>
            <span className="font-bold text-surface-100 font-mono">
              {formatCurrency(activeShift.expected_cash)}
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          {/* Amount input */}
          <div>
            <label className="text-[11px] font-bold text-surface-300 uppercase tracking-wider block mb-1">
              Amount (₱):
            </label>
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400 font-bold text-base">₱</span>
              <input
                type="number"
                step="any"
                min="1"
                required
                autoFocus
                value={amount}
                onChange={e => setAmount(e.target.value)}
                placeholder="0.00"
                className={`w-full py-2.5 pl-8 pr-3 rounded-xl bg-surface-950 border text-xl font-black font-mono focus:outline-none tabular-nums ${
                  mode === 'pay_out'
                    ? 'border-surface-700 text-rose-400 focus:border-rose-500'
                    : 'border-surface-700 text-emerald-400 focus:border-emerald-500'
                }`}
              />
            </div>
          </div>

          {/* Quick preset buttons */}
          <div className="flex gap-1.5 pt-0.5">
            {[50, 100, 200, 500, 1000].map(val => (
              <button
                key={val}
                type="button"
                onClick={() => setAmount(String((parseFloat(amount) || 0) + val))}
                className="flex-1 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 text-surface-300 text-[10px] font-bold border border-surface-750 transition-colors cursor-pointer"
              >
                +{val}
              </button>
            ))}
            <button
              type="button"
              onClick={() => setAmount('')}
              className="px-2 py-1 rounded-lg bg-surface-800 hover:bg-surface-750 text-surface-400 text-[10px] font-bold border border-surface-750 transition-colors cursor-pointer"
            >
              C
            </button>
          </div>

          {/* Category / Reason selection */}
          <div>
            <label className="text-[11px] font-bold text-surface-300 uppercase tracking-wider block mb-1">
              Reason:
            </label>
            <select
              value={reason}
              onChange={e => setReason(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-surface-750 text-surface-200 text-xs font-semibold focus:outline-none"
            >
              {(mode === 'pay_out' ? COMMON_PAY_OUT_REASONS : COMMON_PAY_IN_REASONS).map(r => (
                <option key={r} value={r}>{r}</option>
              ))}
            </select>
          </div>

          {/* Custom Note */}
          <div>
            <label className="text-[11px] font-bold text-surface-300 uppercase tracking-wider block mb-1">
              Note (Optional):
            </label>
            <input
              type="text"
              value={customNote}
              onChange={e => setCustomNote(e.target.value)}
              placeholder="e.g. Receipt #, driver name, specific items"
              className="w-full px-3 py-2 rounded-xl bg-surface-950 border border-surface-750 text-surface-200 text-xs focus:outline-none placeholder-surface-600"
            />
          </div>

          {/* Action buttons */}
          <div className="flex gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 rounded-xl bg-surface-800 hover:bg-surface-750 text-surface-300 text-xs font-bold transition-colors cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !amount || parseFloat(amount) <= 0}
              className={`flex-1 py-2.5 rounded-xl text-white text-xs font-bold transition-all shadow-md cursor-pointer disabled:opacity-40 ${
                mode === 'pay_out'
                  ? 'bg-rose-600 hover:bg-rose-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {submitting
                ? 'Saving...'
                : mode === 'pay_out'
                ? 'Confirm Cash Out'
                : 'Confirm Cash In'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
