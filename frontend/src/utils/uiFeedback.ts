import { getLastClickedElement } from '../components/common/AnchoredPopover';

/**
 * Global UI Feedback Utility (Toast & Confirm Dialogs)
 * Replaces jarring native browser alert() / window.confirm() popups
 * with consistent, touch-friendly enterprise overlays.
 */

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface ToastItem {
  id: string;
  message: string;
  type: ToastType;
}

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  variant?: 'danger' | 'warning' | 'primary';
  anchorEl?: HTMLElement | null;
}

type ToastListener = (toast: ToastItem) => void;
type ConfirmListener = (req: ConfirmOptions & { resolve: (ok: boolean) => void }) => void;

const toastListeners = new Set<ToastListener>();
let confirmListener: ConfirmListener | null = null;

export function subscribeToasts(fn: ToastListener): () => void {
  toastListeners.add(fn);
  return () => {
    toastListeners.delete(fn);
  };
}

export function subscribeConfirm(fn: ConfirmListener): () => void {
  confirmListener = fn;
  return () => {
    if (confirmListener === fn) confirmListener = null;
  };
}

export function showToast(message: string, type: ToastType = 'info') {
  const item: ToastItem = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    message,
    type,
  };
  if (toastListeners.size === 0) {
    // Fallback only if overlay is not mounted
    console.info(`[Toast:${type}]`, message);
    return;
  }
  toastListeners.forEach((fn) => fn(item));
}

export function confirmAction(options: ConfirmOptions): Promise<boolean> {
  if (!confirmListener) {
    return Promise.resolve(window.confirm(options.message));
  }
  const activeAnchor =
    options.anchorEl !== undefined
      ? options.anchorEl
      : getLastClickedElement() ??
        (typeof document !== 'undefined' &&
        document.activeElement instanceof HTMLElement &&
        document.activeElement !== document.body
          ? document.activeElement
          : null);
  return new Promise<boolean>((resolve) => {
    confirmListener!({ ...options, anchorEl: activeAnchor, resolve });
  });
}

