/** @vitest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { Block, Plot } from '@/components/charts/Block';
import { Columns, type Column } from '@/components/charts/Columns';
import { Dashboard } from '@/components/dashboard/Dashboard';
import { Grow } from '@/components/charts/Grow';
import { Ranking, share } from '@/components/charts/Ranking';
import { Calendar } from '@/components/dashboard/Calendar';
import { Recommendations } from '@/components/dashboard/Recommendations';
import { TitleList } from '@/components/dashboard/TitleList';
import { calendar } from '@/lib/dashboard';

describe('Calendar', () => {
  // The weeks are worked out afresh on every render; a reader scrolled back
  // to a day was thrown to the recent end by picking it.
  it('goes to the recent end when the span does, not on every render', () => {
    const scrolled = vi.fn();
    const was = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollLeft');
    Object.defineProperty(HTMLElement.prototype, 'scrollLeft', {
      configurable: true,
      set: scrolled,
      get: () => 0,
    });
    try {
      const at = (to: string) => (
        <Calendar weeks={calendar(['2026-03-14'], to, 8)} unit="titles" onPick={() => {}} />
      );
      const { rerender } = render(at('2026-04-01'));
      const first = scrolled.mock.calls.length;
      rerender(at('2026-04-01'));
      expect(scrolled.mock.calls.length).toBe(first);
      rerender(at('2026-05-01'));
      expect(scrolled.mock.calls.length).toBe(first + 1);
    } finally {
      delete (HTMLElement.prototype as { scrollLeft?: number }).scrollLeft;
      if (was) Object.defineProperty(Element.prototype, 'scrollLeft', was);
    }
  });

  it('keeps a picked day enabled to clear even if its count drops to 0', async () => {
    const onPick = vi.fn();
    render(
      <Calendar
        weeks={calendar([], '2026-04-01', 2)}
        unit="titles"
        picked="2026-04-01"
        onPick={onPick}
      />,
    );
    const pickedDay = screen.getByRole('button', { name: '2026-04-01: 0 titles' });
    expect(pickedDay).toBeEnabled();
    await userEvent.click(pickedDay);
    expect(onPick).toHaveBeenCalledWith(undefined);
  });
});

describe('Recommendations', () => {
  // Nothing in scope asks for nothing: once the waiting drew forever, or the
  // last scope's suggestions stayed, dimmed.
  it('says there is nothing to go from rather than waiting', () => {
    render(
      <Recommendations
        scope={[]}
        held={{ lists: [], rated: [], ratedCount: 0, unread: 0 }}
        details={new Map()}
      />,
    );
    expect(screen.getByText('Nothing in scope to go from.')).toBeVisible();
  });
});

const months: Column[] = Array.from({ length: 12 }, (_, i) => {
  const key = `2025-${String(i + 1).padStart(2, '0')}`;
  return { key, label: key, title: key, value: i === 4 ? 0 : i + 1 };
});

describe('Columns', () => {
  it('does not narrow to a column with nothing in it', async () => {
    const pick = vi.fn();
    render(<Columns data={months} unit="titles" label="By month" onPick={pick} />);
    const empty = screen.getByRole('button', { name: '2025-05: 0 titles' });
    expect(empty).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(empty);
    expect(pick).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: '2025-06: 6 titles' }));
    expect(pick).toHaveBeenCalledWith('2025-06');
  });

  it('names a picked column without its neighbours printing over it', () => {
    // Twelve columns are labelled every other one, from the right: 12, 10, 8, ...
    const { container } = render(
      <Columns data={months} unit="titles" label="By month" picked="2025-11" onPick={() => {}} />,
    );
    const labels = [...container.querySelectorAll('[aria-hidden] > span')]
      .map(s => s.textContent)
      .filter(Boolean);
    expect(labels).toContain('2025-11');
    expect(labels).not.toContain('2025-12');
    expect(labels).not.toContain('2025-10');
    expect(labels).toContain('2025-08');
  });

  it('holds a staged column placeholder while data is undefined, then draws empty state for []', () => {
    const { container, rerender } = render(
      <Columns data={undefined} unit="titles" label="By length" />,
    );
    expect(container.querySelector('.skeleton-stage')).not.toBeNull();
    expect(screen.queryByText('Nothing yet.')).not.toBeInTheDocument();
    rerender(<Columns data={[]} unit="titles" label="By length" />);
    expect(screen.getByText('Nothing yet.')).toBeInTheDocument();
  });
});

describe('Ranking', () => {
  const rows = [
    { id: 'p1', href: '/p1', label: 'Key', count: 300 },
    { id: 'p2', href: '/p2', label: 'Leaf', count: 2 },
  ];

  it('says a share without rounding a few down to nothing', () => {
    expect(share(30, 120)).toBe('25%');
    expect(share(2, 1000)).toBe('<1%');
    expect(share(0, 1000)).toBe('—');
    expect(share(5, 0)).toBe('—');
  });

  it('links each row, with its share of the whole when given one', () => {
    render(<Ranking rows={rows} of={400} />);
    expect(screen.getByRole('link', { name: 'Key30075%' })).toHaveAttribute('href', '/p1');
    expect(screen.getByRole('link', { name: 'Leaf2<1%' })).toHaveAttribute('href', '/p2');
  });

  it('prints a count its own way, and toggles a pick', async () => {
    const pick = vi.fn();
    render(<Ranking rows={rows} format={n => `★${n}`} picked="p1" onPick={pick} />);
    const key = screen.getByRole('button', { name: 'Key★300' });
    expect(key).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(key);
    expect(pick).toHaveBeenCalledWith(undefined);
    await userEvent.click(screen.getByRole('button', { name: 'Leaf★2' }));
    expect(pick).toHaveBeenCalledWith('p2');
  });

  it('says which row a choice elsewhere lights', () => {
    render(<Ranking rows={rows.map(r => ({ ...r, href: undefined }))} picked="p2" />);
    expect(screen.getByText('Leaf').closest('[aria-current]')).not.toBeNull();
    expect(screen.getByText('Key').closest('[aria-current]')).toBeNull();
  });

  it('holds rows while still counted, and says when there is nothing', () => {
    const { container, rerender } = render(<Ranking rows={undefined} />);
    expect(container.querySelectorAll('li')).toHaveLength(10);
    rerender(<Ranking rows={[]} />);
    expect(screen.getByText('Nothing yet.')).toBeInTheDocument();
  });
});

describe('bars and swaps', () => {
  it('grows a bar from nothing to its size', async () => {
    const { container, rerender } = render(<Grow along="width" size="40%" />);
    const bar = container.firstElementChild as HTMLElement;
    expect(bar.style.width).toBe('0px');
    await waitFor(() => expect(bar.style.width).toBe('40%'));
    // Then from where it stands, not from nothing again.
    rerender(<Grow along="width" size="70%" />);
    expect(bar.style.width).toBe('70%');
  });

  it('settles in a new view rather than updating the old one in place', async () => {
    render(
      <Block title="Length" table={{ head: ['Length', 'Titles'], rows: [['Long', 4]] }}>
        <Plot>chart</Plot>
      </Block>,
    );
    const chart = screen.getByText('chart').parentElement!;
    expect(chart).toHaveClass('animate-swap-in');
    await userEvent.click(screen.getByRole('button', { name: 'Show as a table' }));
    expect(screen.getByRole('cell', { name: 'Long' }).closest('.animate-swap-in')).not.toBe(chart);
    expect(screen.getByRole('heading', { name: 'Length' })).toBeInTheDocument();
  });

  // Two of the same name are still two rows.
  it('draws every row of its table, names alike or not', async () => {
    const warned = vi.spyOn(console, 'error').mockImplementation(() => {});
    onTestFinished(() => warned.mockRestore());
    render(
      <Block
        title="Developers"
        table={{
          head: ['Developer', 'Titles'],
          rows: [
            ['Same', 4],
            ['Same', 2],
          ],
        }}
      >
        <Plot>chart</Plot>
      </Block>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Show as a table' }));
    expect(screen.getAllByRole('cell', { name: 'Same' })).toHaveLength(2);
    expect(warned.mock.calls.flat().join(' ')).not.toMatch(/same key/);
  });

  it('keeps a plot in place while its data changes, and swaps it when its view does', () => {
    const { rerender } = render(<Plot view="columns">a</Plot>);
    const first = screen.getByText('a');
    rerender(<Plot view="columns">b</Plot>);
    expect(screen.getByText('b')).toBe(first);
    rerender(<Plot view="calendar">c</Plot>);
    expect(screen.getByText('c')).not.toBe(first);
  });
});

describe('Dashboard partial failure recovery', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('surfaces an alert with retry when stats fail instead of stranding skeletons', async () => {
    let failStats = true;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const path = new URL(String(input), 'http://x').pathname;
        if (path === '/userserve/session') {
          return Response.json({
            user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
          });
        }
        if (path === '/userserve/collections') {
          return Response.json({
            results: [{ id: 1, type: 'v', name: 'Played', count: 1, created_at: '' }],
          });
        }
        if (path === '/userserve/collections/1/items') {
          return Response.json({
            items: [{ id: 'v17', marked_at: '2026-01-01T00:00:00Z', rating: 5 }],
            count: 1,
          });
        }
        if (path === '/userserve/ratings/items') {
          return Response.json({ items: [], count: 0 });
        }
        if (path === '/vndbserve/vn') {
          return Response.json({
            results: [
              {
                id: 'v17',
                title: 'Ever17',
                alttitle: null,
                released: '2002-08-29',
                length: 4,
                olang: 'ja',
                rating: 85,
                votecount: 1000,
                image: null,
              },
            ],
            count: 1,
            more: false,
          });
        }
        if (path === '/vndbserve/stats/vn') {
          if (failStats) return Response.json({ error: 'down' }, { status: 503 });
          return Response.json({
            developers: [{ id: 'p1', name: 'KID', original: null, count: 1 }],
            publishers: [],
            staff: {},
            tags: {},
          });
        }
        if (path === '/vndbserve/recommend/vn') {
          return Response.json({ results: [] });
        }
        return Response.json({}, { status: 404 });
      }),
    );

    render(<Dashboard />);

    expect(await screen.findByText('Some dashboard data could not be loaded.')).toBeVisible();
    const retry = screen.getByRole('button', { name: 'Try again' });

    failStats = false;
    await userEvent.click(retry);

    await waitFor(() =>
      expect(
        screen.queryByText('Some dashboard data could not be loaded.'),
      ).not.toBeInTheDocument(),
    );
    expect(await screen.findByRole('link', { name: /KID/ })).toBeVisible();
  });

  it('renders static fallback rows in TitleList instead of permanent skeletons for settled missing entries', () => {
    render(
      <TitleList
        scope={[
          { id: 'v10', at: '2026-02-01', rating: 5 },
          { id: 'v11', at: '2026-02-02', rating: null },
          { id: 'v12', at: '2026-02-03', rating: null },
        ]}
        details={new Map()}
        rowState={id => (id === 'v10' ? 'unavailable' : id === 'v11' ? 'failed' : 'unloaded')}
        came="Added"
      />,
    );
    expect(screen.getByRole('link', { name: /v10/ })).toHaveTextContent('Unavailable');
    expect(screen.getByRole('link', { name: /v11/ })).toHaveTextContent('Could not load');
    expect(screen.getByRole('link', { name: /v12/ })).toHaveTextContent('Outside latest 1,000');
  });
});
