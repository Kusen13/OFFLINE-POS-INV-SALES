/**
 * Staff & Shifts Audit Component
 * Modeled after StoreHub BackOffice Register & Shift Management
 * Provides Cashier Shift Reviews, Discrepancy Audits, X-Reading Thermal Reprints, and Staff Timecards.
 */

import { useState, useEffect, useMemo } from 'react';
import type { RegisterShift, StaffMember, StaffTimecard } from '../../types/staff';
import {
  getShiftsHistory,
  getActiveShift,
  getTimecards,
  getAllStaff,
} from '../../db/staffRepository';
import { formatCurrency } from '../../utils/currency';

interface Props {
  selectedDate: string;
}

export function StaffShiftAuditTab({ selectedDate }: Props) {
  const [subTab, setSubTab] = useState<'shifts' | 'timecards'>('shifts');
  const [shifts, setShifts] = useState<RegisterShift[]>([]);
  const [activeShift, setActiveShift] = useState<RegisterShift | null>(null);
  const [timecards, setTimecards] = useState<StaffTimecard[]>([]);
  const [staffList, setStaffList] = useState<StaffMember[]>([]);
  const [selectedShiftForPrint, setSelectedShiftForPrint] = useState<RegisterShift | null>(null);

  const loadData = () => {
    const history = getShiftsHistory(selectedDate);
    setShifts(history);
    const active = getActiveShift();
    if (active && active.date === selectedDate) {
      setActiveShift(active);
    } else {
      setActiveShift(null);
    }
    setTimecards(getTimecards(selectedDate));
    setStaffList(getAllStaff());
  };

  useEffect(() => {
    loadData();

    const handleShiftUpdate = () => loadData();
    const handleTimecard = () => loadData();

    window.addEventListener('pos_shift_updated', handleShiftUpdate);
    window.addEventListener('pos_shift_closed', handleShiftUpdate);
    window.addEventListener('pos_timecard_logged', handleTimecard);
    window.addEventListener('pos_staff_updated', handleShiftUpdate);

    return () => {
      window.removeEventListener('pos_shift_updated', handleShiftUpdate);
      window.removeEventListener('pos_shift_closed', handleShiftUpdate);
      window.removeEventListener('pos_timecard_logged', handleTimecard);
      window.removeEventListener('pos_staff_updated', handleShiftUpdate);
    };
  }, [selectedDate]);

  // Aggregate Metrics for Selected Date
  const metrics = useMemo(() => {
    const all = [...(activeShift ? [activeShift] : []), ...shifts];
    const totalCashSales = all.reduce((sum, s) => sum + (s.cash_sales || 0), 0);
    const totalNonCashSales = all.reduce((sum, s) => sum + (s.non_cash_sales || 0), 0);
    const totalCreditSales = all.reduce((sum, s) => sum + (s.credit_sales || 0), 0);
    const totalPayOuts = all.reduce((sum, s) => sum + (s.pay_outs || 0), 0);
    const totalDiscrepancy = shifts.reduce((sum, s) => sum + (s.discrepancy || 0), 0);
    return {
      shiftsCount: all.length,
      closedCount: shifts.length,
      totalCashSales,
      totalNonCashSales,
      totalCreditSales,
      totalPayOuts,
      totalDiscrepancy,
    };
  }, [shifts, activeShift]);

  // Map latest duty status per staff
  const staffStatusMap = useMemo(() => {
    const map = new Map<number, { status: 'ON_DUTY' | 'ON_BREAK' | 'OFF_DUTY'; lastTime: string }>();
    // Sort oldest to newest to find latest event
    const sorted = [...timecards].sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
    for (const tc of sorted) {
      let status: 'ON_DUTY' | 'ON_BREAK' | 'OFF_DUTY' = 'OFF_DUTY';
      if (tc.type === 'CLOCK_IN' || tc.type === 'END_BREAK') {
        status = 'ON_DUTY';
      } else if (tc.type === 'START_BREAK') {
        status = 'ON_BREAK';
      } else if (tc.type === 'CLOCK_OUT') {
        status = 'OFF_DUTY';
      }
      map.set(tc.staff_id, {
        status,
        lastTime: tc.timestamp,
      });
    }
    return map;
  }, [timecards]);

  return (
    <div className="space-y-3 animate-fade-in">
      {/* ── Summary KPI Cards ────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        <div className="p-2.5 rounded-xl bg-surface-900 border border-surface-800 shadow-xs">
          <p className="text-[10px] font-bold text-surface-400 uppercase tracking-wider">Shifts Completed</p>
          <p className="text-base sm:text-lg font-black text-surface-100 mt-0.5">
            {metrics.closedCount} <span className="text-xs font-semibold text-surface-400">/ {metrics.shiftsCount} Total</span>
          </p>
        </div>
        <div className="p-2.5 rounded-xl bg-surface-900 border border-surface-800 shadow-xs">
          <p className="text-[10px] font-bold text-surface-400 uppercase tracking-wider">Drawer Cash Sales</p>
          <p className="text-base sm:text-lg font-black text-emerald-400 mt-0.5">
            {formatCurrency(metrics.totalCashSales)}
          </p>
        </div>
        <div className="p-2.5 rounded-xl bg-surface-900 border border-surface-800 shadow-xs">
          <p className="text-[10px] font-bold text-surface-400 uppercase tracking-wider">Petty Cash Pay Outs</p>
          <p className="text-base sm:text-lg font-black text-rose-400 mt-0.5">
            {formatCurrency(metrics.totalPayOuts)}
          </p>
        </div>
        <div className="p-2.5 rounded-xl bg-surface-900 border border-surface-800 shadow-xs">
          <p className="text-[10px] font-bold text-surface-400 uppercase tracking-wider">Cashier Discrepancy</p>
          <p className={`text-base sm:text-lg font-black mt-0.5 ${
            metrics.totalDiscrepancy === 0
              ? 'text-emerald-400'
              : metrics.totalDiscrepancy > 0
              ? 'text-sky-400'
              : 'text-rose-400'
          }`}>
            {metrics.totalDiscrepancy === 0
              ? '₱0.00 (Balanced)'
              : metrics.totalDiscrepancy > 0
              ? `▲ +${formatCurrency(metrics.totalDiscrepancy)}`
              : `▼ -${formatCurrency(Math.abs(metrics.totalDiscrepancy))}`}
          </p>
        </div>
      </div>

      {/* ── Sub Navigation Tabs ──────────────────────────────────── */}
      <div className="flex items-center justify-between border-b border-surface-800 pb-2">
        <div className="flex gap-1.5">
          <button
            type="button"
            onClick={() => setSubTab('shifts')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              subTab === 'shifts'
                ? 'bg-primary-600 text-white shadow-xs'
                : 'bg-surface-850 hover:bg-surface-800 text-surface-300'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" />
            </svg>
            <span>Register Shifts History ({shifts.length + (activeShift ? 1 : 0)})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('timecards')}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
              subTab === 'timecards'
                ? 'bg-primary-600 text-white shadow-xs'
                : 'bg-surface-850 hover:bg-surface-800 text-surface-300'
            }`}
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>Staff Attendance & Timecards ({timecards.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={loadData}
          className="text-xs text-surface-400 hover:text-surface-200 transition-colors cursor-pointer flex items-center gap-1.5"
          title="Refresh shift audit logs"
        >
          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          <span>Refresh</span>
        </button>
      </div>

      {/* ── Tab Content 1: Register Shifts ───────────────────────── */}
      {subTab === 'shifts' && (
        <div className="space-y-3">
          {/* Active Live Shift (if open) */}
          {activeShift && (
            <div className="p-3.5 rounded-2xl bg-emerald-950/20 border border-emerald-500/40 space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
                  <span className="text-xs font-black text-emerald-300 uppercase tracking-wider">
                    Live Active Shift #{activeShift.shift_number}
                  </span>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                    IN PROGRESS
                  </span>
                </div>
                <span className="text-[11px] text-surface-400 font-mono">
                  Opened: {new Date(activeShift.opened_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                </span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-1">
                <div>
                  <span className="text-surface-400 text-[10px] block">Cashier</span>
                  <span className="font-bold text-surface-100">{activeShift.staff_name}</span>
                </div>
                <div>
                  <span className="text-surface-400 text-[10px] block">Starting Float</span>
                  <span className="font-bold text-surface-100">{formatCurrency(activeShift.starting_float)}</span>
                </div>
                <div>
                  <span className="text-surface-400 text-[10px] block">Drawer Cash Sales</span>
                  <span className="font-bold text-emerald-400">{formatCurrency(activeShift.cash_sales)}</span>
                </div>
                <div>
                  <span className="text-surface-400 text-[10px] block">Expected in Drawer</span>
                  <span className="font-bold text-surface-100">{formatCurrency(activeShift.expected_cash)}</span>
                </div>
              </div>
            </div>
          )}

          {/* Shifts History Table */}
          {shifts.length === 0 && !activeShift ? (
            <div className="p-8 text-center bg-surface-900/40 rounded-2xl border border-surface-800">
              <div className="w-12 h-12 rounded-2xl bg-surface-800/80 border border-surface-700/60 flex items-center justify-center text-surface-400 mx-auto mb-2">
                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                </svg>
              </div>
              <p className="text-xs text-surface-400 font-semibold">
                No register shifts recorded for {selectedDate}.
              </p>
              <p className="text-[11px] text-surface-500 mt-0.5">
                Shifts will appear automatically as cashiers open and balance registers in the POS.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-surface-800 bg-surface-900/60 overflow-hidden shadow-xs">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-850 border-b border-surface-800 text-[11px] font-bold text-surface-400 uppercase tracking-wider">
                    <tr>
                      <th className="py-2.5 px-3">Shift</th>
                      <th className="py-2.5 px-3">Cashier</th>
                      <th className="py-2.5 px-3">Hours</th>
                      <th className="py-2.5 px-3 text-right">Float</th>
                      <th className="py-2.5 px-3 text-right">Cash Sales</th>
                      <th className="py-2.5 px-3 text-right">Actual Count</th>
                      <th className="py-2.5 px-3 text-center">Variance</th>
                      <th className="py-2.5 px-3">Manager Audit</th>
                      <th className="py-2.5 px-3 text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-800/80">
                    {shifts.map((s) => {
                      const diff = s.discrepancy || 0;
                      const openTime = new Date(s.opened_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                      const closeTime = s.closed_at
                        ? new Date(s.closed_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                        : '—';

                      return (
                        <tr key={s.id} className="hover:bg-surface-800/40 transition-colors">
                          <td className="py-2.5 px-3 font-mono font-bold text-surface-200">
                            #{s.shift_number}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-surface-100">
                            {s.staff_name}
                          </td>
                          <td className="py-2.5 px-3 text-surface-400 font-mono text-[11px]">
                            {openTime} → {closeTime}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-surface-300">
                            {formatCurrency(s.starting_float)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-emerald-400">
                            {formatCurrency(s.cash_sales)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold text-surface-100">
                            {formatCurrency(s.actual_cash ?? s.expected_cash)}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <span className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-bold font-mono ${
                              diff === 0
                                ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30'
                                : diff > 0
                                ? 'bg-sky-500/15 text-sky-400 border border-sky-500/30'
                                : 'bg-rose-500/15 text-rose-400 border border-rose-500/30'
                            }`}>
                              {diff === 0
                                ? 'Balanced'
                                : diff > 0
                                ? `▲ +${formatCurrency(diff)}`
                                : `▼ -${formatCurrency(Math.abs(diff))}`}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-[11px] text-surface-300">
                            {s.discrepancy_reason ? (
                              <div>
                                <span className="font-semibold text-amber-300">{s.discrepancy_reason.replace('_', ' ')}</span>
                                {s.authorized_by && (
                                  <span className="block text-[10px] text-surface-400">By: {s.authorized_by}</span>
                                )}
                              </div>
                            ) : (
                              <span className="text-surface-500">Verified</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => setSelectedShiftForPrint(s)}
                              className="px-2.5 py-1 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-200 text-[11px] font-bold border border-surface-700 transition-colors cursor-pointer flex items-center gap-1.5"
                              title="Reprint X-Reading Slip"
                            >
                              <svg className="w-3.5 h-3.5 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4H7v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                              </svg>
                              <span>X-Slip</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── Tab Content 2: Staff Timecards ───────────────────────── */}
      {subTab === 'timecards' && (
        <div className="space-y-3">
          {/* Active Duty Status Roster */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {staffList.map((st) => {
              const statusInfo = staffStatusMap.get(st.id);
              const currentStatus = statusInfo?.status ?? 'OFF_DUTY';
              const lastTime = statusInfo?.lastTime
                ? new Date(statusInfo.lastTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                : 'No punch';

              return (
                <div
                  key={st.id}
                  className={`p-3 rounded-xl border flex items-center justify-between transition-all ${
                    currentStatus === 'ON_DUTY'
                      ? 'bg-emerald-950/20 border-emerald-500/40 text-emerald-100'
                      : currentStatus === 'ON_BREAK'
                      ? 'bg-amber-950/20 border-amber-500/40 text-amber-100'
                      : 'bg-surface-900 border-surface-800 text-surface-400'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-surface-800 border border-surface-700/60 flex items-center justify-center text-surface-300">
                      <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                      </svg>
                    </div>
                    <div>
                      <p className="text-xs font-bold text-surface-100">{st.name}</p>
                      <p className="text-[10px] uppercase font-mono text-surface-400">{st.role}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      currentStatus === 'ON_DUTY'
                        ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 animate-pulse'
                        : currentStatus === 'ON_BREAK'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30 animate-pulse'
                        : 'bg-surface-800 text-surface-400 border border-surface-700'
                    }`}>
                      {currentStatus === 'ON_DUTY' ? 'ON DUTY' : currentStatus === 'ON_BREAK' ? 'ON BREAK' : 'OFF DUTY'}
                    </span>
                    <p className="text-[10px] font-mono text-surface-500 mt-0.5">{lastTime}</p>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Timecards Log Table */}
          <div className="rounded-2xl border border-surface-800 bg-surface-900/60 overflow-hidden shadow-xs">
            <div className="p-3 border-b border-surface-800 flex items-center justify-between">
              <h4 className="text-xs font-bold text-surface-200">
                Attendance Timecard Log ({selectedDate})
              </h4>
              <span className="text-[10px] text-surface-500">Auto-recorded via touchscreen PIN lock</span>
            </div>
            {timecards.length === 0 ? (
              <div className="p-6 text-center text-surface-500 text-xs">
                No timeclock punches recorded for this date.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-surface-850 border-b border-surface-800 text-[11px] font-bold text-surface-400 uppercase tracking-wider">
                    <tr>
                      <th className="py-2 px-3">Time</th>
                      <th className="py-2 px-3">Staff Name</th>
                      <th className="py-2 px-3 text-center">Action</th>
                      <th className="py-2 px-3 text-right">Log ID</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-surface-800/80 font-mono">
                    {timecards.map((tc) => (
                      <tr key={tc.id} className="hover:bg-surface-800/30">
                        <td className="py-2 px-3 text-surface-200">
                          {new Date(tc.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                        </td>
                        <td className="py-2 px-3 font-sans font-semibold text-surface-100">
                          {tc.staff_name}
                        </td>
                        <td className="py-2 px-3 text-center">
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                            tc.type === 'CLOCK_IN'
                              ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                              : tc.type === 'START_BREAK'
                              ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                              : tc.type === 'END_BREAK'
                              ? 'bg-cyan-500/20 text-cyan-400 border border-cyan-500/30'
                              : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'
                          }`}>
                            {tc.type === 'CLOCK_IN'
                              ? 'CLOCK IN'
                              : tc.type === 'START_BREAK'
                              ? 'START BREAK'
                              : tc.type === 'END_BREAK'
                              ? 'END BREAK'
                              : 'CLOCK OUT'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-right text-[10px] text-surface-500">
                          {tc.id}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── Reprint X-Reading Thermal Modal ──────────────────────── */}
      {selectedShiftForPrint && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-surface-900 border border-surface-800 rounded-2xl max-w-sm w-full p-4 shadow-2xl space-y-3 animate-scale-up">
            <div className="flex items-center justify-between pb-2 border-b border-surface-800">
              <h3 className="text-sm font-bold text-surface-100 flex items-center gap-1.5">
                <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4a2 2 0 00-2-2H9a2 2 0 00-2 2v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
                <span>Reprint X-Reading Slip</span>
              </h3>
              <button
                type="button"
                onClick={() => setSelectedShiftForPrint(null)}
                className="p-1 rounded-lg text-surface-400 hover:text-surface-100 hover:bg-surface-800 transition-colors cursor-pointer"
                aria-label="Close"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            {/* Thermal Slip Content */}
            <div className="bg-white text-black p-4 rounded-xl font-mono text-xs space-y-1.5 shadow-inner">
              <div className="text-center border-b border-dashed border-gray-400 pb-2">
                <p className="font-black text-sm uppercase">STOREHUB SHIFT X-READING</p>
                <p className="text-[10px] text-gray-600">OFFICIAL REGISTER AUDIT SLIP</p>
              </div>

              <div className="text-[11px] pt-1 space-y-0.5">
                <div className="flex justify-between">
                  <span>Shift #:</span>
                  <span className="font-bold">#{selectedShiftForPrint.shift_number}</span>
                </div>
                <div className="flex justify-between">
                  <span>Cashier:</span>
                  <span className="font-bold">{selectedShiftForPrint.staff_name}</span>
                </div>
                <div className="flex justify-between">
                  <span>Date:</span>
                  <span>{selectedShiftForPrint.date}</span>
                </div>
                <div className="flex justify-between">
                  <span>Opened:</span>
                  <span>{new Date(selectedShiftForPrint.opened_at).toLocaleTimeString()}</span>
                </div>
                {selectedShiftForPrint.closed_at && (
                  <div className="flex justify-between">
                    <span>Closed:</span>
                    <span>{new Date(selectedShiftForPrint.closed_at).toLocaleTimeString()}</span>
                  </div>
                )}
              </div>

              <div className="border-t border-b border-dashed border-gray-400 py-1.5 my-1 text-[11px] space-y-0.5">
                <div className="flex justify-between">
                  <span>Starting Float:</span>
                  <span>{formatCurrency(selectedShiftForPrint.starting_float)}</span>
                </div>
                <div className="flex justify-between font-bold">
                  <span>Cash Sales:</span>
                  <span>+{formatCurrency(selectedShiftForPrint.cash_sales)}</span>
                </div>
                {(selectedShiftForPrint.pay_ins || 0) > 0 && (
                  <div className="flex justify-between text-emerald-700">
                    <span>Cash In (Float Top-up):</span>
                    <span>+{formatCurrency(selectedShiftForPrint.pay_ins || 0)}</span>
                  </div>
                )}
                <div className="flex justify-between text-gray-700">
                  <span>Non-Cash (GCash):</span>
                  <span>{formatCurrency(selectedShiftForPrint.non_cash_sales)}</span>
                </div>
                <div className="flex justify-between text-rose-700">
                  <span>Cash Out (Petty Cash):</span>
                  <span>-{formatCurrency(selectedShiftForPrint.pay_outs)}</span>
                </div>
              </div>

              <div className="text-[11px] pt-1 space-y-0.5 font-bold">
                <div className="flex justify-between">
                  <span>Expected Drawer:</span>
                  <span>{formatCurrency(selectedShiftForPrint.expected_cash)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span>Actual Count:</span>
                  <span>{formatCurrency(selectedShiftForPrint.actual_cash ?? selectedShiftForPrint.expected_cash)}</span>
                </div>
                <div className="flex justify-between border-t border-dotted border-gray-400 pt-1">
                  <span>Variance:</span>
                  <span>
                    {(selectedShiftForPrint.discrepancy || 0) === 0
                      ? '0.00 (Balanced)'
                      : (selectedShiftForPrint.discrepancy || 0) > 0
                      ? `+${formatCurrency(selectedShiftForPrint.discrepancy || 0)} (Over)`
                      : `-${formatCurrency(Math.abs(selectedShiftForPrint.discrepancy || 0))} (Short)`}
                  </span>
                </div>
              </div>

              {selectedShiftForPrint.discrepancy_reason && (
                <div className="text-[10px] text-gray-600 border-t border-dashed border-gray-400 pt-1">
                  <p>Reason: {selectedShiftForPrint.discrepancy_reason.replace('_', ' ')}</p>
                  {selectedShiftForPrint.authorized_by && <p>Manager: {selectedShiftForPrint.authorized_by}</p>}
                </div>
              )}
            </div>

            <div className="flex gap-2 pt-1">
              <button
                type="button"
                onClick={() => setSelectedShiftForPrint(null)}
                className="flex-1 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-200 text-xs font-bold transition-colors cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  window.print();
                }}
                className="flex-1 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 text-white text-xs font-bold transition-colors cursor-pointer flex items-center justify-center gap-1.5"
              >
                <svg className="w-3.5 h-3.5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 17h2a2 2 0 002-2v-4a2 2 0 00-2-2H5a2 2 0 00-2 2v4a2 2 0 002 2h2m2 4h6a2 2 0 002-2v-4H7v4a2 2 0 002 2zm8-12V5a2 2 0 00-2-2H9a2 2 0 00-2 2v4h10z" />
                </svg>
                <span>Print Slip</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

