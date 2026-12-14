/** A collection's bulk actions -- move and remove -- in the shared ActionBar. */
'use client';

import { useState } from 'react';
import { Check, FolderInput, Loader2, Trash2, X } from 'lucide-react';
import { MenuLabel, MenuPanel, menuItem } from '@/components/ui/Menu';
import type { Collection } from '@/lib/user';
import { ActionBar } from '@/components/ui/Selection';
import { useMenu } from '@/hooks/useMenu';

export function SelectBar({
  chosen,
  pageSize,
  allOnPage,
  lists,
  busy,
  error,
  onAll,
  onMove,
  onRemove,
  onClose,
}: {
  chosen: number;
  pageSize: number;
  allOnPage: boolean;
  /** Where a move could go: the reader's other lists of this same kind. */
  lists: Collection[];
  busy: boolean;
  error: string | null;
  onAll: () => void;
  onMove: (to: number) => void | Promise<unknown>;
  onRemove: () => void | Promise<unknown>;
  onClose: () => void;
}) {
  const [picking, setPicking] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [prevChosen, setPrevChosen] = useState(chosen);
  if (chosen !== prevChosen) {
    setPrevChosen(chosen);
    if (chosen === 0 && !busy) {
      setConfirming(false);
      setPicking(false);
    }
  }
  const showMenu = picking && chosen > 0 && !busy;
  const showConfirm = confirming && (chosen > 0 || busy);
  const { box, panel: menu } = useMenu(showMenu, setPicking);

  return (
    <ActionBar
      error={error}
      chosen={chosen}
      allOnPage={allOnPage}
      canSelectPage={pageSize > 0 && !busy}
      onAll={onAll}
      onClose={onClose}
    >
      <div ref={box} className="relative">
        <button
          type="button"
          onClick={() => setPicking(o => !o)}
          disabled={chosen === 0 || busy || lists.length === 0}
          aria-expanded={showMenu}
          title={lists.length === 0 ? 'No other list of this kind' : 'Move to another list'}
          className="flex h-7 items-center gap-1.5 rounded-full px-3 text-xs transition-colors hover:bg-white/10 disabled:opacity-40"
        >
          <FolderInput className="icon-text h-4 w-4 shrink-0" aria-hidden />
          <span className="hidden sm:inline">Move</span>
        </button>

        {showMenu && (
          // Upward: the bar sits at the foot of the screen.
          <MenuPanel ref={menu} above scroll>
            <MenuLabel>Move to</MenuLabel>
            {lists.map(list => (
              <button
                key={list.id}
                type="button"
                onClick={() => {
                  setPicking(false);
                  void onMove(list.id);
                }}
                className={menuItem()}
              >
                <span className="min-w-0 flex-1 truncate">{list.name}</span>
                <span className="shrink-0 tabular-nums text-muted">{list.count}</span>
              </button>
            ))}
          </MenuPanel>
        )}
      </div>

      {showConfirm ? (
        // Asked in place, like deleting a list is. What goes is only a
        // mark, but it is still a thing the reader chose to keep.
        <>
          {/* The count, since some of them may be on other pages. */}
          <span className="px-1 text-xs text-muted">Remove {chosen}?</span>
          <button
            type="button"
            onClick={async () => {
              try {
                await onRemove();
              } finally {
                setConfirming(false);
              }
            }}
            disabled={chosen === 0 || busy}
            aria-label="Yes, remove them"
            className="flex size-7 items-center justify-center rounded-full text-red-400 transition-colors hover:bg-red-500/15 disabled:opacity-40"
          >
            {busy ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Check className="h-4 w-4" aria-hidden />
            )}
          </button>
          <button
            type="button"
            onClick={() => setConfirming(false)}
            disabled={busy}
            aria-label="Keep them"
            className="flex size-7 items-center justify-center rounded-full text-muted transition-colors hover:bg-white/10 hover:text-white disabled:opacity-40"
          >
            <X className="h-4 w-4" aria-hidden />
          </button>
        </>
      ) : (
        <button
          type="button"
          onClick={() => setConfirming(true)}
          disabled={chosen === 0 || busy}
          title="Remove from this list"
          className="flex h-7 items-center gap-1.5 rounded-full px-3 text-xs text-red-400 transition-colors hover:bg-red-500/15 disabled:opacity-40"
        >
          <Trash2 className="icon-text h-4 w-4 shrink-0" aria-hidden />
          <span className="hidden sm:inline">Remove</span>
        </button>
      )}
    </ActionBar>
  );
}
