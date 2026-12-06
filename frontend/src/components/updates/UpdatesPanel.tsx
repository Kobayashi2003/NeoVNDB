/** One collection-based update feed (/u/updates/[scope]). Lives inside
 *  UpdatesFrame so switching sources keeps the sidebar mounted and redraws only
 *  this panel. Every filter stays in the URL. */
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, SearchX, TriangleAlert } from 'lucide-react';
import { ApiError, list as fetchList, updates, type UpdatesPage } from '@/lib/api';
import { MAX_IDS } from '@/lib/dashboard';
import { enumLabel } from '@/lib/enums';
import { UPDATES_RELEASE_ROW } from '@/lib/fields';
import { commas } from '@/lib/format';
import { one, withParams, type Params } from '@/lib/href';
import { LIST, PAGE_SIZE } from '@/lib/list';
import { rowKeys } from '@/lib/rowKeys';
import {
  allLabel,
  DATE_PRECISIONS,
  localToday,
  PRODUCER_ROLES,
  RELEASE_LANG_CODES,
  resolveUpdatesState,
  scopePath,
  sourceNoun,
  STAFF_ROLES,
  TARGETS_FOR,
  viewsFor,
  type DatePrecision,
  type SourceRole,
  type TargetType,
  type TimeView,
  type TrackableType,
  type UpdateScope,
  type UpdatesState,
} from '@/lib/updates';
import { errorText, items as fetchCollectionItems, type Collection } from '@/lib/user';
import { still } from '@/lib/viewTransitions';
import { useCollections } from '@/hooks/useCollections';
import { useNavigate } from '@/hooks/useNavigate';
import { usePrefs } from '@/hooks/usePrefs';
import { useSession } from '@/hooks/useSession';
import { ChoiceMenu, type MenuChoice } from '@/components/ui/ChoiceMenu';
import { ControlLabel } from '@/components/ui/ControlLabel';
import { Notice, noticeAction } from '@/components/ui/Notice';
import { pill } from '@/components/ui/Pill';
import { StickyBar } from '@/components/ui/StickyBar';
import { Placeholder } from '@/components/ui/Surface';
import { TabBar } from '@/components/ui/TabBar';
import { Collecting, SelectToggle } from '@/components/results/Collecting';
import { Pagination } from '@/components/results/Pagination';
import { ResultsWaiting } from '@/components/results/Results';
import { UpdatesPicker } from './UpdatesSidebar';
import { UpdateTimeline, type HydratedRow, type TimelineEntry } from './UpdateCards';

/** Cached IDs read from one collection, keyed by `${list.id}:${list.count}` so
 *  switching views/filters never re-fetches unchanged collections. */
interface CachedList {
  ids: string[];
  total: number;
}

interface FeedResult {
  key: string;
  source: TrackableType;
  target: TargetType;
  view: TimeView;
  dates: DatePrecision;
  entries: TimelineEntry[];
  count: number;
  sourceCount: number;
  sourceTruncated: boolean;
  excludeTruncated: boolean;
}

function initialPlaceholderType(scope: UpdateScope, params: Params): TargetType {
  const target = one(params, 'target');
  if (target === 'r' || target === 'c' || target === 'v') return target;
  if (scope.kind === 'all') {
    if (scope.source === 'v') return 'r';
    if (scope.source === 'i') return 'c';
  }
  return 'v';
}

function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return errorText(err);
}

export function UpdatesPanel({ scope, params }: { scope: UpdateScope; params: Params }) {
  const signedIn = useSession().status === 'in';
  const { lists, error: listsError } = useCollections(signedIn);

  if (!signedIn || (lists === null && !listsError)) {
    return <UpdatesBodyWaiting type={initialPlaceholderType(scope, params)} />;
  }

  if (listsError && !lists) {
    return (
      <Notice icon={TriangleAlert} title="Your collections could not be loaded" tone="trouble">
        {listsError}
      </Notice>
    );
  }

  const state = resolveUpdatesState(lists ?? [], scope, params);
  if (!state) {
    return (
      <Notice
        icon={SearchX}
        title="No such update feed"
        actions={
          <Link href="/u/updates" className={noticeAction(true)}>
            All updates
          </Link>
        }
      >
        It may have been deleted, belong to another account, or hold a type that cannot be tracked.
      </Notice>
    );
  }

  return <UpdatesBody lists={lists!} scope={scope} state={state} params={params} />;
}

