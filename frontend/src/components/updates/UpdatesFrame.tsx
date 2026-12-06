/** The frame around every update feed (/u/updates/[scope]): keeps the left
 *  source column mounted and scrolled in place while switching feeds, mirroring
 *  Shelf.tsx for collections. */
'use client';

import { usePathname } from 'next/navigation';
import { Rss } from 'lucide-react';
import { parseUpdateScope } from '@/lib/updates';
import { useCollections } from '@/hooks/useCollections';
import { useSession } from '@/hooks/useSession';
import { SignInFirst } from '@/components/user/SignInFirst';
import { UpdatesColumn } from './UpdatesSidebar';

const ROW = 'flex w-full gap-6 lg:h-full';
const COLUMN =
  'updates-lists -mx-1 hidden w-56 shrink-0 overflow-y-auto overscroll-contain px-1 py-6 [scrollbar-gutter:stable] lg:flex';
// Keep `padding-bottom: 0` on the scroll box itself (the inner wrapper holds
// `lg:pb-12`): in Chromium, `padding-bottom` on a scroll container insets
// `sticky bottom-*` and stops Pagination from settling at the bottom of the feed.
const BODY =
  'min-w-0 flex-1 lg:-ml-2.5 lg:overflow-y-auto lg:overscroll-contain lg:pb-0 lg:pl-2.5 lg:pr-3 lg:pt-6 lg:[scrollbar-gutter:stable]';

export function UpdatesFrame({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const path = usePathname();
  const { lists } = useCollections(session.status === 'in');
  const matched = /^\/u\/updates\/([^/]+)$/.exec(path);
  const current = parseUpdateScope(matched?.[1]);

  if (session.status === 'out') {
    return (
      <div className={ROW}>
        <div className={BODY}>
          <SignInFirst next={path} icon={Rss} title="Track updates from your collections">
            Sign in to open this update feed.
          </SignInFirst>
        </div>
      </div>
    );
  }

  return (
    <div className={ROW}>
      {lists ? (
        <UpdatesColumn lists={lists} current={current} className={COLUMN} />
      ) : (
        <div className="hidden w-[13.5rem] shrink-0 lg:block" aria-hidden />
      )}
      <div data-scroll-top className={BODY}>
        <div className="lg:pb-12">{children}</div>
      </div>
    </div>
  );
}
