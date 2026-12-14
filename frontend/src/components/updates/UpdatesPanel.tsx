/** One collection-based update feed (/u/updates/[scope]). Lives inside
 *  UpdatesFrame so switching sources keeps the sidebar mounted and redraws only
 *  this panel. Every filter stays in the URL; timeline browsing uses chunked
 *  virtualization with a right-edge Year Scrubber. */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, SearchX, TriangleAlert } from 'lucide-react';
import type { UpdateBucket } from '@/lib/api';
import { MAX_IDS } from '@/lib/dashboard';
import { commas } from '@/lib/format';
import { withParams, type Params } from '@/lib/href';
import { LIST } from '@/lib/list';
import {
  allLabel,
  resolveUpdatesState,
  scopePath,
  sourceNoun,
  TARGETS_FOR,
  viewsFor,
  type DatePrecision,
  type TargetType,
  type TimeView,
  type UpdateScope,
  type UpdatesState,
} from '@/lib/updates';
import type { Collection } from '@/lib/user';
import { still } from '@/lib/viewTransitions';
import { refreshCollections, useCollections } from '@/hooks/useCollections';
import { useNavigate } from '@/hooks/useNavigate';
import { useSession } from '@/hooks/useSession';
import { Callout } from '@/components/ui/Callout';
import { Notice, noticeAction } from '@/components/ui/Notice';
import { pill } from '@/components/ui/Pill';
import { TabBar } from '@/components/ui/TabBar';
import { Collecting } from '@/components/results/Collecting';
import { TimelineSectionWaiting } from './UpdateCards';
import { UpdatesControls } from './UpdatesControls';
import { UpdatesScrubber } from './UpdatesScrubber';
import { UpdatesPicker } from './UpdatesSidebar';
import { UpdateTimeline, type TimelineHandle } from './UpdateTimeline';
import { useUpdatesFeed } from './useUpdatesFeed';

