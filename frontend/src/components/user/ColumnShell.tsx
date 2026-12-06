/** Shared two-column independent-scroll frame for reader pages that keep a
 *  persistent left navigation column beside the active panel (Collections via
 *  Shelf, Updates via UpdatesFrame). Keeps `<main>`, column overflow, and the
 *  Chromium `lg:pb-0` scroll-box + inner `lg:pb-12` contract in one place so
 *  floating Pagination settles cleanly at the bottom of every column. */
'use client';

const MAIN =
  'mx-auto flex w-full max-w-page flex-col px-4 py-6 pb-12 lg:h-[calc(100vh-var(--header-h,0px))] lg:overflow-hidden lg:py-0';
const ROW = 'flex w-full gap-6 lg:h-full';

/** Base classes for the independently scrolling left sidebar column on `lg+`. */
export const SPLIT_SIDEBAR =
  '-mx-1 hidden w-56 shrink-0 overflow-y-auto overscroll-contain px-1 py-6 [scrollbar-gutter:stable] lg:flex';

// Keep `padding-bottom: 0` on the scroll box itself (the inner wrapper holds
// `lg:pb-12`): in Chromium, `padding-bottom` on a scroll container insets
// `sticky bottom-*` and stops Pagination from settling at the bottom.
const BODY =
  'min-w-0 flex-1 lg:-ml-2.5 lg:overflow-y-auto lg:overscroll-contain lg:pb-0 lg:pl-2.5 lg:pr-3 lg:pt-6 lg:[scrollbar-gutter:stable]';

export function ColumnShell({
  signedOut,
  sidebar,
  children,
}: {
  /** Rendered in place of the two-column frame when the reader is signed out. */
  signedOut?: React.ReactNode;
  /** Left column on `lg+`, or `null` while lists load (reserves column width). */
  sidebar: React.ReactNode | null;
  children: React.ReactNode;
}) {
  if (signedOut) {
    return (
      <main className={MAIN}>
        <div className={ROW}>
          <div className={BODY}>
            <div className="lg:pb-12">{signedOut}</div>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className={MAIN}>
      <div className={ROW}>
        {sidebar ?? <div className="hidden w-[13.5rem] shrink-0 lg:block" aria-hidden />}
        <div data-scroll-top className={BODY}>
          <div className="lg:pb-12">{children}</div>
        </div>
      </div>
    </main>
  );
}
