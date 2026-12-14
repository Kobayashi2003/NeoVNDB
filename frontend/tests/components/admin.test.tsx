/** @vitest-environment jsdom */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminPanel } from '@/components/admin/AdminPanel';
import { Accounts } from '@/components/admin/Accounts';
import { Mirror } from '@/components/admin/Mirror';
import { ALL_AGES_FIELDS, SERVE_FIELDS, SettingsCard } from '@/components/admin/Settings';
import { Translations } from '@/components/admin/Translations';
import type { Account, ServeSettings } from '@/lib/admin';
import { UserError } from '@/lib/user';

afterEach(() => {
  vi.unstubAllGlobals();
});

const paths = (fetch: ReturnType<typeof vi.fn>) =>
  fetch.mock.calls.map(([input]) => new URL(String(input), 'http://x').pathname);

describe('AdminPanel', () => {
  it('draws the whole page while the session is asked for, and asks nothing else', () => {
    // A session that has not answered yet.
    const fetch = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetch);
    render(
      <main data-scroll-top>
        <AdminPanel />
      </main>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Administration' })).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual([
      'Mirror',
      'Accounts',
      'Translations',
    ]);
    // The cards and the table heads need no data, so they are there already.
    for (const card of [
      'Generations',
      'Update',
      'Images',
      'User database backups',
      'All ages',
      'Update settings',
      'Image settings',
    ]) {
      expect(screen.getByRole('heading', { level: 3, name: card })).toBeInTheDocument();
    }
    expect(screen.getByRole('columnheader', { name: 'Signed in' })).toBeInTheDocument();
    const nav = within(screen.getByRole('navigation', { name: 'Sections' }));
    expect(nav.getAllByRole('link').map(a => a.textContent)).toEqual([
      'Mirror',
      'Accounts',
      'Translations',
    ]);
    // The services' admin routes would refuse most readers: not asked yet.
    expect(paths(fetch).every(p => !p.includes('/admin'))).toBe(true);
  });
});

