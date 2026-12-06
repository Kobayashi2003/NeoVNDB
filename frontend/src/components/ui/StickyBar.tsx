/** A toolbar row that blends transparently into the page while in place and
 *  rises onto compact `w-fit` frosted island(s) once scrolled past (matching
 *  Dashboard and SectionNav — never a full-width dark slab across empty space).
 *  Returns a fragment so both the sentinel and sticky row stay direct children
 *  of the scrolling container. */
'use client';

import { useCallback, useState } from 'react';
import { cn } from '@/lib/utils';
import { still } from '@/lib/viewTransitions';
import { useStuck } from '@/hooks/useStuck';
import { FROSTED } from './Surface';

const ISLAND =
  'pointer-events-auto w-fit max-w-full rounded-bar border transition-[background-color,border-color,box-shadow] duration-200';

export function StickyBar({
  column = false,
  gapCancel = '-mb-4',
  end,
  startClassName,
  stillName,
  barRef,
  className,
  children,
}: {
  /** True inside a layout whose `[data-scroll-top]` column scrolls on its own
   *  from `lg` up (Shelf, UpdatesFrame, DetailShell). */
  column?: boolean;
  /** Negative bottom margin on the zero-height sentinel to cancel its parent's
   *  vertical flex gap (default `-mb-4` for `gap-4` parents). */
  gapCancel?: string;
  /** Optional right-aligned group rendered as its own compact floating island,
   *  leaving the space between left and right transparent and click-through. */
  end?: React.ReactNode;
  /** Extra classes on the left island (e.g. hiding it on phones when empty). */
  startClassName?: string;
  /** View-transition `still` key. Applied directly onto the frosted island
   *  element(s) — never onto an ancestor wrapper, because `view-transition-name`
   *  creates a Backdrop Root that would suppress `backdrop-blur` on descendants. */
  stillName?: string;
  /** Optional ref callback to observe the sticky bar's outer box (e.g. measuring
   *  its height in Dashboard for `--bar-h`). */
  barRef?: (el: HTMLDivElement | null) => void;
  className?: string;
  children: React.ReactNode;
}) {
  const [spot, setSpot] = useState<HTMLDivElement | null>(null);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const attachBar = useCallback(
    (el: HTMLDivElement | null) => {
      setBar(el);
      barRef?.(el);
    },
    [barRef],
  );
  const stuck = useStuck(spot, bar, 'top');

  if (!end) {
    return (
      <>
        <div ref={setSpot} aria-hidden className={gapCancel} />
        <div
          ref={attachBar}
          style={stillName ? still(stillName) : undefined}
          data-stuck={stuck || undefined}
          className={cn(
            'relative z-[25] -ml-2.5 w-fit max-w-[calc(100%+1.25rem)] rounded-bar border px-2.5 py-1.5 transition-[background-color,border-color,box-shadow] duration-200 sm:sticky sm:top-[calc(var(--header-h)+0.5rem)]',
            column && 'lg:top-2',
            stuck ? FROSTED : 'border-transparent',
            className,
          )}
        >
          {children}
        </div>
      </>
    );
  }

  return (
    <>
      <div ref={setSpot} aria-hidden className={gapCancel} />
      <div
        ref={attachBar}
        data-stuck={stuck || undefined}
        className={cn(
          // Outer sticky track stays transparent, click-through, and free of
          // `view-transition-name` so each child island blurs the page behind it.
          'pointer-events-none relative z-[25] flex flex-wrap items-center justify-between gap-2 sm:sticky sm:top-[calc(var(--header-h)+0.5rem)]',
          column && 'lg:top-2',
          className,
        )}
      >
        <div
          style={stillName ? still(`${stillName}-start`) : undefined}
          className={cn(
            ISLAND,
            '-ml-2.5 max-w-[calc(100%+1.25rem)] px-2.5 py-1.5',
            stuck ? FROSTED : 'border-transparent',
            startClassName,
          )}
        >
          {children}
        </div>
        <div
          style={stillName ? still(`${stillName}-end`) : undefined}
          className={cn(
            ISLAND,
            'ml-auto -mr-2.5 flex items-center gap-3 px-2.5 py-1.5 empty:hidden',
            stuck ? cn(FROSTED, 'has-[:focus-within]:border-white/30') : 'border-transparent',
          )}
        >
          {end}
        </div>
      </div>
    </>
  );
}
