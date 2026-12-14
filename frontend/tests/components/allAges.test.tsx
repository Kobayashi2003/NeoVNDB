/** @vitest-environment jsdom */
import { StrictMode } from 'react';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ViewMenu } from '@/components/layout/ViewMenu';
import { usePrefs } from '@/hooks/usePrefs';
import { ViewerRendered } from '@/hooks/useViewer';
import { PREFS_COOKIE } from '@/lib/prefs';
import { readShelf, type OwnSort, type ShelfSource } from '@/lib/shelf';
import { withheld, type Viewer } from '@/lib/api';
import { router } from '../router';

const at = vi.hoisted(() => ({ path: '/' }));
vi.mock('next/navigation', () => ({
  useRouter: () => router,
  usePathname: () => at.path,
  useSearchParams: () => new URLSearchParams(),
}));

/** Answers the read API's id lookups from `answer`, and the user service's
 *  session (which the viewer follows) with nobody. */
function apis(answer: (ids: string[]) => object) {
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const url = new URL(String(input), 'http://x');
    if (url.pathname === '/userserve/session') return new Response('{"user":null}');
    return new Response(JSON.stringify(answer((url.searchParams.get('id') ?? '').split(','))));
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

const inMode = (viewer: Viewer) =>
  function Wrapper({ children }: { children: React.ReactNode }) {
    return <ViewerRendered value={viewer}>{children}</ViewerRendered>;
  };

beforeEach(() => apis(() => ({ results: [], count: 0, more: false })));
afterEach(() => {
  vi.unstubAllGlobals();
  document.cookie = `${PREFS_COOKIE}=; max-age=0`;
});

describe('an address the mask holds back', () => {
  it('is known held back however its number is written', async () => {
    apis(() => ({ results: [], count: 0, more: false, withheld: ['v17'] }));
    for (const id of ['v17', 'v017', 'V17']) {
      expect(await withheld('vn', id, 'id')).toBe(true);
    }
    expect(await withheld('vn', 'v170', 'id')).toBe(false);
  });
});

describe('all-ages mode in the content menu', () => {
  it('offers no levels to choose, and says why', async () => {
    const { unmount } = render(<ViewMenu />, {
      wrapper: inMode({ masked: true, reason: 'guest' }),
    });
    await userEvent.click(screen.getByRole('button', { name: 'What to show' }));
    expect(screen.queryByRole('radiogroup', { name: 'Sexual content' })).toBeNull();
    expect(screen.getByText(/Sign in to choose what else to see/)).toBeInTheDocument();
    // Spoilers are still the reader's to set.
    expect(screen.getByRole('radiogroup', { name: 'Spoilers' })).toBeInTheDocument();
    unmount();

    render(<ViewMenu />, { wrapper: inMode({ masked: true, reason: 'site' }) });
    await userEvent.click(screen.getByRole('button', { name: 'What to show' }));
    expect(screen.getByText(/An administrator has set this site/)).toBeInTheDocument();
  });

  it('holds the levels at the strictest, and keeps the reader’s own for later', () => {
    const open = renderHook(() => usePrefs(), { wrapper: inMode({ masked: false, reason: null }) });
    act(() => open.result.current.set({ sexual: 'explicit', violence: 'brutal' }));
    expect(open.result.current).toMatchObject({ sexual: 'explicit', violence: 'brutal' });

    const masked = renderHook(() => usePrefs(), {
      wrapper: inMode({ masked: true, reason: 'guest' }),
    });
    expect(masked.result.current).toMatchObject({
      sexual: 'safe',
      violence: 'tame',
      explicit: false,
    });
    // Kept as chosen, so it is there again once the mask comes off.
    expect(decodeURIComponent(document.cookie)).toContain('"sexual":"explicit"');
    act(() => open.result.current.set({ sexual: 'safe', violence: 'tame' }));
  });
});

describe('the administrator changing all-ages mode', () => {
  afterEach(() => {
    at.path = '/';
    router.refresh.mockClear();
  });

  it('redraws the page on the next move, once, and only when the answer changed', async () => {
    let now: Viewer = { masked: false, reason: null };
    const fetch = apis(() => ({}));
    fetch.mockImplementation(async (input: string | URL | Request) =>
      String(input).includes('/meta/viewer')
        ? new Response(JSON.stringify(now))
        : new Response('{"user":null}'),
    );
    const wrapper = inMode({ masked: false, reason: null });
    const { rerender } = render(<p />, { wrapper });
    // The page drawn first is not asked about again.
    expect(fetch.mock.calls.some(([u]) => String(u).includes('/meta/viewer'))).toBe(false);

    at.path = '/v';
    rerender(<p />);
    await act(async () => {});
    expect(router.refresh).not.toHaveBeenCalled();

    now = { masked: true, reason: 'site' };
    at.path = '/c';
    rerender(<p />);
    await act(async () => {});
    expect(router.refresh).toHaveBeenCalledTimes(1);
    // Still drawn unmasked (the refresh is a mock): not redrawn again on the spot.
    rerender(<p />);
    await act(async () => {});
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it('re-probes cleanly after an interrupted in-flight viewer check', async () => {
    let resolveFirst!: (v: Response) => void;
    let calls = 0;
    const fetch = apis(() => ({}));
    fetch.mockImplementation(async (input: string | URL | Request) => {
      if (!String(input).includes('/meta/viewer')) return new Response('{"user":null}');
      calls++;
      if (calls === 1) {
        return new Promise<Response>(r => {
          resolveFirst = r;
        });
      }
      return new Response(JSON.stringify({ masked: true, reason: 'site' }));
    });
    const { rerender } = render(
      <StrictMode>
        <ViewerRendered value={{ masked: false, reason: null }}>
          <p />
        </ViewerRendered>
      </StrictMode>,
    );
    // Navigate to /v (probe #1 hangs), then interrupt by changing rendered props
    // before probe #1 resolves so cleanup runs while it is still in flight.
    at.path = '/v';
    rerender(
      <StrictMode>
        <ViewerRendered value={{ masked: false, reason: null }}>
          <p />
        </ViewerRendered>
      </StrictMode>,
    );
    await waitFor(() => expect(calls).toBe(1));

    rerender(
      <StrictMode>
        <ViewerRendered value={{ masked: true, reason: 'guest' }}>
          <p />
        </ViewerRendered>
      </StrictMode>,
    );
    // Resolve cancelled first probe; second probe on /v must still have run and refreshed.
    await waitFor(() => expect(calls).toBe(2));
    resolveFirst(new Response(JSON.stringify({ masked: false, reason: null })));
    await waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
  });

  it('refreshes when a guest signs in before the initial /session probe returns (unknown -> in)', async () => {
    vi.resetModules();
    let resolveSession!: () => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const path = new URL(String(input), 'http://x').pathname;
        if (path === '/userserve/session') {
          await new Promise<void>(r => {
            resolveSession = r;
          });
          return new Response('{"user":null}');
        }
        if (path === '/userserve/login' && init?.method === 'POST') {
          return new Response(
            JSON.stringify({
              id: 7,
              username: 'fast',
              email: null,
              is_admin: false,
              created_at: '',
            }),
          );
        }
        return new Response(JSON.stringify({ preferences: null }));
      }),
    );

    const { ViewerRendered: FreshViewer } = await import('@/hooks/useViewer');
    const { useSession: freshUseSession } = await import('@/hooks/useSession');

    const { result } = renderHook(() => freshUseSession(), {
      wrapper: ({ children }) => (
        <FreshViewer value={{ masked: true, reason: 'guest' }}>{children}</FreshViewer>
      ),
    });
    expect(result.current.status).toBe('unknown');

    await act(async () => {
      await result.current.signIn('fast', 'password123');
    });
    expect(router.refresh).toHaveBeenCalledTimes(1);
    resolveSession();
    await act(async () => {});
  });
});

