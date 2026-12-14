/** The reader's dashboard: what came into their lists when, what those
 *  titles have in common, how they rated them, and what to read next. One row
 *  of choices scopes every section: which titles (every list, one list, or
 *  what they rated), over what stretch of time, counted by year, month or day.
 *  Picking a column in a chart narrows every other section to the titles under
 *  it, and the titles column beside the charts lists them. */
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { LayoutDashboard, TriangleAlert, X } from 'lucide-react';
import { list, vnStats, type VNStats } from '@/lib/api';
import { commas } from '@/lib/format';
import { LIST } from '@/lib/list';
import {
  bounds,
  buckets,
  calendar,
  defaultGrain,
  fromLists,
  grains,
  inRange,
  local,
  narrow,
  tally,
  years,
  MAX_IDS,
  type Detail,
  type Entry,
  type Facet,
  type Grain,
  type Picks,
  type Range,
} from '@/lib/dashboard';
import { enumLabel } from '@/lib/enums';
import { cn } from '@/lib/utils';
import { usePrefs } from '@/hooks/usePrefs';
import { useHoldings } from '@/hooks/useHoldings';
import { useSession } from '@/hooks/useSession';
import { SignInFirst } from '@/components/user/SignInFirst';
import { ChoiceMenu, type MenuChoice } from '@/components/ui/ChoiceMenu';
import { ControlLabel } from '@/components/ui/ControlLabel';
import { Segmented } from '@/components/ui/Segmented';
import { Callout } from '@/components/ui/Callout';
import { Notice, noticeAction } from '@/components/ui/Notice';
import { StickyBar } from '@/components/ui/StickyBar';
import { Placeholder, surface } from '@/components/ui/Surface';
import { Block, Plot } from '@/components/charts/Block';
import { Columns } from '@/components/charts/Columns';
import { Calendar } from './Calendar';
import { Summary } from './Summary';
import { Disagreements } from './Disagreements';
import { Recommendations } from './Recommendations';
import { TitleList } from './TitleList';
import {
  columnsOf,
  Languages,
  Lengths,
  MyRatings,
  ReleaseYears,
  StaffBlock,
  TagsBlock,
  TallyBlock,
} from './Facets';

const FIELDS = `${LIST.v.fields},olang`;
const CHUNK = 200;

const GRAIN: Record<Grain, string> = { year: 'Year', month: 'Month', day: 'Day' };

/** Two sections side by side from lg up, their surfaces stretched to the
 *  taller so the pair ends on one line. */
const PAIR =
  'grid gap-x-6 gap-y-8 lg:grid-cols-2 [&>section]:flex [&>section]:flex-col [&>section>:last-child]:flex-1 [&>section>:first-child]:min-h-7';

export function Dashboard() {
  const session = useSession();
  if (session.status === 'out') {
    return (
      <SignInFirst next="/u/dashboard" icon={LayoutDashboard} title="Your dashboard lives here">
        What you have added and rated, counted up, and what to read next.
      </SignInFirst>
    );
  }
  // Keep Board mounted across session === 'unknown' -> held === null so the
  // dashboard holds one continuous placeholder without double-fading.
  return <Board waiting={session.status !== 'in'} />;
}

