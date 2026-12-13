/** Choosing several results at once: the checkbox drawn over each card, and
 *  the bar pinned to the foot of the window while choosing. The actions in the
 *  bar are the caller's (a collection moves and removes; results save). */
'use client';

import { useEffect } from 'react';
import { Check, CheckSquare, ListChecks, Square, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { InlineAlert } from './InlineAlert';
import { CONTROL_H } from './Pill';

/** Shared Select / Selecting toggle button used inside every StickyBar right
 *  island (ResultsPanel, ShelfPanel, UpdatesControls) and search sections. */
export function SelectButton({
  active,
  onClick,
  title,
}: {
  active: boolean;
  onClick: () => void;
  title?: string;
}) {
  return (
    <button
      type="button"
      data-select
      onClick={onClick}
      aria-pressed={active}
      title={title ?? (active ? 'Done selecting' : 'Select entries')}
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
        CONTROL_H,
        active ? 'bg-accent text-background' : 'text-muted hover:bg-white/10 hover:text-white',
      )}
    >
      <ListChecks className="icon-text size-3.5 shrink-0" aria-hidden />
      {active ? 'Selecting' : 'Select'}
    </button>
  );
}

/** A card with a checkbox; clicks select rather than navigate. Tiles put
 *  the box over the picture, rows indent to make room for it.
 *
 *  Always rendered, as `contents` when inactive: wrapping only while selecting
 *  would remount every card and reload its cover. */
export function Selectable({
  active = true,
  on,
  grid,
  label,
  onToggle,
  children,
}: {
  active?: boolean;
  on: boolean;
  grid: boolean;
  /** Item name for screen readers while `inert` hides the underlying card. */
  label?: string;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div
      className={cn(
        active ? 'relative rounded-lg transition-shadow' : 'contents',
        active && !grid && 'pl-9',
        active && on && 'ring-2 ring-accent ring-offset-2 ring-offset-background',
      )}
    >
      <div className={active ? 'pointer-events-none' : 'contents'} inert={active || undefined}>
        {children}
      </div>
      {active && <SelectBox on={on} grid={grid} label={label} onToggle={onToggle} />}
    </div>
  );
}

function SelectBox({
  on,
  grid,
  label,
  onToggle,
}: {
  on: boolean;
  grid: boolean;
  label?: string;
  onToggle: () => void;
}) {
  const action = on ? 'Deselect' : 'Select';
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={on}
      className="absolute inset-0 z-10 cursor-pointer rounded-lg"
    >
      <span
        className={cn(
          'absolute flex h-5 w-5 items-center justify-center rounded border transition-colors',
          grid ? 'left-2 top-2' : 'left-2 top-1/2 -translate-y-1/2',
          on ? 'border-accent bg-accent' : 'border-white/40 bg-background/70',
        )}
      >
        {on && <Check className="h-3.5 w-3.5 text-background" strokeWidth={4} aria-hidden />}
      </span>
      <span className="sr-only">{label ? `${action} ${label}` : action}</span>
    </button>
  );
}

/** The bar: select-this-page, the count, the caller's actions, and Done. */
export function ActionBar({
  error,
  note,
  chosen,
  allOnPage,
  canSelectPage,
  onAll,
  onClose,
  children,
}: {
  error: string | null;
  /** A quiet line above the controls, such as what the last action did. */
  note?: string | null;
  chosen: number;
  allOnPage: boolean;
  canSelectPage: boolean;
  onAll: () => void;
  onClose: () => void;
  children: React.ReactNode;
}) {
  // While it floats over the foot of the window, the page and every column
  // that scrolls on its own end with room for it (globals.css), or the last
  // thing on the page -- the page links -- sat under it.
  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute('data-selecting', '');
    return () => root.removeAttribute('data-selecting');
  }, []);

  // Escape ends choosing, unless something nearer used it (a menu closing).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-4 z-40 flex justify-center px-3">
      <div className="pointer-events-auto flex max-w-full flex-col gap-1 rounded-2xl border border-white/15 bg-overlay p-1.5 shadow-2xl shadow-black/60 animate-slide-up-fade">
        {error ? (
          <InlineAlert className="px-2.5 py-1.5">{error}</InlineAlert>
        ) : (
          note && (
            <p role="status" className="px-2 pt-1 text-xs text-muted">
              {note}
            </p>
          )
        )}

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onAll}
            disabled={!canSelectPage}
            title={allOnPage ? 'Deselect this page' : 'Select this page'}
            aria-label={allOnPage ? 'Deselect this page' : 'Select this page'}
            className="rounded-full p-2 transition-colors hover:bg-white/10 disabled:opacity-40"
          >
            {allOnPage ? (
              <CheckSquare className="h-4 w-4 text-accent" aria-hidden />
            ) : (
              <Square className="h-4 w-4" aria-hidden />
            )}
          </button>

          <span className="min-w-14 select-none px-1 text-center text-xs font-medium tabular-nums sm:min-w-20">
            {chosen} selected
          </span>

          <span className="mx-0.5 h-6 w-px bg-white/15" aria-hidden />

          {children}

          <span className="mx-0.5 h-6 w-px bg-white/15" aria-hidden />

          <button
            type="button"
            onClick={onClose}
            aria-label="Done selecting"
            title="Done selecting"
            className="rounded-full p-2 text-muted transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </div>
      </div>
    </div>
  );
}
