/** @vitest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetCollections } from '@/hooks/useCollections';
import type { Session } from '@/hooks/useSession';
import { UpdatesIndexPanel } from '@/components/updates/UpdatesIndexPanel';
import { UpdatesPanel } from '@/components/updates/UpdatesPanel';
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
    expect(screen.getByRole('link', { name: /Studios/ })).toHaveAttribute('href', '/u/updates/10');
    expect(screen.getByRole('link', { name: /Publishers/ })).toHaveAttribute(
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

    // Selecting spans all month groups on the page (both v12 and v14).
    await userEvent.click(screen.getByRole('button', { name: /^Select$/ }));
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
      expect(calls.some(c => c.path === '/vndbserve/updates' && c.body?.target === 'r')).toBe(true);
    });
  });
});
