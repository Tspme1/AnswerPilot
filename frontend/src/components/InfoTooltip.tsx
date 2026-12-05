import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { HelpCircle } from 'lucide-react';

interface InfoTooltipProps {
  label: string;
  tone?: 'indigo' | 'amber';
  width?: number;
  children: React.ReactNode;
}

export const InfoTooltip: React.FC<InfoTooltipProps> = ({
  label,
  tone = 'indigo',
  width = 360,
  children,
}) => {
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; placement: 'top' | 'bottom' }>({
    left: 12,
    top: 12,
    placement: 'bottom',
  });

  const updatePosition = useCallback(() => {
    const el = btnRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const safeWidth = Math.min(width, vw - 24);

    // Prefer opening below when near top of viewport, otherwise above if bottom is tight
    const spaceBelow = vh - rect.bottom;
    const spaceAbove = rect.top;
    const placement: 'top' | 'bottom' =
      spaceBelow >= 210 || spaceBelow >= spaceAbove ? 'bottom' : 'top';

    let left = rect.left + rect.width / 2 - safeWidth / 2;
    left = Math.max(12, Math.min(left, vw - safeWidth - 12));

    const top = placement === 'bottom' ? rect.bottom + 8 : rect.top - 8;
    setPos({ left, top, placement });
  }, [width]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onResizeOrScroll = () => updatePosition();
    window.addEventListener('resize', onResizeOrScroll);
    window.addEventListener('scroll', onResizeOrScroll, true);
    return () => {
      window.removeEventListener('resize', onResizeOrScroll);
      window.removeEventListener('scroll', onResizeOrScroll, true);
    };
  }, [open, updatePosition]);

  const toneCls =
    tone === 'amber'
      ? 'bg-amber-100 text-amber-700 hover:bg-amber-200 dark:bg-amber-500/20 dark:text-amber-300'
      : 'bg-indigo-100 text-indigo-700 hover:bg-indigo-200 dark:bg-indigo-500/20 dark:text-indigo-300';

  return (
    <span
      className="inline-flex items-center"
      onMouseEnter={() => {
        updatePosition();
        setOpen(true);
      }}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={btnRef}
        type="button"
        onFocus={() => {
          updatePosition();
          setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onClick={(e) => {
          e.stopPropagation();
          updatePosition();
          setOpen((v) => !v);
        }}
        className={`w-5 h-5 rounded-full flex items-center justify-center transition ${toneCls}`}
        aria-label={label}
      >
        <HelpCircle className="w-3.5 h-3.5" />
      </button>

      {open &&
        createPortal(
          <div
            style={{
              position: 'fixed',
              left: `${pos.left}px`,
              top: `${pos.top}px`,
              width: `${Math.min(width, window.innerWidth - 24)}px`,
              transform: pos.placement === 'top' ? 'translateY(-100%)' : undefined,
            }}
            className="app-no-drag pointer-events-none z-[200] rounded-2xl bg-slate-900/95 text-slate-100 p-4 text-sm leading-relaxed shadow-2xl border border-slate-700/90 space-y-2 text-left font-normal"
          >
            {children}
          </div>,
          document.body
        )}
    </span>
  );
};
