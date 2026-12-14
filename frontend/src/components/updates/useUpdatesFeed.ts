/** Data-fetching hook for one collection-based update feed (/u/updates/[scope]).
 *  Reads source & exclusion collection IDs (cached per `lists` snapshot so
 *  switching views/filters never re-fetches unchanged collections while any
 *  collection mutation automatically invalidates), fetches the initial timeline
 *  chunk + year-bucket index, and loads arbitrary 0-based chunks on demand as
 *  the reader scrolls or scrubs across years. */
'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ApiError,
  list as fetchList,
  updates,
  type UpdateBucket,
  type UpdateItem,
  type UpdatesPage,
  type UpdatesRequest,
} from '@/lib/api';
import { MAX_IDS } from '@/lib/dashboard';
import { UPDATES_RELEASE_ROW } from '@/lib/fields';
import { LIST } from '@/lib/list';
import {
  localToday,
  type DatePrecision,
  type TargetType,
  type TimeView,
  type TrackableType,
  type UpdatesState,
} from '@/lib/updates';
import { errorText, items as fetchCollectionItems, type Collection } from '@/lib/user';
import { usePrefs } from '@/hooks/usePrefs';
import type { HydratedRow, TimelineEntry } from './UpdateCards';

/** Number of entries per virtual timeline chunk (divisible by 2, 3, 4, and 6 cols). */
export const CHUNK_SIZE = 24;

export type ChunkState =
  | { status: 'loading' }
  | { status: 'ready'; entries: TimelineEntry[] }
  | { status: 'error'; message: string };

interface CachedList {
  ids: string[];
  total: number;
}

interface ActiveBase {
  key: string;
  req: Omit<UpdatesRequest, 'offset' | 'page' | 'limit' | 'include_buckets'>;
  target: TargetType;
  count: number;
}

export interface FeedResult {
  key: string;
  source: TrackableType;
  target: TargetType;
  view: TimeView;
  dates: DatePrecision;
  count: number;
  buckets: UpdateBucket[];
  chunks: Map<number, ChunkState>;
  sourceCount: number;
  sourceTruncated: boolean;
  excludeTruncated: boolean;
}

function messageOf(err: unknown): string {
  if (err instanceof ApiError) return err.message;
  return errorText(err);
}

async function hydrateItems(
  target: TargetType,
  items: UpdateItem[],
  offset: number,
): Promise<TimelineEntry[]> {
  if (items.length === 0) return [];
  const fields = target === 'r' ? UPDATES_RELEASE_ROW : LIST[target].fields;
  const hydrated = await fetchList<HydratedRow>(LIST[target].type, {
    fields,
    limit: items.length,
    filters: { id: items.map(item => item.id).join(',') },
  });
  const byId = new Map(hydrated.results.map(r => [r.id, r]));
  const entries: TimelineEntry[] = [];
  for (let i = 0; i < items.length; i++) {
    const meta = items[i];
    const row = byId.get(meta.id);
    if (row) entries.push({ index: offset + i, meta, row });
  }
  return entries;
}

