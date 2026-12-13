/** @vitest-environment jsdom */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetCollections, refreshCollections, useCollections } from '@/hooks/useCollections';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useCollections', () => {
  // Read just before signing out, the last reader's lists came back after it.
  it('drops an answer that comes after the lists were forgotten', async () => {
    let answer: () => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>(resolve => {
            answer = () =>
              resolve(
                new Response(
                  JSON.stringify({
                    results: [{ id: 1, type: 'v', name: 'Theirs', count: 3, created_at: '' }],
                  }),
                ),
              );
          }),
      ),
    );
    const { result } = renderHook(() => useCollections(false));
    const asked = refreshCollections();
    act(() => forgetCollections());
    await act(async () => {
      answer();
      await asked;
    });
    expect(result.current.lists).toBeNull();
  });

  // A refresh requested while another is still in flight must wait for the
  // follow-up fetch so callers (e.g. post-mutation UI) see the fresh list.
  it('awaits the queued follow-up fetch when refreshed mid-flight', async () => {
    forgetCollections();
    const resolvers: Array<
      (
        lists: { id: number; type: string; name: string; count: number; created_at: string }[],
      ) => void
    > = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>(resolve => {
            resolvers.push(results => resolve(new Response(JSON.stringify({ results }))));
          }),
      ),
    );

    const { result } = renderHook(() => useCollections(false));
    const first = refreshCollections();
    const second = refreshCollections();

    let secondDone = false;
    void second.then(() => {
      secondDone = true;
    });

    await act(async () => {
      resolvers[0]([{ id: 1, type: 'v', name: 'Old', count: 1, created_at: '' }]);
      await first;
    });

    // Follow-up fetch has started and `second` must NOT have resolved yet.
    expect(resolvers).toHaveLength(2);
    expect(secondDone).toBe(false);

    await act(async () => {
      resolvers[1]([{ id: 1, type: 'v', name: 'Fresh', count: 2, created_at: '' }]);
      await second;
    });

    expect(secondDone).toBe(true);
    expect(result.current.lists?.[0].name).toBe('Fresh');
  });

  // An in-flight refresh from before sign-out settling later must not clear a
  // newly signed-in session's queued follow-up promise.
  it('never lets an old session clear the next session’s queued follow-up', async () => {
    forgetCollections();
    const resolvers: Array<
      (
        lists: { id: number; type: string; name: string; count: number; created_at: string }[],
      ) => void
    > = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>(resolve => {
            resolvers.push(results => resolve(new Response(JSON.stringify({ results }))));
          }),
      ),
    );

    const { result } = renderHook(() => useCollections(false));
    const oldFirst = refreshCollections();
    const oldQueued = refreshCollections();

    act(() => forgetCollections());

    const newFirst = refreshCollections();
    const newQueued = refreshCollections();

    // Old session's request resolves now while the new session is still in flight.
    await act(async () => {
      resolvers[0]([{ id: 1, type: 'v', name: 'OldUser', count: 1, created_at: '' }]);
      await oldFirst;
      await oldQueued;
    });

    // The new session's queued promise must still be active and deduplicated.
    expect(refreshCollections()).toBe(newQueued);
    expect(resolvers).toHaveLength(2);

    await act(async () => {
      resolvers[1]([{ id: 2, type: 'v', name: 'NewOld', count: 1, created_at: '' }]);
      await newFirst;
    });
    expect(resolvers).toHaveLength(3);

    await act(async () => {
      resolvers[2]([{ id: 2, type: 'v', name: 'NewFresh', count: 2, created_at: '' }]);
      await newQueued;
    });
    expect(result.current.lists?.[0].name).toBe('NewFresh');
  });
});