describe('Mirror', () => {
  it('marks both Generations and Update cards Unreachable with Try again when the read API fails', async () => {
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const path = new URL(String(input), 'http://x').pathname;
      if (path === '/vndbserve/admin/status') {
        return new Response(JSON.stringify({ error: 'Read API offline.' }), { status: 503 });
      }
      if (path === '/imgserve/admin/status') {
        return Response.json({
          crawl: { running: false, output: [] },
          schedule: { every: '0s', per_run: 0, delay: '0s' },
          miss: 'redirect',
        });
      }
      if (path === '/userserve/admin/backups') {
        return Response.json({ every: '0s', check_every: '0s', keep: 0, results: [] });
      }
      return Response.json({ values: {}, env: {}, changed: [] });
    });
    vi.stubGlobal('fetch', fetch);

    render(<Mirror />);
    const unreachable = await screen.findAllByText('Unreachable');
    expect(unreachable).toHaveLength(2);
    const alerts = screen.getAllByText('Read API offline.');
    expect(alerts).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Try again' })).toHaveLength(2);
  });

  it('polls mirror and image statuses sequentially without polling backups while a job runs', async () => {
    vi.useFakeTimers();
    try {
      let mirrorCalls = 0;
      let backupCalls = 0;
      let resolveSlowPoll!: () => void;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL) => {
          const path = new URL(String(input), 'http://x').pathname;
          if (path === '/vndbserve/admin/status') {
            mirrorCalls++;
            if (mirrorCalls === 2) {
              await new Promise<void>(r => {
                resolveSlowPoll = r;
              });
            }
            return Response.json({
              database: { server: 'PG', bytes: 1024 },
              generations: [],
              ddl_stale: false,
              archives: [],
              dump_keep: 2,
              update: { running: mirrorCalls < 2, output: [] },
              schedule: { every: '0s', retry_after: '0s' },
              translations: { lang: 'ja', terms: 0, passages: 0 },
              all_ages: { v: 0, r: 0, c: 0, g: 0, i: 0 },
            });
          }
          if (path === '/imgserve/admin/status') {
            return Response.json({
              crawl: { running: false, output: [] },
              schedule: { every: '0s', per_run: 0, delay: '0s' },
              miss: 'redirect',
            });
          }
          if (path === '/userserve/admin/backups') {
            backupCalls++;
            return Response.json({ every: '0s', check_every: '0s', keep: 0, results: [] });
          }
          return Response.json({ values: {}, env: {}, changed: [] });
        }),
      );

      render(<Mirror />);
      await vi.advanceTimersByTimeAsync(0);
      expect(mirrorCalls).toBe(1);
      expect(backupCalls).toBe(1);

      // First 2s poll starts and hangs past multiple 2s ticks: must NOT overlap.
      await vi.advanceTimersByTimeAsync(6000);
      expect(mirrorCalls).toBe(2);
      expect(backupCalls).toBe(1);

      resolveSlowPoll();
      await vi.advanceTimersByTimeAsync(2500);
      // Job finished on poll 2 -> no third poll, backups still untouched.
      expect(mirrorCalls).toBe(2);
      expect(backupCalls).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('SettingsCard', () => {
  const env: ServeSettings = {
    update_every: '24h0m0s',
    update_retry_after: '1h0m0s',
    dump_keep: 2,
    guard_max_loss: 0.02,
    all_ages: false,
  };
  const answer = (values: ServeSettings, changed: (keyof ServeSettings)[]) =>
    Promise.resolve({ values, env, changed });

  it('sends the all-ages switch as a boolean', async () => {
    const change = vi.fn((patch: Partial<ServeSettings>) =>
      answer({ ...env, ...patch }, ['all_ages']),
    );
    render(
      <SettingsCard
        title="All ages"
        fields={ALL_AGES_FIELDS}
        read={() => answer(env, [])}
        change={change}
        onSaved={() => {}}
      />,
    );
    // Both choices in sight, the one in force checked.
    const group = await screen.findByRole('radiogroup', {
      name: 'Who sees only what is for all ages',
    });
    expect(within(group).getByRole('radio', { name: 'Guests' })).toBeChecked();
    fireEvent.click(within(group).getByRole('radio', { name: 'Everyone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(change).toHaveBeenCalledWith({ all_ages: true }));
    // .env's value named as the control names it.
    expect(await screen.findByText(/\.env says Guests\./)).toBeInTheDocument();
  });

  it('holds the choice still while it is being saved', async () => {
    let done: (v: Awaited<ReturnType<typeof answer>>) => void = () => {};
    const change = vi.fn(() => new Promise<Awaited<ReturnType<typeof answer>>>(r => (done = r)));
    render(
      <SettingsCard
        title="All ages"
        fields={ALL_AGES_FIELDS}
        read={() => answer(env, [])}
        change={change}
        onSaved={() => {}}
      />,
    );
    const group = await screen.findByRole('radiogroup', {
      name: 'Who sees only what is for all ages',
    });
    fireEvent.click(within(group).getByRole('radio', { name: 'Everyone' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() =>
      expect(within(group).getByRole('radio', { name: 'Guests' })).toBeDisabled(),
    );
    done({ values: { ...env, all_ages: true }, env, changed: ['all_ages'] });
    await waitFor(() => expect(within(group).getByRole('radio', { name: 'Guests' })).toBeEnabled());
  });

  it('saves only what was edited, as the service takes it', async () => {
    const change = vi.fn((patch: Partial<ServeSettings>) =>
      answer({ ...env, ...patch }, Object.keys(patch) as (keyof ServeSettings)[]),
    );
    const onSaved = vi.fn();
    render(
      <SettingsCard
        title="Update settings"
        fields={SERVE_FIELDS}
        read={() => answer(env, [])}
        change={change}
        onSaved={onSaved}
      />,
    );

    // Go's durations as a person types them.
    expect(await screen.findByLabelText('Check for a new dump every')).toHaveValue('24h');
    expect(screen.getByLabelText('Largest table shrink allowed (%)')).toHaveValue('2');
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();

    fireEvent.change(screen.getByLabelText('Largest table shrink allowed (%)'), {
      target: { value: '5' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    expect(change).toHaveBeenCalledWith({ guard_max_loss: 0.05 });
    expect(screen.getByText(/Set here; \.env says 2\./)).toBeInTheDocument();
  });

  it("puts .env's value back with one button", async () => {
    const change = vi.fn(() => answer(env, []));
    render(
      <SettingsCard
        title="Update settings"
        fields={SERVE_FIELDS}
        read={() => answer({ ...env, dump_keep: 5 }, ['dump_keep'])}
        change={change}
        onSaved={() => {}}
      />,
    );
    fireEvent.click(await screen.findByRole('button', { name: "Use .env's" }));
    await waitFor(() => expect(change).toHaveBeenCalledWith({ dump_keep: 2 }));
    expect(await screen.findByLabelText('Archives kept')).toHaveValue('2');
  });

  it('refuses a count that is not a number before asking', async () => {
    const change = vi.fn();
    render(
      <SettingsCard
        title="Update settings"
        fields={SERVE_FIELDS}
        read={() => answer(env, [])}
        change={change}
        onSaved={() => {}}
      />,
    );
    fireEvent.change(await screen.findByLabelText('Archives kept'), { target: { value: 'two' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Archives kept: not a number.');
    expect(change).not.toHaveBeenCalled();
  });
});

describe('Translations', () => {
  // Tag 12 and trait 12 both untranslated: the same id, the same empty text.
  it("starts a category's rows afresh, not from the other's drafts", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const category = new URL(String(input), 'http://x').searchParams.get('category');
        return Response.json({
          results: [
            {
              id: 12,
              name: `${category} twelve`,
              description: '',
              items: 1,
              name_to: '',
              description_to: '',
            },
          ],
          count: 1,
          page_size: 50,
          total: 1,
          missing_names: 1,
          missing_descriptions: 0,
        });
      }),
    );
    render(<Translations />);
    await screen.findByText('tag twelve');
    fireEvent.change(screen.getByLabelText('Name translation'), { target: { value: 'draft' } });
    fireEvent.click(screen.getByRole('radio', { name: 'Traits' }));
    await screen.findByText('trait twelve');
    expect(screen.getByLabelText('Name translation')).toHaveValue('');
  });
});

describe('Accounts', () => {
  const me: Account = {
    id: 1,
    username: 'keeper',
    email: null,
    is_admin: true,
    created_at: '2026-01-02T00:00:00Z',
    lists: 2,
    items: 30,
    ratings: 4,
    sessions: 1,
    last_seen: '2026-10-30T10:00:00Z',
  };

  it('holds rows under its heads, then fills them', async () => {
    let answer: (r: Response) => void = () => {};
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>(resolve => (answer = resolve))),
    );
    render(<Accounts self={1} />);
    expect(screen.getByRole('columnheader', { name: 'Account' })).toBeInTheDocument();
    // Placeholder rows are hidden from a screen reader: only the heads count.
    expect(screen.getAllByRole('row')).toHaveLength(1);

    answer(new Response(JSON.stringify({ results: [me] }), { status: 200 }));
    const row = await screen.findByRole('row', { name: /keeper/ });
    expect(within(row).getByText('you')).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader')).toHaveLength(7);
  });

  it('offers Try again on initial load failure and recovers', async () => {
    let calls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        calls++;
        if (calls === 1) {
          return new Response(JSON.stringify({ error: 'Users service down.' }), { status: 503 });
        }
        return Response.json({ results: [me] });
      }),
    );
    render(<Accounts self={1} />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Users service down.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('row', { name: /keeper/ })).toBeInTheDocument();
    expect(calls).toBe(2);
  });
});

describe('SettingsCard & Translations retry recovery', () => {
  it('recovers from initial load failure in SettingsCard and Translations', async () => {
    let settingsCalls = 0;
    const env: ServeSettings = {
      update_every: '24h0m0s',
      update_retry_after: '1h0m0s',
      dump_keep: 2,
      guard_max_loss: 0.02,
      all_ages: false,
    };
    const { unmount } = render(
      <SettingsCard
        title="All ages"
        fields={ALL_AGES_FIELDS}
        read={async () => {
          settingsCalls++;
          if (settingsCalls === 1) throw new UserError(503, 'Settings unreachable.');
          return { values: env, env, changed: [] };
        }}
        change={async () => ({ values: env, env, changed: [] })}
        onSaved={() => {}}
      />,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Settings unreachable.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(
      await screen.findByRole('radiogroup', { name: 'Who sees only what is for all ages' }),
    ).toBeInTheDocument();
    unmount();

    let transCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        transCalls++;
        if (transCalls === 1) {
          return new Response(JSON.stringify({ error: 'Corpus unavailable.' }), { status: 503 });
        }
        return Response.json({
          results: [],
          count: 0,
          page_size: 50,
          total: 0,
          missing_names: 0,
          missing_descriptions: 0,
        });
      }),
    );
    render(<Translations />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Corpus unavailable.');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Nothing here.')).toBeVisible();
    expect(transCalls).toBe(2);
  });

  it('keeps an Accounts mutation error visible after the background list reload succeeds', async () => {
    let listCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(String(input), 'http://x');
        if (url.pathname === '/userserve/admin/users' && (init?.method ?? 'GET') === 'GET') {
          listCalls++;
          return Response.json({
            results: [
              {
                id: 1,
                username: 'boss',
                email: null,
                is_admin: true,
                created_at: '2026-01-01T00:00:00Z',
                collections: 0,
                marks: 0,
                ratings: 0,
                sessions: 1,
              },
              {
                id: 2,
                username: 'alice',
                email: null,
                is_admin: false,
                created_at: '2026-01-02T00:00:00Z',
                collections: 0,
                marks: 0,
                ratings: 0,
                sessions: 1,
              },
            ],
          });
        }
        return new Response(JSON.stringify({ error: 'Cannot promote alice right now.' }), {
          status: 500,
        });
      }),
    );

    render(<Accounts self={1} />);
    await screen.findByText('alice');
    fireEvent.click(screen.getByRole('button', { name: 'Make admin' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot promote alice right now.');
    // Let the post-action accounts() reload finish; the mutation alert must stay visible.
    await waitFor(() => expect(listCalls).toBe(2));
    expect(screen.getByRole('alert')).toHaveTextContent('Cannot promote alice right now.');
  });
});
