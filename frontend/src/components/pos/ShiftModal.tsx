import { useState } from 'react';
import { formatCurrency } from '../../utils/currency';
import { confirmAction } from '../../utils/uiFeedback';
import { AnchoredPopover } from '../common/AnchoredPopover';
import { useAuthStore } from '../../features/security/authStore';
import { openRegisterShift, closeRegisterShift } from '../../db/staffRepository';
import type { RegisterShift } from '../../types/staff';

interface ShiftModalProps {
  isOpen: boolean;
  mode: 'OPEN' | 'CLOSE';
  onClose: () => void;
  onSuccess?: (shift: RegisterShift) => void;
}

const DENOMINATIONS = [
  { label: '₱1,000', value: 1000 },
  { label: '₱500', value: 500 },
  { label: '₱200', value: 200 },
  { label: '₱100', value: 100 },
  { label: '₱50', value: 50 },
  { label: '₱20', value: 20 },
  { label: 'Coins', value: 1 },
];

export function ShiftModal({ isOpen, mode, onClose, onSuccess }: ShiftModalProps) {
  const { currentStaff, activeShift, refreshActiveShift, verifyManagerPin } = useAuthStore();

  // Open Shift State
  const [startingFloat, setStartingFloat] = useState('1000');

  // Close Shift State (Blind Count)
  const [denoms, setDenoms] = useState<Record<string, number>>({
    '1000': 0, '500': 0, '200': 0, '100': 0, '50': 0, '20': 0, '1': 0
  });
  const [totalCountedDirect, setTotalCountedDirect] = useState('');
  const [useDenomMode, setUseDenomMode] = useState(false);

  // Reconciliation & Post-count review
  const [hasSubmittedCount, setHasSubmittedCount] = useState(false);
  const [discrepancyReason, setDiscrepancyReason] = useState('CHANGE_ERROR');
  const [discrepancyNote, setDiscrepancyNote] = useState('');
  const [managerPin, setManagerPin] = useState('');
  const [pinError, setPinError] = useState<string | null>(null);
  const [isPrintingReceipt, setIsPrintingReceipt] = useState(false);
  const [closedShiftResult, setClosedShiftResult] = useState<RegisterShift | null>(null);

  if (!isOpen) return null;

  // Calculate actual counted cash
  const calculatedCount = useDenomMode
    ? DENOMINATIONS.reduce((sum, d) => sum + (denoms[String(d.value)] || 0) * d.value, 0)
    : (parseFloat(totalCountedDirect) || 0);

  // Expected Cash calculation
  const expectedCash = activeShift
    ? activeShift.starting_float + activeShift.cash_sales + (activeShift.pay_ins || 0) - activeShift.pay_outs
    : 0;

  const discrepancy = calculatedCount - expectedCash;
  const hasDiscrepancy = Math.abs(discrepancy) > 0.01;

  // ── Open Shift Handler ──
  const handleOpenShift = () => {
    const floatVal = parseFloat(startingFloat) || 0;
    const shift = openRegisterShift(currentStaff, floatVal);
    refreshActiveShift();
    if (onSuccess) onSuccess(shift);
    onClose();
  };

  // ── Submit Blind Count Handler ──
  const handleSubmitCount = async () => {
    if (calculatedCount <= 0) {
      const ok = await confirmAction({
        title: 'Submit ₱0.00 Cash Count?',
        message: 'You entered ₱0.00 physical cash in the drawer. Are you sure you want to submit a zero count?',
        confirmLabel: 'Submit ₱0.00',
        variant: 'warning',
      });
      if (!ok) return;
    }
    setHasSubmittedCount(true);
  };

  // ── Finalize Close Shift Handler ──
  const handleFinalizeClose = () => {
    if (!activeShift) return;

    // If discrepancy requires manager sign-off
    if (hasDiscrepancy && currentStaff.role === 'cashier') {
      if (!managerPin) {
        setPinError('Manager authorization PIN is required for shift cash discrepancy.');
        return;
      }
      if (!verifyManagerPin(managerPin)) {
        setPinError('Invalid Manager PIN. Please verify.');
        return;
      }
    }

    const closed = closeRegisterShift(
      activeShift.id,
      calculatedCount,
      useDenomMode ? denoms : undefined,
      hasDiscrepancy ? discrepancyReason : undefined,
      discrepancyNote || undefined,
      hasDiscrepancy ? (currentStaff.role !== 'cashier' ? currentStaff.name : 'Authorized via Manager PIN') : undefined
    );

    refreshActiveShift();
    if (closed) {
      setClosedShiftResult(closed);
      setIsPrintingReceipt(true);
      if (onSuccess) onSuccess(closed);
    }
  };

  return (
    <AnchoredPopover
      isOpen={isOpen}
      onClose={() => {
        if (mode === 'CLOSE' && !hasSubmittedCount) onClose();
      }}
      width={400}
      className="p-5 bg-surface-900 flex flex-col max-h-[84dvh] overflow-y-auto select-none"
    >
        
        {/* Header */}
        <div className="flex items-center justify-between pb-3 border-b border-surface-800">
          <div>
            <h3 className="text-base font-bold text-surface-100 flex items-center gap-2">
              <span className={`w-2.5 h-2.5 rounded-full ${mode === 'OPEN' ? 'bg-emerald-400' : 'bg-rose-500'}`} />
              <span>{mode === 'OPEN' ? 'Open Register (Shift In)' : 'Close Register (Shift Out)'}</span>
            </h3>
            <p className="text-xs text-surface-400 mt-0.5">
              Staff: <strong className="text-surface-200">{currentStaff.name}</strong> • Role: <strong className="uppercase text-primary-400">{currentStaff.role}</strong>
            </p>
          </div>
          {mode === 'CLOSE' && !hasSubmittedCount && (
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
          )}
        </div>

        {/* ─────────────────────────────────────────────────────────────
            MODE: OPEN REGISTER (SHIFT IN)
            ───────────────────────────────────────────────────────────── */}
        {mode === 'OPEN' && (
          <div className="py-4 space-y-4">
            <div className="p-3.5 rounded-2xl bg-surface-950/70 border border-surface-800 space-y-2">
              <label className="block text-xs font-bold text-surface-300">
                Starting Cash Float in Drawer (Panimulang Barya)
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400 font-bold text-lg">₱</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={startingFloat}
                  autoFocus
                  onFocus={e => e.target.select()}
                  onClick={e => (e.target as HTMLInputElement).select()}
                  onChange={e => setStartingFloat(e.target.value)}
                  placeholder="0.00"
                  className="w-full pl-8 pr-3 py-2.5 rounded-xl bg-surface-900 border border-surface-700 text-surface-100 font-mono font-black text-2xl focus:outline-none focus:border-primary-500"
                />
              </div>

              {/* Quick Preset Buttons */}
              <div className="grid grid-cols-4 gap-1.5 pt-1">
                {[500, 1000, 1500, 2000].map(amt => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setStartingFloat(String(amt))}
                    className="py-1 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-300 font-bold text-xs cursor-pointer border border-surface-700"
                  >
                    ₱{amt}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-start gap-2 text-[11px] text-surface-400 leading-tight">
              <svg className="w-4 h-4 text-primary-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
              </svg>
              <span>The starting float is the physical cash left in the drawer before any sales are recorded today.</span>
            </div>

            <div className="flex gap-2 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 py-2.5 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 font-bold text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleOpenShift}
                className="flex-1 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition-colors cursor-pointer shadow-sm"
              >
                Open Register & Begin Shift
              </button>
            </div>
          </div>
        )}

        {/* ─────────────────────────────────────────────────────────────
            MODE: CLOSE REGISTER (SHIFT OUT & BLIND COUNT)
            ───────────────────────────────────────────────────────────── */}
        {mode === 'CLOSE' && (
          <div className="py-3 space-y-4">
            
            {/* STEP 1: BLIND CASH COUNT ENTRY */}
            {!hasSubmittedCount ? (
              <div className="space-y-3">
                <div className="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-300 text-xs flex items-center gap-2">
                  <svg className="w-4 h-4 shrink-0 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                  </svg>
                  <span><strong>StoreHub Blind Count Active:</strong> Count all cash in the drawer physically before viewing system expected totals.</span>
                </div>

                {/* Direct Total Input vs Denomination Breakdown Toggle */}
                <div className="flex justify-between items-center">
                  <label className="text-xs font-bold text-surface-300">
                    Physical Drawer Count
                  </label>
                  <button
                    type="button"
                    onClick={() => setUseDenomMode(!useDenomMode)}
                    className="text-[11px] text-primary-400 font-semibold cursor-pointer underline"
                  >
                    {useDenomMode ? 'Switch to Single Amount' : 'Breakdown Bills & Coins'}
                  </button>
                </div>

                {!useDenomMode ? (
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-surface-400 font-bold text-lg">₱</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={totalCountedDirect}
                      autoFocus
                      onFocus={e => e.target.select()}
                      onClick={e => (e.target as HTMLInputElement).select()}
                      onChange={e => setTotalCountedDirect(e.target.value)}
                      placeholder="0.00"
                      className="w-full pl-8 pr-3 py-2.5 rounded-xl bg-surface-950 border border-surface-700 text-surface-100 font-mono font-black text-2xl focus:outline-none focus:border-primary-500"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5 p-2 rounded-2xl bg-surface-950 border border-surface-800">
                    {DENOMINATIONS.map(d => (
                      <div key={d.value} className="flex items-center justify-between text-xs px-2 py-1 bg-surface-900 rounded-lg">
                        <span className="font-bold text-surface-300 w-16">{d.label}</span>
                        <div className="flex items-center gap-2">
                          <input
                            type="number"
                            min="0"
                            placeholder="0"
                            value={denoms[String(d.value)] || ''}
                            onFocus={e => e.target.select()}
                            onChange={e => {
                              const qty = parseInt(e.target.value) || 0;
                              setDenoms(prev => ({ ...prev, [String(d.value)]: Math.max(0, qty) }));
                            }}
                            className="w-16 px-2 py-0.5 rounded text-center bg-surface-950 border border-surface-700 text-surface-100 font-bold font-mono focus:outline-none focus:border-primary-500"
                          />
                          <span className="text-surface-400 w-20 text-right font-mono font-medium">
                            {formatCurrency((denoms[String(d.value)] || 0) * d.value)}
                          </span>
                        </div>
                      </div>
                    ))}
                    <div className="flex justify-between items-center pt-2 px-2 border-t border-surface-800 text-xs font-bold">
                      <span className="text-surface-300">Total Counted:</span>
                      <span className="text-base text-primary-400 font-mono font-black">{formatCurrency(calculatedCount)}</span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleSubmitCount}
                  className="w-full py-2.5 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs transition-colors cursor-pointer shadow-sm"
                >
                  Submit Count & View Discrepancy
                </button>
              </div>
            ) : !isPrintingReceipt ? (
              /* STEP 2: POST-COUNT RECONCILIATION & DISCREPANCY AUDIT */
              <div className="space-y-3 animate-fade-in">
                <div className="p-3.5 rounded-2xl bg-surface-950 border border-surface-800 space-y-2 text-xs">
                  <div className="flex justify-between text-surface-400">
                    <span>Starting Cash Float:</span>
                    <span className="font-mono">{formatCurrency(activeShift?.starting_float || 0)}</span>
                  </div>
                  <div className="flex justify-between text-surface-400">
                    <span>+ Cash Sales Ringed:</span>
                    <span className="font-mono text-emerald-400">+{formatCurrency(activeShift?.cash_sales || 0)}</span>
                  </div>
                  {Number(activeShift?.pay_outs || 0) > 0 && (
                    <div className="flex justify-between text-surface-400">
                      <span>- Drawer Pay-Outs (Petty Cash):</span>
                      <span className="font-mono text-rose-400">-{formatCurrency(activeShift?.pay_outs || 0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between pt-1.5 border-t border-surface-800 font-bold text-surface-200">
                    <span>Expected Cash in Drawer:</span>
                    <span className="font-mono text-sm">{formatCurrency(expectedCash)}</span>
                  </div>
                  <div className="flex justify-between text-surface-200">
                    <span>Actual Physical Count:</span>
                    <span className="font-mono text-sm font-black text-primary-400">{formatCurrency(calculatedCount)}</span>
                  </div>

                  {/* Discrepancy Pill */}
                  <div className={`p-2 rounded-xl flex items-center justify-between font-bold text-xs ${
                    discrepancy === 0
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      : discrepancy > 0
                      ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                      : 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                  }`}>
                    <span>Drawer Status:</span>
                    <span>
                      {discrepancy === 0
                        ? 'BALANCED (₱0.00)'
                        : discrepancy > 0
                        ? `SURPLUS (+${formatCurrency(discrepancy)})`
                        : `SHORTAGE (${formatCurrency(discrepancy)})`}
                    </span>
                  </div>
                </div>

                {/* Discrepancy Reason & Manager Sign-off */}
                {hasDiscrepancy && (
                  <div className="p-3 rounded-2xl bg-rose-500/10 border border-rose-500/30 space-y-2 text-xs">
                    <label className="block font-bold text-rose-300">
                      Audit Reason Code for Discrepancy *
                    </label>
                    <select
                      value={discrepancyReason}
                      onChange={e => setDiscrepancyReason(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-surface-950 border border-surface-700 text-surface-100 text-xs focus:outline-none"
                    >
                      <option value="CHANGE_ERROR">Cashier Change Error</option>
                      <option value="UNRECORDED_EXPENSE">Petty Cash Unrecorded</option>
                      <option value="COUNTING_ERROR">Miscounted Bills / Coins</option>
                      <option value="SCALE_DRIFT">Scale / Weight Drift</option>
                      <option value="OTHER">Other Reason (Explained below)</option>
                    </select>
                    <input
                      type="text"
                      value={discrepancyNote}
                      onChange={e => setDiscrepancyNote(e.target.value)}
                      placeholder="Explanation / notes for manager review..."
                      className="w-full px-2.5 py-1.5 rounded-lg bg-surface-950 border border-surface-700 text-surface-100 text-xs focus:outline-none"
                    />

                    {/* Manager PIN for Cashier role */}
                    {currentStaff.role === 'cashier' && (
                      <div className="pt-1 space-y-1">
                        <label className="block font-bold text-amber-300 text-[11px]">
                          Manager Override PIN to Sign-Off *
                        </label>
                        {pinError && <p className="text-[11px] text-rose-400">{pinError}</p>}
                        <input
                          type="password"
                          maxLength={6}
                          value={managerPin}
                          onChange={e => setManagerPin(e.target.value)}
                          placeholder="Manager PIN"
                          className="w-full px-2.5 py-1.5 text-center font-mono font-bold rounded-lg bg-surface-950 border border-surface-700 text-surface-100 text-xs focus:outline-none focus:border-amber-500"
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setHasSubmittedCount(false)}
                    className="flex-1 py-2.5 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 font-bold text-xs cursor-pointer"
                  >
                    Recount Cash
                  </button>
                  <button
                    type="button"
                    onClick={handleFinalizeClose}
                    className="flex-1 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs transition-colors cursor-pointer shadow-sm"
                  >
                    Confirm & Close Shift
                  </button>
                </div>
              </div>
            ) : (
              /* STEP 3: X-READING PRINT RECEIPT */
              <div className="space-y-3 text-center animate-fade-in">
                <div className="p-4 rounded-2xl bg-surface-950 border border-surface-800 text-xs space-y-2 font-mono">
                  <p className="font-bold text-sm text-surface-100">X-READING SHIFT REPORT</p>
                  <p className="text-[10px] text-surface-400">Shift #{closedShiftResult?.shift_number} • {closedShiftResult?.date}</p>
                  <div className="py-2 border-y border-dashed border-surface-700 space-y-1 text-left text-[11px]">
                    <div className="flex justify-between"><span>Staff:</span><span>{closedShiftResult?.staff_name}</span></div>
                    <div className="flex justify-between"><span>Opened:</span><span>{closedShiftResult?.opened_at?.slice(11, 16)}</span></div>
                    <div className="flex justify-between"><span>Closed:</span><span>{closedShiftResult?.closed_at?.slice(11, 16)}</span></div>
                    <div className="flex justify-between"><span>Starting Float:</span><span>{formatCurrency(closedShiftResult?.starting_float || 0)}</span></div>
                    <div className="flex justify-between"><span>Cash Sales:</span><span className="text-emerald-400">{formatCurrency(closedShiftResult?.cash_sales || 0)}</span></div>
                    <div className="flex justify-between"><span>GCash / Non-Cash:</span><span>{formatCurrency(closedShiftResult?.non_cash_sales || 0)}</span></div>
                    <div className="flex justify-between"><span>Pay-Outs:</span><span className="text-rose-400">-{formatCurrency(closedShiftResult?.pay_outs || 0)}</span></div>
                    <div className="flex justify-between font-bold border-t border-dotted border-surface-700 pt-1">
                      <span>Expected Cash:</span><span>{formatCurrency(closedShiftResult?.expected_cash || 0)}</span>
                    </div>
                    <div className="flex justify-between font-bold">
                      <span>Actual Count:</span><span>{formatCurrency(closedShiftResult?.actual_cash || 0)}</span>
                    </div>
                    <div className="flex justify-between font-extrabold text-amber-300">
                      <span>Variance:</span><span>{formatCurrency(closedShiftResult?.discrepancy || 0)}</span>
                    </div>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="flex-1 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold text-xs transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                  >
                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                    </svg>
                    Print X-Reading Slip
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex-1 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-300 font-bold text-xs cursor-pointer"
                  >
                    Done & Exit
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
    </AnchoredPopover>
  );
}

