/** Shared option tables for reading preferences, kept in one place so the
 *  header's ViewMenu and /settings never drift in labels or severity colours. */

import type { SexualLevel, ViolenceLevel } from './content';
import type { Prefs } from './prefs';

/** One selectable option inside a Segmented control. Kept in `lib/` so shared
 *  option tables stay strictly below `components/ui/`. */
export interface Option<T extends string> {
  value: T;
  label: string;
  /** Shown below sm, where the full label will not fit. */
  short?: string;
  /** Active-state classes; the neutral fill is used when absent. */
  activeClass?: string;
}

export const SEXUAL_OPTIONS: Option<SexualLevel>[] = [
  { value: 'safe', label: 'Safe' },
  {
    value: 'suggestive',
    label: 'Suggestive',
    short: 'Sugg',
    activeClass: 'bg-yellow-500/80 text-black',
  },
  { value: 'explicit', label: 'Explicit', short: 'Expl', activeClass: 'bg-red-500/80 text-white' },
];

export const VIOLENCE_OPTIONS: Option<ViolenceLevel>[] = [
  { value: 'tame', label: 'Tame' },
  {
    value: 'violent',
    label: 'Violent',
    short: 'Viol',
    activeClass: 'bg-orange-500/80 text-black',
  },
  { value: 'brutal', label: 'Brutal', short: 'Brut', activeClass: 'bg-red-800/80 text-white' },
];

/** Written as strings because Segmented keys options by string; the stored
 *  spoiler level is a number (0 | 1 | 2). */
export const SPOILER_OPTIONS: Option<string>[] = [
  { value: '0', label: 'None' },
  { value: '1', label: 'Minor', activeClass: 'bg-yellow-500/80 text-black' },
  { value: '2', label: 'All', activeClass: 'bg-orange-500/80 text-black' },
];

/** Short labels for describing preference differences during cloud-sync checks. */
export const PREF_LABELS: Record<keyof Prefs, string> = {
  sexual: 'Sexual content',
  violence: 'Violent content',
  spoiler: 'Default spoilers',
  original: 'Original script',
  graphCovers: 'Graph covers',
  graphYears: 'Graph year layers',
  graphOverview: 'Graph overview',
};

/** Readable value text for one preference key. */
export function formatPrefValue<K extends keyof Prefs>(key: K, value: Prefs[K]): string {
  switch (key) {
    case 'sexual':
      return SEXUAL_OPTIONS.find(o => o.value === value)?.label ?? String(value);
    case 'violence':
      return VIOLENCE_OPTIONS.find(o => o.value === value)?.label ?? String(value);
    case 'spoiler':
      return SPOILER_OPTIONS.find(o => o.value === String(value))?.label ?? String(value);
    default:
      return value ? 'On' : 'Off';
  }
}
