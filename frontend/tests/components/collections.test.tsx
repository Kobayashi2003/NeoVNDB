/** @vitest-environment jsdom */
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CollectionButton } from '@/components/user/CollectionButton';
import { CollectionsPanel } from '@/components/user/CollectionsPanel';
import { RatingsBar } from '@/components/user/RatingsBar';
import { SelectBar } from '@/components/user/SelectBar';
import { forgetCollections, refreshCollections, useCollections } from '@/hooks/useCollections';
import { useSession } from '@/hooks/useSession';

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

describe('CollectionsPanel', () => {
  it('shows a blocking Notice with Try again when initial collections load fails, then recovers', async () => {
    forgetCollections();
    let listCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const path = new URL(String(input), 'http://x').pathname;
        if (path === '/userserve/session') {
          return new Response(
            JSON.stringify({ user: { id: 1, username: 'reader', is_admin: false } }),
            { status: 200 },
          );
        }
        if (path === '/userserve/collections') {
          listCalls++;
          if (listCalls === 1) {
            return new Response(JSON.stringify({ error: 'Collections store unavailable.' }), {
              status: 503,
            });
          }
          return new Response(
            JSON.stringify({
              results: [{ id: 10, type: 'v', name: 'Playing', count: 4, created_at: '' }],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ preferences: null }), { status: 200 });
      }),
    );

    render(<CollectionsPanel />);

    expect(
      await screen.findByRole('heading', {
        level: 2,
        name: 'Your collections could not be loaded',
      }),
    ).toBeVisible();
    expect(screen.getByText('Collections store unavailable.')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('link', { name: 'Playing' })).toBeVisible();
    expect(listCalls).toBe(2);
  });
});

