/** @vitest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetCollections } from '@/hooks/useCollections';
import type { Session } from '@/hooks/useSession';
import { UpdatesIndexPanel } from '@/components/updates/UpdatesIndexPanel';
import { UpdatesPanel } from '@/components/updates/UpdatesPanel';
import { TimelineGroups, type TimelineEntry } from '@/components/updates/UpdateCards';
import { router } from '../router';

let mockSession: Session = { status: 'out', user: null };
vi.mock('@/hooks/useSession', () => ({
  useSession: () => mockSession,
}));

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

afterEach(() => {
  mockSession = { status: 'out', user: null };
  forgetCollections();
  vi.unstubAllGlobals();
  router.push.mockReset();
  router.replace.mockReset();
});

describe('UpdatesIndexPanel', () => {
  it('prompts signed-out readers to sign in', async () => {
    mockSession = { status: 'out', user: null };
    render(<UpdatesIndexPanel />);
    expect(await screen.findByText('Track updates from your collections')).toBeVisible();
  });

  it('lists trackable groups with All <type> and individual collection feed links', async () => {
    mockSession = {
      status: 'in',
      user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        json({
          results: [
            { id: 10, type: 'p', name: 'Studios', count: 3, created_at: '2026-01-01' },
            { id: 11, type: 'p', name: 'Publishers', count: 2, created_at: '2026-01-01' },
            { id: 12, type: 'c', name: 'Chars', count: 4, created_at: '2026-01-01' },
          ],
        }),
      ),
    );

    render(<UpdatesIndexPanel />);

    expect(await screen.findByRole('link', { name: /All producers/ })).toHaveAttribute(
      'href',
      '/u/updates/p',
    );
    expect(screen.getByRole('link', { name: 'Studios' })).toHaveAttribute('href', '/u/updates/10');
    expect(screen.getByRole('link', { name: 'Open collection Studios' })).toHaveAttribute(
      'href',
      '/u/collections/10',
    );
    expect(screen.getByRole('link', { name: 'Publishers' })).toHaveAttribute(
      'href',
      '/u/updates/11',
    );
    expect(screen.queryByRole('link', { name: /Chars/ })).not.toBeInTheDocument();
  });
});

describe('UpdatesPanel', () => {
  it('renders month-grouped VN updates with redesigned controls and handles target switching safely', async () => {
    mockSession = {
      status: 'in',
      user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
    };
    const calls: { path: string; body?: Record<string, unknown> }[] = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input), 'http://x');
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;
        calls.push({ path: url.pathname, body });

        if (url.pathname === '/userserve/session') {
          return json({
            user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
          });
        }
        if (url.pathname === '/userserve/collections') {
          return json({
            results: [{ id: 10, type: 'p', name: 'Studios', count: 1, created_at: '2026-01-01' }],
          });
        }
        if (url.pathname === '/userserve/collections/10/items') {
          return json({
            items: [{ id: 'p24', marked_at: '2026-01-01', rating: null }],
            count: 1,
          });
        }
        if (url.pathname === '/vndbserve/updates') {
          if (body?.target === 'r') {
            return json({
              results: [
                {
                  id: 'r100',
                  date: '2026-12-20',
                  created: '2026-12-01',
                  because: [{ id: 'p24', name: 'Key', original: null, detail: 'developer' }],
                  total_reasons: 1,
                },
              ],
              count: 1,
              more: false,
            });
          }
          return json({
            results: [
              {
                id: 'v12',
                date: '2026-12-18',
                created: '2026-11-20',
                because: [{ id: 'p24', name: 'Key', original: null, detail: 'developer' }],
                total_reasons: 1,
              },
              {
                id: 'v14',
                date: '2027',
                created: '2026-11-25',
                because: [{ id: 'p24', name: 'Key', original: null, detail: 'developer' }],
                total_reasons: 1,
              },
            ],
            count: 2,
            more: false,
            buckets: [
              { key: '2026', label: '2026', offset: 0, count: 1 },
              { key: '2027', label: '2027', offset: 1, count: 1 },
            ],
          });
        }
        if (url.pathname === '/vndbserve/vn') {
          return json({
            results: [
              {
                id: 'v12',
                title: 'Next A',
                alttitle: null,
                released: '2026-12-18',
                rating: 80,
                votecount: 10,
                length: null,
                length_minutes: null,
                languages: ['ja'],
                platforms: ['win'],
                devstatus: 1,
                image: null,
              },
              {
                id: 'v14',
                title: 'Next Year',
                alttitle: null,
                released: '2027',
                rating: null,
                votecount: 0,
                length: null,
                length_minutes: null,
                languages: ['ja'],
                platforms: ['win'],
                devstatus: 1,
                image: null,
              },
            ],
            count: 2,
            more: false,
            buckets: [
              { key: '2026', label: '2026', offset: 0, count: 1 },
              { key: '2027', label: '2027', offset: 1, count: 1 },
            ],
          });
        }
        if (url.pathname === '/vndbserve/release') {
          return json({
            results: [
              {
                id: 'r100',
                title: 'Steam Edition',
                alttitle: null,
                released: '2026-12-20',
                minage: 0,
                uncensored: false,
                platforms: ['win'],
                titles: [{ lang: 'en', mtl: false }],
                official: true,
                patch: false,
                freeware: false,
                vns: [{ id: 'v12', title: 'Next A', alttitle: null }],
              },
            ],
            count: 1,
            more: false,
          });
        }
        return json({});
      }),
    );

    const { rerender } = render(<UpdatesPanel scope={{ kind: 'list', id: 10 }} params={{}} />);

    expect(await screen.findByText('Next A')).toBeVisible();
    expect(screen.getByRole('heading', { name: '2026-12' })).toBeVisible();
    expect(screen.getByRole('heading', { name: '2027 · Month TBD' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Visual Novels' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('radio', { name: 'Upcoming' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByRole('link', { name: 'Key' })[0]).toHaveAttribute('href', '/p24');
    expect(screen.getByRole('link', { name: /View collection/ })).toHaveAttribute(
      'href',
      '/u/collections/10',
    );

    // Updates uses a virtualized timeline with a Year Scrubber instead of Pagination,
    // and mounts Select inside a StickyBar island so it stays floating while scrolling.
    expect(screen.queryByRole('navigation', { name: 'Pages' })).not.toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Jump to year' })).toBeInTheDocument();
    const selectBtn = screen.getByRole('button', { name: /^Select$/ });
    expect(selectBtn.closest('[data-island]')).not.toBeNull();

    // Selecting spans all month groups on the page (both v12 and v14).
    await userEvent.click(selectBtn);
    await userEvent.click(screen.getByRole('button', { name: 'Select this page' }));
    expect(screen.getByText('2 selected')).toBeVisible();
    await userEvent.click(screen.getByRole('button', { name: 'Done selecting' }));

    // Switching target to releases keeps previous VN cards visible until the new
    // release payload lands (no crash from mismatched row shapes), then renders
    // the release with its clickable VN link.
    rerender(<UpdatesPanel scope={{ kind: 'list', id: 10 }} params={{ target: 'r' }} />);
    expect(await screen.findByRole('link', { name: 'Steam Edition' })).toHaveAttribute(
      'href',
      '/r100',
    );
    expect(screen.getByRole('link', { name: 'Next A' })).toHaveAttribute('href', '/v12');

    await waitFor(() => {
      expect(
        calls.some(
          c =>
            c.path === '/vndbserve/updates' &&
            c.body?.target === 'r' &&
            c.body?.offset === 0 &&
            c.body?.include_buckets === true,
        ),
      ).toBe(true);
    });
  });

  it('jumps directly to an older year chunk via the Year Scrubber and retries failed chunks', async () => {
    mockSession = {
      status: 'in',
      user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
    };
    const updateCalls: Record<string, unknown>[] = [];
    let failChunk2Once = true;

    const makeVn = (id: string, title: string, released: string) => ({
      id,
      title,
      alttitle: null,
      released,
      rating: 80,
      votecount: 10,
      length: null,
      length_minutes: null,
      languages: ['ja'],
      platforms: ['win'],
      devstatus: 0,
      image: null,
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input), 'http://x');
        const body = init?.body
          ? (JSON.parse(String(init.body)) as Record<string, unknown>)
          : undefined;

        if (url.pathname === '/userserve/collections') {
          return json({
            results: [{ id: 10, type: 'p', name: 'Studios', count: 1, created_at: '2026-01-01' }],
          });
        }
        if (url.pathname === '/userserve/collections/10/items') {
          return json({
            items: [{ id: 'p24', marked_at: '2026-01-01', rating: null }],
            count: 1,
          });
        }
        if (url.pathname === '/vndbserve/updates') {
          updateCalls.push(body ?? {});
          const offset = Number(body?.offset ?? 0);
          if (offset === 0) {
            return json({
              results: Array.from({ length: 24 }, (_, i) => ({
                id: `v${100 + i}`,
                date: '2026-05-01',
                created: '2026-01-01',
                because: [{ id: 'p24', name: 'Key', original: null, detail: 'developer' }],
                total_reasons: 1,
              })),
              count: 60,
              more: true,
              buckets: [
                { key: '2026', label: '2026', offset: 0, count: 30 },
                { key: '2024', label: '2024', offset: 30, count: 20 },
                { key: '2020', label: '2020', offset: 50, count: 10 },
              ],
            });
          }
          if (offset === 48) {
            if (failChunk2Once) {
              failChunk2Once = false;
              return json({ error: 'temporary chunk error' }, 500);
            }
            return json({
              results: Array.from({ length: 12 }, (_, i) => ({
                id: `v${200 + i}`,
                date: i < 2 ? '2024-01-10' : '2020-08-15',
                created: '2020-01-01',
                because: [{ id: 'p24', name: 'Key', original: null, detail: 'developer' }],
                total_reasons: 1,
              })),
              count: 60,
              more: false,
            });
          }
          return json({ results: [], count: 60, more: false });
        }
        if (url.pathname === '/vndbserve/vn') {
          const ids = (url.searchParams.get('id') ?? '').split(',').filter(Boolean);
          return json({
            results: ids.map(id =>
              makeVn(id, id === 'v202' ? 'Classic 2020 Title' : `Title ${id}`, '2020-08-15'),
            ),
            count: ids.length,
            more: false,
          });
        }
        return json({});
      }),
    );

    render(<UpdatesPanel scope={{ kind: 'list', id: 10 }} params={{ view: 'recent' }} />);
    expect(await screen.findByText('Title v100')).toBeVisible();

    const scrubber = screen.getByRole('navigation', { name: 'Jump to year' });
    const btn2026 = scrubber.querySelector<HTMLButtonElement>('button[data-bucket-key="2026"]')!;
    const btn2020 = scrubber.querySelector<HTMLButtonElement>('button[data-bucket-key="2020"]')!;
    expect(btn2026).toHaveAttribute('aria-current', 'true');

    // Clicking 2020 jumps directly to chunk 2 (offset 48) without loading chunk 1 (offset 24).
    await userEvent.click(btn2020);
    expect(await screen.findByText('temporary chunk error')).toBeVisible();
    expect(btn2020).toHaveAttribute('aria-current', 'true');
    expect(updateCalls.some(c => c.offset === 24)).toBe(false);
    expect(updateCalls.some(c => c.offset === 48 && !c.include_buckets)).toBe(true);

    // Retry recovers the failed chunk and displays the 2020 heading and entry.
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Classic 2020 Title')).toBeVisible();
    expect(screen.getByRole('heading', { name: '2020-08' })).toBeVisible();
  });

  it('keeps visible cards mounted when leading entries from the same month slide out', () => {
    const entry = (index: number, id: string, title: string, date: string): TimelineEntry => ({
      index,
      meta: { id, date, created: date, because: [], total_reasons: 0 },
      row: {
        id,
        title,
        alttitle: null,
        released: date,
        rating: 80,
        votecount: 10,
        length: null,
        length_minutes: null,
        languages: ['ja'],
        platforms: ['win'],
        devstatus: 0,
        image: null,
      },
    });

    const first = entry(23, 'v23', 'Shared Month First', '2024-08-30');
    const second = entry(24, 'v24', 'Shared Month Survivor', '2024-08-30');

    const { rerender } = render(
      <TimelineGroups source="p" target="v" view="recent" entries={[first, second]} />,
    );
    const cardBefore = screen.getByText('Shared Month Survivor').closest('[data-entry-index]');
    expect(cardBefore).not.toBeNull();

    // Simulate chunk 0 unmounting so the 2024-08 section now starts at index 24.
    rerender(<TimelineGroups source="p" target="v" view="recent" entries={[second]} />);
    const cardAfter = screen.getByText('Shared Month Survivor').closest('[data-entry-index]');
    expect(cardAfter).toBe(cardBefore);
  });

  it('waits until collection type is known, then mounts the real shell with a staged skeleton slot', async () => {
    mockSession = { status: 'unknown', user: null };

    let resolveLists!: (res: Response) => void;
    let resolveItems!: (res: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn((input: string | URL | Request) => {
        const url = new URL(String(input), 'http://x');
        if (url.pathname === '/userserve/collections') {
          return new Promise<Response>(r => {
            resolveLists = r;
          });
        }
        if (url.pathname === '/userserve/collections/10/items') {
          return new Promise<Response>(r => {
            resolveItems = r;
          });
        }
        return new Promise<Response>(() => {});
      }),
    );

    const { container, rerender } = render(
      <UpdatesPanel scope={{ kind: 'list', id: 10 }} params={{}} />,
    );
    // Before session and collection type are known, nothing is guessed.
    expect(container.firstElementChild).toBeNull();

    // Session resolves -> collections request begins, still no mismatched placeholder guess.
    mockSession = {
      status: 'in',
      user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
    };
    rerender(<UpdatesPanel scope={{ kind: 'list', id: 10 }} params={{}} />);
    await waitFor(() => expect(resolveLists).toBeDefined());
    expect(container.firstElementChild).toBeNull();

    // Collections resolve -> real shell mounts at once with a staged body skeleton matching target='v'.
    resolveLists(
      json({
        results: [{ id: 10, type: 'p', name: 'Studios', count: 1, created_at: '2026-01-01' }],
      }),
    );
    await waitFor(() => expect(resolveItems).toBeDefined());
    expect(screen.getByRole('heading', { level: 1, name: 'Studios' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Visual Novels' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.getByRole('radio', { name: 'Upcoming' })).toHaveAttribute('aria-checked', 'true');
    const stage = container.querySelector('.skeleton-stage');
    expect(stage).not.toBeNull();
    expect(stage?.querySelector('.skeleton-well')).not.toBeNull();
  });

  it('mounts the real shell with release-row placeholders immediately on /u/updates/v', () => {
    mockSession = {
      status: 'in',
      user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(() => {})),
    );

    const { container } = render(<UpdatesPanel scope={{ kind: 'all', source: 'v' }} params={{}} />);
    expect(screen.getByRole('heading', { level: 1, name: 'All visual novels' })).toBeVisible();
    expect(screen.getByRole('tab', { name: 'Releases' })).toHaveAttribute('aria-selected', 'true');
    const stage = container.querySelector('.skeleton-stage');
    expect(stage).not.toBeNull();
    // Releases target uses horizontal row skeletons, not vertical card cover wells.
    expect(stage?.querySelector('.skeleton-well')).toBeNull();
  });

  it('leaves the waiting state when /u/updates/v resolves with no collections of that type', async () => {
    mockSession = {
      status: 'in',
      user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
    };
    let resolveCollections: ((res: Response) => void) | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        () =>
          new Promise<Response>(resolve => {
            resolveCollections = resolve;
          }),
      ),
    );

    const { container } = render(<UpdatesPanel scope={{ kind: 'all', source: 'v' }} params={{}} />);
    expect(container.querySelector('.skeleton-stage')).not.toBeNull();

    resolveCollections?.(new Response(JSON.stringify({ results: [] })));

    await waitFor(() => {
      expect(container.querySelector('.skeleton-stage')).toBeNull();
    });
    expect(screen.getByText(/your visual novels collections are empty/i)).toBeVisible();
  });

  it('colours uncensored release age ratings magenta in update rows', () => {
    const entries: TimelineEntry[] = [
      {
        index: 0,
        meta: {
          id: 'r201',
          date: '2026-12-20',
          created: '2026-12-20',
          because: [],
          total_reasons: 0,
        },
        row: {
          id: 'r201',
          title: 'Uncensored Edition',
          alttitle: null,
          released: '2026-12-20',
          minage: 18,
          uncensored: true,
          platforms: ['win'],
          titles: [{ lang: 'en', mtl: false }],
          official: true,
          patch: false,
          freeware: false,
        },
      },
      {
        index: 1,
        meta: {
          id: 'r202',
          date: '2026-12-21',
          created: '2026-12-21',
          because: [],
          total_reasons: 0,
        },
        row: {
          id: 'r202',
          title: 'Censored Edition',
          alttitle: null,
          released: '2026-12-21',
          minage: 18,
          uncensored: false,
          platforms: ['win'],
          titles: [{ lang: 'ja', mtl: false }],
          official: true,
          patch: false,
          freeware: false,
        },
      },
    ];

    render(<TimelineGroups entries={entries} source="v" target="r" view="recent" />);

    const badges = screen.getAllByText('18+');
    expect(badges).toHaveLength(4);
    expect(badges[0]).toHaveClass('text-fuchsia-400');
    expect(badges[1]).toHaveClass('text-fuchsia-400');
    expect(badges[2]).toHaveClass('text-red-400');
    expect(badges[3]).toHaveClass('text-red-400');
  });

  it('shows a Callout banner with Try again when feed fetch fails and recovers on retry', async () => {
    mockSession = {
      status: 'in',
      user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
    };
    let updatesCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const path = new URL(String(input), 'http://x').pathname;
        if (path === '/userserve/collections') {
          return json({
            results: [{ id: 10, type: 'p', name: 'Studios', count: 1, created_at: '2026-01-01' }],
          });
        }
        if (path === '/userserve/collections/10/items') {
          return json({ items: [{ id: 'p24', marked_at: '2026-01-01', rating: null }], count: 1 });
        }
        if (path === '/vndbserve/updates') {
          updatesCalls++;
          if (updatesCalls === 1) {
            return json({ error: 'Updates endpoint unavailable.' }, 503);
          }
          return json({ results: [], count: 0, more: false, buckets: [] });
        }
        return json({ results: [], count: 0, more: false });
      }),
    );

    render(<UpdatesPanel scope={{ kind: 'list', id: 10 }} params={{}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Updates endpoint unavailable.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByText(/Nothing upcoming matches the current date precision\./),
    ).toBeVisible();
    expect(updatesCalls).toBe(2);
  });

  it('keeps UpdatesScrubber keyboard jumps alive without UpdateTimeline cancelling them', async () => {
    mockSession = {
      status: 'in',
      user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
    };
    const offsets: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = new URL(String(input), 'http://x');
        if (url.pathname === '/userserve/collections') {
          return json({
            results: [{ id: 10, type: 'p', name: 'Studios', count: 1, created_at: '2026-01-01' }],
          });
        }
        if (url.pathname === '/userserve/collections/10/items') {
          return json({ items: [{ id: 'p24', marked_at: '2026-01-01', rating: null }], count: 1 });
        }
        if (url.pathname === '/vndbserve/updates') {
          const body = JSON.parse(String(init?.body)) as { offset?: number };
          offsets.push(body.offset ?? 0);
          const off = body.offset ?? 0;
          return json({
            results: [
              {
                id: `v${off + 1}`,
                date: off === 0 ? '2026-05-01' : '2024-05-01',
                created: '2026-01-01',
                because: [],
                total_reasons: 0,
              },
            ],
            count: 48,
            more: off === 0,
            buckets: [
              { key: '2026', label: '2026', offset: 0, count: 24 },
              { key: '2024', label: '2024', offset: 24, count: 24 },
            ],
          });
        }
        if (url.pathname === '/vndbserve/vn') {
          const ids = (url.searchParams.get('id') ?? '').split(',').filter(Boolean);
          return json({
            results: ids.map(id => ({
              id,
              title: `Novel ${id}`,
              alttitle: null,
              released: '2026-05-01',
              rating: 80,
              votecount: 10,
              length: 2,
              length_minutes: null,
              languages: ['ja'],
              platforms: ['win'],
              image: null,
            })),
            count: ids.length,
            more: false,
          });
        }
        return json({ results: [], count: 0, more: false });
      }),
    );

    render(<UpdatesPanel scope={{ kind: 'list', id: 10 }} params={{}} />);
    const y2026 = await screen.findByRole('button', { name: '2026 (24)' });
    y2026.focus();
    await userEvent.keyboard('{ArrowDown}');

    await waitFor(() => expect(offsets).toContain(24));
    expect(screen.getByRole('button', { name: '2024 (24)' })).toHaveAttribute(
      'aria-current',
      'true',
    );
  });
});
