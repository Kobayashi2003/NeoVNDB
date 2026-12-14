/** Pure geometry, scroll-container measurement, and segment-merging helpers
 *  for UpdateTimeline.tsx. Kept separate so the virtualizer component focuses
 *  strictly on React lifecycle and scroll/jump orchestration. */
import type { TargetType } from '@/lib/updates';
import type { TimelineEntry } from './UpdateCards';
import type { ChunkState } from './useUpdatesFeed';

export type RenderSegment =
  | { kind: 'ready'; startChunk: number; endChunk: number; entries: TimelineEntry[] }
  | { kind: 'loading'; chunk: number; count: number; minHeight: number }
  | { kind: 'error'; chunk: number; message: string; minHeight: number };

export interface MeasuredChunk {
  height: number;
  /** True when measured with the next chunk also rendered (exact boundary). */
  merged: boolean;
}

/** Distance outside the viewport at which a chunk is mounted. */
export const MOUNT_OVERSCAN_PX = 720;
/** Distance outside the viewport beyond which an already-mounted chunk may
 *  unmount. The wide deadband (1080px) prevents anchor scroll compensation from
 *  ever pulling a just-unmounted chunk back into the mount window. */
export const UNMOUNT_OVERSCAN_PX = 1800;

function chunkSpanFor(
  tops: Float64Array,
  totalChunks: number,
  topPx: number,
  bottomPx: number,
): [number, number] {
  let lo = 0;
  let hi = totalChunks - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (tops[mid + 1] <= topPx) lo = mid + 1;
    else hi = mid;
  }
  const start = lo;

  lo = start;
  hi = totalChunks - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >>> 1;
    if (tops[mid] < bottomPx) lo = mid;
    else hi = mid - 1;
  }
  return [start, hi];
}

/** Computes the next `[startChunk, endChunk]` window using asymmetric mount vs
 *  unmount overscan so boundary transitions cannot oscillate. */
export function computeWindowRange(
  current: readonly [number, number],
  tops: Float64Array,
  totalChunks: number,
  visibleTop: number,
  visibleBottom: number,
  mountOverscan = MOUNT_OVERSCAN_PX,
  unmountOverscan = UNMOUNT_OVERSCAN_PX,
): [number, number] {
  if (totalChunks <= 0) return [0, 0];
  const [mountStart, mountEnd] = chunkSpanFor(
    tops,
    totalChunks,
    Math.max(0, visibleTop - mountOverscan),
    visibleBottom + mountOverscan,
  );
  const [keepStart, keepEnd] = chunkSpanFor(
    tops,
    totalChunks,
    Math.max(0, visibleTop - unmountOverscan),
    visibleBottom + unmountOverscan,
  );

  const curStart = Math.max(0, Math.min(current[0], totalChunks - 1));
  const curEnd = Math.max(curStart, Math.min(current[1], totalChunks - 1));

  // If the previous window is completely outside the keep band (e.g. a fast
  // scrollbar jump across decades), snap directly to the mount window.
  if (curEnd < keepStart || curStart > keepEnd) {
    return [mountStart, mountEnd];
  }

  const nextStart = Math.min(Math.max(curStart, keepStart), mountStart);
  const nextEnd = Math.max(Math.min(curEnd, keepEnd), mountEnd);
  return [nextStart, nextEnd];
}

export function gridColsFor(viewportWidth: number, target: TargetType): number {
  if (target === 'r') return 1;
  if (viewportWidth >= 1536) return 6;
  if (viewportWidth >= 1280) return 5;
  if (viewportWidth >= 768) return 4;
  if (viewportWidth >= 640) return 3;
  return 2;
}

export function estimateChunkHeight(
  itemCount: number,
  target: TargetType,
  cols: number,
  containerWidth: number,
  measuredItemHeight: number | null,
): number {
  if (itemCount <= 0) return 0;
  if (measuredItemHeight !== null) {
    return Math.max(120, Math.round(measuredItemHeight * itemCount));
  }
  if (target === 'r') {
    return itemCount * 58 + Math.min(itemCount, 2) * 44;
  }
  const safeCols = Math.max(1, cols);
  const safeWidth = containerWidth > 120 ? containerWidth : safeCols * 180;
  const cardWidth = Math.max(110, (safeWidth - (safeCols - 1) * 12) / safeCols);
  // Match ResultCards COVER (aspect-[2/3]) and PORTRAIT (aspect-[17/20]).
  const heightRatio = target === 'c' ? 20 / 17 : 3 / 2;
  const rowHeight = cardWidth * heightRatio + 104;
  const rows = Math.ceil(itemCount / safeCols);
  return Math.round(rows * rowHeight + 64);
}

export function isColumnScroller(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  const ov = getComputedStyle(el).overflowY;
  return ov === 'auto' || ov === 'scroll';
}

function getHeaderHeight(): number {
  const h = document.querySelector('header')?.getBoundingClientRect().height;
  return h && h > 0 ? h : 52;
}

