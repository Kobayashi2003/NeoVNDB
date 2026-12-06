/** Subscription source selector for /u/updates/[scope]: an always-open sidebar
 *  column on wide screens, collapsing to a picker button below lg. */
'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Rss } from 'lucide-react';
import { cn } from '@/lib/utils';
import { LIST } from '@/lib/list';
import {
  allLabel,
  isTrackableType,
  TRACKABLE_TYPES,
  type TrackableType,
  type UpdateScope,
} from '@/lib/updates';
import type { Collection } from '@/lib/user';
import { useMenu } from '@/hooks/useMenu';
import { MenuDivider, MenuLabel, MenuPanel, menuItem } from '@/components/ui/Menu';
import { Chevron, pill } from '@/components/ui/Pill';

function groupedSources(lists: Collection[]) {
  return TRACKABLE_TYPES.map(type => ({
    type,
    mine: lists.filter(l => l.type === type),
  })).filter(group => group.mine.length > 0);
}

function sourceHref(type: TrackableType, listId: number | null): string {
  return listId !== null ? `/u/updates/${listId}` : `/u/updates/${type}`;
}

function AllRow({
  type,
  here,
  count,
  onGo,
}: {
  type: TrackableType;
  here: boolean;
  count?: number;
  onGo?: () => void;
}) {
  return (
    <Link
      href={sourceHref(type, null)}
      onClick={onGo}
      aria-current={here ? 'page' : undefined}
      className={menuItem({ current: here, className: 'font-medium' })}
    >
      <span className="min-w-0 flex-1 truncate">{allLabel(type)}</span>
      {count !== undefined && <span className="shrink-0 tabular-nums text-muted">{count}</span>}
    </Link>
  );
}

function CollectionRow({
  list,
  here,
  onGo,
}: {
  list: Collection;
  here: boolean;
  onGo?: () => void;
}) {
  if (!isTrackableType(list.type)) return null;
  return (
    <Link
      href={sourceHref(list.type, list.id)}
      onClick={onGo}
      aria-current={here ? 'page' : undefined}
      className={menuItem({ current: here })}
    >
      <span className="min-w-0 flex-1 truncate">{list.name}</span>
      <span className="shrink-0 tabular-nums text-muted">{list.count}</span>
    </Link>
  );
}

/** The always-open left column on lg+ viewports. */
export function UpdatesColumn({
  lists,
  current,
  className,
}: {
  lists: Collection[];
  current: UpdateScope | null;
  className?: string;
}) {
  return (
    <nav aria-label="Update sources" className={cn('flex flex-col gap-4', className)}>
      {groupedSources(lists).map(({ type, mine }) => (
        <div key={type} className="flex flex-col gap-0.5">
          <p className="px-2.5 text-3xs font-semibold uppercase tracking-wider text-muted/70">
            {LIST[type].label}
          </p>
          <AllRow
            type={type}
            here={current?.kind === 'all' && current.source === type}
            count={mine.length === 1 ? mine[0].count : undefined}
          />
          {mine.map(list => (
            <CollectionRow
              key={list.id}
              list={list}
              here={current?.kind === 'list' && current.id === list.id}
            />
          ))}
        </div>
      ))}
      <div className="flex flex-col gap-1.5 border-t border-white/5 px-2.5 pt-3 text-xs">
        <Link href="/u/updates" className="text-muted transition-colors hover:text-white">
          All updates
        </Link>
        <Link href="/u/collections" className="text-muted transition-colors hover:text-white">
          Collections
        </Link>
      </div>
    </nav>
  );
}

/** The compact dropdown button for viewports narrower than lg. */
export function UpdatesPicker({
  lists,
  current,
  className,
}: {
  lists: Collection[];
  current: UpdateScope;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { box, panel: menu } = useMenu(open, setOpen);
  const currentName =
    current.kind === 'list'
      ? (lists.find(l => l.id === current.id)?.name ?? 'Updates')
      : allLabel(current.source);

  return (
    <div ref={box} className={cn('relative min-w-0 max-w-full', className)}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className={pill({ tone: open ? 'on' : 'filled', className: 'max-w-full gap-1.5' })}
      >
        <Rss className="icon-text h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">{currentName}</span>
        <Chevron open={open} />
      </button>

      {open && (
        <MenuPanel ref={menu} scroll>
          {groupedSources(lists).map(({ type, mine }) => (
            <div key={type}>
              <MenuLabel>{LIST[type].label}</MenuLabel>
              <AllRow
                type={type}
                here={current.kind === 'all' && current.source === type}
                count={mine.length === 1 ? mine[0].count : undefined}
                onGo={() => setOpen(false)}
              />
              {mine.map(list => (
                <CollectionRow
                  key={list.id}
                  list={list}
                  here={current.kind === 'list' && current.id === list.id}
                  onGo={() => setOpen(false)}
                />
              ))}
            </div>
          ))}
          <MenuDivider />
          <Link
            href="/u/updates"
            onClick={() => setOpen(false)}
            className={menuItem({ className: 'text-muted' })}
          >
            All updates
          </Link>
          <Link
            href="/u/collections"
            onClick={() => setOpen(false)}
            className={menuItem({ className: 'text-muted' })}
          >
            Collections
          </Link>
        </MenuPanel>
      )}
    </div>
  );
}
