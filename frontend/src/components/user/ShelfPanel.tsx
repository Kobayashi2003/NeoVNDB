/** A set of saved ids -- a list, or what the reader rated -- drawn as results.
 *  How a page of it is read is lib/shelf.ts. The last answer stays on screen,
 *  dimmed, while the next is fetched, so paging or re-sorting changes the
 *  results and nothing around them. */
'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { TriangleAlert } from 'lucide-react';
import { commas } from '@/lib/format';
import { LIST, PAGE_SIZE, readsDown, type Sort } from '@/lib/list';
import { one, withParams, type Params } from '@/lib/href';
import { readShelf, type OwnSort, type ShelfPage, type ShelfSource } from '@/lib/shelf';
import { errorText } from '@/lib/user';
import { still } from '@/lib/viewTransitions';
import { Results, ResultsWaiting } from '@/components/results/Results';
import { Pagination } from '@/components/results/Pagination';
import { SortLinks } from '@/components/results/SortLinks';
import { Selectable, SelectButton } from '@/components/ui/Selection';
import { useNavigate } from '@/hooks/useNavigate';
import { useShelfChoice, type Choosing } from '@/hooks/useShelfChoice';
import { Callout } from '@/components/ui/Callout';
import { ControlLabel } from '@/components/ui/ControlLabel';
import { Notice, noticeAction } from '@/components/ui/Notice';
import { StickyBar } from '@/components/ui/StickyBar';
import { Placeholder } from '@/components/ui/Surface';
import { Mine, Missing, SearchInList } from './ShelfParts';

/** Toolbar + results placeholder rendered inside the real shelf shell once the
 *  entity `type` is confirmed, avoiding any layout guess while `lists` loads. */
function ShelfBodyWaiting({ type }: { type: string }) {
  return (
    <div className="skeleton-stage flex flex-col gap-4" aria-hidden>
      <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 py-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <ControlLabel>Sort</ControlLabel>
          <Placeholder className="h-7 w-16 rounded-full" />
          <Placeholder className="h-7 w-20 rounded-full" />
          <Placeholder className="h-7 w-16 rounded-full" />
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Placeholder className="h-7 w-36 rounded-full sm:w-44" />
          <Placeholder className="h-7 w-[4.5rem] rounded-full" />
        </div>
      </div>
      <ResultsWaiting type={type} />
    </div>
  );
}

interface Held extends ShelfPage {
  /** The request this answers; while it differs from the one wanted, the
   *  rows on screen are the previous answer. */
  key: string;
  /** The entity type the held rows belong to, so switching type tabs never
   *  feeds rows of one type into another type's cards or rows. */
  type: string;
  /** The source set (`list:id` / `ratings:type`) these rows belong to, so
   *  switching between two collections of the same type never displays stale
   *  rows from the previous list if the new read fails. */
  sourceKey: string;
}

