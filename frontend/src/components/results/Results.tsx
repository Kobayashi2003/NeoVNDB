/** Results laid out for their type. Card building and arrangement are
 *  separate so a caller can wrap each card (collections add a checkbox);
 *  inside a selecting Collecting, cards become checkboxes on their own. */
'use client';

import { Fragment, useEffect, useMemo } from 'react';
import {
  CharacterCard,
  COVER,
  GoneCard,
  PORTRAIT,
  ProducerCard,
  ReleaseCard,
  StaffCard,
  TagCard,
  TraitCard,
  VNCard,
} from './ResultCards';
import {
  isGone,
  type CharacterRow,
  type ProducerRow,
  type ReleaseRow,
  type StaffRow,
  type TagRow,
  type TraitRow,
  type VNRow,
} from '@/lib/types';
import { Selectable } from '@/components/ui/Selection';
import { cn } from '@/lib/utils';
import { Placeholder, surface } from '@/components/ui/Surface';
import { useSelection } from './Collecting';

const GRID =
  'grid grid-cols-2 items-stretch gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 2xl:grid-cols-7';
const LIST = surface();
/** The grid's tiles in one sideways row, each about a grid column wide. The
 *  scroll box clips, so it is padded out by the room a tile's hover growth and
 *  border need, and pulled back by as much to stay in line. */
const STRIP =
  '-mx-1 grid auto-cols-[9.5rem] grid-flow-col items-stretch gap-3 overflow-x-auto overscroll-x-contain scroll-px-1 px-1 pb-2 pt-1 snap-x snap-mandatory sm:auto-cols-[10.5rem] [&>*]:snap-start';

/** How each type is laid out. Pictures are looked for by eye and go in a
 *  grid; the rest are looked for by name, and a grid of identical text boxes
 *  is harder to scan than rows. */
const SHAPES: Record<
  string,
  { ratio?: string; card: (row: never, sort?: string) => React.ReactNode }
> = {
  v: { ratio: COVER, card: (r: VNRow, sort) => <VNCard row={r} sort={sort} /> },
  c: { ratio: PORTRAIT, card: (r: CharacterRow, sort) => <CharacterCard row={r} sort={sort} /> },
  r: { card: (r: ReleaseRow) => <ReleaseCard row={r} /> },
  p: { card: (r: ProducerRow) => <ProducerCard row={r} /> },
  s: { card: (r: StaffRow) => <StaffCard row={r} /> },
  g: { card: (r: TagRow) => <TagCard row={r} /> },
  i: { card: (r: TraitRow) => <TraitCard row={r} /> },
};

function build(
  type: string,
  rows: unknown[],
  sort?: string,
): { layout: string; cards: Card[] } | null {
  const shape = SHAPES[type];
  if (!shape) return null;
  const grid = shape.ratio !== undefined;
  return {
    layout: grid ? GRID : LIST,
    cards: (rows as { id: string; title?: string; name?: string }[]).map(r => ({
      id: r.id,
      label: isGone(r) ? r.id : r.title || r.name || r.id,
      grid,
      node: isGone(r) ? <GoneCard id={r.id} ratio={shape.ratio} /> : shape.card(r as never, sort),
    })),
  };
}

interface Card {
  id: string;
  label: string;
  node: React.ReactNode;
  /** A tile in a grid, rather than a row in a stack. Whatever a caller puts
   *  around a card has to go somewhere different in the two: a tile has a
   *  picture to sit on top of, a row has its own leading icon already. */
  grid: boolean;
}

const TILE_TITLE_W = ['w-4/5', 'w-11/12', 'w-3/4', 'w-2/3', 'w-5/6', 'w-[70%]'];
const TILE_SUB_W = ['w-3/5', 'w-1/2', 'w-2/3', 'w-[55%]'];
const ROW_TITLE_W = ['w-2/5', 'w-1/2', 'w-1/3', 'w-[45%]', 'w-[38%]', 'w-[56%]'];
const ROW_DESC_W = ['w-3/5', 'w-2/3', 'w-1/2', 'w-[62%]', 'w-3/4', 'w-[55%]'];

/** Results still to come, laid out as they will be: tiles with a picture for
 *  the types that have one, type-matched rows for the rest. Set `caption` when
 *  cards carry an attribution line beneath them (e.g. Dashboard recommendations). */
