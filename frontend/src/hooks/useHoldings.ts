/** Everything the signed-in reader holds of visual novels: every list with
 *  every mark on it, and every rating, read once for the dashboard. */
'use client';

import { useEffect, useState } from 'react';
import {
  collections,
  errorText,
  items,
  ratedItems,
  type Collection,
  type Mark,
  type Rated,
} from '@/lib/user';

export interface Holdings {
  lists: { list: Collection; marks: Mark[] }[];
  rated: Rated[];
  /** How many ratings there are, read or not. */
  ratedCount: number;
  /** Marks and ratings past the user service's ceiling for one read
   *  (NEOVNDB_USERS_MAX_ITEMS), so not counted here: the latest are read. */
  unread: number;
}

export function useHoldings(enabled = true): {
  held: Holdings | null;
  error: string | null;
  retry: () => void;
} {
  const [held, setHeld] = useState<Holdings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    let live = true;
    (async () => {
      const [lists, rated] = await Promise.all([
        collections('v'),
        ratedItems('v', { sort: 'rated', ascending: false }),
      ]);
      const read = await Promise.all(
        lists.map(l => items(l.id, { sort: 'added', ascending: false })),
      );
      const unread =
        read.reduce((n, r) => n + r.count - r.items.length, 0) + rated.count - rated.items.length;
      return {
        lists: lists.map((list, i) => ({ list, marks: read[i].items })),
        rated: rated.items,
        ratedCount: rated.count,
        unread,
      };
    })().then(
      got => live && setHeld(got),
      err => live && setError(errorText(err)),
    );
    return () => {
      live = false;
    };
  }, [enabled, attempt]);

  return {
    held,
    error,
    retry: () => {
      setError(null);
      setAttempt(n => n + 1);
    },
  };
}
