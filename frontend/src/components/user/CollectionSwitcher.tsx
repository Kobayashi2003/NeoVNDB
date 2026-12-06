/** Moving between lists: an always-open column where there is room, else a
 *  button naming the current list. Grouped by type in both. */
'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Library } from 'lucide-react';
import { cn } from '@/lib/utils';
import { MenuDivider, MenuLabel, MenuPanel, menuItem } from '@/components/ui/Menu';
import { Chevron, pill } from '@/components/ui/Pill';
import { LIST, TYPES } from '@/lib/list';
import type { Collection } from '@/lib/user';
import { useMenu } from '@/hooks/useMenu';

function byType(lists: Collection[]) {
  return TYPES.map(type => ({ type, mine: lists.filter(l => l.type === type) })).filter(
    shelf => shelf.mine.length > 0,
  );
}

function Row({ list, here, onGo }: { list: Collection; here: boolean; onGo?: () => void }) {
  return (
    <Link
      href={`/u/collections/${list.id}`}
      onClick={onGo}
      aria-current={here ? 'page' : undefined}
      className={menuItem({ current: here })}
    >
      <span className="min-w-0 flex-1 truncate">{list.name}</span>
      <span className="shrink-0 tabular-nums text-muted">{list.count}</span>
    </Link>
  );
}

/** The column, for screens with room for one. */
export function CollectionColumn({
  lists,
  current,
  className,
}: {
  lists: Collection[];
  current: number;
  className?: string;
}) {
  return (
    <nav aria-label="Collections" className={cn('flex flex-col gap-4', className)}>
      {byType(lists).map(({ type, mine }) => (
        <div key={type} className="flex flex-col gap-0.5">
          <p className="px-2.5 text-3xs font-semibold uppercase tracking-wider text-muted/70">
            {LIST[type].label}
          </p>
          {mine.map(list => (
            <Row key={list.id} list={list} here={list.id === current} />
          ))}
        </div>
      ))}
      <div className="flex flex-col gap-1.5 border-t border-white/5 px-2.5 pt-3 text-xs">
        <Link href="/u/collections" className="text-muted transition-colors hover:text-white">
          Manage collections
        </Link>
        <Link href="/u/updates" className="text-muted transition-colors hover:text-white">
          Updates
        </Link>
      </div>
    </nav>
  );
}

/** The button, for screens without. */
export function CollectionPicker({
  lists,
  current,
  className,
}: {
  lists: Collection[];
  current: number;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const { box, panel: menu } = useMenu(open, setOpen);
  const here = lists.find(l => l.id === current);

  return (
    <div ref={box} className={cn('relative min-w-0 max-w-full', className)}>
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        className={pill({ tone: open ? 'on' : 'filled', className: 'max-w-full gap-1.5' })}
      >
        <Library className="icon-text h-3.5 w-3.5 shrink-0" aria-hidden />
        <span className="truncate">{here?.name ?? 'Collections'}</span>
        <Chevron open={open} />
      </button>

      {open && (
        <MenuPanel ref={menu} scroll>
          {byType(lists).map(({ type, mine }) => (
            <div key={type}>
              <MenuLabel>{LIST[type].label}</MenuLabel>
              {mine.map(list => (
                <Row
                  key={list.id}
                  list={list}
                  here={list.id === current}
                  onGo={() => setOpen(false)}
                />
              ))}
            </div>
          ))}
          <MenuDivider />
          <Link
            href="/u/collections"
            onClick={() => setOpen(false)}
            className={menuItem({ className: 'text-muted' })}
          >
            Manage collections
          </Link>
          <Link
            href="/u/updates"
            onClick={() => setOpen(false)}
            className={menuItem({ className: 'text-muted' })}
          >
            Updates
          </Link>
        </MenuPanel>
      )}
    </div>
  );
}