function Board({ waiting }: { waiting: boolean }) {
  const { held, error, retry: retryHoldings } = useHoldings(!waiting);
  const { original, sexual } = usePrefs();
  const [source, setSource] = useState('all');
  const [range, setRange] = useState<Range>('all');
  // Null until the reader picks one: the grain then follows the range.
  const [chosen, setChosen] = useState<Grain | null>(null);
  const [picks, setPicks] = useState<Picks>({});
  const today = useMemo(() => new Date(), []);
  const [bar, setBar] = useElement();
  const barHeight = useHeight(bar);

  const ratings = useMemo(() => new Map(held?.rated.map(r => [r.id, r.rating]) ?? []), [held]);
  const entries = useMemo<Entry[]>(() => {
    if (!held) return [];
    if (source === 'rated')
      return held.rated.map(r => ({ id: r.id, at: local(r.rated_at), rating: r.rating }));
    const lists =
      source === 'all' ? held.lists : held.lists.filter(l => `list:${l.list.id}` === source);
    return fromLists(
      lists.map(l => l.marks),
      ratings,
    );
  }, [held, source, ratings]);
  const availableYears = useMemo(() => years(entries), [entries]);
  // Switching to a source without the previously picked year clamps back to
  // All time cleanly rather than leaving the Over menu blank.
  const activeRange: Range =
    range === 'all' || range === '12m' || availableYears.includes(Number(range)) ? range : 'all';
  const scope = useMemo(
    () => inRange(entries, activeRange, today).sort((a, b) => b.at.localeCompare(a.at)),
    [entries, activeRange, today],
  );
  const requested = useMemo(() => scope.slice(0, MAX_IDS).map(e => e.id), [scope]);
  const {
    details,
    answered,
    failed: failedDetails,
    error: detailsError,
    retry: retryDetails,
  } = useDetails(requested);
  const picked = useMemo(() => narrow(scope, details, picks), [scope, details, picks]);
  const ids = useMemo(() => picked.slice(0, MAX_IDS).map(e => e.id), [picked]);
  const { stats, stale, error: statsError, retry: retryStats } = useStats(ids);

  if (error) {
    return (
      <Notice
        icon={TriangleAlert}
        title="The dashboard could not be loaded"
        tone="trouble"
        actions={
          <>
            <button type="button" onClick={retryHoldings} className={noticeAction(true)}>
              Try again
            </button>
            <Link href="/" className={noticeAction()}>
              Front page
            </Link>
          </>
        }
      >
        {error}
      </Notice>
    );
  }
  if (!held) return <BoardWaiting key="waiting" />;
  if (held.lists.every(l => l.marks.length === 0) && held.rated.length === 0) {
    return (
      <Notice
        icon={LayoutDashboard}
        title="Nothing to count yet"
        actions={
          <Link href="/v" className={noticeAction(true)}>
            Browse visual novels
          </Link>
        }
      >
        Add visual novels to a list or rate them, and this fills in.
      </Notice>
    );
  }

  const grain =
    chosen && grains(activeRange).includes(chosen) ? chosen : defaultGrain(activeRange, entries);
  const pick =
    <F extends Facet>(facet: F) =>
    (value: Picks[F]) =>
      setPicks(now => ({ ...now, [facet]: value }));
  // Each chart counts what every pick but its own lets through.
  const without = (facet: Facet) => narrow(scope, details, picks, facet);
  const rowsOf = (entries: Entry[]) =>
    entries.map(e => details.get(e.id)).filter((d): d is Detail => !!d);
  const came = source === 'rated' ? 'Rated' : 'Added';
  const dates = without('added').map(e => e.at);
  const pending = (id: string) => !answered.has(id) && !failedDetails.has(id);
  const counting = stale || ids.some(pending);
  const requestedSet = new Set(requested);
  const rowState = (id: string) => {
    if (failedDetails.has(id)) return 'failed' as const;
    if (answered.has(id)) return 'unavailable' as const;
    if (!requestedSet.has(id)) return 'unloaded' as const;
    return 'loading' as const;
  };
  const waitingFor = (list: Entry[]) => {
    const asked = list.filter(e => requestedSet.has(e.id));
    return (
      asked.length > 0 && asked.some(e => pending(e.id)) && asked.every(e => !answered.has(e.id))
    );
  };
  const emptyStats = statsError || ids.length === 0;
  const released = without('released');
  const lengths = without('length');
  const langs = without('olang');

  const sources: MenuChoice<string>[] = [
    { value: 'all', label: 'Every list' },
    // What each holds, not what was read of it.
    ...held.lists.map(({ list: l }) => ({
      value: `list:${l.id}`,
      label: l.name,
      count: l.count,
      group: 'Lists',
    })),
    { value: 'rated', label: 'Rated', count: held.ratedCount },
  ];
  const ranges: MenuChoice<Range>[] = [
    { value: 'all', label: 'All time' },
    { value: '12m', label: 'The last 12 months' },
    ...availableYears.map(y => ({ value: `${y}` as Range, label: String(y), group: 'Years' })),
  ];

  return (
    <div
      key="board"
      className="flex flex-col gap-8"
      style={{ '--bar-h': `${barHeight}px` } as React.CSSProperties}
    >
      {/* Pinned from sm up, so the picks stay in sight while their effect is
          read further down; on a phone it would take a fifth of the screen. */}
      <StickyBar gapCancel="-mb-8" barRef={setBar} className="flex flex-col gap-1.5">
        <div className="flex min-h-7 flex-wrap items-center gap-x-4 gap-y-1">
          <div className="flex min-w-0 items-center gap-1">
            <ControlLabel>Titles</ControlLabel>
            <ChoiceMenu
              label="Titles"
              value={source}
              choices={sources}
              onChange={s => {
                setSource(s);
                setChosen(null);
                setPicks({});
              }}
            />
          </div>
          <div className="flex items-center gap-1">
            <ControlLabel>Over</ControlLabel>
            <ChoiceMenu
              label="Over"
              value={activeRange}
              choices={ranges}
              onChange={r => {
                setRange(r);
                setChosen(null);
                setPicks(now => ({ ...now, added: undefined }));
              }}
            />
          </div>
          <div className="flex items-center gap-1">
            <ControlLabel>By</ControlLabel>
            <Segmented
              label="Count by"
              value={grain}
              onChange={g => {
                setChosen(g);
                setPicks(now => ({ ...now, added: undefined }));
              }}
              options={grains(activeRange).map(g => ({ value: g, label: GRAIN[g] }))}
            />
          </div>
        </div>
        <Chips
          picks={picks}
          came={came}
          left={picked.length}
          of={scope.length}
          onClear={setPicks}
        />
      </StickyBar>

      {(detailsError || statsError) && (
        <Callout
          layout="banner"
          tone="warning"
          role="alert"
          onRetry={() => {
            if (detailsError) retryDetails();
            if (statsError) retryStats();
          }}
        >
          Some dashboard data could not be loaded.
        </Callout>
      )}

      {/* From xl the titles are a column beside the charts, pinned under the
          bar and scrolling on their own; below, they follow the charts. */}
      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start">
        <div className="flex min-w-0 flex-col gap-8">
          <Summary scope={picked} details={details} />
          {held.unread > 0 && (
            <p className="-mt-6 text-xs text-muted">
              Only the latest entries of a very long list are read: {commas(held.unread)} older{' '}
              {held.unread === 1 ? 'one is' : 'ones are'} not counted here.
            </p>
          )}
          {scope.length > MAX_IDS && (
            <p className="-mt-6 text-xs text-muted">
              What they have in common is counted over the latest {commas(MAX_IDS)}.
            </p>
          )}

          <Block
            title={came}
            table={{
              head: [GRAIN[grain], 'Titles'],
              rows:
                grain === 'day' ? days(dates) : buckets(dates, grain).map(b => [b.key, b.count]),
            }}
          >
            {/* Year and month are the same columns, moving; days are another
                chart, so that change settles in instead. */}
            <Plot view={grain === 'day' ? 'calendar' : 'columns'}>
              {grain === 'day' ? (
                <Calendar
                  weeks={calendar(dates, bounds(activeRange, today).to)}
                  unit="titles"
                  picked={picks.added}
                  onPick={pick('added')}
                />
              ) : (
                <Columns
                  data={columnsOf(dates, grain, bounds(activeRange, today))}
                  unit="titles"
                  label={`Titles by ${grain} ${came.toLowerCase()}`}
                  picked={picks.added}
                  onPick={pick('added')}
                />
              )}
            </Plot>
          </Block>

          <div className={PAIR}>
            <ReleaseYears
              rows={rowsOf(released)}
              waiting={waitingFor(released)}
              picked={picks.released}
              onPick={pick('released')}
            />
            <MyRatings scope={without('rating')} picked={picks.rating} onPick={pick('rating')} />
          </div>

          <div className={PAIR}>
            <Lengths
              rows={rowsOf(lengths)}
              waiting={waitingFor(lengths)}
              picked={picks.length}
              onPick={pick('length')}
            />
            <Languages
              rows={rowsOf(langs)}
              waiting={waitingFor(langs)}
              picked={picks.olang}
              onPick={pick('olang')}
            />
          </div>

          <Disagreements scope={picked} details={details} original={original} />

          <div
            aria-busy={counting}
            className={cn(PAIR, 'transition-opacity', counting && 'opacity-60')}
          >
            <TallyBlock
              title="Developers"
              tallies={stats?.developers ?? (emptyStats ? [] : undefined)}
              original={original}
            />
            <TallyBlock
              title="Publishers"
              tallies={stats?.publishers ?? (emptyStats ? [] : undefined)}
              original={original}
            />
          </div>
          <div
            aria-busy={counting}
            className={cn(PAIR, 'transition-opacity', counting && 'opacity-60')}
          >
            <StaffBlock staff={stats?.staff ?? (emptyStats ? {} : undefined)} original={original} />
            <TagsBlock
              tags={stats?.tags ?? (emptyStats ? {} : undefined)}
              original={original}
              sexual={sexual === 'explicit'}
            />
          </div>
        </div>

        <TitleList
          scope={picked}
          details={details}
          rowState={rowState}
          came={came}
          className="max-h-[36rem] xl:sticky xl:top-[calc(var(--header-h)+var(--bar-h)+1.5rem)] xl:max-h-[calc(100dvh-var(--header-h)-var(--bar-h)-2.5rem)]"
        />
      </div>

      <Recommendations scope={picked.slice(0, MAX_IDS)} held={held} details={details} />
    </div>
  );
}

