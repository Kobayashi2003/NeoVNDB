/** Rating several at once: one rating for all of them, or none. */
'use client';

import { useState } from 'react';
import { Check, Loader2, Star, StarOff, X } from 'lucide-react';
import { ActionBar } from '@/components/ui/Selection';

export function RatingsBar({
  chosen,
  pageSize,
  allOnPage,
  busy,
  error,
  onAll,
  onRate,
  onClear,
  onClose,
}: {
  chosen: number;
  pageSize: number;
  allOnPage: boolean;
  busy: boolean;
  error: string | null;
  onAll: () => void;
  onRate: (value: number) => void | Promise<unknown>;
  onClear: () => void | Promise<unknown>;
  onClose: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [prevChosen, setPrevChosen] = useState(chosen);
  if (chosen !== prevChosen) {
    setPrevChosen(chosen);
    if (chosen === 0 && !busy) {
      setConfirming(false);
    }
  }
  const showConfirm = confirming && (chosen > 0 || busy);

  return (
    <ActionBar
      error={error}
      chosen={chosen}
      allOnPage={allOnPage}
      canSelectPage={pageSize > 0 && !busy}
      onAll={onAll}
      onClose={onClose}
    >
      {/* One star for the row rather than one per button: five of them do not
          fit a phone's width beside the rest of the bar. */}
      <div className="flex items-center text-amber-300" role="group" aria-label="Rate them">
        <Star className="mx-1 h-3.5 w-3.5 shrink-0 fill-current" aria-hidden />
        {[1, 2, 3, 4, 5].map(n => (
          <button
            key={n}
            type="button"
            onClick={() => void onRate(n)}
            disabled={chosen === 0 || busy}
            aria-label={`Rate them ${n}`}
            className="h-7 w-6 rounded-full text-xs font-semibold tabular-nums sm:w-7 transition-colors hover:bg-white/10 disabled:opacity-40"
          >
            {n}
          </button>
        ))}
      </div>

      {showConfirm ? (
        <>
          {/* The count, since some of them may be on other pages. */}
          <span className="px-1 text-xs text-muted">Clear {chosen}?</span>
          <button
            type="button"
            onClick={async () => {
              try {
                await onClear();
              } finally {
                setConfirming(false);
              }
            }}
            disabled={chosen === 0 || busy}
            aria-label="Yes, clear their ratings"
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
            aria-label="Keep their ratings"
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
          title="Clear their ratings"
          className="flex h-7 items-center gap-1.5 rounded-full px-3 text-xs text-red-400 transition-colors hover:bg-red-500/15 disabled:opacity-40"
        >
          <StarOff className="icon-text h-4 w-4 shrink-0" aria-hidden />
          <span className="hidden sm:inline">Clear</span>
        </button>
      )}
    </ActionBar>
  );
}
