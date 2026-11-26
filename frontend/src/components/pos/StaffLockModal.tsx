import { useState, useEffect } from 'react';
import { useAuthStore } from '../../features/security/authStore';
import { logTimecard, getAllStaff } from '../../db/staffRepository';

interface StaffLockModalProps {
  isOpen: boolean;
  onClose?: () => void;
  canDismiss?: boolean;
}

export function StaffLockModal({ isOpen, onClose, canDismiss = false }: StaffLockModalProps) {
  const { unlockWithPin, currentStaff, isTerminalLocked } = useAuthStore();
  const [pin, setPin] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [clockSuccess, setClockSuccess] = useState<string | null>(null);
  const [currentTime, setCurrentTime] = useState(() => new Date());

  // Real-time clock
  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Reset PIN when opened
  useEffect(() => {
    if (isOpen) {
      setPin('');
      setErrorMsg(null);
      setClockSuccess(null);
    }
  }, [isOpen]);

  if (!isOpen && !isTerminalLocked) return null;

  const handleDigit = (digit: string) => {
    if (pin.length >= 6) return;
    const newPin = pin + digit;
    setPin(newPin);
    setErrorMsg(null);

    // Auto-unlock if 4 digits
    if (newPin.length === 4) {
      const staff = unlockWithPin(newPin);
      if (staff) {
        setPin('');
        if (onClose) onClose();
      } else {
        // If not 4-digit match, allow 5th or 6th, else fail
        setTimeout(() => {
          if (newPin.length === 4) {
            const retry = unlockWithPin(newPin);
            if (!retry) {
              setErrorMsg('Invalid Employee PIN. Please try again.');
              setPin('');
            }
          }
        }, 300);
      }
    }
  };

  const handleBackspace = () => {
    setPin(prev => prev.slice(0, -1));
    setErrorMsg(null);
  };

  const handleClear = () => {
    setPin('');
    setErrorMsg(null);
  };

  const handleClockAction = (type: 'CLOCK_IN' | 'CLOCK_OUT' | 'START_BREAK' | 'END_BREAK') => {
    if (!pin) {
      setErrorMsg('Please enter your 4-digit PIN first.');
      return;
    }
    const staffList = getAllStaff();
    const staff = staffList.find(s => s.is_active && s.pin === pin.trim());
    if (!staff) {
      setErrorMsg('Invalid PIN. Cannot record attendance.');
      return;
    }

    const tc = logTimecard(staff, type);
    const timeStr = new Date(tc.timestamp).toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit' });
    let actionLabel = '';
    if (type === 'CLOCK_IN') actionLabel = `Clock In successful for ${staff.name} at ${timeStr}`;
    else if (type === 'START_BREAK') actionLabel = `Break started for ${staff.name} at ${timeStr}`;
    else if (type === 'END_BREAK') actionLabel = `Break ended for ${staff.name} at ${timeStr}`;
    else actionLabel = `Clock Out recorded for ${staff.name} at ${timeStr}`;

    setClockSuccess(actionLabel);
    setPin('');
    setTimeout(() => setClockSuccess(null), 4000);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-surface-950/90 backdrop-blur-md animate-fade-in select-none">
      <div className="bg-surface-900 border border-surface-700/80 rounded-3xl p-6 sm:p-8 max-w-sm w-full shadow-2xl flex flex-col items-center text-center space-y-4">
        
        {/* Header Store & Live Clock */}
        <div className="space-y-1">
          <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-primary-400 uppercase tracking-widest">
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
            <span>Store Terminal Lock</span>
          </div>
          <h2 className="text-3xl font-black text-surface-100 font-mono tracking-tight">
            {currentTime.toLocaleTimeString('en-PH', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </h2>
          <p className="text-[11px] text-surface-400">
            {currentTime.toLocaleDateString('en-PH', { weekday: 'long', month: 'short', day: 'numeric', year: 'numeric' })}
          </p>
        </div>

        {/* Current Active Staff Badge */}
        <div className="px-3 py-1 rounded-full bg-surface-800 border border-surface-700 text-xs font-semibold text-surface-300 flex items-center gap-1.5">
          <svg className="w-3.5 h-3.5 text-surface-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
          </svg>
          <span>Current: <strong className="text-surface-100">{currentStaff.name}</strong></span>
          <span className="text-[10px] uppercase font-bold text-amber-400">({currentStaff.role})</span>
        </div>

        {/* PIN Indicators */}
        <div className="py-2 flex items-center justify-center gap-3">
          {[0, 1, 2, 3].map(idx => (
            <div
              key={idx}
              className={`w-3.5 h-3.5 rounded-full transition-all duration-150 ${
                pin.length > idx
                  ? 'bg-primary-500 scale-110 shadow-xs shadow-primary-500/50'
                  : 'bg-surface-800 border border-surface-700'
              }`}
            />
          ))}
        </div>

        {/* Feedback Messages */}
        {errorMsg && (
          <p className="text-xs text-rose-400 font-semibold animate-shake flex items-center justify-center gap-1.5">
            <svg className="w-4 h-4 shrink-0 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
            </svg>
            <span>{errorMsg}</span>
          </p>
        )}
        {clockSuccess && (
          <p className="text-xs text-emerald-400 font-bold bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 rounded-xl animate-fade-in">
            {clockSuccess}
          </p>
        )}

        {/* Numeric Keypad (StoreHub 3x4 Grid) */}
        <div className="grid grid-cols-3 gap-2.5 w-full max-w-[260px] pt-1">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map(num => (
            <button
              key={num}
              type="button"
              onClick={() => handleDigit(num)}
              className="h-14 rounded-2xl bg-surface-800/90 hover:bg-surface-700 active:bg-primary-600 text-surface-100 font-bold text-xl transition-all shadow-xs flex items-center justify-center cursor-pointer active:scale-95"
            >
              {num}
            </button>
          ))}
          <button
            type="button"
            onClick={handleClear}
            className="h-14 rounded-2xl bg-surface-800/50 hover:bg-surface-700 text-surface-400 hover:text-surface-200 text-xs font-bold transition-all flex items-center justify-center cursor-pointer active:scale-95"
          >
            CLEAR
          </button>
          <button
            type="button"
            onClick={() => handleDigit('0')}
            className="h-14 rounded-2xl bg-surface-800/90 hover:bg-surface-700 active:bg-primary-600 text-surface-100 font-bold text-xl transition-all shadow-xs flex items-center justify-center cursor-pointer active:scale-95"
          >
            0
          </button>
          <button
            type="button"
            onClick={handleBackspace}
            className="h-14 rounded-2xl bg-surface-800/50 hover:bg-surface-700 text-surface-400 hover:text-surface-200 text-base font-bold transition-all flex items-center justify-center cursor-pointer active:scale-95"
            aria-label="Backspace"
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.414-6.414A2 2 0 0110.828 5H20a2 2 0 012 2v10a2 2 0 01-2 2h-9.172a2 2 0 01-1.414-.586L3 12z" />
            </svg>
          </button>
        </div>

        {/* Time Clock Actions (Clock In / Break / Clock Out) */}
        <div className="grid grid-cols-2 gap-2 w-full pt-1">
          <button
            type="button"
            onClick={() => handleClockAction('CLOCK_IN')}
            className="py-2 px-2.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-300 font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
            title="Record Shift Clock-In timestamp"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z" />
            </svg>
            <span>Clock In</span>
          </button>
          <button
            type="button"
            onClick={() => handleClockAction('CLOCK_OUT')}
            className="py-2 px-2.5 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-300 font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
            title="Record Shift Clock-Out timestamp"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
            </svg>
            <span>Clock Out</span>
          </button>
          <button
            type="button"
            onClick={() => handleClockAction('START_BREAK')}
            className="py-2 px-2.5 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-300 font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
            title="Start Break / Rest Period"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18 8h1a4 4 0 010 8h-1M2 8h16v9a4 4 0 01-4 4H6a4 4 0 01-4-4V8zM6 1v3M10 1v3M14 1v3" />
            </svg>
            <span>Start Break</span>
          </button>
          <button
            type="button"
            onClick={() => handleClockAction('END_BREAK')}
            className="py-2 px-2.5 rounded-xl bg-cyan-600/20 hover:bg-cyan-600/30 border border-cyan-500/40 text-cyan-300 font-bold text-xs transition-colors flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
            title="End Break / Resume Shift"
          >
            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
            </svg>
            <span>End Break</span>
          </button>
        </div>

        {/* Dismiss if unlocked */}
        {canDismiss && (
          <button
            type="button"
            onClick={onClose}
            className="text-xs text-surface-400 hover:text-surface-200 pt-1 cursor-pointer underline"
          >
            Cancel & Return
          </button>
        )}
      </div>
    </div>
  );
}

