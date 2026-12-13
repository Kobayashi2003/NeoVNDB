/** Preferences live in a cookie so the server renders with them; hydrating
 *  them from localStorage caused a 0.17 CLS on VN pages. ~147 bytes sent with
 *  every same-origin request, images included; keep it small. Not httpOnly:
 *  the browser writes it. */

import type { SexualLevel, SpoilerLevel, ViolenceLevel } from './content';

export interface Prefs {
  /** Original script for names; translated text for tags and traits. */
  original: boolean;
  sexual: SexualLevel;
  violence: ViolenceLevel;
  /** Starting level for every section. */
  spoiler: SpoilerLevel;
  /** The relation graph: cards with covers, titles in release-year layers, and
   *  the overview map. */
  graphCovers: boolean;
  graphYears: boolean;
  graphOverview: boolean;
}

export const DEFAULTS: Prefs = {
  original: false,
  sexual: 'safe',
  violence: 'tame',
  spoiler: 0,
  graphCovers: true,
  graphYears: false,
  graphOverview: true,
};

export const PREFS_COOKIE = 'neovndb.prefs';

/** Written on every change only so other tabs hear of it: cookies fire no event. */
export const PREFS_STORAGE = 'neovndb:prefs';

/** Device-local opt-out for account preference sync (`'off'` disables sync on
 *  this browser without affecting other devices; absent or `'on'` syncs). */
export const PREFS_SYNC_STORAGE = 'neovndb:prefs-sync';

export const PREF_KEYS = [
  'original',
  'sexual',
  'violence',
  'spoiler',
  'graphCovers',
  'graphYears',
  'graphOverview',
] as const satisfies readonly (keyof Prefs)[];

/** True when two preference sets hold the same value for every field. */
export function prefsEqual(a: Prefs, b: Prefs): boolean {
  return PREF_KEYS.every(key => a[key] === b[key]);
}

/** Keys whose value differs between two preference sets, in stable display order. */
export function prefsDiffKeys(a: Prefs, b: Prefs): (keyof Prefs)[] {
  return PREF_KEYS.filter(key => a[key] !== b[key]);
}

function pick<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Invalid fields fall back to their default individually. */
export function readPrefs(raw: string | undefined | null): Prefs {
  if (!raw) return DEFAULTS;
  try {
    return prefsFrom(JSON.parse(raw));
  } catch {
    return DEFAULTS;
  }
}

/** The same for an object already parsed: what the reader's account holds,
 *  which another device, perhaps older or newer, may have written. */
export function prefsFrom(value: unknown): Prefs {
  if (typeof value !== 'object' || value === null) return DEFAULTS;
  const saved = value as Partial<Prefs>;
  return {
    original: typeof saved.original === 'boolean' ? saved.original : DEFAULTS.original,
    sexual: pick(saved.sexual, ['safe', 'suggestive', 'explicit'], DEFAULTS.sexual),
    violence: pick(saved.violence, ['tame', 'violent', 'brutal'], DEFAULTS.violence),
    spoiler: ([0, 1, 2] as const).includes(saved.spoiler as 0 | 1 | 2)
      ? (saved.spoiler as SpoilerLevel)
      : DEFAULTS.spoiler,
    graphCovers: typeof saved.graphCovers === 'boolean' ? saved.graphCovers : DEFAULTS.graphCovers,
    graphYears: typeof saved.graphYears === 'boolean' ? saved.graphYears : DEFAULTS.graphYears,
    graphOverview:
      typeof saved.graphOverview === 'boolean' ? saved.graphOverview : DEFAULTS.graphOverview,
  };
}
