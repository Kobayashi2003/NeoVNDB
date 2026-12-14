/** Right-edge vertical Year Scrubber (`md+`) and narrow-screen Jump-to-Year
 *  picker (`< md`) for the virtualized Updates timeline. Supports instant click
 *  jumps, smooth pointer-drag scrubbing with a frosted callout pill, and full
 *  keyboard navigation. */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { UpdateBucket } from '@/lib/api';
import { commas } from '@/lib/format';
import { selectScrubberLabels } from '@/lib/updates';
import { cn } from '@/lib/utils';
import { ChoiceMenu, type MenuChoice } from '@/components/ui/ChoiceMenu';
import { FROSTED } from '@/components/ui/Surface';

const DRAG_DWELL_MS = 120;

/** Compact Jump-to-Year pill shown inside UpdatesControls on narrow viewports
 *  (`< md`) where the right-edge scrubber rail is hidden. */
export function YearJumpMenu({
  buckets,
  activeKey,
  onJump,
}: {
  buckets: UpdateBucket[];
  activeKey: string;
  onJump: (bucket: UpdateBucket) => void;
}) {
  const choices: MenuChoice<string>[] = useMemo(
    () => buckets.map(b => ({ value: b.key, label: b.label, count: b.count })),
    [buckets],
  );

  if (buckets.length < 2) return null;

  return (
    <div className="md:hidden">
      <ChoiceMenu<string>
        label="Jump to year"
        prefix="Year:"
        value={activeKey || buckets[0].key}
        tone="quiet"
        choices={choices}
        onChange={key => {
          const target = buckets.find(b => b.key === key);
          if (target) onJump(target);
        }}
      />
    </div>
  );
}

/** Sticky right-edge vertical timeline scrubber shown from `md` up when the
 *  feed spans two or more year buckets. */
