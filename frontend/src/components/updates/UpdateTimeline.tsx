/** Chunk-virtualized timeline for /u/updates/[scope]. Renders only the chunks
 *  intersecting the active viewport (plus overscan) inside either the `lg+`
 *  `[data-scroll-top]` column or `window`, merges adjacent ready chunks so
 *  month sections never split mid-row, compensates scrollTop before paint when
 *  above-viewport chunks settle, and supports instant offset jumps from the
 *  Year Scrubber. */
'use client';

import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { UpdateBucket } from '@/lib/api';
import { bucketAtIndex, type TargetType, type TimeView, type TrackableType } from '@/lib/updates';
import { useSelection } from '@/components/results/Collecting';
import { ChunkError, ChunkSkeleton, TimelineGroups, type TimelineEntry } from './UpdateCards';
import { CHUNK_SIZE, type ChunkState } from './useUpdatesFeed';

/** Vertical overscan above and below the viewport (in px) to keep scrolling smooth. */
const OVERSCAN_PX = 640;
/** Short delay before fetching newly exposed chunks during rapid scrolling. */
const FETCH_DEBOUNCE_MS = 50;

export interface TimelineHandle {
  /** Jumps directly to a 0-based backend offset (e.g. start of a year bucket). */
  jumpToOffset: (offset: number) => void;
}

type RenderSegment =
  | { kind: 'ready'; startChunk: number; endChunk: number; entries: TimelineEntry[] }
  | { kind: 'loading'; chunk: number; count: number; minHeight: number }
  | { kind: 'error'; chunk: number; message: string; minHeight: number };

function gridColsFor(viewportWidth: number, target: TargetType): number {
  if (target === 'r') return 1;
  if (viewportWidth >= 1536) return 6;
  if (viewportWidth >= 1280) return 5;
  if (viewportWidth >= 768) return 4;
  if (viewportWidth >= 640) return 3;
  return 2;
}