export function ShelfPanel({
  type,
  source,
  sourceKey,
  own,
  path,
  params,
  page,
  title,
  aside,
  tabs,
  empty,
  bar,
  reloads = 0,
  noun,
  waiting = false,
  column = false,
}: {
  /** The vndb type letter of what is held; null until known. */
  type: string | null;
  /** Not to be read yet: the session is still being asked about. */
  waiting?: boolean;
  /** True inside a Shelf column that scrolls on its own from lg up. */
  column?: boolean;
  source: ShelfSource;
  /** Names the set: a new one drops the selection and leaves select mode. */
  sourceKey: string;
  /** The service's own orders, the default first. */
  own: OwnSort[];
  path: string;
  params: Params;
  page: number;
  title: React.ReactNode;
  /** Beside the title: a list picker. */
  aside?: React.ReactNode;
  /** A row of its own under the title, where it may wrap: type tabs. */
  tabs?: React.ReactNode;
  empty: React.ReactNode;
  bar: (c: Choosing) => React.ReactNode;
  /** Bumped by the caller to read again after a change of its own. */
  reloads?: number;
  /** What the set is called in sentences: "this list", "your ratings". */
  noun: string;
}) {
  const navigate = useNavigate();
  const search = one(params, 'q') ?? '';
  const sort = one(params, 'sort') ?? own[0].value;
  const ownSort = own.find(s => s.value === sort);
  // Each sort has its own default direction.
  const asked = one(params, 'reverse');
  const reverse =
    asked !== undefined
      ? asked === 'true'
      : readsDown([...own, ...(type ? LIST[type].sorts : [])], sort);

  const [held, setHeld] = useState<Held | null>(null);
  const [error, setError] = useState<{ key: string; message: string } | null>(null);
  const [mine, setMine] = useState(0);
  const current = held?.type === type && held?.sourceKey === sourceKey ? held : null;
  const rows = current?.rows ?? [];
  const here = rows.map(r => r.id);
  const choice = useShelfChoice(sourceKey, here, () => setMine(n => n + 1));

  const want = `${sourceKey}|${page}|${sort}|${reverse}|${search}|${reloads}|${mine}`;
  const activeError = error?.key === want ? error.message : null;

  useEffect(() => {
    if (!type || waiting) return;
    let live = true;

    readShelf({ type, source, own, sort, reverse, search, page }).then(
      got => {
        if (!live) return;
        // Removing the last items can leave the reader past the end.
        const last = Math.max(1, Math.ceil(got.count / PAGE_SIZE));
        if (page > last) {
          navigate.replace(withParams(path, params, { page: last === 1 ? null : String(last) }));
          return;
        }
        setHeld({ ...got, key: want, type, sourceKey });
        setError(null);
      },
      err => {
        if (live) setError({ key: want, message: errorText(err) });
      },
    );
    return () => {
      live = false;
    };
    // `want` names every input; the functions and objects behind it change
    // identity on each render without changing what they ask for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want, type, waiting]);

  // Wait until session and collection type are known before rendering any
  // shell or skeleton so numeric collection pages never flash a wrong grid.
  if (waiting || !type) return null;

  if (!current && activeError) {
    return (
      <Notice
        icon={TriangleAlert}
        title="This could not be loaded"
        tone="trouble"
        actions={
          <>
            <button
              type="button"
              onClick={() => setMine(n => n + 1)}
              className={noticeAction(true)}
            >
              Try again
            </button>
            <Link href="/u/collections" className={noticeAction()}>
              All collections
            </Link>
          </>
        }
      >
        {activeError}
      </Notice>
    );
  }

  const stale = !!current && current.key !== want;
  const sorts: Sort[] = [...own, ...(current?.tooBig ? [] : LIST[type].sorts)];
  // Highlight the order actually used, not the one in the address.
  const showing = current?.tooBig && !ownSort ? own[0].value : sort;
  // Ordered by when items were saved or rated, the cards say when.
  const dated = (id: string) => {
    const at = ownSort?.dated ? current?.dates.get(id) : undefined;
    return at && ownSort ? { at, label: ownSort.label } : undefined;
  };

  return (
    <div key="shelf" className="flex flex-col gap-4">
      {/* Still across pages, orders and searches of one list; raised so the
          list picker opens over the sticky toolbar and results. */}
      <div style={still(`head${path}`)} className="relative z-30 flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <h1 className="truncate text-xl font-bold sm:text-2xl">{title}</h1>
            {current && (
              <span className="shrink-0 text-sm tabular-nums text-muted">
                {commas(current.count)}
              </span>
            )}
          </div>
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 empty:hidden">
            {aside}
          </div>
        </div>

        {tabs}
      </div>

      {!current ? (
        <ShelfBodyWaiting key={`waiting-${type}`} type={type} />
      ) : (
        <>
          {(current.count > 0 || search) && (
            <StickyBar
              column={column}
              stillName={`controls${path}`}
              end={<SearchInList path={path} params={params} initial={search} noun={noun} />}
              trailing={
                rows.length > 0 || choice.selecting ? (
                  <SelectButton
                    active={choice.selecting}
                    onClick={choice.selecting ? choice.bar.onClose : choice.start}
                    title={choice.selecting ? 'Done selecting' : `Select entries in ${noun}`}
                  />
                ) : undefined
              }
            >
              <SortLinks
                path={path}
                params={params}
                sorts={sorts}
                active={showing}
                reverse={reverse}
              />
            </StickyBar>
          )}

          {current.missing ? (
            <Missing
              count={current.missing}
              noun={noun}
              order={own[0].label}
              href={withParams(path, params, { sort: null, reverse: null, page: null })}
            />
          ) : null}
          {current.withheld ? (
            // Kept on the list, only not shown: nothing here takes them off it.
            <p className="text-xs text-muted">
              {commas(current.withheld)} {current.withheld === 1 ? 'entry is' : 'entries are'} not
              shown here: this site is set to show only what is for all ages.
            </p>
          ) : null}
          {current.tooBig && (
            <p className="text-xs text-muted">
              This is longer than can be ordered by vndb&apos;s fields or searched here, so only{' '}
              {own.map(s => s.label.toLowerCase()).join(' and ')} work.
            </p>
          )}
          {activeError && (
            <Callout layout="banner" onRetry={() => setMine(n => n + 1)}>
              {activeError}
            </Callout>
          )}

          {rows.length === 0 ? (
            <p className="text-sm text-muted">
              {search ? (
                <>
                  Nothing in {noun} matches that.{' '}
                  <Link
                    href={withParams(path, params, { q: null, page: null })}
                    className="text-accent hover:underline"
                  >
                    Clear the search
                  </Link>
                  .
                </>
              ) : (
                empty
              )}
            </p>
          ) : (
            <div
              key="results"
              data-results
              data-stale={stale || undefined}
              className="animate-swap-in flex flex-col gap-4"
            >
              <Results
                type={type}
                rows={rows}
                sort={showing}
                wrap={card => (
                  <Selectable
                    active={choice.selecting}
                    on={choice.chosen.includes(card.id)}
                    grid={card.grid}
                    label={card.label}
                    onToggle={() => choice.toggle(card.id)}
                  >
                    <Mine
                      rating={current.ratings.get(card.id)}
                      date={dated(card.id)}
                      grid={card.grid}
                    >
                      {card.node}
                    </Mine>
                  </Selectable>
                )}
              />
              <Pagination
                path={path}
                params={params}
                page={page}
                count={current.count}
                pageSize={PAGE_SIZE}
              />
            </div>
          )}

          {choice.selecting && bar(choice.bar)}
        </>
      )}
    </div>
  );
}