export function useUpdatesFeed({
  lists,
  state,
}: {
  lists: Collection[] | null;
  state: UpdatesState | null;
}) {
  const { spoiler } = usePrefs();
  const today = useMemo(() => localToday(), []);

  // Scoped to the `lists` snapshot identity: fast zero-refetch hits across
  // filter/view changes, and automatic invalidation whenever
  // refreshCollections() delivers a new `lists` array (even if count stays equal).
  const listCache = useRef(new WeakMap<Collection[], Map<number, Promise<CachedList>>>());

  const [held, setHeld] = useState<FeedResult | null>(null);
  const [error, setError] = useState<{ key: string; attempt: number; message: string } | null>(
    null,
  );
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => setAttempt(n => n + 1), []);

  // Per-feed tracking for on-demand chunk loading without re-fetching resolved
  // collection IDs or looping failed chunks on scroll.
  const baseRef = useRef<ActiveBase | null>(null);
  const inFlightRef = useRef(new Set<number>());
  const readyRef = useRef(new Set<number>());
  const failedRef = useRef(new Set<number>());

  const sourceLists = useMemo(() => {
    if (!lists || !state) return [];
    return state.listId !== null
      ? lists.filter(l => l.id === state.listId)
      : lists.filter(l => l.type === state.source);
  }, [lists, state]);

  const ownedTargetLists = useMemo(() => {
    if (!lists || !state) return [];
    return lists.filter(l => l.type === state.target && l.count > 0);
  }, [lists, state]);

  const sourceSig = sourceLists.map(l => `${l.id}:${l.count}`).join(',');
  const ownedSig = state?.hideOwned
    ? ownedTargetLists.map(l => `${l.id}:${l.count}`).join(',')
    : '';

  const want =
    lists && state
      ? [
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
          today,
        ].join('|')
      : '';

  const listsRef = useRef(lists);
  const sourceListsRef = useRef(sourceLists);
  const ownedTargetListsRef = useRef(ownedTargetLists);
  const stateRef = useRef(state);
  useEffect(() => {
    listsRef.current = lists;
    sourceListsRef.current = sourceLists;
    ownedTargetListsRef.current = ownedTargetLists;
    stateRef.current = state;
  });

  useEffect(() => {
    const curLists = listsRef.current;
    const curState = stateRef.current;
    const curSourceLists = sourceListsRef.current;
    const curOwnedLists = ownedTargetListsRef.current;
    if (!want || !curLists || !curState) return;
    let live = true;

    let bucket = listCache.current.get(curLists);
    if (!bucket) {
      bucket = new Map<number, Promise<CachedList>>();
      listCache.current.set(curLists, bucket);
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
      const sourceReads = await Promise.all(curSourceLists.map(readList));
      const allSourceIds = [...new Set(sourceReads.flatMap(r => r.ids))];
      const sourceTruncated =
        allSourceIds.length > MAX_IDS || sourceReads.some(r => r.total > r.ids.length);
      const sourceIds = allSourceIds.slice(0, MAX_IDS);

      if (sourceIds.length === 0) {
        return {
          result: {
            key: want,
            source: curState.source,
            target: curState.target,
            view: curState.view,
            dates: curState.dates,
            count: 0,
            buckets: [],
            chunks: new Map(),
            sourceCount: 0,
            sourceTruncated: false,
            excludeTruncated: false,
          } satisfies FeedResult,
          base: null as ActiveBase | null,
        };
      }

      let excludeIds: string[] | undefined;
      let excludeTruncated = false;
      if (curState.hideOwned && curOwnedLists.length > 0) {
        const ownedReads = await Promise.all(curOwnedLists.map(readList));
        const allOwned = [...new Set(ownedReads.flatMap(r => r.ids))];
        excludeTruncated =
          allOwned.length > MAX_IDS || ownedReads.some(r => r.total > r.ids.length);
        if (allOwned.length > 0) excludeIds = allOwned.slice(0, MAX_IDS);
      }

      const reqBase: ActiveBase['req'] = {
        source: curState.source,
        target: curState.target,
        ids: sourceIds,
        exclude: excludeIds,
        view: curState.view,
        dates: curState.view === 'upcoming' ? curState.dates : undefined,
        today,
        role: curState.role,
        direct: curState.direct || undefined,
        spoiler,
        official: curState.official || undefined,
        no_mtl: curState.noMtl || undefined,
        lang: curState.lang || undefined,
      };

      const feed: UpdatesPage = await updates({
        ...reqBase,
        offset: 0,
        limit: CHUNK_SIZE,
        include_buckets: true,
      });

      const entries = await hydrateItems(curState.target, feed.results, 0);
      const chunks = new Map<number, ChunkState>();
      if (feed.count > 0) {
        chunks.set(0, { status: 'ready', entries });
      }

      return {
        result: {
          key: want,
          source: curState.source,
          target: curState.target,
          view: curState.view,
          dates: curState.dates,
          count: feed.count,
          buckets: feed.buckets ?? [],
          chunks,
          sourceCount: sourceIds.length,
          sourceTruncated,
          excludeTruncated,
        } satisfies FeedResult,
        base: {
          key: want,
          req: reqBase,
          target: curState.target,
          count: feed.count,
        } satisfies ActiveBase,
      };
    })().then(
      got => {
        if (!live) return;
        baseRef.current = got.base;
        inFlightRef.current = new Set();
        readyRef.current = new Set(got.result.chunks.has(0) ? [0] : []);
        failedRef.current = new Set();
        setHeld(got.result);
        setError(null);
      },
      err => {
        if (live) setError({ key: want, attempt, message: messageOf(err) });
      },
    );

    return () => {
      live = false;
    };
    // `want` encodes sourceSig (id:count of relevant source lists), ownedSig
    // (when hideOwned is active), and every filter/view field; unrelated list
    // refreshes leave `want` stable and keep the scrolled timeline intact.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, attempt]);

  const loadChunk = useCallback((chunkIndex: number, retry = false) => {
    const base = baseRef.current;
    if (!base) return;
    if (chunkIndex < 0 || chunkIndex * CHUNK_SIZE >= base.count) return;
    if (readyRef.current.has(chunkIndex) || inFlightRef.current.has(chunkIndex)) return;
    if (!retry && failedRef.current.has(chunkIndex)) return;

    const feedKey = base.key;
    inFlightRef.current.add(chunkIndex);
    failedRef.current.delete(chunkIndex);

    setHeld(cur => {
      if (!cur || cur.key !== feedKey) return cur;
      const next = new Map(cur.chunks);
      next.set(chunkIndex, { status: 'loading' });
      return { ...cur, chunks: next };
    });

    const offset = chunkIndex * CHUNK_SIZE;
    updates({ ...base.req, offset, limit: CHUNK_SIZE })
      .then(feed => hydrateItems(base.target, feed.results, offset))
      .then(
        entries => {
          if (baseRef.current?.key !== feedKey) return;
          inFlightRef.current.delete(chunkIndex);
          readyRef.current.add(chunkIndex);
          setHeld(cur => {
            if (!cur || cur.key !== feedKey) return cur;
            const next = new Map(cur.chunks);
            next.set(chunkIndex, { status: 'ready', entries });
            return { ...cur, chunks: next };
          });
        },
        err => {
          if (baseRef.current?.key !== feedKey) return;
          inFlightRef.current.delete(chunkIndex);
          failedRef.current.add(chunkIndex);
          const message = messageOf(err);
          setHeld(cur => {
            if (!cur || cur.key !== feedKey) return cur;
            const next = new Map(cur.chunks);
            next.set(chunkIndex, { status: 'error', message });
            return { ...cur, chunks: next };
          });
        },
      );
  }, []);

  return {
    held,
    stale: !!held && !!want && held.key !== want,
    error: want && error?.key === want && error?.attempt === attempt ? error.message : null,
    hasOwnedTargets: ownedTargetLists.length > 0,
    loadChunk,
    retry,
  };
}