export function ResultsWaiting({
  type,
  count = 12,
  caption = false,
}: {
  type: string;
  count?: number;
  caption?: boolean;
}) {
  const ratio = SHAPES[type]?.ratio;
  if (!ratio) {
    return (
      <div key="rows" className={LIST} aria-hidden>
        {Array.from({ length: count }, (_, i) => {
          const titleW = ROW_TITLE_W[i % ROW_TITLE_W.length];
          return (
            <div
              key={i}
              className="flex items-center gap-3 border-b border-white/5 px-3 py-2.5 last:border-0"
            >
              {type === 'r' ? (
                <>
                  <Placeholder className="hidden h-3 w-20 shrink-0 rounded sm:block" />
                  <Placeholder className="hidden h-3 w-10 shrink-0 rounded sm:block" />
                  <Placeholder className={cn('h-3.5 rounded', titleW)} />
                  <div className="ml-auto hidden shrink-0 items-center gap-1 sm:flex">
                    <Placeholder className="h-3 w-4 rounded-sm" />
                    <Placeholder className="h-3 w-4 rounded-sm" />
                  </div>
                </>
              ) : type === 'p' || type === 's' ? (
                <>
                  <Placeholder className="h-3 w-4 shrink-0 rounded-sm" />
                  <Placeholder className={cn('h-3.5 rounded', titleW)} />
                  <Placeholder className="ml-auto h-3 w-14 shrink-0 rounded" />
                </>
              ) : (
                <>
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    <Placeholder className={cn('h-3.5 rounded', titleW)} />
                    <Placeholder
                      className={cn('h-2.5 rounded', ROW_DESC_W[i % ROW_DESC_W.length])}
                    />
                  </div>
                  <Placeholder className="hidden h-3 w-14 shrink-0 rounded sm:block" />
                  <Placeholder className="h-3 w-10 shrink-0 rounded" />
                </>
              )}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <div key="grid" className={GRID} aria-hidden>
      {Array.from({ length: count }, (_, i) => {
        const tile = (
          <div className={surface('flex flex-col overflow-hidden')}>
            <Placeholder tone="well" className={cn('w-full shrink-0 rounded-none', ratio)} />
            <div className="flex min-h-14 flex-col gap-1.5 p-2">
              <Placeholder className={cn('h-3 rounded', TILE_TITLE_W[i % TILE_TITLE_W.length])} />
              <div className="flex items-center gap-1.5">
                <Placeholder className="h-2.5 w-14 rounded" />
                <Placeholder className="h-2.5 w-8 rounded" />
              </div>
              {type === 'c' && (
                <Placeholder
                  className={cn('mt-0.5 h-2.5 rounded', TILE_SUB_W[i % TILE_SUB_W.length])}
                />
              )}
            </div>
          </div>
        );
        if (!caption) return <Fragment key={i}>{tile}</Fragment>;
        return (
          <div key={i} className="flex min-w-0 flex-col gap-1">
            {tile}
            <Placeholder
              className={cn('mx-0.5 h-2.5 rounded', TILE_SUB_W[i % TILE_SUB_W.length])}
            />
          </div>
        );
      })}
    </div>
  );
}

export function Results({
  type,
  rows,
  wrap,
  strip = false,
  sort,
}: {
  type: string;
  rows: unknown[];
  /** Put something around each card. */
  wrap?: (card: Card) => React.ReactNode;
  /** One row that scrolls sideways instead of a grid that grows downward. */
  strip?: boolean;
  /** The order shown, so a card can show the value it is ordered by. */
  sort?: string;
}) {
  const built = build(type, rows, sort);
  const selection = useSelection();
  const chosenSet = useMemo(() => new Set(selection?.chosen ?? []), [selection?.chosen]);
  const ids = built?.cards.map(c => c.id).join(',') ?? '';
  const showing = selection?.showing;

  useEffect(() => {
    showing?.(ids ? ids.split(',') : []);
    return () => {
      showing?.([]);
    };
  }, [showing, ids]);

  if (!built) return null;

  // Inside a Collecting that is selecting, cards become checkboxes.
  const around =
    wrap ??
    ((card: Card) => (
      <Selectable
        active={!!selection}
        on={chosenSet.has(card.id)}
        grid={card.grid}
        label={card.label}
        onToggle={() => selection?.toggle(card.id)}
      >
        {card.node}
      </Selectable>
    ));

  return (
    <div className={strip && built.cards[0]?.grid ? STRIP : built.layout}>
      {built.cards.map(card => (
        // A fragment rather than a wrapper element: the card has to stay a
        // direct child of the grid or the layout is not a grid any more.
        <Fragment key={card.id}>{around(card)}</Fragment>
      ))}
    </div>
  );
}
