/** Optional cloud sync for reading preferences. The cookie still renders every
 *  page (lib/prefs.ts); the account holds a copy for readers who want devices
 *  to stay in step.
 *
 *  Whether this browser syncs is kept locally in localStorage (not on the
 *  account), so pausing sync on one device never pauses another. When enabled
 *  on sign-in, the account's copy wins (or receives this device's if the
 *  account has none yet), and later changes upload in order. Turning sync back
 *  on when local and cloud differ pauses in a `conflict` state so the reader
 *  chooses which copy wins instead of silently overwriting either. */
'use client';

import { useSyncExternalStore } from 'react';
import { PREFS_SYNC_STORAGE, prefsEqual, prefsFrom, type Prefs } from '@/lib/prefs';
import { accountPrefs, errorText, saveAccountPrefs } from '@/lib/user';
import { adoptPrefs, currentPrefs, keepPrefsWith } from './usePrefs';

export type SyncStatus = 'idle' | 'checking' | 'synced' | 'saving' | 'conflict' | 'error';

export interface PrefsSyncState {
  /** Device-local switch: true syncs with the account while signed in. */
  enabled: boolean;
  status: SyncStatus;
  /** Cloud copy awaiting the reader's choice when status === 'conflict'. */
  cloud: Prefs | null;
  /** Timestamp (ms) of the last completed sync in this tab, or null. */
  lastSyncedAt: number | null;
  error: string | null;
}

const SERVER_SNAPSHOT: PrefsSyncState = {
  enabled: true,
  status: 'idle',
  cloud: null,
  lastSyncedAt: null,
  error: null,
};

function readSyncEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(PREFS_SYNC_STORAGE) !== 'off';
  } catch {
    return true;
  }
}

function writeSyncEnabled(on: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (on) window.localStorage.removeItem(PREFS_SYNC_STORAGE);
    else window.localStorage.setItem(PREFS_SYNC_STORAGE, 'off');
  } catch {
    // Storage unavailable; keep the in-memory toggle for this tab.
  }
}

/** Monotonic generation invalidating late async answers from prior sessions or toggles. */
let generation = 0;
let linkedSignedIn = false;
let storageListening = false;
let enqueueWrite: ((prefs: Prefs) => Promise<void>) | null = null;
let state: PrefsSyncState | null = null;
const listeners = new Set<() => void>();

function ensureState(): PrefsSyncState {
  if (state === null) {
    state = { ...SERVER_SNAPSHOT, enabled: readSyncEnabled() };
  }
  return state;
}

function setState(patch: Partial<PrefsSyncState>): void {
  state = { ...ensureState(), ...patch };
  for (const notify of listeners) notify();
}

function detachWriter(): void {
  enqueueWrite = null;
  keepPrefsWith(null);
}

function attachWriter(mine: number): void {
  // Serialised: quick changes and manual syncs never land out of order, and
  // writes from a superseded session or disabled sync are dropped before sending.
  let queue = Promise.resolve();
  let pending = 0;
  const send = (prefs: Prefs): Promise<void> => {
    pending++;
    if (mine === generation) setState({ status: 'saving', error: null });
    const job = queue.then(async () => {
      try {
        if (mine !== generation) return;
        await saveAccountPrefs(prefs);
        if (mine === generation && pending === 1) {
          setState({ status: 'synced', lastSyncedAt: Date.now(), error: null });
        }
      } catch (err) {
        if (mine === generation && pending === 1) {
          setState({ status: 'error', error: errorText(err) });
        }
      } finally {
        pending = Math.max(0, pending - 1);
      }
    });
    queue = job;
    return job;
  };
  enqueueWrite = send;
  keepPrefsWith(prefs => {
    void send(prefs);
  });
}

function onStorage(e: StorageEvent): void {
  if (e.storageArea && e.storageArea !== window.localStorage) return;
  if (e.key !== null && e.key !== PREFS_SYNC_STORAGE) return;
  const next = readSyncEnabled();
  if (next === ensureState().enabled) return;
  if (!next) {
    generation++;
    detachWriter();
    setState({ enabled: false, status: 'idle', cloud: null, error: null });
  } else {
    setState({ enabled: true, cloud: null, error: null });
    if (linkedSignedIn) linkPrefs(true);
  }
}

/** Keep cross-tab storage listening active whenever the reader is signed in
 *  (even on tabs without a mounted usePrefsSync subscriber) OR a component is
 *  subscribed, so disabling sync in one tab immediately detaches writers in
 *  every other tab instead of silently overwriting the cloud copy. */
function syncStorageListener(): void {
  if (typeof window === 'undefined') return;
  const need = linkedSignedIn || listeners.size > 0;
  if (need && !storageListening) {
    window.addEventListener('storage', onStorage);
    storageListening = true;
  } else if (!need && storageListening) {
    window.removeEventListener('storage', onStorage);
    storageListening = false;
  }
}

function subscribe(notify: () => void): () => void {
  const wasListening = storageListening;
  listeners.add(notify);
  syncStorageListener();
  // Reconcile localStorage if we just resumed listening from an idle state.
  if (!wasListening) {
    const enabled = readSyncEnabled();
    if (enabled !== ensureState().enabled) {
      state = { ...ensureState(), enabled };
    }
  }
  return () => {
    listeners.delete(notify);
    syncStorageListener();
  };
}