export function UpdatesScrubber({
  buckets,
  activeKey,
  onJump,
}: {
  buckets: UpdateBucket[];
  activeKey: string;
  onJump: (bucket: UpdateBucket) => void;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const dragStartYRef = useRef(0);
  const dragMovedRef = useRef(false);
  const suppressClickRef = useRef(false);
  const lastCommittedKeyRef = useRef<string | null>(null);
  const dwellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);

  const labels = useMemo(() => selectScrubberLabels(buckets, 12), [buckets]);

  useEffect(() => {
    return () => {
      if (dwellTimerRef.current) clearTimeout(dwellTimerRef.current);
    };
  }, []);

  const bucketFromClientY = useCallback(
    (clientY: number): UpdateBucket | null => {
      const track = trackRef.current;
      if (!track || buckets.length === 0) return null;
      const rect = track.getBoundingClientRect();
      if (rect.height <= 0) return buckets[0];
      const frac = Math.max(0, Math.min(0.9999, (clientY - rect.top) / rect.height));
      return buckets[Math.floor(frac * buckets.length)] ?? buckets[0];
    },
    [buckets],
  );

  const commitJump = useCallback(
    (bucket: UpdateBucket) => {
      lastCommittedKeyRef.current = bucket.key;
      onJump(bucket);
    },
    [onJump],
  );

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const hit = bucketFromClientY(e.clientY);
    if (!hit) return;
    draggingRef.current = true;
    dragStartYRef.current = e.clientY;
    dragMovedRef.current = false;
    suppressClickRef.current = false;
    lastCommittedKeyRef.current = null;
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggingRef.current) return;
    // Mouse button released outside the rail before drag capture engaged.
    if (e.pointerType === 'mouse' && (e.buttons & 1) === 0) {
      finishDrag(e, true);
      return;
    }
    if (!dragMovedRef.current && Math.abs(e.clientY - dragStartYRef.current) > 4) {
      dragMovedRef.current = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    if (!dragMovedRef.current) return;

    const hit = bucketFromClientY(e.clientY);
    if (!hit) return;
    setDraggingKey(hit.key);

    if (dwellTimerRef.current) clearTimeout(dwellTimerRef.current);
    dwellTimerRef.current = setTimeout(() => {
      if (lastCommittedKeyRef.current !== hit.key) {
        commitJump(hit);
      }
    }, DRAG_DWELL_MS);
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    if (!draggingRef.current) return;
    draggingRef.current = false;
    if (dwellTimerRef.current) {
      clearTimeout(dwellTimerRef.current);
      dwellTimerRef.current = null;
    }
    if (e.currentTarget.hasPointerCapture?.(e.pointerId)) {
      e.currentTarget.releasePointerCapture?.(e.pointerId);
    }

    const wasDrag = dragMovedRef.current;
    dragMovedRef.current = false;
    setDraggingKey(null);
    setHoveredKey(null);

    if (wasDrag) {
      suppressClickRef.current = true;
      // Clear after the click tick so releasing outside a button never leaves
      // suppressClickRef stuck and swallows a subsequent keyboard activation.
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      if (!cancelled) {
        const hit = bucketFromClientY(e.clientY);
        if (hit && lastCommittedKeyRef.current !== hit.key) {
          commitJump(hit);
        }
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = -1;
    if (e.key === 'ArrowDown') next = Math.min(buckets.length - 1, index + 1);
    else if (e.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = buckets.length - 1;
    if (next < 0 || next === index) return;

    e.preventDefault();
    e.stopPropagation();
    const target = buckets[next];
    if (!target) return;
    const btn = trackRef.current?.querySelector<HTMLButtonElement>(
      `button[data-bucket-index="${next}"]`,
    );
    btn?.focus();
    commitJump(target);
  };

  if (buckets.length < 2) return null;

  const dense = buckets.length > 24;
  const compact = buckets.length > 16;
  const rowHeight = compact ? 'min-h-0 flex-1' : 'h-6';
  const scrubberPx = Math.min(buckets.length * 24, 352);
  const previewKey = draggingKey ?? hoveredKey;

  return (
    <nav
      aria-label="Jump to year"
      data-scrubber
      style={{ '--scrubber-h': `${scrubberPx}px` } as React.CSSProperties}
      className="sticky top-[max(calc(var(--header-h,3.25rem)+var(--controls-h,42px)+2.25rem),calc(50vh-var(--scrubber-h)/2))] z-20 hidden w-14 shrink-0 select-none self-start py-1 md:flex lg:top-[max(calc(var(--controls-h,42px)+2.25rem),calc((100vh-var(--header-h,3.25rem)-var(--scrubber-h))/2))]"
    >
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={e => finishDrag(e, false)}
        onPointerCancel={e => finishDrag(e, true)}
        onLostPointerCapture={e => finishDrag(e, true)}
        onMouseLeave={() => setHoveredKey(null)}
        className={cn(
          'relative flex max-h-[calc(100vh-var(--header-h,3.25rem)-var(--controls-h,42px)-8rem)] w-full touch-none flex-col border-l border-white/10',
          compact &&
            'h-[min(22rem,calc(100vh-var(--header-h,3.25rem)-var(--controls-h,42px)-8rem))]',
        )}
      >
        {buckets.map((bucket, index) => {
          const isActive = bucket.key === activeKey;
          const isPreview = bucket.key === previewKey;
          const prevLabeled = index > 0 && labels.has(buckets[index - 1].key);
          const nextLabeled = index < buckets.length - 1 && labels.has(buckets[index + 1].key);
          const showLabel =
            labels.has(bucket.key) || (isActive && (!dense || (!prevLabeled && !nextLabeled)));

          return (
            <button
              key={bucket.key}
              type="button"
              data-bucket-index={index}
              data-bucket-key={bucket.key}
              aria-current={isActive ? 'true' : undefined}
              aria-label={`${bucket.label} (${commas(bucket.count)})`}
              onPointerEnter={e => {
                if (e.pointerType !== 'touch') setHoveredKey(bucket.key);
              }}
              onFocus={e => {
                if (e.currentTarget.matches?.(':focus-visible')) setHoveredKey(bucket.key);
              }}
              onBlur={() => setHoveredKey(cur => (cur === bucket.key ? null : cur))}
              onKeyDown={e => handleKeyDown(e, index)}
              onClick={() => {
                if (suppressClickRef.current) {
                  suppressClickRef.current = false;
                  return;
                }
                commitJump(bucket);
              }}
              className={cn(
                'group relative flex w-full items-center gap-1.5 pr-1 text-left transition-colors focus-visible:outline-none',
                rowHeight,
              )}
            >
              {/* Horizontal tick anchored to the vertical spine */}
              <span
                aria-hidden
                className={cn(
                  'shrink-0 rounded-r-full transition-all duration-150',
                  isActive || isPreview
                    ? 'h-0.5 w-2.5 bg-accent'
                    : showLabel
                      ? 'h-px w-1.5 bg-white/25 group-hover:w-2 group-hover:bg-white/60'
                      : 'h-px w-1 bg-white/15 group-hover:w-2 group-hover:bg-white/50',
                )}
              />

              {showLabel && (
                <span
                  aria-hidden
                  className={cn(
                    'truncate text-2xs leading-none tabular-nums transition-colors',
                    isActive
                      ? 'font-semibold text-accent'
                      : isPreview
                        ? 'text-white'
                        : 'text-muted group-hover:text-white',
                  )}
                >
                  {bucket.label}
                </span>
              )}

              {/* Floating frosted preview pill showing exact year + count */}
              {isPreview && (
                <span
                  aria-hidden
                  className={cn(
                    'pointer-events-none absolute right-full top-1/2 mr-2.5 flex -translate-y-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs tabular-nums',
                    FROSTED,
                  )}
                >
                  <span className="font-semibold text-white">{bucket.label}</span>
                  <span className="text-muted">· {commas(bucket.count)}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
