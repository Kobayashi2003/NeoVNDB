/** One list. Its name and type come from the lists the column already holds,
 *  so switching lists changes the heading at once; the items follow. */
'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { ArrowUpRight, SearchX, TriangleAlert } from 'lucide-react';
import { LIST } from '@/lib/list';
import { isTrackableType } from '@/lib/updates';
import { items, marks, moveMarks, removeMarks, type Mark } from '@/lib/user';
import type { Params } from '@/lib/href';
import { refreshCollections, useCollections } from '@/hooks/useCollections';
import { useSession } from '@/hooks/useSession';
import type { Owned, OwnSort, ShelfSource } from '@/lib/shelf';
import { Notice, noticeAction } from '@/components/ui/Notice';
import { pill } from '@/components/ui/Pill';
import { ShelfPanel } from './ShelfPanel';
import { SelectBar } from './SelectBar';
import { CollectionPicker } from './CollectionSwitcher';

/** The orders only the user service knows. */
const OWN: OwnSort[] = [
  { value: 'added', by: 'added', label: 'Added', descending: true, dated: true },
  { value: 'mine', by: 'rating', label: 'My rating', descending: true },
];

const owned = (m: Mark): Owned => ({ id: m.id, rating: m.rating, at: m.marked_at });

export function CollectionPanel({
  id,
  page,
  params,
}: {
  id: number;
  page: number;
  params: Params;
}) {
  // Drawn while the session is still unknown, as its own placeholder; asks
  // nothing until it is known (Shelf says so when it turns out signed out).
  const signedIn = useSession().status === 'in';
  const { lists, error } = useCollections(signedIn);
  const list = lists?.find(l => l.id === id);

  const source = useMemo<ShelfSource>(
    () => ({
      page: (order, p, limit) =>
        marks(id, order, p, limit).then(r => ({ rows: r.results.map(owned), count: r.count })),
      all: order => items(id, order).then(r => ({ items: r.items.map(owned), count: r.count })),
    }),
    [id],
  );

  const retryCollections = (
    <button type="button" onClick={() => void refreshCollections()} className={noticeAction(true)}>
      Try again
    </button>
  );

  if (signedIn && error && !lists) {
    return (
      <Notice
        icon={TriangleAlert}
        title="Your collections could not be loaded"
        tone="trouble"
        actions={retryCollections}
      >
        {error}
      </Notice>
    );
  }

  if (lists && !list) {
    return error ? (
      <Notice
        icon={TriangleAlert}
        title="Your collections could not be loaded"
        tone="trouble"
        actions={retryCollections}
      >
        {error}
      </Notice>
    ) : (
      <Notice
        icon={SearchX}
        title="No such collection"
        actions={
          <Link href="/u/collections" className={noticeAction(true)}>
            All collections
          </Link>
        }
      >
        It may have been deleted, or belong to another account.
      </Notice>
    );
  }

  return (
    <ShelfPanel
      type={list?.type ?? null}
      waiting={!signedIn}
      column
      source={source}
      sourceKey={`list:${id}`}
      own={OWN}
      path={`/u/collections/${id}`}
      params={params}
      page={page}
      noun="this collection"
      title={list?.name ?? ' '}
      aside={
        <>
          {lists && <CollectionPicker lists={lists} current={id} className="lg:hidden" />}
          {list && isTrackableType(list.type) && (
            <Link
              href={`/u/updates/${list.id}`}
              className={pill({ tone: 'quiet', className: 'shrink-0 px-2.5 font-normal' })}
            >
              View updates
              <ArrowUpRight className="icon-text h-3.5 w-3.5" aria-hidden />
            </Link>
          )}
        </>
      }
      empty={
        <>
          Nothing on this list yet. Saving something from its own page puts it here
          {list && (
            <>
              {' -- '}
              <Link href={`/${list.type}`} className="text-accent hover:underline">
                browse {LIST[list.type].label.toLowerCase()}
              </Link>
            </>
          )}
          .
        </>
      }
      bar={c => (
        <SelectBar
          chosen={c.chosen.length}
          pageSize={c.here.length}
          allOnPage={c.allOnPage}
          lists={(lists ?? []).filter(l => l.type === list?.type && l.id !== id)}
          busy={c.busy}
          error={c.error}
          onAll={c.onAll}
          onMove={to => c.act(() => moveMarks(id, to, c.chosen).then(refreshCollections))}
          onRemove={() => c.act(() => removeMarks(id, c.chosen).then(refreshCollections))}
          onClose={c.onClose}
        />
      )}
    />
  );
}
