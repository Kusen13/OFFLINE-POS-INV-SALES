import { useState, useRef, useEffect } from 'react';

interface InfoTooltipProps {
  text: string;
  label?: string;
  className?: string;
}

/**
 * Touch-friendly plain-language helper tooltip for non-techy users.
 * Opens on hover (desktop) or tap (mobile/tablet).
 */
export function InfoTooltip({ text, label = 'What is this?', className = '' }: InfoTooltipProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent | TouchEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('touchstart', handleOutside);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('touchstart', handleOutside);
    };
  }, [open]);

  return (
    <span
      ref={wrapRef}
      className={`relative inline-flex items-center align-middle ${className}`}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        aria-label={label}
        title={text}
        className="w-4 h-4 rounded-full bg-surface-800 hover:bg-primary-500/20 text-surface-400 hover:text-primary-300 border border-surface-700/80 inline-flex items-center justify-center text-[10px] font-bold cursor-pointer transition-colors"
      >
        ?
      </button>

      {open && (
        <span
          role="tooltip"
          className="absolute bottom-full left-1/2 -translate-x-1/2 mb-1.5 z-50 w-56 px-2.5 py-2 rounded-xl bg-surface-950 border border-surface-700 text-[11px] leading-snug text-surface-200 font-normal normal-case tracking-normal shadow-2xl pointer-events-none text-left"
        >
          {text}
        </span>
      )}
    </span>
  );
}

