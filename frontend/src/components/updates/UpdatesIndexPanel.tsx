/** Index of every collection-based update feed (/u/updates), grouped by
 *  trackable entity type in the same rhythm as /u/collections. */
'use client';

import Link from 'next/link';
import { ListChecks, Rss, TriangleAlert } from 'lucide-react';
import { commas } from '@/lib/format';
import { LIST } from '@/lib/list';
import { allLabel, TRACKABLE_TYPES, type TrackableType } from '@/lib/updates';
import type { Collection } from '@/lib/user';
import { refreshCollections, useCollections } from '@/hooks/useCollections';
import { useSession } from '@/hooks/useSession';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Notice, noticeAction } from '@/components/ui/Notice';
import { SignInFirst } from '@/components/user/SignInFirst';

export function UpdatesIndexPanel() {
  const session = useSession();
  const held = useCollections(session.status === 'in');
  const lists = held.lists;

  if (session.status === 'out') {
    return (
      <SignInFirst next="/u/updates" icon={Rss} title="Track updates from your collections">
        Follow upcoming releases, recent launches, and newly added entries from your saved visual
        novels, producers, staff, tags, and traits.
      </SignInFirst>
    );
  }

  // Replaced whole when lists arrive (keyed apart from the real list), matching
  // CollectionsPanel so nothing shifts on a slow line.
  if (session.status === 'unknown' || (lists === null && !held.error)) {
    return <FeedsWaiting key="waiting" />;
  }

  if (held.error && !lists) {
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
        {held.error}
      </Notice>
    );
  }

  return (
    <div key="feeds" className="flex w-full flex-col gap-6">
      {held.error && <InlineAlert>{held.error}</InlineAlert>}

      {TRACKABLE_TYPES.map(type => (
        <FeedGroup key={type} type={type} lists={lists?.filter(l => l.type === type) ?? []} />
      ))}
    </div>
  );
}

/** Matches a real row's height so the waiting state holds the page still. */
function RowWaiting() {
  return (
    <div className="skeleton flex items-center rounded-lg px-3 py-1.5" aria-hidden>
      <span className="p-1">
        <span className="block h-3.5 w-3.5" />
      </span>
    </div>
  );
}

function FeedsWaiting() {
  return (
    <div className="skeleton-stage flex w-full flex-col gap-6" aria-hidden>
      {TRACKABLE_TYPES.map(type => (
        <div key={type} className="flex flex-col gap-2">
          <p className="text-sm font-semibold text-muted">{LIST[type].label}</p>
          <div className="flex flex-col gap-1">
            <RowWaiting />
            <RowWaiting />
          </div>
        </div>
      ))}
    </div>
  );
}

function FeedGroup({ type, lists }: { type: TrackableType; lists: Collection[] }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{LIST[type].label}</h2>

      {lists.length === 0 ? (
        <p className="text-xs text-muted">
          No collections yet —{' '}
          <Link href="/u/collections" className="text-accent hover:underline">
            create one
          </Link>
          .
        </p>
      ) : (
        <ul className="flex flex-col gap-1">
          <li>
            <Link
              href={`/u/updates/${type}`}
              className="flex items-center gap-2 rounded-lg bg-surface px-3 py-2 text-xs font-medium transition-colors hover:bg-surface-hover hover:text-accent"
            >
              <Rss className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 flex-1 truncate">{allLabel(type)}</span>
              <span className="shrink-0 tabular-nums text-muted">
                {lists.length === 1
                  ? commas(lists[0].count)
                  : `${commas(lists.length)} collections`}
              </span>
            </Link>
          </li>
          {lists.map(list => (
            <li
              key={list.id}
              className="group flex items-center gap-2 rounded-lg bg-surface px-3 py-1.5 transition-colors hover:bg-surface-hover"
            >
              <Link
                href={`/u/updates/${list.id}`}
                className="min-w-0 flex-1 truncate text-xs hover:text-accent"
              >
                {list.name}
              </Link>
              <span className="shrink-0 tabular-nums text-xs text-muted">{commas(list.count)}</span>
              <Link
                href={`/u/collections/${list.id}`}
                aria-label={`Open collection ${list.name}`}
                title={`Open collection ${list.name}`}
                className="shrink-0 rounded p-1 text-muted transition-colors hover:bg-white/10 hover:text-white"
              >
                <ListChecks className="h-3.5 w-3.5" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
