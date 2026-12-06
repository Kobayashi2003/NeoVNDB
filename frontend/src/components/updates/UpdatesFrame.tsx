/** The frame around every update feed (/u/updates/[scope]): keeps the left
 *  source column mounted and scrolled in place while switching feeds, mirroring
 *  Shelf.tsx for collections. */
'use client';

import { usePathname } from 'next/navigation';
import { Rss } from 'lucide-react';
import { parseUpdateScope } from '@/lib/updates';
import { useCollections } from '@/hooks/useCollections';
import { useSession } from '@/hooks/useSession';
import { ColumnShell, SPLIT_SIDEBAR } from '@/components/user/ColumnShell';
import { SignInFirst } from '@/components/user/SignInFirst';
import { UpdatesColumn } from './UpdatesSidebar';

const COLUMN = `updates-lists ${SPLIT_SIDEBAR}`;

export function UpdatesFrame({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const path = usePathname();
  const { lists } = useCollections(session.status === 'in');
  const matched = /^\/u\/updates\/([^/]+)$/.exec(path);
  const current = parseUpdateScope(matched?.[1]);

  return (
    <ColumnShell
      signedOut={
        session.status === 'out' ? (
          <SignInFirst next={path} icon={Rss} title="Track updates from your collections">
            Sign in to open this update feed.
          </SignInFirst>
        ) : undefined
      }
      sidebar={lists ? <UpdatesColumn lists={lists} current={current} className={COLUMN} /> : null}
    >
      {children}
    </ColumnShell>
  );
}
