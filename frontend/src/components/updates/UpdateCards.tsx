/** Grouped timeline cards, release rows, and chunk placeholders for /u/updates,
 *  each carrying clickable attribution links back to the matched collection items. */
'use client';

import { memo, useMemo } from 'react';
import Link from 'next/link';
import type { UpdateItem, UpdateReason } from '@/lib/api';
import { enumLabel } from '@/lib/enums';
import { display, releaseDate } from '@/lib/format';
import { iconOf } from '@/lib/icons';
import {
  groupEntries,
  reasonDetail,
  reasonName,
  reasonPrefix,
  type TargetType,
  type TimeView,
  type TrackableType,
} from '@/lib/updates';
import type { CharacterRow, UpdateReleaseRow, VNRow } from '@/lib/types';
import { cn } from '@/lib/utils';
import { usePrefs } from '@/hooks/usePrefs';
import { AgeRating } from '@/components/ui/AgeRating';
import { actionButton } from '@/components/ui/Field';
import { Icon } from '@/components/ui/Icon';
import { Name } from '@/components/ui/Name';
import { Selectable } from '@/components/ui/Selection';
import { Placeholder, surface } from '@/components/ui/Surface';
import { useSelection } from '@/components/results/Collecting';
import { CharacterCard, COVER, PORTRAIT, VNCard } from '@/components/results/ResultCards';

// One column wider per tile than Results's 7-col grid so the 2-line clickable
// attribution caption under each card stays readable alongside the left sidebar
// and the right-edge Year Scrubber.
const TIMELINE_GRID =
  'grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6';

export type HydratedRow = VNRow | CharacterRow | UpdateReleaseRow;

export interface TimelineEntry {
  /** 0-based position in the full sorted backend timeline (matches POST /updates offset). */
  index: number;
  meta: UpdateItem;
  row: HydratedRow;
}