function UpdatesBodyWaiting({ type }: { type: string }) {
  return (
    <div className="flex flex-col gap-4" aria-hidden>
      <Placeholder className="h-8 w-48" />
      <Placeholder className="h-7 w-72 max-w-full rounded-full" />
      <ResultsWaiting type={type} />
    </div>
  );
}

function UpdatesBody({
  lists,
  scope,
  state,
  params,
}: {
  lists: Collection[];
  scope: UpdateScope;
  state: UpdatesState;
  params: Params;
}) {
  const navigate = useNavigate();
  const { spoiler } = usePrefs();
  const today = useMemo(() => localToday(), []);
  const path = scopePath(scope);

  // Cache per collection id + item count within this page session.
  const listCache = useRef(new Map<string, Promise<CachedList>>());

  const [held, setHeld] = useState<FeedResult | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);

  const sourceLists = useMemo(
    () =>
      state.listId !== null
        ? lists.filter(l => l.id === state.listId)
        : lists.filter(l => l.type === state.source),
    [lists, state.listId, state.source],
  );

  const ownedTargetLists = useMemo(
    () => lists.filter(l => l.type === state.target && l.count > 0),
    [lists, state.target],
  );

  const sourceSig = sourceLists.map(l => `${l.id}:${l.count}`).join(',');
  const ownedSig = state.hideOwned ? ownedTargetLists.map(l => `${l.id}:${l.count}`).join(',') : '';

  const want = [
    sourceSig,
    ownedSig,
    state.source,
    state.target,
    state.view,
    state.dates,
    state.role,
    state.direct ? '1' : '0',
    spoiler,
    state.official ? '1' : '0',
    state.noMtl ? '1' : '0',
    state.lang,
    state.hideOwned ? '1' : '0',
    state.page,
    today,
  ].join('|');

  useEffect(() => {
    let live = true;

    const readList = (col: Collection): Promise<CachedList> => {
      if (col.count === 0) return Promise.resolve({ ids: [], total: 0 });
      const cacheKey = `${col.id}:${col.count}`;
      const hit = listCache.current.get(cacheKey);
      if (hit) return hit;
      const req = fetchCollectionItems(col.id, { sort: 'added', ascending: false }).then(
        res => ({ ids: res.items.map(m => m.id), total: res.count }),
        err => {
          listCache.current.delete(cacheKey);
          throw err;
        },
      );
      listCache.current.set(cacheKey, req);
      return req;
    };

    (async () => {
      const sourceReads = await Promise.all(sourceLists.map(readList));
      const allSourceIds = [...new Set(sourceReads.flatMap(r => r.ids))];
      const sourceTruncated =
        allSourceIds.length > MAX_IDS || sourceReads.some(r => r.total > r.ids.length);
      const sourceIds = allSourceIds.slice(0, MAX_IDS);

      if (sourceIds.length === 0) {
        return {
          key: want,
          source: state.source,
          target: state.target,
          view: state.view,
          dates: state.dates,
          entries: [],
          count: 0,
          sourceCount: 0,
          sourceTruncated: false,
          excludeTruncated: false,
        } satisfies FeedResult;
      }

      let excludeIds: string[] | undefined;
      let excludeTruncated = false;
      if (state.hideOwned && ownedTargetLists.length > 0) {
        const ownedReads = await Promise.all(ownedTargetLists.map(readList));
        const allOwned = [...new Set(ownedReads.flatMap(r => r.ids))];
        excludeTruncated =
          allOwned.length > MAX_IDS || ownedReads.some(r => r.total > r.ids.length);
        if (allOwned.length > 0) excludeIds = allOwned.slice(0, MAX_IDS);
      }

      const feed: UpdatesPage = await updates({
        source: state.source,
        target: state.target,
        ids: sourceIds,
        exclude: excludeIds,
        view: state.view,
        dates: state.view === 'upcoming' ? state.dates : undefined,
        today,
        role: state.role,
        direct: state.direct || undefined,
        spoiler,
        official: state.official || undefined,
        no_mtl: state.noMtl || undefined,
        lang: state.lang || undefined,
        page: state.page,
        limit: PAGE_SIZE,
      });

      if (feed.results.length === 0) {
        const last = Math.max(1, Math.ceil(feed.count / PAGE_SIZE));
        if (state.page > last && feed.count > 0) {
          if (live) {
            navigate.replace(withParams(path, params, { page: last === 1 ? null : String(last) }));
          }
          return null;
        }
        return {
          key: want,
          source: state.source,
          target: state.target,
          view: state.view,
          dates: state.dates,
          entries: [],
          count: feed.count,
          sourceCount: sourceIds.length,
          sourceTruncated,
          excludeTruncated,
        } satisfies FeedResult;
      }

      const fields = state.target === 'r' ? UPDATES_RELEASE_ROW : LIST[state.target].fields;
      const hydrated = await fetchList<HydratedRow>(LIST[state.target].type, {
        fields,
        filters: { id: feed.results.map(item => item.id).join(',') },
      });
      const byId = new Map(hydrated.results.map(r => [r.id, r]));
      const entries: TimelineEntry[] = feed.results
        .map(meta => {
          const row = byId.get(meta.id);
          return row ? { meta, row } : null;
        })
        .filter((e): e is TimelineEntry => e !== null);

      return {
        key: want,
        source: state.source,
        target: state.target,
        view: state.view,
        dates: state.dates,
        entries,
        count: feed.count,
        sourceCount: sourceIds.length,
        sourceTruncated,
        excludeTruncated,
      } satisfies FeedResult;
    })().then(
      got => {
        if (!live || !got) return;
        setHeld(got);
        setError(null);
      },
      err => {
        if (live) setError({ key: want, message: messageOf(err) });
      },
    );

    return () => {
      live = false;
    };
    // `want` captures every request input; sourceLists/ownedTargetLists/params mirror it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);

  const setQuery = (patch: Record<string, string | null>) => {
    navigate.push(withParams(path, params, { ...patch, page: null }));
  };

  const activeList = state.listId !== null ? lists.find(l => l.id === state.listId) : undefined;
  const heading = activeList ? activeList.name : allLabel(state.source);
  const targets = TARGETS_FOR[state.source];
  const views = viewsFor(state.target);
  const stale = !!held && held.key !== want;
  const activeError = error?.key === want ? error.message : null;

  const langChoices: MenuChoice<string>[] = useMemo(
    () => [
      { value: '', label: 'Any' },
      ...RELEASE_LANG_CODES.map(code => ({ value: code, label: enumLabel('LANGUAGE', code) })),
    ],
    [],
  );

  const hasFilters =
    state.view === 'upcoming' ||
    state.source === 'p' ||
    (state.source === 's' && state.target !== 'c') ||
    state.source === 'g' ||
    state.source === 'i' ||
    state.target === 'r' ||
    ownedTargetLists.length > 0;

  if (!held && !activeError) {
    return <UpdatesBodyWaiting type={state.target} />;
  }

  return (
    <Collecting type={state.target}>
      <div className="flex flex-col gap-4">
        <div style={still(`head${path}`)} className="relative z-30 flex flex-col gap-3">
          {/* Heading row */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex min-w-0 items-baseline gap-3">
              <h1 className="truncate text-xl font-bold sm:text-2xl">{heading}</h1>
              {held && !stale && (
                <span className="shrink-0 text-sm tabular-nums text-muted">
                  {commas(held.count)}
                </span>
              )}
              {held && !stale && held.sourceCount > 0 && (
                <span className="hidden shrink-0 text-xs tabular-nums text-muted/70 sm:inline">
                  from {commas(held.sourceCount)} {sourceNoun(held.source, held.sourceCount)}
                </span>
              )}
            </div>

            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
              <UpdatesPicker lists={lists} current={scope} className="lg:hidden" />
              {activeList && (
                <Link
                  href={`/u/collections/${activeList.id}`}
                  className="flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs text-muted transition-colors hover:bg-white/10 hover:text-white"
                >
                  View collection
                  <ArrowUpRight className="icon-text h-3.5 w-3.5" aria-hidden />
                </Link>
              )}
              {held && held.entries.length > 0 && <SelectToggle />}
            </div>
          </div>

          {/* Primary target tabs, matching producer / staff / tag pages */}
          {targets.length > 1 && (
            <TabBar
              tabs={targets}
              active={state.target}
              onChange={next => {
                const t = next as TargetType;
                const nextViews = viewsFor(t);
                const keepView = nextViews.some(v => v.value === state.view);
                setQuery({
                  target: t === targets[0].value ? null : t,
                  view: keepView ? (state.view === nextViews[0].value ? null : state.view) : null,
                  dates: null,
                  role: t === 'c' ? null : state.role === 'all' ? null : state.role,
                  official: t === 'r' && state.official ? '1' : null,
                  nomtl: t === 'r' && state.noMtl ? '1' : null,
                  lang: t === 'r' && state.lang ? state.lang : null,
                });
              }}
            />
          )}
        </div>

        {/* View & contextual filter toolbar, pinned onto a frosted bar as you scroll */}
        <StickyBar column style={still(`controls${path}`)}>
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <div
              className="flex flex-wrap items-center gap-1"
              role="radiogroup"
              aria-label="Timeline"
              onKeyDown={rowKeys({ choose: true })}
            >
              <ControlLabel>View</ControlLabel>
              {views.map(v => {
                const here = state.view === v.value;
                return (
                  <button
                    key={v.value}
                    type="button"
                    role="radio"
                    aria-checked={here}
                    onClick={() =>
                      setQuery({
                        view: v.value === views[0].value ? null : v.value,
                        dates:
                          v.value === 'upcoming' && state.dates !== 'known' ? state.dates : null,
                      })
                    }
                    className={pill({ tone: here ? 'on' : 'quiet', className: 'px-2.5' })}
                  >
                    {v.label}
                  </button>
                );
              })}
            </div>

            {hasFilters && (
              <div className="flex flex-wrap items-center gap-1">
                <ControlLabel>Filter</ControlLabel>

                {state.view === 'upcoming' && (
                  <ChoiceMenu<DatePrecision>
                    label="Dates"
                    prefix="Dates:"
                    value={state.dates}
                    tone={state.dates === 'known' ? 'quiet' : 'on'}
                    choices={DATE_PRECISIONS}
                    onChange={next => setQuery({ dates: next === 'known' ? null : next })}
                  />
                )}

                {state.source === 'p' && (
                  <ChoiceMenu<SourceRole>
                    label="Producer role"
                    value={state.role}
                    tone={state.role === 'all' ? 'quiet' : 'on'}
                    choices={PRODUCER_ROLES}
                    onChange={next => setQuery({ role: next === 'all' ? null : next })}
                  />
                )}

                {state.source === 's' && state.target !== 'c' && (
                  <ChoiceMenu<SourceRole>
                    label="Staff credit"
                    value={state.role}
                    tone={state.role === 'all' ? 'quiet' : 'on'}
                    choices={STAFF_ROLES}
                    onChange={next => setQuery({ role: next === 'all' ? null : next })}
                  />
                )}

                {(state.source === 'g' || state.source === 'i') && (
                  <FilterToggle
                    active={state.direct}
                    label="Direct only"
                    title="Only direct assignments, excluding child tags or traits"
                    onClick={() => setQuery({ direct: state.direct ? null : '1' })}
                  />
                )}

                {state.target === 'r' && (
                  <>
                    <FilterToggle
                      active={state.official}
                      label="Official only"
                      onClick={() => setQuery({ official: state.official ? null : '1' })}
                    />
                    <FilterToggle
                      active={state.noMtl}
                      label="Hide MTL"
                      title="Exclude machine-translated releases"
                      onClick={() => setQuery({ nomtl: state.noMtl ? null : '1' })}
                    />
                    <ChoiceMenu<string>
                      label="Release language"
                      prefix="Language:"
                      value={state.lang}
                      tone={state.lang ? 'on' : 'quiet'}
                      choices={langChoices}
                      onChange={next => setQuery({ lang: next || null })}
                    />
                  </>
                )}

                {ownedTargetLists.length > 0 && (
                  <FilterToggle
                    active={state.hideOwned}
                    label="Hide saved"
                    title="Hide entries already in your collections"
                    onClick={() => setQuery({ hide: state.hideOwned ? null : '1' })}
                  />
                )}
              </div>
            )}
          </div>
        </StickyBar>

        {held?.sourceTruncated && (
          <p className="text-xs text-muted">
            Tracking the latest {commas(MAX_IDS)} {sourceNoun(held.source, MAX_IDS)} (API limit).
          </p>
        )}
        {held?.excludeTruncated && (
          <p className="text-xs text-muted">
            Hiding up to the latest {commas(MAX_IDS)} saved entries.
          </p>
        )}
        {activeError && (
          <p role="alert" className="text-xs text-red-400">
            {activeError}
          </p>
        )}

        {!held ? (
          !activeError && <ResultsWaiting type={state.target} />
        ) : held.sourceCount === 0 ? (
          <p data-results data-stale={stale || undefined} className="py-10 text-sm text-muted">
            {activeList
              ? 'This collection is empty.'
              : `Your ${LIST[held.source].label.toLowerCase()} collections are empty.`}{' '}
            <Link href={`/${held.source}`} className="text-accent hover:underline">
              Browse {LIST[held.source].label.toLowerCase()}
            </Link>{' '}
            to add some.
          </p>
        ) : held.entries.length === 0 ? (
          <EmptyTimeline view={held.view} dates={held.dates} stale={stale} onQuery={setQuery} />
        ) : (
          <div
            key="results"
            data-results
            data-stale={stale || undefined}
            className="animate-swap-in flex flex-col gap-6"
          >
            <UpdateTimeline
              source={held.source}
              target={held.target}
              view={held.view}
              entries={held.entries}
            />
            <Pagination
              path={path}
              params={params}
              page={state.page}
              count={held.count}
              pageSize={PAGE_SIZE}
              gapCancel="-mt-6"
            />
          </div>
        )}
      </div>
    </Collecting>
  );
}

function FilterToggle({
  active,
  label,
  title,
  onClick,
}: {
  active: boolean;
  label: string;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={
        active
          ? 'inline-flex h-7 shrink-0 items-center gap-1 rounded-full bg-accent/15 px-3 text-xs font-medium text-accent transition-colors hover:bg-accent/25'
          : pill({ tone: 'quiet', className: 'shrink-0' })
      }
    >
      {label}
    </button>
  );
}

function EmptyTimeline({
  view,
  dates,
  stale,
  onQuery,
}: {
  view: TimeView;
  dates: DatePrecision;
  stale: boolean;
  onQuery: (patch: Record<string, string | null>) => void;
}) {
  if (view === 'upcoming' && dates !== 'all') {
    return (
      <p data-results data-stale={stale || undefined} className="py-10 text-sm text-muted">
        Nothing upcoming matches the current date precision.{' '}
        <button
          type="button"
          onClick={() => onQuery({ dates: 'all' })}
          className="text-accent hover:underline"
        >
          Include TBA
        </button>{' '}
        or switch to{' '}
        <button
          type="button"
          onClick={() => onQuery({ view: 'recent', dates: null })}
          className="text-accent hover:underline"
        >
          Recent
        </button>
        .
      </p>
    );
  }
  return (
    <p data-results data-stale={stale || undefined} className="py-10 text-sm text-muted">
      Nothing matched these filters.
    </p>
  );
}
