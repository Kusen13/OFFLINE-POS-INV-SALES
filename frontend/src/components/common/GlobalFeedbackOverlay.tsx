import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import {
  subscribeToasts,
  subscribeConfirm,
  type ToastItem,
  type ConfirmOptions,
} from '../../utils/uiFeedback';
import { AnchoredPopover } from './AnchoredPopover';

interface PendingConfirm extends ConfirmOptions {
  resolve: (ok: boolean) => void;
}

export function GlobalFeedbackOverlay() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [confirmReq, setConfirmReq] = useState<PendingConfirm | null>(null);

  useEffect(() => {
    const unsubToast = subscribeToasts((toast) => {
      setToasts((prev) => [...prev.slice(-3), toast]);
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== toast.id));
      }, 3600);
    });

    const unsubConfirm = subscribeConfirm((req) => {
      setConfirmReq(req);
    });

    return () => {
      unsubToast();
      unsubConfirm();
    };
  }, []);

  const handleConfirmClose = (result: boolean) => {
    if (confirmReq) {
      confirmReq.resolve(result);
      setConfirmReq(null);
    }
  };

  return createPortal(
    <>
      {/* Global Toasts (Bottom-Center on mobile, Top-Right on desktop) */}
      {toasts.length > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 sm:bottom-auto sm:top-4 sm:right-4 sm:left-auto sm:translate-x-0 z-[200] flex flex-col gap-2 w-[92vw] max-w-sm pointer-events-none">
          {toasts.map((t) => {
            const style =
              t.type === 'success'
                ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200'
                : t.type === 'error'
                  ? 'bg-rose-950/95 border-rose-500/40 text-rose-200'
                  : t.type === 'warning'
                    ? 'bg-amber-950/95 border-amber-500/40 text-amber-200'
                    : 'bg-surface-900/95 border-surface-700 text-surface-100';

            return (
              <div
                key={t.id}
                className={`pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl border shadow-2xl backdrop-blur-md text-xs font-medium animate-fade-in ${style}`}
              >
                <span className="shrink-0 mt-0.5">
                  {t.type === 'success' && (
                    <svg className="w-4 h-4 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
                    </svg>
                  )}
                  {t.type === 'error' && (
                    <svg className="w-4 h-4 text-rose-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  )}
                  {t.type === 'warning' && (
                    <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                  )}
                  {t.type === 'info' && (
                    <svg className="w-4 h-4 text-primary-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                    </svg>
                  )}
                </span>
                <span className="flex-1 leading-relaxed whitespace-pre-line">{t.message}</span>
                <button
                  type="button"
                  onClick={() => setToasts((prev) => prev.filter((x) => x.id !== t.id))}
                  className="text-surface-400 hover:text-surface-100 cursor-pointer p-0.5"
                  aria-label="Dismiss notification"
                >
                  <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Global Anchored Confirmation Popover (Non-blocking, positioned near clicked button) */}
      <AnchoredPopover
        isOpen={Boolean(confirmReq)}
        anchorEl={confirmReq?.anchorEl ?? null}
        onClose={() => handleConfirmClose(false)}
        width={330}
        className="space-y-3 z-[210]"
      >
        {confirmReq && (
          <>
            <div className="flex items-start gap-2.5">
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                  confirmReq.variant === 'danger'
                    ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                    : confirmReq.variant === 'warning'
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      : 'bg-primary-500/15 text-primary-400 border-primary-500/30'
                }`}
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="text-xs font-bold text-surface-50">
                  {confirmReq.title || 'Please Confirm'}
                </h3>
                <p className="text-[11px] text-surface-300 mt-0.5 leading-relaxed whitespace-pre-line">
                  {confirmReq.message}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-1.5 pt-1">
              <button
                type="button"
                onClick={() => handleConfirmClose(false)}
                className="px-3 py-1.5 rounded-lg bg-surface-800 hover:bg-surface-700 text-surface-200 text-[11px] font-semibold border border-surface-700 cursor-pointer transition-colors"
              >
                {confirmReq.cancelLabel || 'Cancel'}
              </button>
              <button
                type="button"
                onClick={() => handleConfirmClose(true)}
                className={`px-3.5 py-1.5 rounded-lg text-white text-[11px] font-bold cursor-pointer transition-colors shadow-sm ${
                  confirmReq.variant === 'danger'
                    ? 'bg-rose-600 hover:bg-rose-500'
                    : confirmReq.variant === 'warning'
                      ? 'bg-amber-600 hover:bg-amber-500'
                      : 'bg-primary-600 hover:bg-primary-500'
                }`}
              >
                {confirmReq.confirmLabel || 'Confirm'}
              </button>
            </div>
          </>
        )}
      </AnchoredPopover>
    </>,
    document.body
  );
}

