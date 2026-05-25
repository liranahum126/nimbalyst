import React, { useEffect, useRef, useState } from 'react';
import { MaterialSymbol } from '@nimbalyst/runtime';

export interface ContextMenuItem {
  id: string;
  label: string;
  icon: string;
  onClick: () => void;
  destructive?: boolean;
  disabled?: boolean;
  disabledReason?: React.ReactNode;
}

interface ContextMenuProps {
  x: number;
  y: number;
  items: ContextMenuItem[];
  onDismiss: () => void;
}

export function ContextMenu({ x, y, items, onDismiss }: ContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [tooltipFor, setTooltipFor] = useState<string | null>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onDismiss();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onDismiss();
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onKey);
    };
  }, [onDismiss]);

  const maxX = window.innerWidth - 180;
  const maxY = window.innerHeight - items.length * 32 - 16;
  const clampedX = Math.min(x, maxX);
  const clampedY = Math.min(y, maxY);

  return (
    <div
      ref={ref}
      style={{ left: clampedX, top: clampedY }}
      className="fixed z-[60] bg-[var(--nim-bg)] border border-[var(--nim-border)] rounded-md shadow-xl py-1 min-w-[160px]"
    >
      {items.map((item) => {
        const showTooltip = item.disabled && item.disabledReason && tooltipFor === item.id;
        return (
          <div key={item.id} className="relative">
            <button
              disabled={item.disabled}
              onMouseEnter={() => { if (item.disabled && item.disabledReason) setTooltipFor(item.id); }}
              onMouseLeave={() => setTooltipFor((cur) => (cur === item.id ? null : cur))}
              onFocus={() => { if (item.disabled && item.disabledReason) setTooltipFor(item.id); }}
              onBlur={() => setTooltipFor((cur) => (cur === item.id ? null : cur))}
              onClick={() => {
                if (!item.disabled) {
                  item.onClick();
                  onDismiss();
                }
              }}
              className={`w-full flex items-center gap-2 px-3 py-1.5 text-[12px] text-left ${
                item.disabled
                  ? 'text-[var(--nim-text-disabled)] cursor-not-allowed'
                  : item.destructive
                  ? 'text-[#ef4444] hover:bg-[rgba(239,68,68,0.1)] cursor-pointer'
                  : 'text-[var(--nim-text)] hover:bg-[var(--nim-bg-tertiary)] cursor-pointer'
              }`}
            >
              <MaterialSymbol icon={item.icon} size={14} />
              {item.label}
              {item.disabled && item.disabledReason && (
                <MaterialSymbol icon="info" size={12} className="ml-auto text-[var(--nim-text-faint)]" />
              )}
            </button>
            {showTooltip && (
              <div className="absolute left-full top-0 ml-2 z-[61] w-[240px] px-3 py-2 bg-[var(--nim-bg-secondary)] border border-[var(--nim-border)] rounded-md shadow-lg text-[11px] leading-relaxed text-[var(--nim-text)] pointer-events-none">
                {item.disabledReason}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
