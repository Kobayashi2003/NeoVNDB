/** The sections of a detail page as a row of pills that stays at the top of
 *  the column while it scrolls: where you are on a long page, and a click to
 *  go anywhere else on it. In place it is a row like a catalogue page's tabs;
 *  once it sticks it floats on a card, as the relation graph's controls do, so
 *  the text passing under it stays out of its way. The row scrolls sideways
 *  when it outgrows a phone.
 *
 *  The row is drawn on the server, empty, at its full height: the sections are
 *  only known once the page is live, and a row arriving then pushed the whole
 *  column down (a CLS of 0.026 on a slow line). Whether it shows at all is
 *  left to CSS (globals.css): fewer than three sections need no map, and a
 *  :has() rule knows that from the server's markup once the column has been
 *  parsed to its end (DetailShell's marker). */
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { useSidewaysWheel } from '@/hooks/useSidewaysWheel';
import { useStuck } from '@/hooks/useStuck';
import { CONTROL_H, pill } from './Pill';
import { FROSTED, Placeholder } from './Surface';

/** The placeholder pills' widths, about those of the sections' names. */
const WAITING = ['w-24', 'w-16', 'w-24', 'w-20'];

interface Mark {
  id: string;
  title: string;
  count: string | null;
}

/** How far below the row a section's top may sit and still count as the one
 *  being read: the heading has just come into view under it. */
const READING_SLACK = 48;

export function SectionNav({
  of = 'section[data-section]',
  className,
}: {
  /** The sections to list, each named by its `data-section`: every one by
   *  default, or a few large groups of them where the page has many. */
  of?: string;
  className?: string;
} = {}) {
  const [spot, setSpot] = useState<HTMLDivElement | null>(null);
  const [navEl, setNavEl] = useState<HTMLElement | null>(null);
  const nav = useRef<HTMLElement>(null);
  const attachNav = useCallback((el: HTMLElement | null) => {
    nav.current = el;
    setNavEl(el);
  }, []);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [current, setCurrent] = useState<string | null>(null);
  const stuck = useStuck(spot, navEl, 'top');
  // On a phone the row outgrows the screen and scrolls sideways.
  useSidewaysWheel(nav, 'ul');

  useEffect(() => {
    // The column the sections are in: its own scroll box from lg up, the
    // window below that. Both are listened to; only one ever moves.
    // Found from the spot, which is there before the first sections are.
    const box = spot?.closest<HTMLElement>('[data-scroll-top]');
    if (!box) return;

    const sections = () => [...box.querySelectorAll<HTMLElement>(of)];
    const atEnd = () => {
      const own = box.scrollHeight > box.clientHeight;
      return own
        ? box.scrollTop + box.clientHeight >= box.scrollHeight - 2
        : window.scrollY > 0 &&
            window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    };
    const read = () => {
      const row = nav.current?.getBoundingClientRect();
      const line = (row?.bottom ?? 0) + READING_SLACK;
      const all = sections();
      let lit = all[0]?.id ?? null;
      for (const s of all) if (s.getBoundingClientRect().top <= line) lit = s.id;
      // Scrolled to the very end, the last section may be too short to reach
      // the line.
      if (atEnd()) lit = all.at(-1)?.id ?? lit;
      setCurrent(lit);
    };
    // Sections come and go: the characters view replaces them, a spoiler
    // level adds one, a count changes.
    const collect = () => {
      const found = sections().map(s => ({
        id: s.id,
        title: s.dataset.section ?? '',
        count: s.dataset.count ?? null,
      }));
      setMarks(now =>
        now.length === found.length &&
        now.every((m, i) => m.id === found[i].id && m.count === found[i].count)
          ? now
          : found,
      );
      read();
    };

    // Ignore unrelated DOM churn inside sections (image loads, tooltips, etc.)
    // and only re-collect when an actual section node is added or removed.
    const hasSection = (nodes: NodeList) => {
      for (const n of nodes) {
        if (n instanceof Element && (n.matches(of) || n.querySelector(of))) return true;
      }
      return false;
    };
    const onMutate = (records: MutationRecord[]) => {
      if (
        records.some(
          r => r.type === 'attributes' || hasSection(r.addedNodes) || hasSection(r.removedNodes),
        )
      ) {
        collect();
      }
    };

    collect();
    const changes = new MutationObserver(onMutate);
    changes.observe(box, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-section', 'data-count'],
    });
    box.addEventListener('scroll', read, { passive: true });
    window.addEventListener('scroll', read, { passive: true });
    return () => {
      changes.disconnect();
      box.removeEventListener('scroll', read);
      window.removeEventListener('scroll', read);
    };
  }, [of, spot]);

  // The lit pill kept in view in a row that scrolls sideways. By the row's own
  // scrollLeft: scrollIntoView would also move the page, cutting short the
  // smooth scroll a click on the row has just started.
  useEffect(() => {
    const row = nav.current?.querySelector('ul');
    const lit = row?.querySelector<HTMLElement>('[aria-current]');
    if (!row || !lit) return;
    const left = lit.offsetLeft - row.offsetLeft;
    if (left < row.scrollLeft) row.scrollLeft = left;
    else if (left + lit.offsetWidth > row.scrollLeft + row.clientWidth)
      row.scrollLeft = left + lit.offsetWidth - row.clientWidth;
  }, [current]);

  return (
    <>
      <div ref={setSpot} aria-hidden />
      <nav
        ref={attachNav}
        aria-label="Sections"
        data-section-nav
        data-stuck={stuck || undefined}
        // Pulled left by the card's padding and border, so in place the first
        // pill lines up with the headings below.
        className={cn(
          'sticky top-[calc(var(--header-h)+0.5rem)] z-[25] -ml-[3px] mb-5 w-fit max-w-[calc(100%+3px)]',
          className,
        )}
      >
        <ul
          className={cn(
            'flex min-h-[34px] gap-1 overflow-x-auto rounded-full border p-0.5 transition-[background-color,border-color,box-shadow] duration-200 [scrollbar-width:none]',
            stuck ? FROSTED : 'border-transparent',
          )}
        >
          {/* Until the page is live and the sections known, pills to come
              rather than an empty row. */}
          {marks.length === 0 &&
            WAITING.map((width, i) => (
              <li key={i} className="shrink-0" aria-hidden>
                <Placeholder className={cn(CONTROL_H, 'rounded-full', width)} />
              </li>
            ))}
          {marks.map(m => (
            <li key={m.id} className="shrink-0">
              <a
                href={`#${m.id}`}
                aria-current={m.id === current ? 'location' : undefined}
                onClick={e => {
                  e.preventDefault();
                  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
                  document
                    .getElementById(m.id)
                    ?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });
                  setCurrent(m.id);
                }}
                className={pill({
                  tone: m.id === current ? 'on' : 'quiet',
                  className: 'gap-1.5',
                })}
              >
                {m.title}
                {m.count && <span className="tabular-nums text-muted">{m.count}</span>}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
