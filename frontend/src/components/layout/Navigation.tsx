/** What a reader sees between asking for a page and getting it. A server page
 *  takes a few hundred milliseconds to answer, during which the old one stays
 *  up; without a sign, a click looks ignored. So a thin bar runs along the top
 *  and the results being replaced dim -- both only once the wait is long
 *  enough to notice. When the address changes, the columns that scroll on
 *  their own go back to the top, as the window does. */
'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import {
  finishNavigation,
  isNavigating,
  isPendingNavigation,
  onNavigating,
  startNavigation,
  startPopState,
  watchTransition,
} from '@/lib/navigating';
import { cn } from '@/lib/utils';
import { onViewTransition, rewordHiddenAborts } from '@/lib/viewTransitions';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

type BarPhase = 'idle' | 'active' | 'completing' | 'fading';

/** Clicks on links start the sign; a new address completes it cleanly to 100%
 *  before dissolving rather than rewinding back to zero. */
export function Navigation() {
  const path = usePathname();
  const search = useSearchParams().toString();
  const [bar, setBar] = useState<BarPhase>('idle');
  const barRef = useRef<BarPhase>('idle');
  const barTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const lastAddress = useRef('');

  useEffect(() => {
    const clearBarTimers = () => {
      for (const t of barTimers.current) clearTimeout(t);
      barTimers.current = [];
    };
    const moveBar = (phase: BarPhase) => {
      barRef.current = phase;
      setBar(phase);
    };
    let prev = false;
    const syncBar = () => {
      const next = isNavigating();
      if (next === prev) return;
      prev = next;
      clearBarTimers();
      if (next) {
        // If a new slow navigation starts during the previous bar's 400ms tail,
        // snap to 0% first so the next run grows forward instead of shrinking.
        if (barRef.current !== 'idle') {
          moveBar('idle');
          barTimers.current.push(setTimeout(() => moveBar('active'), 16));
        } else {
          moveBar('active');
        }
      } else if (barRef.current !== 'idle') {
        moveBar('completing');
        barTimers.current.push(
          setTimeout(() => moveBar('fading'), 180),
          setTimeout(() => moveBar('idle'), 400),
        );
      }
    };
    if (isNavigating()) {
      prev = true;
      barTimers.current.push(setTimeout(() => moveBar('active'), 0));
    }
    const offNavigating = onNavigating(syncBar);
    rewordHiddenAborts(document);
    const stopWatching = onViewTransition(watchTransition);
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!link || (link.target && link.target !== '_self') || link.hasAttribute('download'))
        return;
      // A link that knows this click will not take it anywhere says so.
      if (link.hasAttribute('data-inert')) return;
      startNavigation(link.href);
    };
    // Back and forward: skip when only a #fragment changed, or when Next
    // already flushed a cached history entry synchronously before this listener
    // (window listeners fire in registration order, so marking afterward would
    // leave `data-moving` stuck with no matching commit).
    const onPopState = () => {
      const next = location.pathname + location.search;
      if (next === lastAddress.current) return;
      startPopState();
    };
    // Capturing: next/link prevents the default to navigate on the client,
    // so a listener after it could not tell its clicks from inert ones.
    document.addEventListener('click', onClick, true);
    window.addEventListener('popstate', onPopState);
    return () => {
      offNavigating();
      clearBarTimers();
      stopWatching();
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  useIsomorphicLayoutEffect(() => {
    lastAddress.current = location.pathname + location.search;
    // Next skips scrolling to top when the new <main>'s top is still inside the
    // viewport -- which happens whenever the incoming page's initial height
    // clamps scrollY to (0, headerH] under the sticky header, letting scroll
    // anchoring drag the window down once client data arrives. Reset before the
    // new view-transition snapshot is captured, for forward moves without a hash.
    if (isPendingNavigation() && !location.hash && window.scrollY > 0) window.scrollTo(0, 0);
    for (const box of document.querySelectorAll<HTMLElement>('[data-scroll-top]'))
      box.scrollTop = 0;
  }, [path, search]);

  useEffect(() => {
    finishNavigation();
  }, [path, search]);

  return (
    <div
      aria-hidden
      data-nav-bar={bar}
      className="pointer-events-none fixed inset-x-0 top-0 z-[70] h-0.5"
    >
      <div
        className={cn(
          'nav-bar-fill relative h-full overflow-hidden',
          bar === 'active' &&
            'nav-bar-sheen w-[84%] opacity-100 transition-[width] duration-[2600ms] ease-[cubic-bezier(0.08,0.85,0.2,1)]',
          bar === 'completing' &&
            'w-full opacity-100 transition-[width] duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)]',
          bar === 'fading' && 'w-full opacity-0 transition-opacity duration-[220ms] ease-out',
          bar === 'idle' && 'w-0 opacity-0 transition-none',
        )}
      />
    </div>
  );
}
