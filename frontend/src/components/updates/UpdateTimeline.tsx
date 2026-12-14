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
import { ChunkError, ChunkSkeleton, TimelineGroups } from './UpdateCards';
import { CHUNK_SIZE, type ChunkState } from './useUpdatesFeed';
import {
  buildSegments,
  computeWindowRange,
  currentScrollTop,
  estimateChunkHeight,
  findLandingElement,
  gridColsFor,
  measureRenderedChunks,
  scrollByDelta,
  scrollMetrics,
  setScrollTop,
  type MeasuredChunk,
} from './timelineGeometry';

/** Short delay before fetching newly exposed chunks during rapid scrolling. */
const FETCH_DEBOUNCE_MS = 50;

export interface TimelineHandle {
  /** Jumps directly to a 0-based backend offset (e.g. start of a year bucket). */
  jumpToOffset: (offset: number) => void;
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

  const [layout, setLayout] = useState(() => ({
    width: 960,
    cols: gridColsFor(typeof window !== 'undefined' ? window.innerWidth : 1280, target),
  }));
  const [measured, setMeasured] = useState<Map<number, MeasuredChunk>>(() => new Map());
  // Latched once from the first measured chunk per column count so measuring
  // deeper chunks never shifts unmeasured spacers above the viewport.
  const [baselineItemHeight, setBaselineItemHeight] = useState<number | null>(null);
  const prevColsRef = useRef(layout.cols);
  const prevWidthRef = useRef(layout.width);

  const [windowRange, setWindowRange] = useState<[number, number]>(() => [
    0,
    Math.max(0, Math.min(totalChunks - 1, 0)),
  ]);

  const pendingJumpRef = useRef<{ offset: number; chunk: number } | null>(null);
  // Bucket explicitly chosen via the Year Scrubber / Jump menu: kept highlighted
  // through lazy chunk loads and overscan anchoring until the reader manually scrolls.
  const pinnedBucketRef = useRef<string | null>(null);
  const expectedScrollTopRef = useRef<number | null>(null);
  const anchorRef = useRef<{ index: number; top: number; scrollTop: number } | null>(null);
  const prevAboveRef = useRef<{
    startChunk: number;
    topSpacerPx: number;
    statuses: Map<number, string>;
  } | null>(null);
  const lastBucketRef = useRef<string | null>(null);
  const frameRef = useRef(0);

  const itemsInChunk = useCallback(
    (c: number) => Math.max(0, Math.min(CHUNK_SIZE, count - c * CHUNK_SIZE)),
    [count],
  );

  const chunkTops = useMemo(() => {
    const tops = new Float64Array(totalChunks + 1);
    for (let c = 0; c < totalChunks; c++) {
      const known = measured.get(c)?.height;
      const h =
        known !== undefined
          ? known
          : estimateChunkHeight(
              itemsInChunk(c),
              target,
              layout.cols,
              layout.width,
              baselineItemHeight,
            );
      tops[c + 1] = tops[c] + h;
    }
    return tops;
  }, [totalChunks, measured, itemsInChunk, target, layout.cols, layout.width, baselineItemHeight]);

  const chunkTopsRef = useRef(chunkTops);
  const totalChunksRef = useRef(totalChunks);

  const startChunk = Math.max(0, Math.min(windowRange[0], Math.max(0, totalChunks - 1)));
  const endChunk = Math.max(startChunk, Math.min(windowRange[1], Math.max(0, totalChunks - 1)));

