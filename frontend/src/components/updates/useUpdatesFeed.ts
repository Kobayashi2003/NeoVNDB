/** Data-fetching hook for one collection-based update feed (/u/updates/[scope]).
 *  Reads source & exclusion collection IDs (cached per `lists` snapshot so
 *  switching views/filters never re-fetches unchanged collections while any
 *  collection mutation automatically invalidates), queries POST /updates, and
 *  hydrates the returned page of cards/rows. */
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, list as fetchList, updates, type UpdatesPage } from '@/lib/api';
import { MAX_IDS } from '@/lib/dashboard';
import { UPDATES_RELEASE_ROW } from '@/lib/fields';
import { withParams, type Params } from '@/lib/href';
import { LIST, PAGE_SIZE } from '@/lib/list';
import {
  localToday,
  type DatePrecision,
  type TargetType,
  type TimeView,
  type TrackableType,
  type UpdatesState,
} from '@/lib/updates';
import { errorText, items as fetchCollectionItems, type Collection } from '@/lib/user';
import { useNavigate } from '@/hooks/useNavigate';
import { usePrefs } from '@/hooks/usePrefs';
import type { HydratedRow, TimelineEntry } from './UpdateCards';

interface CachedList {
  ids: string[];
  total: number;
}

export interface FeedResult {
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

function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return errorText(err);
}

export function useUpdatesFeed({
  lists,
  path,
  state,
  params,
}: {
  lists: Collection[];
  path: string;
  state: UpdatesState;
  params: Params;
}) {
  const navigate = useNavigate();
  const { spoiler } = usePrefs();
  const today = useMemo(() => localToday(), []);

  // Scoped to the `lists` snapshot identity: fast zero-refetch hits across
  // filter/view/page changes, and automatic invalidation whenever
  // refreshCollections() delivers a new `lists` array (even if count stays equal).
  const listCache = useRef(new WeakMap<Collection[], Map<number, Promise<CachedList>>>());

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

    let bucket = listCache.current.get(lists);
    if (!bucket) {
      bucket = new Map<number, Promise<CachedList>>();
      listCache.current.set(lists, bucket);
    }

    const readList = (col: Collection): Promise<CachedList> => {
      if (col.count === 0) return Promise.resolve({ ids: [], total: 0 });
      const hit = bucket.get(col.id);
      if (hit) return hit;
      const req = fetchCollectionItems(col.id, { sort: 'added', ascending: false }).then(
        res => ({ ids: res.items.map(m => m.id), total: res.count }),
        err => {
          bucket.delete(col.id);
          throw err;
        },
      );
      bucket.set(col.id, req);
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
        limit: feed.results.length,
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
    // `want` + `lists` capture every request input; sourceLists/ownedTargetLists/params mirror them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, lists]);

  return {
    held,
    stale: !!held && held.key !== want,
    error: error?.key === want ? error.message : null,
    hasOwnedTargets: ownedTargetLists.length > 0,
  };
}
