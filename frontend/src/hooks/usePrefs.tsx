/** Site-wide reading preferences in a module-level store shared across
 *  components and tabs. The context only carries what the server rendered with
 *  (from the cookie), so hydration matches. See lib/prefs.ts. */
'use client';

import { createContext, useContext, useSyncExternalStore } from 'react';
import {
  DEFAULTS,
  PREFS_COOKIE,
  PREFS_STORAGE,
  prefsEqual,
  readPrefs,
  type Prefs,
} from '@/lib/prefs';
import { useViewer } from './viewerContext';

export type { Prefs } from '@/lib/prefs';

export interface PrefsControl extends Prefs {
  set: (change: Partial<Prefs>) => void;
  /** Restores every reading preference to its default value. */
  reset: () => void;
  /** Also ungates sexual tags and traits. */
  explicit: boolean;
}

const listeners = new Set<() => void>();

/** Must stay referentially stable between changes for useSyncExternalStore. */
let current: Prefs | null = null;

function cookie(): string | null {
  const found = document.cookie.split('; ').find(pair => pair.startsWith(PREFS_COOKIE + '='));
  if (!found) return null;
  try {
    return decodeURIComponent(found.slice(PREFS_COOKIE.length + 1));
  } catch {
    return null;
  }
}

function writeCookie(prefs: Prefs): void {
  const value = encodeURIComponent(JSON.stringify(prefs));
  document.cookie = `${PREFS_COOKIE}=${value}; path=/; max-age=31536000; samesite=lax`;
}

function load(): Prefs {
  return readPrefs(cookie());
}

function snapshot(): Prefs {
  if (current === null) current = load();
  return current;
}

// Cookies fire no event, so localStorage is still written as the cross-tab signal.
function onStorage(e: StorageEvent): void {
  if (e.key !== PREFS_STORAGE) return;
  current = load();
  for (const notify of listeners) notify();
}

function subscribe(notify: () => void): () => void {
  if (listeners.size === 0) window.addEventListener('storage', onStorage);
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) window.removeEventListener('storage', onStorage);
  };
}

function apply(next: Prefs): void {
  current = next;
  writeCookie(current);
  try {
    window.localStorage.setItem(PREFS_STORAGE, JSON.stringify(current));
  } catch {
    // Only the cross-tab signal; the cookie already holds the value.
  }
  for (const notify of listeners) notify();
}

/** Set while a reader is signed in (hooks/accountPrefs.ts): every change the
 *  reader makes here is then also kept on their account. */
let keep: ((prefs: Prefs) => void) | null = null;

export function keepPrefsWith(save: ((prefs: Prefs) => void) | null): void {
  keep = save;
}

function update(change: Partial<Prefs>): void {
  apply({ ...snapshot(), ...change });
  keep?.(snapshot());
}

function reset(): void {
  update(DEFAULTS);
}

/** The account's preferences, taken over without being sent back. */
export function adoptPrefs(prefs: Prefs): void {
  if (prefsEqual(prefs, snapshot())) return;
  apply(prefs);
}

export function currentPrefs(): Prefs {
  return snapshot();
}

/** Supplied by the root layout, the only reader of the cookie. */
const Rendered = createContext<Prefs>(DEFAULTS);

export function PrefsRendered({ value, children }: { value: Prefs; children: React.ReactNode }) {
  return <Rendered value={value}>{children}</Rendered>;
}

/** Unmasked reading preferences as stored in the cookie (used by sync conflict
 *  comparison so site-wide all-ages masking never hides real stored diffs). */
export function useStoredPrefs(): Prefs {
  const rendered = useContext(Rendered);
  return useSyncExternalStore(subscribe, snapshot, () => rendered);
}

/** Subscribe to a single preference key (respecting site-wide all-ages masking
 *  on `sexual` and `violence`) so leaf components like `<Name>` and closed
 *  header controls skip re-renders when unrelated preferences change. */
export function usePref<K extends keyof Prefs>(key: K): Prefs[K] {
  const rendered = useContext(Rendered);
  const value = useSyncExternalStore(
    subscribe,
    () => snapshot()[key],
    () => rendered[key],
  );
  const { masked } = useViewer();
  if (masked && key === 'sexual') return 'safe' as Prefs[K];
  if (masked && key === 'violence') return 'tame' as Prefs[K];
  return value;
}

export function usePrefs(): PrefsControl {
  const { masked } = useViewer();
  const saved = useStoredPrefs();
  // Masked, the strictest levels are the ones in force, whatever was chosen:
  // the reader's choice is kept for when the mask comes off.
  const prefs = masked ? { ...saved, sexual: 'safe' as const, violence: 'tame' as const } : saved;
  return { ...prefs, set: update, reset, explicit: prefs.sexual === 'explicit' };
}
