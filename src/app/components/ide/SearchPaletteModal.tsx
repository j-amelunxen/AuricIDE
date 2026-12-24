'use client';

import { useState, type ReactNode, type KeyboardEvent } from 'react';
import { useDialogA11y } from '@/lib/hooks/useDialogA11y';
import { useOverlayLayer } from '@/lib/overlays/useOverlayLayer';
import { AuricIcon } from '@/app/components/ui/AuricIcon';

export interface SearchPaletteModalProps {
  onClose: () => void;
  ariaLabel: string;
  overlayId: string;
  topOffsetClass?: string;
  placeholder: string;
  query: string;
  onQueryChange: (query: string) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void;
  /**
   * The id of the listbox the field drives with its arrow keys. The focus
   * stays in the field, so the field is what tells a screen reader about the list.
   */
  listboxId?: string;
  /** The id of the option the arrow keys are on. Left out while the list has no option. */
  activeDescendant?: string;
  headerExtra?: ReactNode;
  children?: ReactNode;
  footerLeft?: ReactNode;
  footerRight?: ReactNode;
}

export function SearchPaletteModal({
  onClose,
  ariaLabel,
  overlayId,
  topOffsetClass = 'pt-[15vh]',
  placeholder,
  query,
  onQueryChange,
  onKeyDown,
  listboxId,
  activeDescendant,
  headerExtra,
  children,
  footerLeft,
  footerRight,
}: SearchPaletteModalProps) {
  // Noted while rendering: the search field takes the focus as the dialog
  // mounts, which is before the dialog hook could look at what had it.
  const [opener] = useState(() =>
    typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
  );
  const dialogRef = useDialogA11y<HTMLDivElement>({ returnFocusTo: () => opener });
  useOverlayLayer({ id: overlayId, kind: 'tool', active: true, onEscape: onClose });

  return (
    <div
      className={`fixed inset-0 z-[var(--z-tool)] flex items-start justify-center ${topOffsetClass} bg-black/40 backdrop-blur-sm`}
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        className="glass-card w-full max-w-2xl overflow-hidden rounded-xl border border-white/10 shadow-2xl animate-in fade-in zoom-in duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 px-4 border-b border-white/5">
          <AuricIcon name="search" className="text-foreground-muted" />
          <input
            autoFocus
            type="text"
            className="w-full bg-transparent py-4 text-sm text-foreground outline-none placeholder:text-foreground-muted"
            placeholder={placeholder}
            aria-label={placeholder}
            {...(listboxId
              ? {
                  role: 'combobox',
                  'aria-autocomplete': 'list',
                  'aria-expanded': activeDescendant !== undefined,
                  'aria-controls': activeDescendant === undefined ? undefined : listboxId,
                  'aria-activedescendant': activeDescendant,
                }
              : {})}
            value={query}
            onChange={(e) => onQueryChange(e.target.value)}
            onKeyDown={onKeyDown}
          />
          {headerExtra}
        </div>

        <div className="max-h-[400px] overflow-y-auto py-2">{children}</div>

        <div className="flex items-center justify-between px-4 py-2 bg-black/20 border-t border-white/5 text-[9px] text-foreground-muted uppercase tracking-tighter">
          {footerLeft ?? (
            <div className="flex gap-4">
              <span className="flex items-center gap-1">
                <kbd className="rounded bg-white/5 px-1 font-mono">↑↓</kbd> Navigate
              </span>
              <span className="flex items-center gap-1">
                <kbd className="rounded bg-white/5 px-1 font-mono">↵</kbd> Open
              </span>
            </div>
          )}
          {footerRight && <span>{footerRight}</span>}
        </div>
      </div>
    </div>
  );
}
