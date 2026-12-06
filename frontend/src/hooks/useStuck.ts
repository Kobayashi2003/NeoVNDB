/** Detects when a `position: sticky` bar has separated from its flow sentinel
 *  (pinned at the top or bottom of either the window or an independently
 *  scrolling `[data-scroll-top]` column). */
'use client';

import { useEffect, useState } from 'react';

export function useStuck(
  spot: HTMLElement | null,
  pinned: HTMLElement | null,
  edge: 'top' | 'bottom' = 'top',
): boolean {
  // Keyed by `pinned` so unmounting and remounting a bar never flashes its old stuck state.
  const [state, setState] = useState<{ el: HTMLElement | null; stuck: boolean }>({
    el: null,
    stuck: false,
  });

  useEffect(() => {
    if (!spot || !pinned) return;

    let padBottom = edge === 'bottom' ? parseFloat(getComputedStyle(spot).paddingBottom) || 0 : 0;

    const read = () => {
      const spotRect = spot.getBoundingClientRect();
      const pinRect = pinned.getBoundingClientRect();
      // Ignore hidden elements (e.g. responsive `hidden` or collapsed layouts).
      if (pinRect.width === 0 && pinRect.height === 0) {
        setState(cur => (cur.el === pinned && !cur.stuck ? cur : { el: pinned, stuck: false }));
        return;
      }
      const next =
        edge === 'top'
          ? spotRect.top < pinRect.top - 1
          : spotRect.bottom - padBottom > pinRect.bottom + 1;
      setState(cur =>
        cur.el === pinned && cur.stuck === next ? cur : { el: pinned, stuck: next },
      );
    };

    const remeasure = () => {
      if (edge === 'bottom') {
        padBottom = parseFloat(getComputedStyle(spot).paddingBottom) || 0;
      }
      read();
    };

    const box = spot.closest<HTMLElement>('[data-scroll-top]');
    const parent = spot.parentElement;

    read();
    window.addEventListener('scroll', read, { passive: true });
    window.addEventListener('resize', remeasure, { passive: true });
    box?.addEventListener('scroll', read, { passive: true });
    parent?.addEventListener('animationend', read);

    // Re-measure when content grows/shrinks (e.g. images or async panels settling)
    // or when `data-selecting` toggles a bottom sticky bar back into static flow.
    const resize = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(remeasure) : null;
    if (resize) {
      resize.observe(spot);
      resize.observe(pinned);
      if (parent) resize.observe(parent);
    }

    const attrs =
      edge === 'bottom' && typeof MutationObserver !== 'undefined'
        ? new MutationObserver(remeasure)
        : null;
    attrs?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-selecting'],
    });

    return () => {
      window.removeEventListener('scroll', read);
      window.removeEventListener('resize', remeasure);
      box?.removeEventListener('scroll', read);
      parent?.removeEventListener('animationend', read);
      resize?.disconnect();
      attrs?.disconnect();
    };
  }, [spot, pinned, edge]);

  return Boolean(spot && pinned && state.el === pinned && state.stuck);
}