/** Renders a contiguous run of ready timeline entries grouped by date/month. */
export const TimelineGroups = memo(function TimelineGroups({
  source,
  target,
  view,
  entries,
}: {
  source: TrackableType;
  target: TargetType;
  view: TimeView;
  entries: TimelineEntry[];
}) {
  const selection = useSelection();
  const chosenSet = useMemo(() => new Set(selection?.chosen ?? []), [selection?.chosen]);
  const groups = useMemo(() => groupEntries(entries, view), [entries, view]);
  const grid = target !== 'r';

  const seenKeys = new Map<string, number>();

  return (
    <div className="flex flex-col gap-6">
      {groups.map(group => {
        const firstIdx = group.entries[0]?.index;
        const occ = seenKeys.get(group.key) ?? 0;
        seenKeys.set(group.key, occ + 1);
        // Key by month/section identity rather than `firstIdx` so sliding the
        // virtual window across a split month keeps visible cards mounted.
        const sectionKey = occ === 0 ? group.key : `${group.key}#${occ}`;
        return (
          <section key={sectionKey} data-section-start={firstIdx} className="flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <h2 className="shrink-0 text-xs font-semibold tabular-nums text-muted">
                {group.label}
              </h2>
              <span className="h-px flex-1 bg-white/5" aria-hidden />
            </div>

            {grid ? (
              <div className={TIMELINE_GRID}>
                {group.entries.map(({ index, meta, row }) => (
                  <div
                    key={meta.id}
                    data-entry-index={index}
                    className="flex min-w-0 flex-col gap-1"
                  >
                    <Selectable
                      active={!!selection}
                      on={chosenSet.has(meta.id)}
                      grid
                      label={
                        target === 'v'
                          ? (row as VNRow).title || meta.id
                          : (row as CharacterRow).name || meta.id
                      }
                      onToggle={() => selection?.toggle(meta.id)}
                    >
                      {target === 'v' ? (
                        <VNCard row={row as VNRow} sort="released" />
                      ) : (
                        <CharacterCard row={row as CharacterRow} />
                      )}
                    </Selectable>
                    <CardCaption source={source} target={target} view={view} meta={meta} />
                  </div>
                ))}
              </div>
            ) : (
              <div className={surface('divide-y divide-white/5')}>
                {group.entries.map(({ index, meta, row }) => (
                  <div key={meta.id} data-entry-index={index}>
                    <Selectable
                      active={!!selection}
                      on={chosenSet.has(meta.id)}
                      grid={false}
                      label={(row as UpdateReleaseRow).title || meta.id}
                      onToggle={() => selection?.toggle(meta.id)}
                    >
                      <UpdateReleaseItem
                        row={row as UpdateReleaseRow}
                        meta={meta}
                        source={source}
                        view={view}
                      />
                    </Selectable>
                  </div>
                ))}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
});

const TIMELINE_TITLE_W = ['w-4/5', 'w-11/12', 'w-3/4', 'w-2/3', 'w-5/6', 'w-[70%]'];
const TIMELINE_CAP_W = ['w-3/4', 'w-2/3', 'w-4/5', 'w-3/5', 'w-5/6', 'w-[65%]'];
const RELEASE_TITLE_W = ['w-2/5', 'w-1/2', 'w-1/3', 'w-[45%]', 'w-[38%]', 'w-[54%]'];

/** Splits a card-timeline placeholder count into sparse monthly groups (e.g.
 *  3 + 2) so the loading state echoes real month-grouped timelines rather than
 *  a dense 12-card catalog wall. */
function sparseGroups(count: number): { start: number; size: number }[] {
  if (count <= 3) return [{ start: 0, size: Math.max(1, count) }];
  const first = Math.min(3, Math.ceil(count / 2));
  return [
    { start: 0, size: first },
    { start: first, size: Math.min(3, count - first) },
  ];
}

/** Shared month-grouped timeline placeholder used by both the initial page
 *  skeleton (`UpdatesPanel`) and in-flight virtual chunks (`ChunkSkeleton`). */
export function TimelineSectionWaiting({ target, count }: { target: TargetType; count?: number }) {
  const ratio = target === 'v' ? COVER : target === 'c' ? PORTRAIT : undefined;

  if (!ratio) {
    const rows = count ?? 8;
    return (
      <div key="rows" className="flex flex-col gap-3" aria-hidden>
        <div className="flex items-center gap-3">
          <Placeholder className="h-3 w-16 rounded" />
          <span className="h-px flex-1 bg-white/5" />
        </div>
        <div className={surface('divide-y divide-white/5')}>
          {Array.from({ length: rows }, (_, i) => (
            <div key={i} className="flex items-center gap-3 px-3 py-2.5">
              <Placeholder className="hidden h-3 w-20 shrink-0 rounded sm:block" />
              <Placeholder className="hidden h-3 w-10 shrink-0 rounded sm:block" />
              <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                <Placeholder
                  className={cn('h-3.5 rounded', RELEASE_TITLE_W[i % RELEASE_TITLE_W.length])}
                />
                <Placeholder
                  className={cn('h-2.5 rounded', TIMELINE_CAP_W[i % TIMELINE_CAP_W.length])}
                />
              </div>
              <div className="ml-auto hidden shrink-0 items-center gap-1 sm:flex">
                <Placeholder className="h-3 w-4 rounded-sm" />
                <Placeholder className="h-3 w-4 rounded-sm" />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  const groups = sparseGroups(count ?? 5);

  return (
    <div key="grid" className="flex flex-col gap-6" aria-hidden>
      {groups.map(({ start, size }, g) => (
        <div key={g} className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <Placeholder className="h-3 w-16 rounded" />
            <span className="h-px flex-1 bg-white/5" />
          </div>
          <div className={TIMELINE_GRID}>
            {Array.from({ length: size }, (_, j) => {
              const i = start + j;
              return (
                <div key={i} className="flex min-w-0 flex-col gap-1">
                  <div className={surface('flex flex-col overflow-hidden')}>
                    <Placeholder
                      tone="well"
                      className={cn('w-full shrink-0 rounded-none', ratio)}
                    />
                    <div className="flex min-h-14 flex-col gap-1.5 p-2">
                      <Placeholder
                        className={cn('h-3 rounded', TIMELINE_TITLE_W[i % TIMELINE_TITLE_W.length])}
                      />
                      <div className="flex items-center gap-1.5">
                        <Placeholder className="h-2.5 w-14 rounded" />
                        <Placeholder className="h-2.5 w-8 rounded" />
                      </div>
                    </div>
                  </div>
                  <Placeholder
                    className={cn(
                      'mx-0.5 h-2.5 rounded',
                      TIMELINE_CAP_W[i % TIMELINE_CAP_W.length],
                    )}
                  />
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Placeholder geometry for an in-flight virtual timeline chunk. Pins its
 *  skeleton inside the viewport with `sticky` so jumping into the middle or
 *  bottom of a tall sparse chunk never lands on a blank void. */
export function ChunkSkeleton({
  target,
  count,
  minHeight,
}: {
  target: TargetType;
  count: number;
  minHeight: number;
}) {
  const shown = Math.max(1, Math.min(count, target === 'r' ? 8 : 5));

  return (
    <div
      data-chunk-loading
      style={{ minHeight }}
      aria-busy="true"
      aria-label="Loading timeline entries"
    >
      <div className="skeleton-stage sticky top-[calc(var(--header-h,3.25rem)+1rem)] sm:top-[calc(var(--header-h,3.25rem)+var(--controls-h,42px)+1.5rem)] lg:top-[calc(var(--controls-h,42px)+1.5rem)]">
        <TimelineSectionWaiting target={target} count={shown} />
      </div>
    </div>
  );
}

/** Inline retry panel when a single virtual timeline chunk fails to load. */
export function ChunkError({
  message,
  minHeight,
  onRetry,
}: {
  message: string;
  minHeight: number;
  onRetry: () => void;
}) {
  return (
    <div
      role="alert"
      style={{ minHeight: Math.min(minHeight, 180) }}
      className={surface('flex flex-col items-center justify-center gap-2 px-4 py-8 text-center')}
    >
      <p className="text-xs text-red-400">{message}</p>
      <button
        type="button"
        onClick={onRetry}
        className={actionButton({ tone: 'secondary', size: 'sm' })}
      >
        Retry
      </button>
    </div>
  );
}

/** Compact metadata & clickable source attribution beneath a VN or Character tile. */
function CardCaption({
  source,
  target,
  view,
  meta,
}: {
  source: TrackableType;
  target: TargetType;
  view: TimeView;
  meta: UpdateItem;
}) {
  const stamp =
    view === 'added' && meta.created
      ? `Added ${meta.created}`
      : view === 'recent_vn' && meta.date
        ? `VN ${meta.date}`
        : null;

  if (!stamp && meta.because.length === 0) return null;

  return (
    <div className="flex flex-col gap-0.5 px-0.5 text-2xs leading-snug text-muted">
      {stamp && <p className="tabular-nums text-muted">{stamp}</p>}
      {meta.because.length > 0 && (
        <ReasonLine
          source={source}
          target={target}
          reasons={meta.because}
          total={meta.total_reasons}
        />
      )}
    </div>
  );
}

/** A release timeline row: release title, its VN title(s), and matched source(s),
 *  all individually clickable without nesting links. */
function UpdateReleaseItem({
  row,
  meta,
  source,
  view,
}: {
  row: UpdateReleaseRow;
  meta: UpdateItem;
  source: TrackableType;
  view: TimeView;
}) {
  const { original } = usePrefs();
  const date = <span className="tabular-nums">{releaseDate(row.released)}</span>;
  const icons = [
    ...row.titles
      .slice(0, 4)
      .map(t => (
        <Icon
          key={`l-${t.lang}`}
          cls={iconOf('LANGUAGE', t.lang)}
          title={enumLabel('LANGUAGE', t.lang) + (t.mtl ? ' (machine translation)' : '')}
          className={t.mtl ? 'opacity-40' : undefined}
        />
      )),
    ...row.platforms
      .slice(0, 5)
      .map(p => <Icon key={p} cls={iconOf('PLATFORM', p)} title={enumLabel('PLATFORM', p)} />),
  ];

  // For v -> r the matched reason already names the source VN, so only show the
  // extra VN line when another source type (producer/staff/tag) drove the row.
  const vns = source === 'v' ? [] : (row.vns ?? []);

  return (
    <div className="flex items-baseline gap-3 px-3 py-2 transition-colors hover:bg-surface-hover">
      <span className="hidden w-24 shrink-0 text-xs text-muted sm:block">{date}</span>
      <span className="hidden w-14 shrink-0 text-xs sm:block">
        <AgeRating minage={row.minage} uncensored={row.uncensored ?? false} />
      </span>

      <div className={cn('min-w-0 flex-1', !row.official && 'opacity-65')}>
        <div className="truncate text-sm">
          <Link
            href={`/${row.id}`}
            className="text-white transition-colors hover:text-accent coarse:py-1"
          >
            <Name name={row.title} original={row.alttitle} fallback={row.id} />
          </Link>
          {row.patch && <span className="ml-1 text-xs text-muted">(patch)</span>}
          {!row.official && <span className="ml-1 text-xs text-muted">(unofficial)</span>}
          {row.freeware && <span className="ml-1 text-xs text-muted">(freeware)</span>}
        </div>

        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
          <span className="inline-flex flex-wrap items-center gap-2 sm:hidden">
            {date}
            <AgeRating minage={row.minage} uncensored={row.uncensored ?? false} />
            <span className="inline-flex items-center gap-1">{icons}</span>
          </span>

          {vns.length > 0 && (
            <span className="min-w-0 truncate">
              {vns.slice(0, 2).map((v, i) => (
                <span key={v.id}>
                  {i > 0 && ', '}
                  <Link
                    href={`/${v.id}`}
                    className="text-body transition-colors hover:text-accent coarse:py-1"
                  >
                    {display(v.title, v.alttitle, original) || v.id}
                  </Link>
                </span>
              ))}
              {vns.length > 2 && <span className="ml-1 text-subtle">+{vns.length - 2}</span>}
            </span>
          )}

          {meta.because.length > 0 && (
            <>
              {vns.length > 0 && (
                <span className="text-faint" aria-hidden>
                  ·
                </span>
              )}
              <ReasonLine
                source={source}
                target="r"
                reasons={meta.because}
                total={meta.total_reasons}
                inline
              />
            </>
          )}

          {view === 'added' && meta.created && (
            <>
              <span className="text-faint" aria-hidden>
                ·
              </span>
              <span className="tabular-nums text-muted">Added {meta.created}</span>
            </>
          )}
        </div>
      </div>

      <span className="hidden shrink-0 items-center gap-1 self-center sm:inline-flex">{icons}</span>
    </div>
  );
}

/** Shows up to 2 clickable matched source links plus "+N" with tooltip. */
function ReasonLine({
  source,
  target,
  reasons,
  total,
  inline = false,
}: {
  source: TrackableType;
  target: TargetType;
  reasons: UpdateReason[];
  total: number;
  inline?: boolean;
}) {
  const { original } = usePrefs();
  const shown = reasons.slice(0, 2);
  const extra = Math.max(0, total - shown.length);
  const restNames = reasons
    .slice(2)
    .map(r => reasonName(source, r, original))
    .join(', ');
  const prefix = reasonPrefix(source, target);

  const Tag = inline ? 'span' : 'p';

  return (
    <Tag className={cn('min-w-0', inline ? 'truncate' : 'line-clamp-2')}>
      <span className="mr-1 text-subtle">{prefix}</span>
      {shown.map((r, i) => {
        const qual = reasonDetail(source, target, r.detail);
        return (
          <span key={r.id}>
            {i > 0 && ', '}
            <Link
              href={`/${r.id}`}
              className="text-body transition-colors hover:text-accent hover:underline"
            >
              {reasonName(source, r, original)}
            </Link>
            {qual && <span className="ml-0.5 text-subtle">({qual})</span>}
          </span>
        );
      })}
      {extra > 0 && (
        <span className="ml-1 tabular-nums text-subtle" title={restNames || undefined}>
          +{extra}
        </span>
      )}
    </Tag>
  );
}