describe('a shelf in all-ages mode', () => {
  const own: OwnSort[] = [{ value: 'added', label: 'Added', by: 'added' }];
  const saved = [
    { id: 'v100', rating: null, at: '2026-11-01' },
    { id: 'v101', rating: 8, at: '2026-11-02' },
    { id: 'v999', rating: null, at: '2026-11-03' },
  ];
  const source: ShelfSource = {
    page: async () => ({ rows: saved, count: saved.length }),
    all: async () => ({ items: saved, count: saved.length }),
  };
  // v100 is held back; v999 is no longer in the mirror at all.
  const answer = () => ({ results: [{ id: 'v101' }], count: 1, more: false, withheld: ['v100'] });

  it('leaves held-back entries out, and counts them apart from gone ones', async () => {
    apis(answer);
    const page = await readShelf({
      type: 'v',
      source,
      own,
      sort: 'added',
      reverse: false,
      search: '',
      page: 1,
    });
    expect(page.rows.map(r => r.id)).toEqual(['v101', 'v999']);
    expect(page.rows[1]).toMatchObject({ gone: true });
    expect(page.withheld).toBe(1);
  });

  it('does not call held-back entries missing when vndb orders the list', async () => {
    apis(answer);
    const page = await readShelf({
      type: 'v',
      source,
      own,
      sort: 'title',
      reverse: false,
      search: '',
      page: 1,
    });
    expect(page.withheld).toBe(1);
    expect(page.missing).toBe(1);
  });
});
