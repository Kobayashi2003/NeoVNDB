/** Grouped timeline cards and release rows for /u/updates, each carrying
 *  clickable attribution links back to the matched collection items. */
'use client';

import { useEffect } from 'react';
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
import { Icon } from '@/components/ui/Icon';
import { Name } from '@/components/ui/Name';
import { Selectable } from '@/components/ui/Selection';
import { surface } from '@/components/ui/Surface';
import { useSelection } from '@/components/results/Collecting';
import { CharacterCard, VNCard } from '@/components/results/ResultCards';

// One column wider per tile than Results's 7-col grid so the 2-line clickable
// attribution caption under each card stays readable alongside the left sidebar.
const GRID =
  'grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6';

export type HydratedRow = VNRow | CharacterRow | UpdateReleaseRow;

export interface TimelineEntry {
  meta: UpdateItem;
  row: HydratedRow;
}

export function UpdateTimeline({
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
  const pageKey = entries.map(e => e.meta.id).join(',');
  const showing = selection?.showing;

  // Report all IDs on this page at once across every month group so
  // "Select this page" covers the whole page rather than only the last group.
  useEffect(() => {
    showing?.(pageKey ? pageKey.split(',') : []);
    return () => {
      showing?.([]);
    };
  }, [showing, pageKey]);

  const groups = groupEntries(entries, view);
  const grid = target !== 'r';

  return (
    <div className="flex flex-col gap-6">
      {groups.map(group => (
        <section key={group.key} className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <h2 className="shrink-0 text-xs font-semibold tabular-nums text-muted">
              {group.label}
            </h2>
            <span className="h-px flex-1 bg-white/5" aria-hidden />
          </div>

          {grid ? (
            <div className={GRID}>
              {group.entries.map(({ meta, row }) => (
                <div key={meta.id} className="flex min-w-0 flex-col gap-1">
                  <Selectable
                    active={!!selection}
                    on={!!selection?.chosen.includes(meta.id)}
                    grid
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
              {group.entries.map(({ meta, row }) => (
                <div key={meta.id}>
                  <Selectable
                    active={!!selection}
                    on={!!selection?.chosen.includes(meta.id)}
                    grid={false}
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
      ))}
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
      {stamp && <p className="tabular-nums text-muted/80">{stamp}</p>}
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
    <div className="flex items-baseline gap-3 px-3 py-2 transition-colors hover:bg-white/[0.03]">
      <span className="hidden w-24 shrink-0 text-xs text-muted sm:block">{date}</span>
      <span className="hidden w-14 shrink-0 text-xs sm:block">
        <AgeRating minage={row.minage} />
      </span>

      <div className={cn('min-w-0 flex-1', !row.official && 'opacity-65')}>
        <div className="truncate text-sm">
          <Link
            href={`/${row.id}`}
            className="text-white/95 transition-colors hover:text-accent coarse:py-1"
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
            <AgeRating minage={row.minage} />
            <span className="inline-flex items-center gap-1">{icons}</span>
          </span>

          {vns.length > 0 && (
            <span className="min-w-0 truncate">
              {vns.slice(0, 2).map((v, i) => (
                <span key={v.id}>
                  {i > 0 && ', '}
                  <Link
                    href={`/${v.id}`}
                    className="text-white/75 transition-colors hover:text-accent coarse:py-1"
                  >
                    {display(v.title, v.alttitle, original) || v.id}
                  </Link>
                </span>
              ))}
              {vns.length > 2 && <span className="ml-1 text-muted/70">+{vns.length - 2}</span>}
            </span>
          )}

          {meta.because.length > 0 && (
            <>
              {vns.length > 0 && (
                <span className="text-white/20" aria-hidden>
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
              <span className="text-white/20" aria-hidden>
                ·
              </span>
              <span className="tabular-nums text-muted/80">Added {meta.created}</span>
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
      <span className="mr-1 text-muted/70">{prefix}</span>
      {shown.map((r, i) => {
        const qual = reasonDetail(source, target, r.detail);
        return (
          <span key={r.id}>
            {i > 0 && ', '}
            <Link
              href={`/${r.id}`}
              className="text-white/80 transition-colors hover:text-accent hover:underline"
            >
              {reasonName(source, r, original)}
            </Link>
            {qual && <span className="ml-0.5 text-muted/70">({qual})</span>}
          </span>
        );
      })}
      {extra > 0 && (
        <span className="ml-1 tabular-nums text-muted/70" title={restNames || undefined}>
          +{extra}
        </span>
      )}
    </Tag>
  );
}