describe('CollectionButton & account switching', () => {
  it('guards against late reveal, serialises rapid toggles, and keeps newly created lists on addMark failure', async () => {
    forgetCollections();
    let revealResolve!: () => void;
    let collectionsCalls = 0;
    const markOps: Array<{ method: string; resolve: () => void; reject: () => void }> = [];
    let failAddToCreated = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input), 'http://x');
        const method = init?.method ?? 'GET';
        if (url.pathname === '/userserve/session') {
          return new Response(
            JSON.stringify({ user: { id: 1, username: 'reader', is_admin: false } }),
          );
        }
        if (url.pathname === '/userserve/holding/v17') {
          return new Response(JSON.stringify({ collections: [] }));
        }
        if (method === 'GET' && url.pathname === '/userserve/collections') {
          collectionsCalls++;
          if (collectionsCalls === 2) {
            await new Promise<void>(r => {
              revealResolve = r;
            });
          }
          return new Response(
            JSON.stringify({
              results: [{ id: 10, type: 'v', name: 'Playing', count: 5, created_at: '' }],
            }),
          );
        }
        if (method === 'POST' && url.pathname === '/userserve/collections') {
          return new Response(
            JSON.stringify({ id: 20, type: 'v', name: 'Backlog', count: 0, created_at: '' }),
            { status: 201 },
          );
        }
        if (url.pathname === '/userserve/collections/20/marks/v17' && method === 'PUT') {
          if (failAddToCreated) {
            return new Response(JSON.stringify({ error: 'Mark failed.' }), { status: 500 });
          }
          return new Response(null, { status: 204 });
        }
        if (url.pathname === '/userserve/collections/10/marks/v17') {
          const ok = await new Promise<boolean>(r => {
            markOps.push({ method, resolve: () => r(true), reject: () => r(false) });
          });
          return ok
            ? new Response(null, { status: 204 })
            : new Response(JSON.stringify({ error: 'Write failed.' }), { status: 500 });
        }
        return new Response(JSON.stringify({ preferences: null }));
      }),
    );

    render(<CollectionButton id="v17" />);
    const toggleBtn = await screen.findByRole('button', { name: 'Save' });

    // First open loads Playing (count 5).
    await userEvent.click(toggleBtn);
    const playing = await screen.findByRole('button', { name: /Playing/ });
    expect(playing).toHaveTextContent('5');

    // Close and re-open: second reveal hangs while user clicks Playing twice rapidly (add -> remove).
    await userEvent.click(toggleBtn);
    await userEvent.click(toggleBtn);
    const row = screen.getByRole('button', { name: /Playing/ });
    await userEvent.click(row);
    await userEvent.click(row);

    // Only the first PUT is in flight; second waits in the per-list serialised chain.
    expect(markOps.map(op => op.method)).toEqual(['PUT']);

    // Stale second reveal finishes now; must NOT overwrite newer toggle state.
    revealResolve();
    await act(async () => {});

    // Finish PUT (ok) then fail DELETE -> rolls back cleanly to committed ON (count 6).
    markOps[0].resolve();
    await waitFor(() => expect(markOps.map(op => op.method)).toEqual(['PUT', 'DELETE']));
    markOps[1].reject();

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Write failed.'));
    expect(screen.getByRole('button', { name: /Playing/ })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /Playing/ })).toHaveTextContent('6');

    // Creating a new list whose follow-up addMark fails still surfaces the created list (count 0).
    failAddToCreated = true;
    await userEvent.click(screen.getByRole('button', { name: /New list/i }));
    await userEvent.type(screen.getByRole('textbox'), 'Backlog{Enter}');
    expect(await screen.findByRole('button', { name: /Backlog/ })).toHaveTextContent('0');
    expect(screen.getByRole('alert')).toHaveTextContent('Mark failed.');
  });

  it('drops cached collections immediately when switching directly to another account', async () => {
    forgetCollections();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(String(input), 'http://x').pathname;
        if (path === '/userserve/session') {
          return new Response(
            JSON.stringify({ user: { id: 1, username: 'alice', is_admin: false } }),
          );
        }
        if (path === '/userserve/collections') {
          return new Response(
            JSON.stringify({
              results: [{ id: 1, type: 'v', name: 'Alice list', count: 2, created_at: '' }],
            }),
          );
        }
        if (path === '/userserve/login' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 2,
              username: 'bob',
              email: null,
              is_admin: false,
              created_at: '',
            }),
          );
        }
        return new Response(JSON.stringify({ preferences: null }));
      }),
    );

    const { result: sessionHook } = renderHook(() => useSession());
    const { result: listsHook } = renderHook(() => useCollections(false));
    await waitFor(() => expect(sessionHook.current.status).toBe('in'));
    await act(async () => {
      await refreshCollections();
    });
    expect(listsHook.current.lists?.[0].name).toBe('Alice list');

    // Directly sign in as Bob without signing out first: Alice's lists must disappear immediately.
    await act(async () => {
      await sessionHook.current.signIn('bob', 'secret-123');
    });
    expect(listsHook.current.lists).toBeNull();
  });

  it('waits for in-flight toggles before reveal reads server state on quick reopen', async () => {
    forgetCollections();
    let putInFlight = false;
    let releasePut!: () => void;
    let serverHeld = false;
    let revealAfterReopenStarted = false;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input), 'http://x');
        const method = init?.method ?? 'GET';
        if (url.pathname === '/userserve/session') {
          return new Response(
            JSON.stringify({ user: { id: 1, username: 'reader', is_admin: false } }),
          );
        }
        if (url.pathname === '/userserve/holding/v17') {
          if (putInFlight) revealAfterReopenStarted = true;
          return new Response(JSON.stringify({ collections: serverHeld ? [10] : [] }));
        }
        if (method === 'GET' && url.pathname === '/userserve/collections') {
          return new Response(
            JSON.stringify({
              results: [
                { id: 10, type: 'v', name: 'Playing', count: serverHeld ? 6 : 5, created_at: '' },
              ],
            }),
          );
        }
        if (url.pathname === '/userserve/collections/10/marks/v17' && method === 'PUT') {
          putInFlight = true;
          await new Promise<void>(r => {
            releasePut = () => {
              serverHeld = true;
              r();
            };
          });
          return new Response(null, { status: 204 });
        }
        return new Response(JSON.stringify({ preferences: null }));
      }),
    );

    render(<CollectionButton id="v17" />);
    const toggleBtn = await screen.findByRole('button', { name: 'Save' });
    await userEvent.click(toggleBtn);
    const playing = await screen.findByRole('button', { name: /Playing/ });

    // Start PUT, then immediately close & reopen while PUT is still in flight.
    await userEvent.click(playing);
    await userEvent.click(toggleBtn);
    await userEvent.click(toggleBtn);
    await act(async () => {});
    // Reopen must NOT have fetched pre-write state yet while PUT is pending.
    expect(revealAfterReopenStarted).toBe(false);

    releasePut();
    await waitFor(() => expect(revealAfterReopenStarted).toBe(true));
    await waitFor(() => {
      const btn = screen.getByRole('button', { name: /Playing/ });
      expect(btn).toHaveAttribute('aria-pressed', 'true');
      expect(btn).toHaveTextContent('6');
    });
  });

  it('disarms confirmation in SelectBar and RatingsBar when chosen drops to 0', async () => {
    const baseSelect = {
      pageSize: 10,
      allOnPage: false,
      lists: [],
      busy: false,
      error: null,
      onAll: () => {},
      onMove: () => {},
      onRemove: () => {},
      onClose: () => {},
    };
    const { rerender, unmount } = render(<SelectBar {...baseSelect} chosen={1} />);
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(screen.getByText('Remove 1?')).toBeVisible();
    rerender(<SelectBar {...baseSelect} chosen={0} />);
    rerender(<SelectBar {...baseSelect} chosen={1} />);
    expect(screen.queryByText('Remove 1?')).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeVisible();
    unmount();

    const baseRate = {
      pageSize: 10,
      allOnPage: false,
      busy: false,
      error: null,
      onAll: () => {},
      onRate: () => {},
      onClear: () => {},
      onClose: () => {},
    };
    const rated = render(<RatingsBar {...baseRate} chosen={1} />);
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.getByText('Clear 1?')).toBeVisible();
    rated.rerender(<RatingsBar {...baseRate} chosen={0} />);
    rated.rerender(<RatingsBar {...baseRate} chosen={1} />);
    expect(screen.queryByText('Clear 1?')).toBeNull();
    expect(screen.getByRole('button', { name: 'Clear' })).toBeVisible();
  });
});
