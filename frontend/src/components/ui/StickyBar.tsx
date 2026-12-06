/** A toolbar row that blends transparently into the page while in place and
 *  rises onto a frosted card once scrolled past (matching Dashboard and
 *  SectionNav). Returns a fragment so both the sentinel and the sticky bar stay
 *  direct children of the scrolling container. */
'use client';

import { useState } from 'react';
import { cn } from '@/lib/utils';
import { useStuck } from '@/hooks/useStuck';

export function StickyBar({
  column = false,
  gapCancel = '-mb-4',
  style,
  className,
  children,
}: {
  /** True inside a layout whose `[data-scroll-top]` column scrolls on its own
   *  from `lg` up (Shelf, UpdatesFrame, DetailShell). */
  column?: boolean;
  /** Negative bottom margin on the zero-height sentinel to cancel its parent's
   *  vertical flex gap (default `-mb-4` for `gap-4` parents). */
  gapCancel?: string;
  style?: React.CSSProperties;
  className?: string;
  children: React.ReactNode;
}) {
  const [spot, setSpot] = useState<HTMLDivElement | null>(null);
  const [bar, setBar] = useState<HTMLDivElement | null>(null);
  const stuck = useStuck(spot, bar, 'top');

  return (
    <>
      <div ref={setSpot} aria-hidden className={gapCancel} />
      <div
        ref={setBar}
        style={style}
        data-stuck={stuck || undefined}
        className={cn(
          // Pulled out by its horizontal padding so controls line up flush with
          // headings and cards in place, and sit neatly framed once stuck.
          // Pinned from sm up (as Dashboard): on phones a sticky toolbar would
          // crowd the viewport alongside the header and bottom pagination.
          'relative z-[25] -mx-2.5 max-w-[calc(100%+1.25rem)] rounded-[1.25rem] border px-2.5 py-1.5 transition-[background-color,border-color,box-shadow] duration-200 sm:sticky sm:top-[calc(var(--header-h)+0.5rem)]',
          column && 'lg:top-2',
          stuck
            ? 'border-white/10 bg-surface/90 shadow-lg shadow-black/30 backdrop-blur-md'
            : 'border-transparent',
          className,
        )}
      >
        {children}
      </div>
    </>
  );
}