export function scrollMetrics(
  root: HTMLElement,
  controlsBar: HTMLElement | null,
): {
  scroller: HTMLElement | null;
  viewportHeight: number;
  visibleTop: number;
  visibleBottom: number;
  listTopInScroll: number;
  clearance: number;
} {
  const box = root.closest<HTMLElement>('[data-scroll-top]');
  const rootRect = root.getBoundingClientRect();
  const barH = controlsBar?.offsetHeight || 42;

  if (isColumnScroller(box)) {
    const boxRect = box.getBoundingClientRect();
    const viewportHeight = box.clientHeight || window.innerHeight || 800;
    const listTopInScroll = rootRect.top - boxRect.top + box.scrollTop;
    const visibleTop = Math.max(0, box.scrollTop - listTopInScroll);
    const clearance = boxRect.top + 8 + barH + 12;
    return {
      scroller: box,
      viewportHeight,
      visibleTop,
      visibleBottom: visibleTop + viewportHeight,
      listTopInScroll,
      clearance,
    };
  }

  const viewportHeight = window.innerHeight || 800;
  const listTopInScroll = rootRect.top + window.scrollY;
  const visibleTop = Math.max(0, window.scrollY - listTopInScroll);
  const headerH = getHeaderHeight();
  const stickyActive = window.innerWidth >= 640;
  const clearance = stickyActive ? headerH + 8 + barH + 12 : headerH + 12;
  return {
    scroller: null,
    viewportHeight,
    visibleTop,
    visibleBottom: visibleTop + viewportHeight,
    listTopInScroll,
    clearance,
  };
}

export function setScrollTop(scroller: HTMLElement | null, top: number): number {
  const clamped = Math.max(0, top);
  if (scroller) {
    scroller.scrollTop = clamped;
    return scroller.scrollTop;
  }
  window.scrollTo({ top: clamped, behavior: 'instant' });
  return window.scrollY;
}

export function scrollByDelta(scroller: HTMLElement | null, delta: number): number | null {
  if (Math.abs(delta) < 0.5) return null;
  if (scroller) {
    scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
    return scroller.scrollTop;
  }
  window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: 'instant' });
  return window.scrollY;
}

export function currentScrollTop(scroller: HTMLElement | null): number {
  return scroller ? scroller.scrollTop : window.scrollY;
}

export function findLandingElement(root: HTMLElement, offset: number): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(`[data-section-start="${offset}"]`) ??
    root.querySelector<HTMLElement>(`[data-entry-index="${offset}"]`)
  );
}

/** Merges contiguous ready chunks into uninterrupted runs so month sections
 *  flow without mid-row grid breaks while isolating loading/error chunks. */
export function buildSegments(
  startChunk: number,
  endChunk: number,
  chunks: Map<number, ChunkState>,
  chunkTops: Float64Array,
  itemsInChunk: (chunk: number) => number,
): RenderSegment[] {
  const out: RenderSegment[] = [];
  for (let c = startChunk; c <= endChunk; c++) {
    const state = chunks.get(c);
    if (state?.status === 'ready') {
      const prev = out[out.length - 1];
      if (prev && prev.kind === 'ready' && prev.endChunk === c - 1) {
        prev.endChunk = c;
        prev.entries = prev.entries.concat(state.entries);
      } else {
        out.push({ kind: 'ready', startChunk: c, endChunk: c, entries: state.entries });
      }
    } else {
      const minHeight = Math.max(120, Math.round(chunkTops[c + 1] - chunkTops[c]));
      if (state?.status === 'error') {
        out.push({ kind: 'error', chunk: c, message: state.message, minHeight });
      } else {
        out.push({ kind: 'loading', chunk: c, count: itemsInChunk(c), minHeight });
      }
    }
  }
  return out;
}

/** Measures rendered ready chunks in `[startChunk..endChunk]` from the live DOM.
 *  Marks measurements made with the following chunk also ready as `merged` so
 *  later unmounting of the following chunk cannot overwrite an exact boundary
 *  measurement back to an unmerged estimate. */
export function measureRenderedChunks(
  root: HTMLElement,
  startChunk: number,
  endChunk: number,
  chunks: Map<number, ChunkState>,
): [number, MeasuredChunk][] {
  const out: [number, MeasuredChunk][] = [];
  for (let c = startChunk; c <= endChunk; c++) {
    const st = chunks.get(c);
    if (st?.status !== 'ready') continue;
    // An all-withheld ready chunk renders nothing: record 0 height so its
    // estimated height never stays behind as a ghost spacer.
    if (st.entries.length === 0) {
      out.push([c, { height: 0, merged: true }]);
      continue;
    }
    const firstIdx = st.entries[0].index;
    const lastIdx = st.entries[st.entries.length - 1].index;
    const startEl = findLandingElement(root, firstIdx);
    const lastEl = root.querySelector<HTMLElement>(`[data-entry-index="${lastIdx}"]`);
    if (!startEl || !lastEl) continue;

    const startTop = startEl.getBoundingClientRect().top;
    let h = 0;
    let merged = false;

    const nextState = c < endChunk ? chunks.get(c + 1) : undefined;
    if (nextState?.status === 'ready' && nextState.entries.length > 0) {
      const nextEl = findLandingElement(root, nextState.entries[0].index);
      if (nextEl) {
        const diff = nextEl.getBoundingClientRect().top - startTop;
        if (diff > 40) {
          h = diff;
          merged = true;
        }
      }
    }
    if (h <= 40) h = lastEl.getBoundingClientRect().bottom - startTop + 24;
    if (h > 40) out.push([c, { height: Math.round(h), merged }]);
  }
  return out;
}
