/** The frame of a list's page: the column of lists beside the open one. It
 *  belongs to the layout, so it stays put -- and keeps its scroll -- while
 *  the list beside it changes. */
'use client';

import { usePathname } from 'next/navigation';
import { ListChecks } from 'lucide-react';
import { useSession } from '@/hooks/useSession';
import { useCollections } from '@/hooks/useCollections';
import { ColumnShell, SPLIT_SIDEBAR } from './ColumnShell';
import { SignInFirst } from './SignInFirst';
import { CollectionColumn } from './CollectionSwitcher';

const COLUMN = `shelf-lists ${SPLIT_SIDEBAR}`;

export function Shelf({ children }: { children: React.ReactNode }) {
  const session = useSession();
  const path = usePathname();
  const { lists } = useCollections(session.status === 'in');
  const matched = /^\/u\/collections\/(\d+)$/.exec(path);
  const current = matched ? Number(matched[1]) : NaN;

  return (
    <ColumnShell
      signedOut={
        session.status === 'out' ? (
          <SignInFirst next={path} icon={ListChecks} title="This list is kept on an account">
            Sign in to open it.
          </SignInFirst>
        ) : undefined
      }
      sidebar={
        lists ? <CollectionColumn lists={lists} current={current} className={COLUMN} /> : null
      }
    >
      {children}
    </ColumnShell>
  );
}