  const captureAnchor = useCallback(() => {
    const root = rootRef.current;
    if (!root) return;
    const { scroller, clearance } = scrollMetrics(root, controlsBarRef.current);
    const scrollTop = currentScrollTop(scroller);
    const nodes = root.querySelectorAll<HTMLElement>('[data-entry-index]');
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && r.bottom >= clearance) {
        const idx = Number(el.dataset.entryIndex);
        if (!Number.isNaN(idx)) anchorRef.current = { index: idx, top: r.top, scrollTop };
        return;
      }
    }
  }, [controlsBarRef]);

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

  const syncScroll = useCallback(() => {
    const root = rootRef.current;
    const nChunks = totalChunksRef.current;
    if (!root || nChunks === 0) return;

    // While a Year Scrubber jump is still fetching its target chunk, leave the
    // jump window alone so estimated scroll offsets do not pull in extra chunks.
    if (pendingJumpRef.current) return;

    const tops = chunkTopsRef.current;
    // Measure layout once per frame and reuse scroller + clearance across window
    // updates, anchor capture, and active-bucket detection.
    const { scroller, visibleTop, visibleBottom, clearance } = scrollMetrics(
      root,
      controlsBarRef.current,
    );
    const scrollTop = currentScrollTop(scroller);

    setWindowRange(cur => {
      const [nextStart, nextEnd] = computeWindowRange(
        cur,
        tops,
        nChunks,
        visibleTop,
        visibleBottom,
      );
      return cur[0] === nextStart && cur[1] === nextEnd ? cur : [nextStart, nextEnd];
    });

    const probeY = clearance + 24;
    const nodes = root.querySelectorAll<HTMLElement>('[data-entry-index]');
    let capturedAnchor = false;
    let foundIndex: number | null = null;
    for (const el of nodes) {
      const r = el.getBoundingClientRect();
      if (r.height <= 0) continue;
      if (!capturedAnchor && r.bottom >= clearance) {
        const idx = Number(el.dataset.entryIndex);
        if (!Number.isNaN(idx)) anchorRef.current = { index: idx, top: r.top, scrollTop };
        capturedAnchor = true;
      }
      if (foundIndex === null && r.bottom >= probeY) {
        const idx = Number(el.dataset.entryIndex);
        if (!Number.isNaN(idx)) foundIndex = idx;
      }
      if (capturedAnchor && foundIndex !== null) break;
    }

    if (pinnedBucketRef.current !== null) {
      const expected = expectedScrollTopRef.current;
      if (expected === null || Math.abs(scrollTop - expected) <= 4) return;
      pinnedBucketRef.current = null;
      expectedScrollTopRef.current = null;
    }

    const atBottom = scroller
      ? scroller.scrollTop > 0 &&
        scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 24
      : window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 24;
    if (atBottom && count > 0) {
      emitBucketForIndex(count - 1);
      return;
    }

    if (foundIndex === null) {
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
  }, [controlsBarRef, count, emitBucketForIndex, itemsInChunk]);

  useLayoutEffect(() => {
    chunkTopsRef.current = chunkTops;
    totalChunksRef.current = totalChunks;
  }, [chunkTops, totalChunks]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const updateLayout = () => {
      const w = root.clientWidth || 960;
      const cols = gridColsFor(window.innerWidth, target);
      if (cols !== prevColsRef.current || Math.abs(w - prevWidthRef.current) >= 24) {
        prevColsRef.current = cols;
        prevWidthRef.current = w;
        setMeasured(cur => (cur.size === 0 ? cur : new Map()));
        setBaselineItemHeight(null);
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
      if (e.defaultPrevented) return;
      const el = e.target;
      if (
        el instanceof HTMLElement &&
        (el.isContentEditable ||
          el.tagName === 'INPUT' ||
          el.tagName === 'TEXTAREA' ||
          el.tagName === 'SELECT' ||
          el.closest('[data-scrubber], [role="menu"], [role="radiogroup"], [role="tablist"]'))
      ) {
        return;
      }
      if (
        e.key === 'ArrowDown' ||
        e.key === 'ArrowUp' ||
        e.key === 'PageDown' ||
        e.key === 'PageUp' ||
        e.key === 'Home' ||
        e.key === 'End' ||
        e.key === ' '
      ) {
        cancelJump();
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

  useEffect(() => {
    const missing: number[] = [];
    for (let c = startChunk; c <= endChunk; c++) {
      if (!chunks.has(c)) missing.push(c);
    }
    if (missing.length === 0) return;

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
        const targetState = chunks.get(targetChunk);
        if (root && targetState?.status === 'ready') {
          const fallbackOffset = targetState.entries[0]?.index;
          const landing =
            findLandingElement(root, clamped) ??
            (fallbackOffset !== undefined ? findLandingElement(root, fallbackOffset) : null);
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
          // Chunk is already ready with no renderable entries (all filtered/dropped);
          // do not strand pendingJumpRef waiting for a layout effect that won't re-run.
          if (targetState.entries.length === 0) {
            pendingJumpRef.current = null;
            return;
          }
        }

        pendingJumpRef.current = { offset: clamped, chunk: targetChunk };
        const nextEnd = Math.min(Math.max(0, totalChunks - 1), targetChunk + 1);
        setWindowRange([targetChunk, nextEnd]);
        loadChunk(targetChunk, targetState?.status === 'error');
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
          expectedScrollTopRef.current = setScrollTop(
            scroller,
            listTopInScroll + estY - (clearance - scrollerTop),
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

  const segments = useMemo(
    () => buildSegments(startChunk, endChunk, chunks, chunkTops, itemsInChunk),
    [startChunk, endChunk, chunks, chunkTops, itemsInChunk],
  );

  const topSpacerPx = Math.round(chunkTops[startChunk] ?? 0);
  const bottomSpacerPx = Math.max(
    0,
    Math.round((chunkTops[totalChunks] ?? 0) - (chunkTops[endChunk + 1] ?? 0)),
  );

  const mountedSig = useMemo(() => {
    const parts: string[] = [];
    for (let c = startChunk; c <= endChunk; c++) {
      parts.push(`${c}:${chunks.get(c)?.status ?? 'idle'}`);
    }
    return parts.join(',');
  }, [startChunk, endChunk, chunks]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const { scroller, clearance } = scrollMetrics(root, controlsBarRef.current);

    const anchor = anchorRef.current;
    const anchorChunk = anchor ? Math.floor(anchor.index / CHUNK_SIZE) : startChunk;
    const statuses = new Map<number, string>();
    for (let c = startChunk; c <= endChunk; c++) {
      statuses.set(c, chunks.get(c)?.status ?? 'idle');
    }
    const prevAbove = prevAboveRef.current;
    let statusChangedAbove = false;
    if (prevAbove !== null) {
      for (let c = startChunk; c <= Math.min(endChunk, anchorChunk); c++) {
        if (prevAbove.statuses.get(c) !== statuses.get(c)) {
          statusChangedAbove = true;
          break;
        }
      }
    }
    const aboveChanged =
      prevAbove !== null &&
      (prevAbove.startChunk !== startChunk ||
        prevAbove.topSpacerPx !== topSpacerPx ||
        statusChangedAbove);
    prevAboveRef.current = { startChunk, topSpacerPx, statuses };

    const jump = pendingJumpRef.current;
    const jumpChunk = jump ? chunks.get(jump.chunk) : undefined;
    if (jump && (jumpChunk?.status === 'ready' || jumpChunk?.status === 'error')) {
      if (jumpChunk.status === 'ready') {
        // Fall back to the chunk's first surviving entry if the exact offset
        // was withheld or removed during hydration so scrolling never stalls.
        const fallbackOffset = jumpChunk.entries[0]?.index;
        const landing =
          findLandingElement(root, jump.offset) ??
          (fallbackOffset !== undefined ? findLandingElement(root, fallbackOffset) : null);
        if (landing) {
          const rect = landing.getBoundingClientRect();
          if (rect.height > 0) {
            const moved = scrollByDelta(scroller, rect.top - clearance);
            expectedScrollTopRef.current = moved ?? currentScrollTop(scroller);
          }
        }
      }
      pendingJumpRef.current = null;
    } else if (!jump && anchor && aboveChanged) {
      // Only compensate when spacers or chunks at/above the anchor actually
      // changed, subtracting any user scroll that happened since capture so we
      // never fight the scroll wheel.
      const anchorEl = root.querySelector<HTMLElement>(`[data-entry-index="${anchor.index}"]`);
      if (anchorEl) {
        const rect = anchorEl.getBoundingClientRect();
        if (rect.height > 0) {
          const scrollDeltaSinceCapture = currentScrollTop(scroller) - anchor.scrollTop;
          const expectedTop = anchor.top - scrollDeltaSinceCapture;
          const shift = rect.top - expectedTop;
          if (Math.abs(shift) >= 1) {
            const moved = scrollByDelta(scroller, shift);
            if (moved !== null && pinnedBucketRef.current !== null) {
              expectedScrollTopRef.current = moved;
            }
          }
        }
      }
    }

    const updates = measureRenderedChunks(root, startChunk, endChunk, chunks);
    captureAnchor();

    if (updates.length === 0) return;
    const raf = requestAnimationFrame(() => {
      setMeasured(cur => {
        let next: Map<number, MeasuredChunk> | null = null;
        for (const [c, m] of updates) {
          const prev = cur.get(c);
          // Never overwrite an exact merged boundary measurement with an
          // unmerged one after the following chunk unmounts.
          if (prev?.merged && !m.merged) continue;
          const upgraded = !prev?.merged && m.merged;
          if (prev === undefined || upgraded || Math.abs(prev.height - m.height) > 8) {
            if (!next) next = new Map(cur);
            next.set(c, m);
          }
        }
        return next ?? cur;
      });
      setBaselineItemHeight(cur => {
        if (cur !== null) return cur;
        const first = updates[0];
        if (!first) return cur;
        const n = itemsInChunk(first[0]);
        return n > 0 && first[1].height > 40 ? first[1].height / n : cur;
      });
    });
    return () => cancelAnimationFrame(raf);
  }, [
    startChunk,
    endChunk,
    mountedSig,
    topSpacerPx,
    chunks,
    controlsBarRef,
    captureAnchor,
    itemsInChunk,
  ]);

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

  let readyRun = 0;

  return (
    <div ref={rootRef} data-virtual-timeline className="flex flex-col">
      {topSpacerPx > 0 && <div data-spacer="top" style={{ height: topSpacerPx }} aria-hidden />}

      <div className="flex flex-col gap-6">
        {segments.map(seg => {
          if (seg.kind === 'ready') {
            // Key by ready-run ordinal rather than `seg.startChunk` so sliding
            // the window never unmounts and remounts already-visible cards.
            const runKey = `ready-run-${readyRun++}`;
            return (
              <TimelineGroups
                key={runKey}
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
