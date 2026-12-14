/** Adds the page's item to the reader's lists. Lives in the header, not the
 *  sidebar, which renders twice (wide and narrow) and would hold two copies.
 *  Hidden when signed out; only lists of the id's type are offered. */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { MenuLabel, MenuMark, MenuPanel, menuItem } from '@/components/ui/Menu';
import {
  addMark,
  collections,
  createCollection,
  holding,
  errorText,
  removeMark,
  type Collection,
} from '@/lib/user';
import { refreshCollections } from '@/hooks/useCollections';
import { useSession } from '@/hooks/useSession';
import { useMenu } from '@/hooks/useMenu';
import { NewList } from '@/components/ui/NewList';

interface ButtonState {
  key: string;
  held: number[];
  lists: Collection[] | null;
  error: string | null;
}

const EMPTY: ButtonState = { key: '', held: [], lists: null, error: null };

export function CollectionButton({ id }: { id: string }) {
  const session = useSession();
  const signedIn = session.status === 'in';
  const userKey = signedIn ? `${session.user?.id ?? ''}:${id}` : '';

  // Keyed by `userKey` so signing out, switching accounts, or switching items
  // drops stale lists/marks immediately without synchronous setState in effects.
  const [state, setState] = useState<ButtonState>(EMPTY);
  const [openFor, setOpenFor] = useState<string | null>(null);
  const open = signedIn && openFor === userKey;
  const setOpen = useCallback(
    (next: boolean) => setOpenFor(next && userKey ? userKey : null),
    [userKey],
  );
  const { box, panel: menu } = useMenu(open, setOpen);

  const active = state.key === userKey ? state : EMPTY;
  const { held, lists, error } = active;

  // Monotonic guards: `scopeEpoch` isolates scope switches, `revealSeq` keeps
  // late reads from clobbering newer toggles/creates, and per-list `chains`
  // serialise rapid clicks so rollbacks never duplicate IDs or drift counts.
  const mounted = useRef(true);
  const scopeEpoch = useRef(0);
  const revealSeq = useRef(0);
  const chains = useRef<Map<number, Promise<void>>>(new Map());
  const listSeq = useRef<Map<number, number>>(new Map());
  const latestHeld = useRef<Set<number>>(new Set());
  const committedHeld = useRef<Set<number>>(new Set());

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // The lists themselves load on open; each page pays one small request.
  useEffect(() => {
    const epoch = ++scopeEpoch.current;
    const seq = ++revealSeq.current;
    chains.current.clear();
    listSeq.current.clear();
    latestHeld.current = new Set();
    committedHeld.current = new Set();
    if (!signedIn) return;
    holding(id).then(
      ids => {
        if (!mounted.current || scopeEpoch.current !== epoch || revealSeq.current !== seq) return;
        latestHeld.current = new Set(ids);
        committedHeld.current = new Set(ids);
        setState(prev =>
          prev.key === userKey
            ? { ...prev, held: ids }
            : { key: userKey, held: ids, lists: null, error: null },
        );
      },
      () => {
        // Silent; opening the menu surfaces the error.
      },
    );
  }, [signedIn, id, userKey]);

  if (!signedIn) return null;

  const saved = held.length > 0;

  // Re-read on every open: other tabs or devices may have changed things.
  async function reveal() {
    const epoch = scopeEpoch.current;
    const seq = ++revealSeq.current;
    setOpen(true);
    setState(prev =>
      prev.key === userKey
        ? { ...prev, error: null }
        : { key: userKey, held: [], lists: null, error: null },
    );
    try {
      // Wait for any in-flight optimistic writes to commit before fetching
      // server state so a quick close/reopen never snapshots pre-write rows.
      while (chains.current.size > 0) {
        await Promise.allSettled([...chains.current.values()]);
        if (!mounted.current || scopeEpoch.current !== epoch || revealSeq.current !== seq) return;
      }
      const [mine, ids] = await Promise.all([collections(id[0]), holding(id)]);
      if (!mounted.current || scopeEpoch.current !== epoch || revealSeq.current !== seq) return;
      latestHeld.current = new Set(ids);
      committedHeld.current = new Set(ids);
      setState({ key: userKey, lists: mine, held: ids, error: null });
    } catch (err) {
      if (!mounted.current || scopeEpoch.current !== epoch || revealSeq.current !== seq) return;
      setState(prev => ({
        key: userKey,
        held: prev.key === userKey ? prev.held : [],
        lists: prev.key === userKey && prev.lists ? prev.lists : [],
        error: errorText(err),
      }));
    }
  }

  function toggle(list: Collection) {
    const epoch = scopeEpoch.current;
    ++revealSeq.current;
    const seq = (listSeq.current.get(list.id) ?? 0) + 1;
    listSeq.current.set(list.id, seq);

    const on = latestHeld.current.has(list.id);
    const want = !on;
    if (want) latestHeld.current.add(list.id);
    else latestHeld.current.delete(list.id);

    // Optimistic; serialised per list and rolled back to committed state on failure.
    setState(prev => {
      const base =
        prev.key === userKey ? prev : { key: userKey, held: [], lists: null, error: null };
      const nextHeld = want
        ? base.held.includes(list.id)
          ? base.held
          : [...base.held, list.id]
        : base.held.filter(x => x !== list.id);
      const nextLists =
        base.lists?.map(l =>
          l.id === list.id ? { ...l, count: Math.max(0, l.count + (want ? 1 : -1)) } : l,
        ) ?? null;
      return { key: userKey, held: nextHeld, lists: nextLists, error: null };
    });

    const prevChain = chains.current.get(list.id) ?? Promise.resolve();
    const task = prevChain
      .then(async () => {
        if (scopeEpoch.current !== epoch) return;
        try {
          await (want ? addMark(list.id, id) : removeMark(list.id, id));
          if (scopeEpoch.current === epoch) {
            if (want) committedHeld.current.add(list.id);
            else committedHeld.current.delete(list.id);
            void refreshCollections();
          }
        } catch (err) {
          if (!mounted.current || scopeEpoch.current !== epoch) return;
          if (listSeq.current.get(list.id) !== seq) return;
          const wasOn = committedHeld.current.has(list.id);
          const curOn = latestHeld.current.has(list.id);
          if (wasOn) latestHeld.current.add(list.id);
          else latestHeld.current.delete(list.id);
          const delta = (wasOn ? 1 : 0) - (curOn ? 1 : 0);
          setState(s => {
            if (s.key !== userKey) return s;
            const nextHeld = wasOn
              ? s.held.includes(list.id)
                ? s.held
                : [...s.held, list.id]
              : s.held.filter(x => x !== list.id);
            const nextLists =
              delta === 0
                ? s.lists
                : (s.lists?.map(l =>
                    l.id === list.id ? { ...l, count: Math.max(0, l.count + delta) } : l,
                  ) ?? null);
            return { ...s, held: nextHeld, lists: nextLists, error: errorText(err) };
          });
        }
      })
      .finally(() => {
        if (chains.current.get(list.id) === task) chains.current.delete(list.id);
      });
    chains.current.set(list.id, task);
  }

  /** Creates a list and adds the item to it. */
  async function create(name: string) {
    const epoch = scopeEpoch.current;
    ++revealSeq.current;
    let made: Collection;
    try {
      made = await createCollection(id[0], name);
    } catch (err) {
      if (scopeEpoch.current === epoch) throw err;
      return;
    }
    if (scopeEpoch.current !== epoch) return;

    ++revealSeq.current;
    const seq = (listSeq.current.get(made.id) ?? 0) + 1;
    listSeq.current.set(made.id, seq);
    latestHeld.current.add(made.id);

    // Record the newly created list right away (optimistically holding this
    // item) and serialise the follow-up addMark on `chains` so rapid clicks
    // on the new row queue cleanly behind it and failure keeps the list at 0.
    if (mounted.current) {
      setState(prev => {
        const base =
          prev.key === userKey ? prev : { key: userKey, held: [], lists: [], error: null };
        return {
          ...base,
          lists: [...(base.lists ?? []).filter(l => l.id !== made.id), { ...made, count: 1 }],
          held: base.held.includes(made.id) ? base.held : [...base.held, made.id],
          error: null,
        };
      });
    }

    let markErr: unknown = null;
    const task = (async () => {
      try {
        await addMark(made.id, id);
        if (scopeEpoch.current === epoch) {
          committedHeld.current.add(made.id);
        }
      } catch (err) {
        markErr = err;
        if (
          mounted.current &&
          scopeEpoch.current === epoch &&
          listSeq.current.get(made.id) === seq
        ) {
          latestHeld.current.delete(made.id);
          setState(prev => {
            if (prev.key !== userKey) return prev;
            return {
              ...prev,
              lists: (prev.lists ?? []).map(l => (l.id === made.id ? { ...l, count: 0 } : l)),
              held: prev.held.filter(x => x !== made.id),
            };
          });
        }
      } finally {
        if (scopeEpoch.current === epoch) {
          void refreshCollections();
        }
      }
    })().finally(() => {
      if (chains.current.get(made.id) === task) chains.current.delete(made.id);
    });
    chains.current.set(made.id, task);
    await task;
    if (markErr && scopeEpoch.current === epoch) throw markErr;
  }

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : void reveal())}
        aria-expanded={open}
        className={cn(
          'flex h-7 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors',
          saved
            ? 'bg-accent text-background hover:bg-accent-hover'
            : 'bg-white/10 hover:bg-white/20',
        )}
      >
        {saved ? (
          <BookmarkCheck className="icon-text h-3.5 w-3.5 shrink-0" aria-hidden />
        ) : (
          <Bookmark className="icon-text h-3.5 w-3.5 shrink-0" aria-hidden />
        )}
        {saved ? 'Saved' : 'Save'}
      </button>

      {open && (
        // Fixed width: the last row becomes a text field and must not resize the panel.
        <MenuPanel ref={menu} align="end" scroll className="w-60">
          <MenuLabel>Save to</MenuLabel>
          {lists === null ? (
            <p className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-muted">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
              Reading your lists
            </p>
          ) : (
            <>
              {lists.map(list => (
                <Row
                  key={list.id}
                  list={list}
                  on={held.includes(list.id)}
                  onPick={() => toggle(list)}
                />
              ))}
              {lists.length === 0 && !error && (
                <p className="px-2.5 py-1.5 text-xs text-muted">No lists for this yet.</p>
              )}
              <NewList
                onCreate={create}
                onError={msg =>
                  setState(prev => (prev.key === userKey ? { ...prev, error: msg } : prev))
                }
              />
            </>
          )}

          {error && <InlineAlert className="mx-1 my-1 px-2.5 py-1.5">{error}</InlineAlert>}
        </MenuPanel>
      )}
    </div>
  );
}

function Row({ list, on, onPick }: { list: Collection; on: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={on}
      className={menuItem({ className: on ? 'text-white' : undefined })}
    >
      <MenuMark kind="check" on={on} />
      <span className="min-w-0 flex-1 truncate">{list.name}</span>
      <span className="shrink-0 tabular-nums text-muted">{list.count}</span>
    </button>
  );
}
