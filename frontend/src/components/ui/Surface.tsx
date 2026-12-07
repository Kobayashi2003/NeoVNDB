/** The site's two surfaces, as class helpers since the element varies (a
 *  section, a form, a dl, a link), and the placeholder that stands in for a
 *  surface still loading. */

import { cn } from '@/lib/utils';

/** The card everything sits on: sidebar panels, charts, forms, row lists.
 *  Static by default; pass `{ interactive: true }` on clickable cards so static
 *  containers do not falsely glow on hover. */
export function surface(className?: string, opts?: { interactive?: boolean }) {
  return cn(
    'rounded-lg border border-white/5 bg-surface',
    opts?.interactive && 'transition-colors hover:bg-surface-hover',
    className,
  );
}

/** Shared frosted chrome for floating bars and panels. Uses opaque
 *  `--surface-solid` (not translucent `--surface`) so `/85` yields a true,
 *  uniform 85% opacity everywhere instead of compounding alpha down to ~66%. */
export const FROSTED =
  'border-white/10 bg-surface-solid/85 shadow-lg shadow-black/35 backdrop-blur-md';

/** A panel floating over content, translucent so what passes under it shows
 *  it is above the page rather than part of it. */
export function floating(className?: string) {
  return cn('rounded-xl border', FROSTED, className);
}

/** Stretched primary link (`data-card-link`) covering its relative card/row,
 *  secondary association links elevated cleanly above it without nesting `<a>`,
 *  and keyboard focus-ring helper for the enclosing card/row. */
export const CARD_PRIMARY_LINK =
  'after:absolute after:inset-0 hover:text-accent focus-visible:outline-none';
export const CARD_SECONDARY_LINK =
  'relative z-[1] transition-colors hover:text-accent hover:underline focus-visible:rounded-sm focus-visible:text-accent focus-visible:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/70';

export function cardFocusRing(inset = false) {
  return cn(
    'group relative has-[[data-card-link]:focus-visible]:ring-2 has-[[data-card-link]:focus-visible]:ring-accent/70',
    inset && 'has-[[data-card-link]:focus-visible]:ring-inset',
  );
}

/** Shared keyboard focus cue for rows inside clipped scroll/menu containers
 *  (`Menu`, `TitleList`, `SiteStats`) where an outward outline would clip. */
export const ROW_FOCUS =
  'outline-none focus-visible:bg-white/[0.07] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent/60';

/** High-contrast neutral ring for green accent-filled chart bars and heatmap
 *  cells where a green ring would blend into the bar fill. */
export const CHART_FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-white/80';

/** The shimmering block held where something will be; size it to what replaces
 *  it, so nothing moves when that arrives. Draw the parts that need no data
 *  (frames, titles, table heads) for real and hold only the rest with these,
 *  shaped like it: a line of text, a cover, a chart. Use `tone="well"` for
 *  media/cover slots so the fill matches `bg-well` when images fade in. */
export function Placeholder({
  tone = 'subtle',
  className,
  style,
}: {
  tone?: 'subtle' | 'well';
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      className={cn('skeleton rounded-lg', tone === 'well' && 'skeleton-well', className)}
      style={style}
      aria-hidden
    />
  );
}

/** Lines of text still to come, the last one short as a paragraph's is. */
export function PlaceholderLines({ lines = 3, className }: { lines?: number; className?: string }) {
  return (
    <div className={cn('flex flex-col gap-2 py-0.5', className)} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <Placeholder
          key={i}
          className={cn('h-3 rounded', i === lines - 1 && lines > 1 ? 'w-2/5' : 'w-full')}
        />
      ))}
    </div>
  );
}