const SUMMARY_VALUE_W = ['w-14', 'w-16', 'w-16', 'w-14', 'w-20'];
const WIDE_BARS = [24, 42, 68, 52, 86, 74, 96, 60, 48, 78];
const PAIR_BARS_LEFT = [20, 44, 66, 92, 70, 52, 34];
const PAIR_BARS_RIGHT = [18, 32, 58, 84, 96, 62, 40];
const TITLE_ROW_W = ['w-4/5', 'w-11/12', 'w-2/3', 'w-3/4', 'w-5/6', 'w-[70%]'];

function ChartBlockWaiting({ bars, ticks = 5 }: { bars: number[]; ticks?: number }) {
  return (
    <div className="flex flex-col">
      <div className="mb-3 flex min-h-7 items-center gap-2.5">
        <span className="h-4 w-1 shrink-0 rounded-full bg-accent/55" />
        <Placeholder className="h-4 w-28 rounded" />
        <Placeholder className="ml-auto h-7 w-7 rounded-full" />
      </div>
      <div className={surface('flex h-56 flex-col justify-between gap-2 p-4')}>
        <div className="flex items-center justify-between">
          <Placeholder className="h-2.5 w-20 rounded" />
          <Placeholder className="h-2.5 w-12 rounded" />
        </div>
        <div className="flex flex-1 items-end gap-2 border-b border-white/10 px-1 pt-2">
          {bars.map((pct, i) => (
            <div key={i} className="flex h-full flex-1 items-end">
              <Placeholder
                className="mx-auto w-full max-w-8 rounded-b-none rounded-t"
                style={{ height: `${pct}%` }}
              />
            </div>
          ))}
        </div>
        <div className="flex items-center justify-between px-1">
          {Array.from({ length: ticks }, (_, i) => (
            <Placeholder key={i} className="h-2.5 w-8 rounded" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** The board before the reader's lists are in: the picks' row with its real
 *  labels, the summary metrics and fanned cover silhouettes, structured chart
 *  cards, and the titles column beside them. */
function BoardWaiting() {
  return (
    <div className="skeleton-stage flex flex-col gap-8" aria-hidden>
      <div className="flex min-h-10 flex-wrap items-center gap-x-4 gap-y-1 py-1.5">
        {[
          { label: 'Titles', width: 'w-28' },
          { label: 'Over', width: 'w-24' },
          { label: 'By', width: 'w-36' },
        ].map(({ label, width }) => (
          <div key={label} className="flex items-center gap-1">
            <ControlLabel>{label}</ControlLabel>
            <Placeholder className={cn('h-7 rounded-full', width)} />
          </div>
        ))}
      </div>
      <div className="grid grid-cols-1 gap-8 xl:grid-cols-[minmax(0,1fr)_19rem] xl:items-start">
        <div className="flex min-w-0 flex-col gap-8">
          <div
            className={surface(
              'flex flex-col gap-5 p-4 sm:p-5 lg:flex-row lg:items-center lg:justify-between',
            )}
          >
            <div className="grid min-w-0 grid-cols-3 gap-x-4 gap-y-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.45fr)] sm:gap-x-0 lg:flex-1">
              {SUMMARY_VALUE_W.map((w, i) => (
                <div
                  key={i}
                  className={cn(
                    'flex flex-col gap-2 sm:px-5 sm:first:pl-0',
                    i > 0 && 'sm:border-l sm:border-white/10',
                    i === SUMMARY_VALUE_W.length - 1 && 'col-span-2 sm:col-span-1',
                  )}
                >
                  <Placeholder className={cn('h-7 rounded', w)} />
                  <Placeholder className="h-3 w-16 rounded" />
                </div>
              ))}
            </div>
            <div className="isolate flex shrink-0">
              {Array.from({ length: 7 }, (_, i) => (
                <Placeholder
                  key={i}
                  tone="well"
                  style={{ zIndex: 7 - i }}
                  className="-ml-7 aspect-[2/3] w-14 rounded-md shadow-[0_0_0_2px_var(--surface-solid)] first:ml-0 sm:-ml-8 sm:w-16"
                />
              ))}
            </div>
          </div>

          <ChartBlockWaiting bars={WIDE_BARS} ticks={6} />
          <div className={PAIR}>
            <ChartBlockWaiting bars={PAIR_BARS_LEFT} ticks={4} />
            <ChartBlockWaiting bars={PAIR_BARS_RIGHT} ticks={4} />
          </div>
        </div>

        <div className="hidden flex-col xl:flex">
          <div className="mb-3 flex min-h-7 items-center gap-2.5">
            <span className="h-4 w-1 shrink-0 rounded-full bg-accent/55" />
            <Placeholder className="h-4 w-16 rounded" />
            <Placeholder className="ml-auto h-7 w-28 rounded-full" />
          </div>
          <div className={surface('overflow-hidden')}>
            <div className="border-b border-white/5 bg-surface-solid px-3 py-1.5">
              <Placeholder className="h-2.5 w-14 rounded" />
            </div>
            {Array.from({ length: 9 }, (_, i) => (
              <div
                key={i}
                className="flex h-14 items-center gap-2.5 border-b border-white/5 px-3 last:border-0"
              >
                <Placeholder tone="well" className="aspect-[2/3] w-8 shrink-0 rounded" />
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <Placeholder className={cn('h-3 rounded', TITLE_ROW_W[i % TITLE_ROW_W.length])} />
                  <div className="flex items-center gap-2">
                    <Placeholder className="h-2.5 w-8 rounded" />
                    <Placeholder className="ml-auto h-2.5 w-16 rounded" />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A callback ref, as state: the element mounts only once the data is in, after
 *  an effect keyed on a plain ref would have run and found nothing. */
function useElement() {
  return useState<HTMLDivElement | null>(null);
}

/** The height of `el`, kept current as that changes. */
function useHeight(el: HTMLElement | null): number {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!el) return;
    const seen = new ResizeObserver(() => setHeight(el.offsetHeight));
    seen.observe(el);
    return () => seen.disconnect();
  }, [el]);
  return height;
}

/** Titles fetched for the ids in scope, a chunk at a time, kept across changes
 *  of scope so going back to one costs nothing. Failed chunks are recorded so
 *  charts stop spinning and can be retried on demand. */
function useDetails(ids: string[]): {
  details: Map<string, Detail>;
  answered: Set<string>;
  failed: Set<string>;
  error: boolean;
  retry: () => void;
} {
  // What came back, and what was asked and answered: an id the read API does
  // not return (held back in all-ages mode, or gone from vndb) is answered
  // too, and nothing is still being counted for it.
  const [known, setKnown] = useState(() => ({
    details: new Map<string, Detail>(),
    answered: new Set<string>(),
    failed: new Set<string>(),
  }));
  const [attempt, setAttempt] = useState(0);
  const asked = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const missing = ids.filter(id => !asked.current.has(id));
    for (const id of missing) asked.current.add(id);
    for (let i = 0; i < missing.length; i += CHUNK) {
      const chunk = missing.slice(i, i + CHUNK);
      list<Detail>('vn', { fields: FIELDS, filters: { id: chunk.join(',') } }).then(
        page => {
          if (!mounted.current) return;
          setKnown(now => {
            const details = new Map(now.details);
            for (const row of page.results) details.set(row.id, row);
            const failed = new Set(now.failed);
            for (const id of chunk) failed.delete(id);
            return { details, answered: new Set([...now.answered, ...chunk]), failed };
          });
        },
        () => {
          for (const id of chunk) asked.current.delete(id);
          if (!mounted.current) return;
          setKnown(now => ({ ...now, failed: new Set([...now.failed, ...chunk]) }));
        },
      );
    }
  }, [ids, attempt]);
  const retry = () => {
    setKnown(now => (now.failed.size ? { ...now, failed: new Set() } : now));
    setAttempt(n => n + 1);
  };
  return {
    details: known.details,
    answered: known.answered,
    failed: known.failed,
    error: ids.some(id => known.failed.has(id)),
    retry,
  };
}

/** What the titles in scope have in common; the last answer stays up, marked
 *  stale, while the next is asked for. A failure settles `stale` and surfaces
 *  an error with retry rather than stranding rankings on skeletons. */
function useStats(ids: string[]): {
  stats: VNStats | null;
  stale: boolean;
  error: boolean;
  retry: () => void;
} {
  const key = ids.join(',');
  const [attempt, setAttempt] = useState(0);
  const [held, setHeld] = useState<{
    key: string;
    attempt: number;
    stats: VNStats | null;
    error: boolean;
  } | null>(null);
  useEffect(() => {
    if (!key) return;
    let live = true;
    vnStats(key.split(','), 10).then(
      stats => live && setHeld({ key, attempt, stats, error: false }),
      () => live && setHeld(now => ({ key, attempt, stats: now?.stats ?? null, error: true })),
    );
    return () => {
      live = false;
    };
  }, [key, attempt]);
  const retry = () => setAttempt(n => n + 1);
  if (!key) return { stats: null, stale: false, error: false, retry };
  const settled = held?.key === key && held?.attempt === attempt;
  return {
    stats: held?.stats ?? null,
    stale: !settled,
    error: settled ? held.error : false,
    retry,
  };
}

/** The picks in force, each a chip that drops it, and how many titles they
 *  leave. */
function Chips({
  picks,
  came,
  left,
  of,
  onClear,
}: {
  picks: Picks;
  came: string;
  left: number;
  of: number;
  onClear: (next: Picks) => void;
}) {
  const named: [Facet, string][] = [];
  if (picks.added) named.push(['added', `${came} ${picks.added}`]);
  if (picks.released) named.push(['released', `Released ${picks.released}`]);
  if (picks.rating) named.push(['rating', `Rated ★${picks.rating}`]);
  if (picks.length) named.push(['length', enumLabel('LENGTH', picks.length)]);
  if (picks.olang) named.push(['olang', `In ${enumLabel('LANGUAGE', picks.olang)}`]);
  if (named.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="mr-1 text-xs tabular-nums text-muted" aria-live="polite">
        <strong className="font-semibold text-white">{commas(left)}</strong> of {commas(of)} titles
      </span>
      {named.map(([facet, label]) => (
        <button
          key={facet}
          type="button"
          onClick={() => onClear({ ...picks, [facet]: undefined })}
          aria-label={`Stop narrowing to ${label}`}
          className="flex items-center gap-1 rounded-full border border-accent/40 bg-accent/10 py-0.5 pl-2.5 pr-1.5 text-xs text-white transition-colors hover:border-accent"
        >
          {label}
          <X className="size-3 text-muted" aria-hidden />
        </button>
      ))}
      {named.length > 1 && (
        <button
          type="button"
          onClick={() => onClear({})}
          className="px-1.5 text-xs text-muted transition-colors hover:text-white"
        >
          Clear all
        </button>
      )}
    </div>
  );
}

function days(dates: string[]): [string, number][] {
  return tally(dates.map(d => d.slice(0, 10)))
    .map(t => [t.value, t.count] as [string, number])
    .sort((a, b) => b[0].localeCompare(a[0]));
}
