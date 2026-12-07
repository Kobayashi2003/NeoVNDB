/** Shared text-field and action-button class helpers, so forms, dialogs and
 *  inline panels speak one visual dialect instead of hand-writing competing
 *  input/button styles. */

import { cn } from '@/lib/utils';

/** Shared focus cue for text inputs: replaces the low-contrast white border
 *  with an accessible brand-green focus border and soft outer glow. */
export const FIELD_FOCUS =
  'outline-none transition-colors focus:border-accent/65 focus:ring-2 focus:ring-accent/20';

/** Matching wrapper focus cue when a borderless `<input>` sits inside a pill or
 *  recessed search box (`SearchPill`, condition `SearchBox`). */
export const FIELD_FOCUS_WITHIN =
  'focus-within:border-accent/65 focus-within:ring-2 focus-within:ring-accent/20';

/** Standard recessed text field (`md` for standalone forms, `sm` for inline or
 *  menu inputs). */
export function field({
  size = 'md',
  className,
}: {
  size?: 'sm' | 'md';
  className?: string;
} = {}) {
  return cn(
    'rounded-lg border border-white/10 bg-background/40',
    FIELD_FOCUS,
    size === 'md' ? 'px-3 py-2 text-sm' : 'px-2.5 py-1.5 text-xs',
    className,
  );
}

/** Standalone action button or link (`primary` filled accent, `secondary`
 *  subtle fill, `danger` soft red). */
export function actionButton({
  tone = 'secondary',
  size = 'sm',
  className,
}: {
  tone?: 'primary' | 'secondary' | 'danger';
  size?: 'sm' | 'md';
  className?: string;
} = {}) {
  return cn(
    'inline-flex shrink-0 items-center justify-center rounded-full font-semibold transition-colors disabled:opacity-50',
    size === 'md' ? 'px-4 py-2 text-sm' : 'px-3 py-1.5 text-xs',
    tone === 'primary' && 'bg-accent text-background hover:bg-accent-hover',
    tone === 'secondary' && 'bg-white/10 text-white hover:bg-white/20',
    tone === 'danger' && 'bg-red-500/15 text-red-300 hover:bg-red-500/25',
    className,
  );
}