export function UpdatesPanel({ scope, params }: { scope: UpdateScope; params: Params }) {
  const signedIn = useSession().status === 'in';
  const { lists, error: listsError } = useCollections(signedIn);

  if (signedIn && listsError && !lists) {
    return (
      <Notice
        icon={TriangleAlert}
        title="Your collections could not be loaded"
        tone="trouble"
        actions={
          <button
            type="button"
            onClick={() => void refreshCollections()}
            className={noticeAction(true)}
          >
            Try again
          </button>
        }
      >
        {listsError}
      </Notice>
    );
  }

  // `scope.kind === 'all'` encodes the source type in the URL, so its shell
  // resolves immediately once signed in; numeric collection scopes wait for
  // `lists` rather than guessing a wrong grid/row layout or omitting tabs.
  const state = !signedIn
    ? null
    : lists
      ? resolveUpdatesState(lists, scope, params)
      : scope.kind === 'all'
        ? resolveUpdatesState([], scope, params)
        : null;

  if (signedIn && lists && !state) {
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

  return (
    <UpdatesBody lists={signedIn ? lists : null} scope={scope} state={state} params={params} />
  );
}

function UpdatesBody({
  lists,
  scope,
  state,
  params,
}: {
  lists: Collection[] | null;
  scope: UpdateScope;
  state: UpdatesState | null;
  params: Params;
}) {
  const navigate = useNavigate();
  const path = scopePath(scope);
  const { held, stale, error, hasOwnedTargets, loadChunk, retry } = useUpdatesFeed({
    lists,
    state,
  });

  const bodyRef = useRef<HTMLDivElement | null>(null);
  const controlsBarRef = useRef<HTMLDivElement | null>(null);
  const timelineRef = useRef<TimelineHandle | null>(null);
  const prevFeedKeyRef = useRef<string | null>(null);

  const [controlsBarEl, setControlsBarEl] = useState<HTMLDivElement | null>(null);
  const [controlsHeight, setControlsHeight] = useState(42);
  const [activeBucket, setActiveBucket] = useState<{ feedKey: string; key: string } | null>(null);

  const attachControlsBar = useCallback((el: HTMLDivElement | null) => {
    controlsBarRef.current = el;
    setControlsBarEl(el);
  }, []);

  // Measure the sticky toolbar's live height (matching Dashboard's --bar-h)
  // so UpdatesScrubber always clears it cleanly even when filter pills wrap.
  useEffect(() => {
    if (!controlsBarEl || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const h = Math.round(controlsBarEl.getBoundingClientRect().height);
      if (h > 0) setControlsHeight(cur => (cur === h ? cur : h));
    });
    ro.observe(controlsBarEl);
    return () => ro.disconnect();
  }, [controlsBarEl]);

  const heldKey = held?.key ?? null;
  const handleActiveBucket = useCallback(
    (key: string) => {
      if (!heldKey) return;
      setActiveBucket(cur =>
        cur && cur.feedKey === heldKey && cur.key === key ? cur : { feedKey: heldKey, key },
      );
    },
    [heldKey],
  );

  const handleJump = useCallback((bucket: UpdateBucket) => {
    timelineRef.current?.jumpToOffset(bucket.offset);
  }, []);

  // When switching to a different feed/view/filter after scrolling down, return
  // to the top of the column or page so the reader doesn't land mid-void.
  useEffect(() => {
    if (!heldKey) return;
    if (prevFeedKeyRef.current !== null && prevFeedKeyRef.current !== heldKey) {
      const box = bodyRef.current?.closest<HTMLElement>('[data-scroll-top]');
      if (box && box.scrollTop > 0) {
        box.scrollTop = 0;
      } else if (window.scrollY > 0) {
        window.scrollTo({ top: 0, behavior: 'instant' });
      }
    }
    prevFeedKeyRef.current = heldKey;
  }, [heldKey]);

  const setQuery = (patch: Record<string, string | null>) => {
    // Strip any legacy `?page=` param when the reader updates filters.
    navigate.push(withParams(path, params, { ...patch, page: null }));
  };

  if (!state) return null;

  const activeList = state.listId !== null ? lists?.find(l => l.id === state.listId) : undefined;
  const heading = activeList ? activeList.name : allLabel(state.source);
  const targets = TARGETS_FOR[state.source];
  const buckets = held && !stale ? held.buckets : [];
  const currentBucketKey =
    activeBucket && held && activeBucket.feedKey === held.key
      ? activeBucket.key
      : (buckets[0]?.key ?? '');

  return (
    <Collecting key="feed" type={state.target}>
      <div
        ref={bodyRef}
        style={{ '--controls-h': `${controlsHeight}px` } as React.CSSProperties}
        className="flex flex-col gap-4"
      >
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
                <span className="hidden shrink-0 text-xs tabular-nums text-subtle sm:inline">
                  from {commas(held.sourceCount)} {sourceNoun(held.source, held.sourceCount)}
                </span>
              )}
            </div>

            <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
              {lists && <UpdatesPicker lists={lists} current={scope} className="lg:hidden" />}
              <Link
                href={activeList ? `/u/collections/${activeList.id}` : '/u/collections'}
                className={pill({ tone: 'quiet', className: 'shrink-0 px-2.5 font-normal' })}
              >
                {activeList ? 'View collection' : 'Collections'}
                <ArrowUpRight className="icon-text h-3.5 w-3.5" aria-hidden />
              </Link>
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

        <UpdatesControls
          path={path}
          state={state}
          hasOwnedTargets={hasOwnedTargets}
          canSelect={!!held && held.count > 0}
          buckets={buckets}
          activeBucketKey={currentBucketKey}
          barRef={attachControlsBar}
          onQuery={setQuery}
          onJump={handleJump}
        />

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
        {error && (
          <Callout layout="banner" onRetry={retry}>
            {error}
          </Callout>
        )}

        {!held ? (
          !error && (
            <div key={`waiting-${state.target}`} className="skeleton-stage">
              <TimelineSectionWaiting target={state.target} />
            </div>
          )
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
        ) : held.count === 0 ? (
          <EmptyTimeline view={held.view} dates={held.dates} stale={stale} onQuery={setQuery} />
        ) : (
          <div
            key="results"
            data-results
            data-stale={stale || undefined}
            className="flex items-start gap-4"
          >
            <div className="animate-swap-in min-w-0 flex-1">
              <UpdateTimeline
                key={held.key}
                source={held.source}
                target={held.target}
                view={held.view}
                count={held.count}
                buckets={held.buckets}
                chunks={held.chunks}
                loadChunk={loadChunk}
                controlsBarRef={controlsBarRef}
                onActiveBucket={handleActiveBucket}
                handleRef={timelineRef}
              />
            </div>
            {held.buckets.length >= 2 && (
              <UpdatesScrubber
                buckets={held.buckets}
                activeKey={currentBucketKey}
                onJump={handleJump}
              />
            )}
          </div>
        )}
      </div>
    </Collecting>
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
