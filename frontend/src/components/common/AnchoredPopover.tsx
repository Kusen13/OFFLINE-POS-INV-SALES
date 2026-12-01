import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

let lastClickedEl: HTMLElement | null = null;
let lastClickTime = 0;

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (e) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const interactive = target.closest(
        'button, a, [role="button"], [data-popover-anchor]'
      ) as HTMLElement | null;
      lastClickedEl = interactive || target;
      lastClickTime = Date.now();
    },
    true
  );
}

export function getLastClickedElement(): HTMLElement | null {
  if (
    lastClickedEl &&
    document.body.contains(lastClickedEl) &&
    Date.now() - lastClickTime < 1000
  ) {
    return lastClickedEl;
  }
  return null;
}

interface AnchoredPopoverProps {
  isOpen: boolean;
  anchorEl?: HTMLElement | null;
  onClose: () => void;
  width?: number;
  className?: string;
  children: React.ReactNode;
}

/**
 * Compact, non-blocking floating popover anchored near the triggering button.
 * Keeps the underlying page 100% visible for fast data entry and selection.
 */
export function AnchoredPopover({
  isOpen,
  anchorEl,
  onClose,
  width = 320,
  className = '',
  children,
}: AnchoredPopoverProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const autoAnchorRef = useRef<HTMLElement | null>(null);
  const [pos, setPos] = useState<{ top: number; left: number; ready: boolean }>({
    top: 0,
    left: 0,
    ready: false,
  });

  useLayoutEffect(() => {
    if (!isOpen) {
      autoAnchorRef.current = null;
      setPos((p) => (p.ready ? { ...p, ready: false } : p));
      return;
    }

    if (!anchorEl && !autoAnchorRef.current) {
      const clicked = getLastClickedElement();
      if (clicked) {
        autoAnchorRef.current = clicked;
      } else {
        const active = document.activeElement;
        if (active instanceof HTMLElement && active !== document.body) {
          autoAnchorRef.current = active;
        }
      }
    }

    const resolvedAnchor = anchorEl ?? autoAnchorRef.current;

    const compute = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const panelRect = panelRef.current?.getBoundingClientRect();
      const isMobile = vw < 640;
      const panelW = isMobile ? vw - 16 : Math.min(width, vw - 16);
      const maxH = vh - 24;
      const panelH = Math.min(panelRect?.height || 240, maxH);

      if (isMobile || !resolvedAnchor || !document.body.contains(resolvedAnchor)) {
        setPos({
          top: Math.max(12, Math.min(vh - panelH - 12, isMobile ? (vh - panelH) / 2 : 72)),
          left: Math.max(8, (vw - panelW) / 2),
          ready: true,
        });
        return;
      }

      const rect = resolvedAnchor.getBoundingClientRect();
      const gap = 8;

      // Prefer below; flip above if not enough space below
      let top = rect.bottom + gap;
      if (top + panelH > vh - 12 && rect.top - gap - panelH >= 12) {
        top = rect.top - gap - panelH;
      } else {
        top = Math.max(12, Math.min(top, vh - panelH - 12));
      }

      // Align right or left depending on available space
      let left = rect.left;
      if (left + panelW > vw - 12) {
        left = rect.right - panelW;
      }
      left = Math.max(8, Math.min(left, vw - panelW - 8));

      setPos({ top, left, ready: true });
    };

    compute();
    const rafId = requestAnimationFrame(compute);
    window.addEventListener('resize', compute);
    window.addEventListener('scroll', compute, true);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', compute);
      window.removeEventListener('scroll', compute, true);
    };
  }, [isOpen, anchorEl, width]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  return createPortal(
    <>
      {/* Backdrop on mobile for clear focus; transparent click-outside on desktop */}
      <div
        className="fixed inset-0 z-[180] bg-black/50 sm:bg-transparent backdrop-blur-[1px] sm:backdrop-blur-none"
        onClick={onClose}
        aria-hidden="true"
      />
      <div
        ref={panelRef}
        style={{
          top: `${pos.top}px`,
          left: `${pos.left}px`,
          width: `min(${width}px, calc(100vw - 16px))`,
          maxHeight: 'calc(100dvh - 24px)',
          opacity: pos.ready ? 1 : 0,
        }}
        onClick={(e) => e.stopPropagation()}
        className={`fixed z-[190] bg-surface-900 border border-surface-700/90 rounded-2xl shadow-2xl ring-1 ring-black/40 p-3 sm:p-4 overflow-y-auto transition-opacity duration-100 ${className}`}
      >
        {children}
      </div>
    </>,
    document.body
  );
}