function estimateChunkHeight(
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

function isColumnScroller(el: HTMLElement | null): el is HTMLElement {
  if (!el) return false;
  const ov = getComputedStyle(el).overflowY;
  return ov === 'auto' || ov === 'scroll';
}

function getHeaderHeight(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue('--header-h');
  return parseFloat(raw) || 56;
}

function scrollMetrics(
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

function setScrollTop(scroller: HTMLElement | null, top: number): number {
  const clamped = Math.max(0, top);
  if (scroller) {
    scroller.scrollTop = clamped;
    return scroller.scrollTop;
  }
  window.scrollTo({ top: clamped, behavior: 'instant' });
  return window.scrollY;
}

function scrollByDelta(scroller: HTMLElement | null, delta: number): number | null {
  if (Math.abs(delta) < 0.5) return null;
  if (scroller) {
    scroller.scrollTop = Math.max(0, scroller.scrollTop + delta);
    return scroller.scrollTop;
  }
  window.scrollTo({ top: Math.max(0, window.scrollY + delta), behavior: 'instant' });
  return window.scrollY;
}

function currentScrollTop(scroller: HTMLElement | null): number {
  return scroller ? scroller.scrollTop : window.scrollY;
}

function findLandingElement(root: HTMLElement, offset: number): HTMLElement | null {
  return (
    root.querySelector<HTMLElement>(`[data-section-start="${offset}"]`) ??
    root.querySelector<HTMLElement>(`[data-entry-index="${offset}"]`)
  );
}

export function UpdateTimeline({
  source,
  target,
  view,
  count,
  buckets,
  chunks,
  loadChunk,
  controlsBarRef,
  onActiveBucket,
  handleRef,
}: {
  source: TrackableType;
  target: TargetType;
  view: TimeView;
  count: number;
  buckets: UpdateBucket[];
  chunks: Map<number, ChunkState>;
  loadChunk: (chunkIndex: number, retry?: boolean) => void;
  controlsBarRef: RefObject<HTMLDivElement | null>;
  onActiveBucket: (bucketKey: string) => void;
  handleRef: RefObject<TimelineHandle | null>;
}) {
  const totalChunks = Math.max(0, Math.ceil(count / CHUNK_SIZE));
  const rootRef = useRef<HTMLDivElement | null>(null);
  const selection = useSelection();
  const showing = selection?.showing;

  // Layout geometry state (recomputed on container/window resize).
  const [layout, setLayout] = useState(() => ({
    width: 960,
    cols: gridColsFor(typeof window !== 'undefined' ? window.innerWidth : 1280, target),
  }));

  // Measured pixel height per chunk (cleared whenever `cols` changes).
  const [measured, setMeasured] = useState<Map<number, number>>(() => new Map());
  const prevColsRef = useRef(layout.cols);

  // Visible chunk window [start, end] inclusive.
  const [windowRange, setWindowRange] = useState<[number, number]>(() => [
    0,
    Math.max(0, Math.min(totalChunks - 1, 0)),
  ]);

  // Pending scrubber jump target (refined onto exact DOM element once ready).
  const pendingJumpRef = useRef<{ offset: number; chunk: number } | null>(null);
  // Bucket explicitly chosen via the Year Scrubber / Jump menu: kept highlighted
  // through lazy chunk loads and overscan anchoring until the reader manually scrolls.
  const pinnedBucketRef = useRef<string | null>(null);
  // Last scrollTop written by our own jump/anchoring logic, so scrollbar drags
  // can be distinguished from our own programmatic scroll adjustments.
  const expectedScrollTopRef = useRef<number | null>(null);
  // Pre-commit scroll anchor so resolving/unmounting chunks above viewport never jumps.
  const anchorRef = useRef<{ index: number; top: number } | null>(null);
  const lastBucketRef = useRef<string | null>(null);
  const frameRef = useRef(0);

  const itemsInChunk = useCallback(
    (c: number) => Math.max(0, Math.min(CHUNK_SIZE, count - c * CHUNK_SIZE)),
    [count],
  );

  // Refined per-item average from already-measured chunks.
  const avgItemHeight = useMemo(() => {
    let totalH = 0;
    let totalItems = 0;
    for (const [c, h] of measured) {
      const n = itemsInChunk(c);
      if (n > 0 && h > 40) {
        totalH += h;
        totalItems += n;
      }
    }
    return totalItems > 0 ? totalH / totalItems : null;
  }, [measured, itemsInChunk]);

  // Prefix sums of chunk vertical offsets: chunkTops[c] is start Y of chunk c.
  const chunkTops = useMemo(() => {
    const tops = new Float64Array(totalChunks + 1);
    for (let c = 0; c < totalChunks; c++) {
      const known = measured.get(c);
      const h =
        known !== undefined
          ? known
          : estimateChunkHeight(itemsInChunk(c), target, layout.cols, layout.width, avgItemHeight);
      tops[c + 1] = tops[c] + h;
    }
    return tops;
  }, [totalChunks, measured, itemsInChunk, target, layout.cols, layout.width, avgItemHeight]);

  const chunkTopsRef = useRef(chunkTops);
  const totalChunksRef = useRef(totalChunks);

  // Clamp visible window when `totalChunks` shrinks.
  const startChunk = Math.max(0, Math.min(windowRange[0], Math.max(0, totalChunks - 1)));
  const endChunk = Math.max(startChunk, Math.min(windowRange[1], Math.max(0, totalChunks - 1)));

  // Capture the topmost visible entry as a scroll anchor.
  const captureAnchor = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const { clearance } = scrollMetrics(root, controlsBarRef.current);
    const nodes = root.querySelectorAll<HTMLElement>('[data-entry-index]');
    let best: { index: number; top: number } | null = null;
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.height === 0) continue;
      if (r.bottom >= clearance) {
        best = { index: Number(el.dataset.entryIndex), top: r.top };
        break;
      }
    }
    if (best && !Number.isNaN(best.index)) {
      anchorRef.current = best;
    }
  }, [controlsBarRef]);

  // Report the active year bucket for the current scroll position.
  const emitBucketForIndex = useCallback(
    (index: number) => {
      const b = bucketAtIndex(buckets, index);
      if (b && b.key !== lastBucketRef.current) {
        lastBucketRef.current = b.key;
        onActiveBucket(b.key);
      }
    },
    [buckets, onActiveBucket],
  );

  // Recompute visible [startChunk, endChunk] and live active year bucket from scroll position.
  const syncScroll = useCallback(() => {
    const root = rootRef.current;
    const nChunks = totalChunksRef.current;
    if (!root || nChunks === 0) return;

    const tops = chunkTopsRef.current;
    const { visibleTop, visibleBottom, clearance } = scrollMetrics(root, controlsBarRef.current);
    const scanTop = Math.max(0, visibleTop - OVERSCAN_PX);
    const scanBottom = visibleBottom + OVERSCAN_PX;

    let lo = 0;
    let hi = nChunks - 1;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (tops[mid + 1] <= scanTop) lo = mid + 1;
      else hi = mid;
    }
    const nextStart = lo;

    lo = nextStart;
    hi = nChunks - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >>> 1;
      if (tops[mid] < scanBottom) lo = mid;
      else hi = mid - 1;
    }
    const nextEnd = hi;

    setWindowRange(cur =>
      cur[0] === nextStart && cur[1] === nextEnd ? cur : [nextStart, nextEnd],
    );

    captureAnchor();

    if (pendingJumpRef.current) return;

    const scrollerEl = root.closest<HTMLElement>('[data-scroll-top]');
    const colScroller = isColumnScroller(scrollerEl) ? scrollerEl : null;

    if (pinnedBucketRef.current !== null) {
      const actual = currentScrollTop(colScroller);
      const expected = expectedScrollTopRef.current;
      // Keep the jumped year pinned while our own jump/overscan anchor settles;
      // release the moment the reader moves the scrollbar themselves.
      if (expected === null || Math.abs(actual - expected) <= 4) return;
      pinnedBucketRef.current = null;
      expectedScrollTopRef.current = null;
    }

    // When scrolled all the way to the end of a multi-screen timeline, highlight
    // the final year bucket even if it holds fewer than one viewport of entries.
    const atBottom = colScroller
      ? colScroller.scrollTop > 0 &&
        colScroller.scrollTop + colScroller.clientHeight >= colScroller.scrollHeight - 24
      : window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 24;
    if (atBottom && count > 0) {
      emitBucketForIndex(count - 1);
      return;
    }

    // Determine topmost visible entry index: prefer exact rendered DOM element,
    // falling back to vertical interpolation when scrolling through skeletons.
    const probeY = clearance + 24;
    const nodes = root.querySelectorAll<HTMLElement>('[data-entry-index]');
    let foundIndex: number | null = null;
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.height === 0) continue;
      if (r.bottom >= probeY) {
        foundIndex = Number(el.dataset.entryIndex);
        break;
      }
    }
    if (foundIndex === null || Number.isNaN(foundIndex)) {
      const probeListY = visibleTop + 60;
      let c = 0;
      let hiC = nChunks - 1;
      while (c < hiC) {
        const mid = (c + hiC) >>> 1;
        if (tops[mid + 1] <= probeListY) c = mid + 1;
        else hiC = mid;
      }
      const span = Math.max(1, tops[c + 1] - tops[c]);
      const frac = Math.max(0, Math.min(0.999, (probeListY - tops[c]) / span));
      foundIndex = c * CHUNK_SIZE + Math.floor(frac * itemsInChunk(c));
    }
    emitBucketForIndex(foundIndex);
  }, [captureAnchor, controlsBarRef, count, emitBucketForIndex, itemsInChunk]);

  // Keep latest geometry refs synchronized for scroll handlers & imperative jumps.
  useLayoutEffect(() => {
    chunkTopsRef.current = chunkTops;
    totalChunksRef.current = totalChunks;
  }, [chunkTops, totalChunks]);

  // Observe container width & window breakpoints.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const updateLayout = () => {
      const w = root.clientWidth || 960;
      const cols = gridColsFor(window.innerWidth, target);
      if (cols !== prevColsRef.current) {
        prevColsRef.current = cols;
        setMeasured(cur => (cur.size === 0 ? cur : new Map()));
      }
      setLayout(cur =>
        Math.abs(cur.width - w) < 4 && cur.cols === cols ? cur : { width: w, cols },
      );
    };

    updateLayout();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateLayout) : null;
    ro?.observe(root);
    window.addEventListener('resize', updateLayout, { passive: true });
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updateLayout);
    };
  }, [target]);

  // Listen to scroll events on both window and the lg+ `[data-scroll-top]` column,
  // and cancel any pending scrubber jump only when the user manually scrolls.
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const box = root.closest<HTMLElement>('[data-scroll-top]');

    const onScroll = () => {
      cancelAnimationFrame(frameRef.current);
      frameRef.current = requestAnimationFrame(syncScroll);
    };
    const cancelJump = () => {
      pendingJumpRef.current = null;
      pinnedBucketRef.current = null;
      expectedScrollTopRef.current = null;
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'PageDown' ||
        e.key === 'PageUp' ||
        e.key === 'Home' ||
        e.key === 'End' ||
        e.key === ' '
      ) {
        pendingJumpRef.current = null;
        pinnedBucketRef.current = null;
        expectedScrollTopRef.current = null;
      }
    };

    syncScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    box?.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', cancelJump, { passive: true });
    window.addEventListener('touchstart', cancelJump, { passive: true });
    window.addEventListener('keydown', onKeyDown);

    return () => {
      cancelAnimationFrame(frameRef.current);
      window.removeEventListener('scroll', onScroll);
      box?.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', cancelJump);
      window.removeEventListener('touchstart', cancelJump);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [syncScroll]);

  // Trigger on-demand loading for any uncached chunks in the visible window.
  useEffect(() => {
    const missing: number[] = [];
    for (let c = startChunk; c <= endChunk; c++) {
      if (!chunks.has(c)) missing.push(c);
    }
    if (missing.length === 0) return;

    // If a scrubber jump targets one of these chunks, load immediately without debounce.
    const jumpChunk = pendingJumpRef.current?.chunk;
    if (jumpChunk !== undefined && missing.includes(jumpChunk)) {
      for (const c of missing) loadChunk(c);
      return;
    }

    const timer = setTimeout(() => {
      for (const c of missing) loadChunk(c);
    }, FETCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [startChunk, endChunk, chunks, loadChunk]);

  // Expose imperative `jumpToOffset` for the Year Scrubber and mobile jump picker.
  useImperativeHandle(
    handleRef,
    () => ({
      jumpToOffset(rawOffset: number) {
        const clamped = Math.max(0, Math.min(Math.max(0, count - 1), rawOffset));
        const targetChunk = Math.floor(clamped / CHUNK_SIZE);
        anchorRef.current = null;
        pinnedBucketRef.current = bucketAtIndex(buckets, clamped)?.key ?? null;
        emitBucketForIndex(clamped);

        const root = rootRef.current;
        // Fast path: target entry is already mounted and ready in the DOM.
        if (root && chunks.get(targetChunk)?.status === 'ready') {
          const landing = findLandingElement(root, clamped);
          if (landing) {
            const rect = landing.getBoundingClientRect();
            const { scroller, clearance } = scrollMetrics(root, controlsBarRef.current);
            if (rect.height > 0) {
              const moved = scrollByDelta(scroller, rect.top - clearance);
              expectedScrollTopRef.current = moved ?? currentScrollTop(scroller);
            }
            pendingJumpRef.current = null;
            captureAnchor();
            return;
          }
        }

        pendingJumpRef.current = { offset: clamped, chunk: targetChunk };
        const nextEnd = Math.min(Math.max(0, totalChunks - 1), targetChunk + 1);
        setWindowRange([targetChunk, nextEnd]);
        loadChunk(targetChunk);
        if (nextEnd > targetChunk && clamped % CHUNK_SIZE >= CHUNK_SIZE - 4) {
          loadChunk(nextEnd);
        }

        if (root && root.getBoundingClientRect().height > 0) {
          const tops = chunkTopsRef.current;
          const nItems = Math.max(1, itemsInChunk(targetChunk));
          const frac = (clamped % CHUNK_SIZE) / nItems;
          const estY = tops[targetChunk] + frac * (tops[targetChunk + 1] - tops[targetChunk]);
          const { scroller, listTopInScroll, clearance } = scrollMetrics(
            root,
            controlsBarRef.current,
          );
          const scrollerTop = scroller ? scroller.getBoundingClientRect().top : 0;
          const desiredOffsetInScroller = clearance - scrollerTop;
          expectedScrollTopRef.current = setScrollTop(
            scroller,
            listTopInScroll + estY - desiredOffsetInScroller,
          );
        }
      },
    }),
    [
      buckets,
      count,
      totalChunks,
      chunks,
      loadChunk,
      itemsInChunk,
      controlsBarRef,
      emitBucketForIndex,
      captureAnchor,
    ],
  );

  // Build render segments: merge contiguous ready chunks so month sections
  // flow without mid-row grid breaks, keeping loading/error chunks separate.
  const segments = useMemo<RenderSegment[]>(() => {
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
  }, [startChunk, endChunk, chunks, chunkTops, itemsInChunk]);

  const topSpacerPx = Math.round(chunkTops[startChunk] ?? 0);
  const bottomSpacerPx = Math.max(
    0,
    Math.round((chunkTops[totalChunks] ?? 0) - (chunkTops[endChunk + 1] ?? 0)),
  );

  // Signature of chunk statuses currently mounted, used to trigger pre-paint
  // measurement, jump refinement, and scroll anchoring only when DOM structure changes.
  const mountedSig = useMemo(() => {
    const parts: string[] = [];
    for (let c = startChunk; c <= endChunk; c++) {
      parts.push(`${c}:${chunks.get(c)?.status ?? 'idle'}`);
    }
    return parts.join(',');
  }, [startChunk, endChunk, chunks]);

  // Synchronous pre-paint refinement:
  // 1. Settle pending scrubber jump cleanly onto the target heading/entry.
  // 2. Otherwise compensate scrollTop for any height drift above the anchor.
  // 3. Measure actual chunk heights from rendered DOM for accurate spacers.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const { scroller, clearance } = scrollMetrics(root, controlsBarRef.current);

    // 1. Complete pending scrubber jump once target chunk is in the DOM.
    const jump = pendingJumpRef.current;
    if (jump && chunks.get(jump.chunk)?.status === 'ready') {
      const landing = findLandingElement(root, jump.offset);
      if (landing) {
        const rect = landing.getBoundingClientRect();
        if (rect.height > 0) {
          const moved = scrollByDelta(scroller, rect.top - clearance);
          expectedScrollTopRef.current = moved ?? currentScrollTop(scroller);
        }
        pendingJumpRef.current = null;
      }
    } else if (!jump && anchorRef.current) {
      // 2. Keep the reader's anchor element fixed in place if height changed above it.
      const anchorEl = root.querySelector<HTMLElement>(
        `[data-entry-index="${anchorRef.current.index}"]`,
      );
      if (anchorEl) {
        const rect = anchorEl.getBoundingClientRect();
        if (rect.height > 0) {
          const moved = scrollByDelta(scroller, rect.top - anchorRef.current.top);
          if (moved !== null && pinnedBucketRef.current !== null) {
            expectedScrollTopRef.current = moved;
          }
        }
      }
    }

    // 3. Calibrate rendered chunk heights on the next frame for accurate spacers.
    const updates: [number, number][] = [];
    for (let c = startChunk; c <= endChunk; c++) {
      const st = chunks.get(c);
      if (st?.status !== 'ready' || st.entries.length === 0) continue;
      const firstIdx = st.entries[0].index;
      const lastIdx = st.entries[st.entries.length - 1].index;
      const startEl = findLandingElement(root, firstIdx);
      const lastEl = root.querySelector<HTMLElement>(`[data-entry-index="${lastIdx}"]`);
      if (!startEl || !lastEl) continue;

      const startTop = startEl.getBoundingClientRect().top;
      let h = 0;

      const nextState = c < endChunk ? chunks.get(c + 1) : undefined;
      if (nextState?.status === 'ready' && nextState.entries.length > 0) {
        const nextEl = findLandingElement(root, nextState.entries[0].index);
        if (nextEl) {
          h = nextEl.getBoundingClientRect().top - startTop;
        }
      }
      if (h <= 40) {
        h = lastEl.getBoundingClientRect().bottom - startTop + 24;
      }
      if (h > 40) {
        updates.push([c, Math.round(h)]);
      }
    }

    captureAnchor();

    if (updates.length === 0) return;
    const raf = requestAnimationFrame(() => {
      setMeasured(cur => {
        let next: Map<number, number> | null = null;
        for (const [c, h] of updates) {
          const prev = cur.get(c);
          if (prev === undefined || Math.abs(prev - h) > 4) {
            if (!next) next = new Map(cur);
            next.set(c, h);
          }
        }
        return next ?? cur;
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [startChunk, endChunk, mountedSig, topSpacerPx, chunks, controlsBarRef, captureAnchor]);

  // Report all currently rendered loaded entry IDs to `Collecting` so "Select"
  // works across the active timeline window.
  const visibleIdsKey = useMemo(() => {
    const ids: string[] = [];
    for (const seg of segments) {
      if (seg.kind === 'ready') {
        for (const e of seg.entries) ids.push(e.meta.id);
      }
    }
    return ids.join(',');
  }, [segments]);

  useEffect(() => {
    showing?.(visibleIdsKey ? visibleIdsKey.split(',') : []);
    return () => {
      showing?.([]);
    };
  }, [showing, visibleIdsKey]);

  return (
    <div ref={rootRef} data-virtual-timeline className="flex flex-col">
      {topSpacerPx > 0 && <div data-spacer="top" style={{ height: topSpacerPx }} aria-hidden />}

      <div className="flex flex-col gap-6">
        {segments.map(seg => {
          if (seg.kind === 'ready') {
            return (
              <TimelineGroups
                key={`ready-${seg.startChunk}`}
                source={source}
                target={target}
                view={view}
                entries={seg.entries}
              />
            );
          }
          if (seg.kind === 'error') {
            return (
              <ChunkError
                key={`err-${seg.chunk}`}
                message={seg.message}
                minHeight={seg.minHeight}
                onRetry={() => loadChunk(seg.chunk, true)}
              />
            );
          }
          return (
            <ChunkSkeleton
              key={`load-${seg.chunk}`}
              target={target}
              count={seg.count}
              minHeight={seg.minHeight}
            />
          );
        })}
      </div>

      {bottomSpacerPx > 0 && (
        <div data-spacer="bottom" style={{ height: bottomSpacerPx }} aria-hidden />
      )}
    </div>
  );
}
