import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../features/security/authStore';
import type { StaffRole } from '../../types/staff';
import { ROLE_HIERARCHY } from '../layout/navItems';
import { authenticateStaffPin } from '../../db/staffRepository';

interface Props {
  children: React.ReactNode;
  minRole: StaffRole;
}

export function RoleProtectedRoute({ children, minRole }: Props) {
  const { currentStaff, isOwner, isManager, switchStaff } = useAuthStore();
  const navigate = useNavigate();
  const [overridePin, setOverridePin] = useState('');
  const [overrideError, setOverrideError] = useState('');

  const userWeight = ROLE_HIERARCHY[currentStaff.role] || (isOwner ? 3 : isManager ? 2 : 1);
  const requiredWeight = ROLE_HIERARCHY[minRole] || 1;

  if (userWeight >= requiredWeight) {
    return <>{children}</>;
  }

  const handleAuthorize = (e: React.FormEvent) => {
    e.preventDefault();
    const staff = authenticateStaffPin(overridePin);
    if (!staff) {
      setOverrideError('Invalid 4-digit PIN');
      return;
    }
    const authedWeight = ROLE_HIERARCHY[staff.role] || 1;
    if (authedWeight < requiredWeight) {
      setOverrideError(`${minRole.toUpperCase()} privilege required. (PIN belonged to ${staff.role})`);
      return;
    }
    switchStaff(staff);
    setOverridePin('');
    setOverrideError('');
  };

  const defaultReturnPath = userWeight === 1 ? '/pos' : '/closing';

  return (
    <div className="flex-1 flex items-center justify-center p-4 bg-surface-950 text-surface-100 min-h-[70vh]">
      <div className="w-full max-w-md bg-surface-900 border border-surface-800 rounded-2xl p-6 text-center shadow-2xl space-y-5 animate-in fade-in duration-200">
        <div className="w-16 h-16 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400 mx-auto flex items-center justify-center">
          <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
          </svg>
        </div>
        <div>
          <h2 className="text-lg font-bold text-surface-100">
            {minRole === 'owner' ? 'Store Owner Access Required' : 'Supervisor Access Required'}
          </h2>
          <p className="text-xs text-surface-400 mt-1.5 leading-relaxed">
            This module contains confidential store records or system operations.
            Currently logged in as <strong className="text-surface-200">{currentStaff.name}</strong> ({currentStaff.role.toUpperCase()}).
          </p>
        </div>

        {/* PIN Escalation Form */}
        <form onSubmit={handleAuthorize} className="bg-surface-950/70 border border-surface-800/80 rounded-xl p-4 text-left space-y-3">
          <label className="text-[11px] font-bold text-surface-300 uppercase tracking-wider block">
            Authorize with {minRole.toUpperCase()} 4-Digit PIN
          </label>
          <div className="flex gap-2">
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              value={overridePin}
              onChange={e => {
                setOverridePin(e.target.value.replace(/\D/g, ''));
                setOverrideError('');
              }}
              placeholder="Enter 4-digit PIN"
              className="form-input text-center tracking-widest font-mono text-base font-bold flex-1"
              autoFocus
            />
            <button
              type="submit"
              disabled={overridePin.length < 4}
              className="px-4 py-2 rounded-xl bg-primary-600 hover:bg-primary-500 disabled:opacity-40 text-white font-bold text-xs transition-colors cursor-pointer"
            >
              Unlock
            </button>
          </div>
          {overrideError && (
            <p className="text-[11px] text-rose-400 font-semibold">{overrideError}</p>
          )}
        </form>

        <div className="pt-2 flex justify-center gap-3">
          <button
            type="button"
            onClick={() => navigate(defaultReturnPath)}
            className="px-4 py-2 rounded-xl bg-surface-800 hover:bg-surface-700 text-surface-200 text-xs font-semibold transition-colors cursor-pointer"
          >
            Return to {userWeight === 1 ? 'POS Terminal' : 'Operations'}
          </button>
        </div>
      </div>
    </div>
  );
}

