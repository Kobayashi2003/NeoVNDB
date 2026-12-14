/** @vitest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  disablePrefsSync,
  enablePrefsSync,
  linkPrefs,
  resolvePrefsConflict,
  syncPrefsNow,
  usePrefsSync,
} from '@/hooks/accountPrefs';
import { currentPrefs, usePrefs } from '@/hooks/usePrefs';
import { DEFAULTS, PREFS_SYNC_STORAGE } from '@/lib/prefs';
import { accountPrefs, saveAccountPrefs } from '@/lib/user';

vi.mock('@/lib/user', () => ({
  accountPrefs: vi.fn(),
  saveAccountPrefs: vi.fn(() => Promise.resolve()),
  errorText: (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong.'),
}));

const read = vi.mocked(accountPrefs);
const save = vi.mocked(saveAccountPrefs);

/** Lets the account's answer, and the saves queued after it, settle. */
const settle = () => act(() => new Promise(resolve => setTimeout(resolve, 0)));

describe('preferences on the account', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    linkPrefs(false);
    const { result } = renderHook(() => usePrefs());
    act(() => result.current.set(DEFAULTS));
  });

  it('are taken on when the account has them, and changes go back', async () => {
    read.mockResolvedValue({ spoiler: 2, original: true });
    const { result } = renderHook(() => usePrefs());
    linkPrefs(true);
    await settle();
    expect(result.current.spoiler).toBe(2);
    expect(result.current.original).toBe(true);
    // Taking them on is not a change to send back.
    expect(save).not.toHaveBeenCalled();

    act(() => result.current.set({ graphYears: true }));
    act(() => result.current.set({ spoiler: 1 }));
    await settle();
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ graphYears: true, spoiler: 1 });
  });

  it('are given this device’s when the account has none', async () => {
    read.mockResolvedValue(null);
    const { result } = renderHook(() => usePrefs());
    act(() => result.current.set({ violence: 'brutal' }));
    linkPrefs(true);
    await settle();
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ violence: 'brutal' }));
  });

  it('are left alone when the account cannot be read, or once signed out', async () => {
    read.mockRejectedValue(new Error('down'));
    const { result } = renderHook(() => usePrefs());
    linkPrefs(true);
    await settle();
    act(() => result.current.set({ spoiler: 2 }));
    await settle();
    expect(save).not.toHaveBeenCalled();

    read.mockResolvedValue(null);
    linkPrefs(true);
    linkPrefs(false);
    await settle();
    act(() => result.current.set({ spoiler: 1 }));
    await settle();
    // The answer for the session that ended links nothing.
    expect(save).not.toHaveBeenCalled();
    expect(currentPrefs().spoiler).toBe(1);
  });

  it('keeps local changes off the account when sync is disabled on this device', async () => {
    read.mockResolvedValue({ spoiler: 2 });
    const { result: prefs } = renderHook(() => usePrefs());
    const { result: sync } = renderHook(() => usePrefsSync());

    linkPrefs(true);
    await settle();
    expect(sync.current.enabled).toBe(true);
    expect(sync.current.status).toBe('synced');

    act(() => disablePrefsSync());
    expect(window.localStorage.getItem(PREFS_SYNC_STORAGE)).toBe('off');
    expect(sync.current.enabled).toBe(false);
    expect(sync.current.status).toBe('idle');

    act(() => prefs.current.set({ original: true }));
    await settle();
    expect(save).not.toHaveBeenCalled();

    // Signing in again on an opted-out device neither reads nor overwrites cloud prefs.
    read.mockClear();
    linkPrefs(false);
    linkPrefs(true);
    await settle();
    expect(read).not.toHaveBeenCalled();
    expect(currentPrefs().original).toBe(true);
  });

  it('asks before overwriting when re-enabling sync with divergent copies', async () => {
    read.mockResolvedValue({ ...DEFAULTS, original: false, spoiler: 1 });
    const { result: prefs } = renderHook(() => usePrefs());
    const { result: sync } = renderHook(() => usePrefsSync());

    linkPrefs(true);
    await settle();
    act(() => disablePrefsSync());
    act(() => prefs.current.set({ original: true }));

    await act(async () => {
      await enablePrefsSync();
    });
    expect(sync.current.status).toBe('conflict');
    expect(sync.current.enabled).toBe(false);
    expect(sync.current.cloud?.original).toBe(false);
    expect(save).not.toHaveBeenCalled();

    // Choosing cloud adopts remote without pushing back and re-enables sync.
    await act(async () => {
      await resolvePrefsConflict('cloud');
    });
    expect(sync.current.enabled).toBe(true);
    expect(sync.current.status).toBe('synced');
    expect(currentPrefs().original).toBe(false);
    expect(save).not.toHaveBeenCalled();

    // Choosing local uploads this device's copy.
    act(() => disablePrefsSync());
    act(() => prefs.current.set({ graphYears: true }));
    await act(async () => {
      await enablePrefsSync();
    });
    expect(sync.current.status).toBe('conflict');
    await act(async () => {
      await resolvePrefsConflict('local');
    });
    expect(sync.current.enabled).toBe(true);
    expect(sync.current.status).toBe('synced');
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ graphYears: true }));
  });

  it('uploads immediately on manual syncPrefsNow when enabled', async () => {
    read.mockResolvedValue({ ...DEFAULTS });
    const { result: sync } = renderHook(() => usePrefsSync());
    linkPrefs(true);
    await settle();
    save.mockClear();

    await act(async () => {
      await syncPrefsNow();
    });
    expect(save).toHaveBeenCalledTimes(1);
    expect(sync.current.status).toBe('synced');
    expect(sync.current.lastSyncedAt).not.toBeNull();
  });

  it('detaches the background writer when another tab turns sync off without usePrefsSync mounted', async () => {
    read.mockResolvedValue({ ...DEFAULTS });
    const { result: prefs } = renderHook(() => usePrefs());
    linkPrefs(true);
    await settle();
    save.mockClear();

    window.localStorage.setItem(PREFS_SYNC_STORAGE, 'off');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: PREFS_SYNC_STORAGE }));
    });

    act(() => prefs.current.set({ original: true }));
    await settle();
    expect(save).not.toHaveBeenCalled();
  });

  it('handles conflict cancellation and local-upload failure cleanly', async () => {
    read.mockResolvedValue({ ...DEFAULTS, original: false });
    const { result: prefs } = renderHook(() => usePrefs());
    const { result: sync } = renderHook(() => usePrefsSync());

    linkPrefs(true);
    await settle();
    act(() => disablePrefsSync());
    act(() => prefs.current.set({ original: true }));

    await act(async () => {
      await enablePrefsSync();
    });
    expect(sync.current.status).toBe('conflict');
    expect(sync.current.cloud).not.toBeNull();

    await act(async () => {
      await resolvePrefsConflict('cancel');
    });
    expect(sync.current).toMatchObject({ enabled: false, status: 'idle', cloud: null });

    await act(async () => {
      await enablePrefsSync();
    });
    save.mockRejectedValueOnce(new Error('upload failed'));
    await act(async () => {
      await resolvePrefsConflict('local');
    });
    expect(sync.current).toMatchObject({
      enabled: false,
      status: 'error',
      cloud: null,
      error: 'upload failed',
    });
  });

  it('retries linking on syncPrefsNow when the initial sign-in read failed', async () => {
    read.mockRejectedValueOnce(new Error('temporarily down'));
    const { result: sync } = renderHook(() => usePrefsSync());
    linkPrefs(true);
    await settle();
    expect(sync.current).toMatchObject({
      enabled: true,
      status: 'error',
      error: 'temporarily down',
    });

    read.mockResolvedValueOnce({ ...DEFAULTS, spoiler: 2 });
    await act(async () => {
      await syncPrefsNow();
    });
    await settle();
    expect(sync.current.status).toBe('synced');
    expect(currentPrefs().spoiler).toBe(2);
  });

  it('re-enables sync when another tab clears localStorage (StorageEvent key === null)', async () => {
    read.mockResolvedValue({ ...DEFAULTS, spoiler: 1 });
    const { result: sync } = renderHook(() => usePrefsSync());
    linkPrefs(true);
    await settle();

    act(() => disablePrefsSync());
    expect(sync.current.enabled).toBe(false);
    read.mockClear();

    window.localStorage.clear();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    await settle();
    expect(read).toHaveBeenCalledTimes(1);
    expect(sync.current.enabled).toBe(true);
    expect(sync.current.status).toBe('synced');
  });

  it('queues a follow-up upload if preferences change while an explicit local upload is in flight', async () => {
    const { result: prefs } = renderHook(() => usePrefs());
    const { result: sync } = renderHook(() => usePrefsSync());

    // 1. enablePrefsSync() when cloud has no copy yet.
    read.mockResolvedValueOnce({ ...DEFAULTS });
    linkPrefs(true);
    await settle();
    act(() => disablePrefsSync());
    read.mockResolvedValueOnce(null);

    let finishFirst!: () => void;
    save.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finishFirst = resolve;
        }),
    );

    const enabling = enablePrefsSync();
    await settle();
    // Edit preferences while the initial upload is still awaiting saveAccountPrefs.
    act(() => prefs.current.set({ original: true }));
    await act(async () => {
      finishFirst();
      await enabling;
    });
    await settle();

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ original: true });
    expect(sync.current.status).toBe('synced');

    // 2. resolvePrefsConflict('local') with a concurrent edit in flight.
    save.mockClear();
    act(() => disablePrefsSync());
    read.mockResolvedValueOnce({ ...DEFAULTS, original: false });
    await act(async () => {
      await enablePrefsSync();
    });
    expect(sync.current.status).toBe('conflict');

    let finishConflictUpload!: () => void;
    save.mockImplementationOnce(
      () =>
        new Promise<void>(resolve => {
          finishConflictUpload = resolve;
        }),
    );

    const resolving = resolvePrefsConflict('local');
    await settle();
    act(() => prefs.current.set({ graphYears: true }));
    await act(async () => {
      finishConflictUpload();
      await resolving;
    });
    await settle();

    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls.at(-1)?.[0]).toMatchObject({ original: true, graphYears: true });
    expect(sync.current.status).toBe('synced');
  });

  it('does not flash a stale error when a superseded write fails while a newer write is queued', async () => {
    read.mockResolvedValue({ ...DEFAULTS });
    const { result: prefs } = renderHook(() => usePrefs());
    const { result: sync } = renderHook(() => usePrefsSync());
    linkPrefs(true);
    await settle();

    let rejectFirst!: (err: Error) => void;
    let resolveSecond!: () => void;
    save
      .mockImplementationOnce(
        () =>
          new Promise<void>((_, reject) => {
            rejectFirst = reject;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<void>(resolve => {
            resolveSecond = resolve;
          }),
      );

    act(() => prefs.current.set({ original: true }));
    act(() => prefs.current.set({ spoiler: 2 }));
    await settle();
    expect(sync.current.status).toBe('saving');

    // First write fails while the newer full snapshot is still pending.
    await act(async () => {
      rejectFirst(new Error('transient blip'));
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(sync.current.status).toBe('saving');
    expect(sync.current.error).toBeNull();

    await act(async () => {
      resolveSecond();
      await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(sync.current.status).toBe('synced');
    expect(sync.current.error).toBeNull();
  });
});
