/** Page links (so pages bookmark and go back correctly), with a fixed
 *  five-page window so the control keeps its width; a gap opens a box for
 *  any other page. Floats as a frosted pill at the foot of the viewport while
 *  scrolling through results, settles cleanly in place at the end, and yields
 *  to the selection ActionBar when selecting. */
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { withParams, type Params } from '@/lib/href';
import { useStuck } from '@/hooks/useStuck';
import { PageJump } from './PageJump';

const STEP =
  'flex h-8 min-w-7 items-center justify-center rounded-full px-1.5 text-xs transition-colors sm:min-w-8 sm:px-2';

/** Ref-counted flag on `<html>` so ToTop lifts above a floating pagination
 *  pill on narrow phones without flickering across route transitions. */
let floatingCount = 0;

function useFloatingFlag(active: boolean) {
  useEffect(() => {
    if (!active) return;
    floatingCount++;
    document.documentElement.setAttribute('data-paged', '');
    return () => {
      floatingCount = Math.max(0, floatingCount - 1);
      if (floatingCount === 0) document.documentElement.removeAttribute('data-paged');
    };
  }, [active]);
}

/** The page numbers to draw: a window around the current page, plus both ends,
 *  with gaps marked. */
function window(current: number, last: number): (number | 'gap')[] {
  if (last <= 7) return Array.from({ length: last }, (_, i) => i + 1);

  const near = [current - 1, current, current + 1].filter(n => n > 1 && n < last);
  const out: (number | 'gap')[] = [1];
  if (near[0] > 2) out.push('gap');
  out.push(...near);
  if (near[near.length - 1] < last - 1) out.push('gap');
  out.push(last);
  return out;
}

export function Pagination({
  path,
  params,
  page,
  count,
  pageSize,
  gapCancel = '-mt-4',
}: {
  path: string;
  params: Params;
  page: number;
  count: number;
  pageSize: number;
  /** Negative top margin on the trailing sentinel cancelling the parent flex
   *  gap (default `-mt-4` for `gap-4` parents). */
  gapCancel?: string;
}) {
  const last = Math.max(1, Math.ceil(count / pageSize));
  const [nav, setNav] = useState<HTMLElement | null>(null);
  const [spot, setSpot] = useState<HTMLDivElement | null>(null);
  const stuck = useStuck(spot, nav, 'bottom');
  useFloatingFlag(last > 1 && stuck);

  if (last <= 1) return null;

  const at = Math.min(page, last);
  const href = (n: number) => withParams(path, params, { page: n === 1 ? null : n });

  return (
    <>
      <nav
        ref={setNav}
        aria-label="Pages"
        data-stuck={stuck || undefined}
        className={cn(
          'sticky bottom-4 z-[25] mx-auto flex w-fit max-w-full flex-wrap items-center justify-center gap-0.5 rounded-[1.25rem] border px-1.5 py-1 transition-[background-color,border-color,box-shadow] duration-200 in-data-selecting:static sm:gap-1',
          stuck
            ? 'border-white/10 bg-surface/90 shadow-lg shadow-black/40 backdrop-blur-md'
            : 'border-transparent',
        )}
      >
        <Step href={href(at - 1)} disabled={at <= 1} label="Previous">
          &lsaquo;
        </Step>

        {window(at, last).map((n, i) =>
          n === 'gap' ? (
            <PageJump key={`gap-${i}`} path={path} params={params} last={last} className={STEP} />
          ) : (
            <Link
              key={n}
              href={href(n)}
              aria-current={n === at ? 'page' : undefined}
              className={cn(
                STEP,
                'tabular-nums',
                n === at
                  ? 'bg-accent font-medium text-black'
                  : 'text-muted hover:bg-white/10 hover:text-white',
              )}
            >
              {n}
            </Link>
          ),
        )}

        <Step href={href(at + 1)} disabled={at >= last} label="Next">
          &rsaquo;
        </Step>
      </nav>
      <div ref={setSpot} aria-hidden className={gapCancel} />
    </>
  );
}

function Step({
  href,
  disabled,
  label,
  children,
}: {
  href: string;
  disabled: boolean;
  label: string;
  children: React.ReactNode;
}) {
  if (disabled) {
    return (
      <span aria-hidden className={cn(STEP, 'cursor-not-allowed text-muted/30')}>
        {children}
      </span>
    );
  }
  return (
    <Link
      href={href}
      aria-label={label}
      className={cn(STEP, 'text-muted hover:bg-white/10 hover:text-white')}
    >
      {children}
    </Link>
  );
}