function snapshot(): PrefsSyncState {
  return ensureState();
}

function serverSnapshot(): PrefsSyncState {
  return SERVER_SNAPSHOT;
}

/** Hooks up or tears down preference sync as the reader's session changes. */
export function linkPrefs(signedIn: boolean): void {
  linkedSignedIn = signedIn;
  syncStorageListener();
  const mine = ++generation;
  detachWriter();

  const enabled = readSyncEnabled();
  if (!signedIn || !enabled) {
    setState({
      enabled,
      status: 'idle',
      cloud: null,
      lastSyncedAt: signedIn ? ensureState().lastSyncedAt : null,
      error: null,
    });
    return;
  }

  setState({ enabled: true, status: 'checking', cloud: null, error: null });
  accountPrefs().then(
    saved => {
      if (mine !== generation) return;
      if (saved === null) {
        attachWriter(mine);
        void enqueueWrite?.(currentPrefs());
      } else {
        adoptPrefs(prefsFrom(saved));
        attachWriter(mine);
        setState({ status: 'synced', lastSyncedAt: Date.now(), error: null });
      }
    },
    err => {
      // Unreachable: this device stays as it is and sends nothing, rather than
      // overwrite choices it never saw.
      if (mine !== generation) return;
      setState({ status: 'error', error: errorText(err) });
    },
  );
}

/** Stops syncing preferences on this browser only; the cloud copy stays intact. */
export function disablePrefsSync(): void {
  generation++;
  detachWriter();
  writeSyncEnabled(false);
  setState({ enabled: false, status: 'idle', cloud: null, error: null });
}

/** Finalises an explicit local upload (`enablePrefsSync` on an empty cloud or
 *  `resolvePrefsConflict('local')`), immediately queueing a follow-up write if
 *  the reader edited preferences while the initial upload was in flight. */
function finishLocalUpload(mine: number, sent: Prefs): void {
  writeSyncEnabled(true);
  attachWriter(mine);
  const latest = currentPrefs();
  if (!prefsEqual(latest, sent)) {
    setState({ enabled: true, status: 'saving', cloud: null, error: null });
    void enqueueWrite?.(latest);
    return;
  }
  setState({
    enabled: true,
    status: 'synced',
    cloud: null,
    lastSyncedAt: Date.now(),
    error: null,
  });
}

/** Turns sync on for this browser. If the account already holds a different
 *  copy, pauses in `conflict` so the reader picks which side wins. */
export async function enablePrefsSync(): Promise<void> {
  if (!linkedSignedIn) return;
  const mine = ++generation;
  detachWriter();
  setState({ status: 'checking', cloud: null, error: null });

  try {
    const saved = await accountPrefs();
    if (mine !== generation) return;

    if (saved === null) {
      const sent = currentPrefs();
      await saveAccountPrefs(sent);
      if (mine !== generation) return;
      finishLocalUpload(mine, sent);
      return;
    }

    const remote = prefsFrom(saved);
    if (prefsEqual(currentPrefs(), remote)) {
      writeSyncEnabled(true);
      attachWriter(mine);
      setState({
        enabled: true,
        status: 'synced',
        cloud: null,
        lastSyncedAt: Date.now(),
        error: null,
      });
      return;
    }

    setState({ enabled: false, status: 'conflict', cloud: remote, error: null });
  } catch (err) {
    if (mine !== generation) return;
    setState({ enabled: false, status: 'error', cloud: null, error: errorText(err) });
  }
}

/** Resolves a pending `conflict` by adopting cloud, uploading local, or staying off. */
export async function resolvePrefsConflict(choice: 'cloud' | 'local' | 'cancel'): Promise<void> {
  const current = ensureState();
  if (choice === 'cancel') {
    generation++;
    setState({ enabled: false, status: 'idle', cloud: null, error: null });
    return;
  }
  if (!linkedSignedIn || current.status !== 'conflict' || !current.cloud) return;
  const mine = ++generation;
  detachWriter();

  if (choice === 'cloud') {
    adoptPrefs(current.cloud);
    writeSyncEnabled(true);
    attachWriter(mine);
    setState({
      enabled: true,
      status: 'synced',
      cloud: null,
      lastSyncedAt: Date.now(),
      error: null,
    });
    return;
  }

  setState({ status: 'saving', error: null });
  try {
    const sent = currentPrefs();
    await saveAccountPrefs(sent);
    if (mine !== generation) return;
    finishLocalUpload(mine, sent);
  } catch (err) {
    if (mine !== generation) return;
    setState({ enabled: false, status: 'error', cloud: null, error: errorText(err) });
  }
}

/** Uploads the current device's preferences immediately when sync is enabled.
 *  If the initial link failed (`enqueueWrite === null`), retries linking cleanly. */
export async function syncPrefsNow(): Promise<void> {
  if (!linkedSignedIn || !ensureState().enabled) return;
  if (!enqueueWrite) {
    linkPrefs(true);
    return;
  }
  await enqueueWrite(currentPrefs());
}

export function usePrefsSync(): PrefsSyncState {
  return useSyncExternalStore(subscribe, snapshot, serverSnapshot);
}
