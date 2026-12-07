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
});
