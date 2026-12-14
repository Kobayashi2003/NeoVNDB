/** @vitest-environment jsdom */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { AgeRating } from '@/components/ui/AgeRating';
import { Callout } from '@/components/ui/Callout';
import { ChoiceMenu } from '@/components/ui/ChoiceMenu';
import { Icon } from '@/components/ui/Icon';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Name } from '@/components/ui/Name';
import { Section } from '@/components/ui/Section';
import { SectionNav } from '@/components/ui/SectionNav';
import { Segmented } from '@/components/ui/Segmented';
import { Spoiler, SpoilerScope } from '@/components/ui/Spoiler';
import { StatusPill } from '@/components/ui/StatusPill';
import { TabBar } from '@/components/ui/TabBar';
import { Selectable } from '@/components/ui/Selection';
import { SearchX, TriangleAlert } from 'lucide-react';
import { Notice } from '@/components/ui/Notice';
import { Rolling } from '@/components/ui/Rolling';
import { Placeholder, PlaceholderLines } from '@/components/ui/Surface';
import { Navigation } from '@/components/layout/Navigation';
import { finishNavigation, startNavigation } from '@/lib/navigating';
import { Trouble } from '@/components/ui/Trouble';
import { usePrefs } from '@/hooks/usePrefs';
import { Collapsible } from '@/components/ui/Collapsible';
import { Tooltip } from '@/components/ui/Tooltip';
import { UserMenu } from '@/components/user/UserMenu';

describe('Section', () => {
  it('is an anchor the rail and a link can find', () => {
    const { container } = render(
      <Section title="Voiced characters" count={1234}>
        body
      </Section>,
    );
    const section = container.querySelector('section')!;
    expect(section.id).toBe('voiced-characters');
    expect(section.dataset.section).toBe('Voiced characters');
    expect(screen.getByText('1,234')).toBeInTheDocument();
  });

  it('turns its heading into a button when it opens something', async () => {
    const open = vi.fn();
    render(
      <Section title="Characters" onTitleClick={open}>
        body
      </Section>,
    );
    await userEvent.click(screen.getByRole('button', { name: /characters/i }));
    expect(open).toHaveBeenCalledOnce();
  });

  it('is named by its title alone, not by the controls beside it', () => {
    render(
      <Section title="Rating" action={<button type="button">Show as a table</button>}>
        body
      </Section>,
    );
    expect(screen.getByRole('heading', { level: 2 })).toHaveAccessibleName('Rating');
    expect(screen.getByRole('button', { name: 'Show as a table' }).closest('h2')).toBeNull();
  });
});

describe('SectionNav', () => {
  function page(titles: string[]) {
    return render(
      <div data-scroll-top>
        <SectionNav />
        {titles.map(t => (
          <Section key={t} title={t} count={t.length}>
            {t} body
          </Section>
        ))}
      </div>,
    );
  }
  const links = () =>
    within(screen.getByRole('navigation', { name: 'Sections' })).getAllByRole('link');

  it('lists the sections with their counts, and lights the one being read', () => {
    const { container } = page(['Description', 'Tags', 'Releases']);
    expect(links().map(a => [a.getAttribute('href'), a.textContent])).toEqual([
      ['#description', 'Description11'],
      ['#tags', 'Tags4'],
      ['#releases', 'Releases8'],
    ]);

    // jsdom lays nothing out: give the box a height and each section a place,
    // 500px apart, and scroll it.
    const box = container.querySelector<HTMLElement>('[data-scroll-top]')!;
    Object.defineProperty(box, 'clientHeight', { value: 600 });
    Object.defineProperty(box, 'scrollHeight', { value: 2000 });
    let scrollTop = 0;
    Object.defineProperty(box, 'scrollTop', { get: () => scrollTop });
    box.querySelectorAll('section').forEach((s, i) => {
      s.getBoundingClientRect = () => ({ top: i * 500 - scrollTop }) as DOMRect;
    });
    fireEvent.scroll(box);
    expect(links()[0]).toHaveAttribute('aria-current', 'location');
    scrollTop = 460;
    fireEvent.scroll(box);
    expect(links()[1]).toHaveAttribute('aria-current', 'location');
    // At the end of the box the last is lit, short as it may be.
    scrollTop = 1400;
    fireEvent.scroll(box);
    expect(links()[2]).toHaveAttribute('aria-current', 'location');
  });

  it('goes to a section on a click, without leaving the page', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    page(['Description', 'Tags', 'Releases']);
    await userEvent.click(links()[2]);
    expect(scrolled).toHaveBeenCalledOnce();
    expect(scrolled.mock.instances[0]).toBe(document.getElementById('releases'));
    expect(links()[2]).toHaveAttribute('aria-current', 'location');
  });

  it('stays out of the way of a short page', () => {
    // globals.css hides it with this rule, from the server's markup on.
    const hidden =
      '[data-scroll-top]:not(:has(section[data-section] ~ section[data-section] ~ section[data-section])) [data-section-nav]';
    const { unmount } = page(['Description', 'Tags']);
    expect(document.querySelector(hidden)).not.toBeNull();
    unmount();
    page(['Description', 'Tags', 'Releases']);
    expect(document.querySelector(hidden)).toBeNull();
  });

  it('follows sections that come and go', async () => {
    const { container } = page(['Description', 'Tags', 'Releases']);
    const extra = document.createElement('section');
    extra.id = 'similar';
    extra.dataset.section = 'Similar';
    await act(async () => {
      container.querySelector('[data-scroll-top]')!.append(extra);
    });
    expect(screen.getByRole('link', { name: 'Similar' })).toHaveAttribute('href', '#similar');
  });

  it('lists only the groups it is given, not every section inside them', () => {
    render(
      <div data-scroll-top>
        <SectionNav of="section[data-group]" />
        {['Overview', 'Staff'].map(g => (
          <section key={g} id={g.toLowerCase()} data-group data-section={g}>
            <Section title={`${g} chart`}>body</Section>
          </section>
        ))}
      </div>,
    );
    expect(links().map(a => a.textContent)).toEqual(['Overview', 'Staff']);
  });
});

describe('Spoiler', () => {
  it('opens on a click outside any scope', async () => {
    render(<Spoiler>the twist</Spoiler>);
    await userEvent.click(screen.getByRole('button', { name: 'Show spoiler' }));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('the twist')).toBeInTheDocument();
  });

  it("follows its page's control, which overrides a click", async () => {
    const { rerender } = render(
      <SpoilerScope level={0}>
        <Spoiler>x</Spoiler>
      </SpoilerScope>,
    );
    await userEvent.click(screen.getByRole('button'));
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    rerender(
      <SpoilerScope level={1}>
        <Spoiler>x</Spoiler>
      </SpoilerScope>,
    );
    expect(screen.getByRole('button')).toBeInTheDocument();
    rerender(
      <SpoilerScope level={2}>
        <Spoiler>x</Spoiler>
      </SpoilerScope>,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('stays closed on the move back to the level it was opened at', async () => {
    const at = (level: 0 | 1) => (
      <SpoilerScope level={level}>
        <Spoiler>x</Spoiler>
      </SpoilerScope>
    );
    const { rerender } = render(at(0));
    await userEvent.click(screen.getByRole('button'));
    rerender(at(1));
    rerender(at(0));
    expect(screen.getByRole('button', { name: 'Show spoiler' })).toBeInTheDocument();
  });
});

describe('small pieces', () => {
  it('colours an age rating and says when there is none', () => {
    const { container, rerender } = render(<AgeRating minage={18} />);
    expect(container.textContent).toBe('18+');
    expect(container.firstElementChild).toHaveClass('text-red-400');
    rerender(<AgeRating minage={18} uncensored />);
    expect(container.textContent).toBe('18+');
    expect(container.querySelector('span.text-fuchsia-400')).not.toBeNull();
    rerender(<AgeRating minage={0} />);
    expect(container.textContent).toBe('All ages');
    rerender(<AgeRating minage={null} />);
    expect(container.textContent).toBe('—');
  });

  it('names an icon for a screen reader', () => {
    render(<Icon cls="icon-char-f" title="Female" />);
    expect(screen.getByRole('img', { name: 'Female' })).toHaveClass('icon-char-f');
  });

  it("shows a name in the reader's script", () => {
    function Toggle() {
      const { set, original } = usePrefs();
      return <button onClick={() => set({ original: !original })}>toggle</button>;
    }
    render(
      <>
        <Name name="Ever17" original="エバー17" />
        <Toggle />
      </>,
    );
    expect(screen.getByText('Ever17')).toBeInTheDocument();
    fireEvent.click(screen.getByText('toggle'));
    expect(screen.getByText('エバー17')).toBeInTheDocument();
    fireEvent.click(screen.getByText('toggle'));
  });

  it('chooses one of a segmented control', async () => {
    const change = vi.fn();
    render(
      <Segmented
        label="Level"
        value="a"
        onChange={change}
        options={[
          { value: 'a', label: 'A' },
          { value: 'b', label: 'B' },
        ]}
      />,
    );
    expect(screen.getByRole('radio', { name: 'A' })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('radio', { name: 'A' })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('radio', { name: 'B' })).toHaveAttribute('tabindex', '-1');
    await userEvent.click(screen.getByRole('radio', { name: 'B' }));
    expect(change).toHaveBeenCalledWith('b');
  });

  it('chooses one from a menu, under its group, and closes', async () => {
    const change = vi.fn();
    render(
      <ChoiceMenu
        label="Titles"
        value="all"
        onChange={change}
        choices={[
          { value: 'all', label: 'Every list' },
          { value: 'list:1', label: 'Played', count: 309, group: 'Lists' },
        ]}
      />,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Titles: Every list' }));
    expect(screen.getByText('Lists')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Every list' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(screen.getByRole('button', { name: /^Played/ }));
    expect(change).toHaveBeenCalledWith('list:1');
    expect(screen.queryByText('Lists')).not.toBeInTheDocument();
  });

  it('switches tabs', async () => {
    const change = vi.fn();
    render(
      <TabBar
        active="a"
        onChange={change}
        tabs={[
          { value: 'a', label: 'All', count: 3 },
          { value: 'b', label: 'Main' },
        ]}
      />,
    );
    expect(screen.getByRole('tab', { name: /all/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /all/i })).toHaveAttribute('tabindex', '0');
    expect(screen.getByRole('tab', { name: 'Main' })).toHaveAttribute('tabindex', '-1');
    await userEvent.click(screen.getByRole('tab', { name: 'Main' }));
    expect(change).toHaveBeenCalledWith('b');
  });

  it('selects a card instead of following it', async () => {
    const toggle = vi.fn();
    render(
      <Selectable on={false} grid onToggle={toggle}>
        <span>card</span>
      </Selectable>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Select' }));
    expect(toggle).toHaveBeenCalledOnce();
  });

  it('offers a way out of a page with nothing to show', () => {
    render(
      <Trouble icon={SearchX} title="Nothing here">
        Gone.
      </Trouble>,
    );
    expect(screen.getByRole('link', { name: 'Front page' })).toHaveAttribute('href', '/');
    // The notice is the whole page, so it carries the page's heading.
    expect(screen.getByRole('heading', { level: 1, name: 'Nothing here' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('puts the action to try first ahead of the way home when something failed', () => {
    render(
      <Trouble
        icon={TriangleAlert}
        title="Something went wrong"
        tone="trouble"
        action={<button type="button">Try again</button>}
      >
        Broken.
      </Trouble>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Something went wrong');
    const ways = [...screen.getByRole('alert').querySelectorAll('a, button')];
    expect(ways.map(w => w.textContent)).toEqual([
      'Try again',
      'Front page',
      'Browse visual novels',
    ]);
    expect(screen.getByRole('link', { name: 'Front page' })).not.toHaveClass('bg-accent');
  });

  it('shows a notice inside a page under the page’s own heading', () => {
    render(
      <Notice
        icon={SearchX}
        title="No such list"
        code="HTTP 404 · Not found"
        actions={<button type="button">Show all lists</button>}
      >
        Gone.
      </Notice>,
    );
    expect(screen.getByRole('heading', { level: 2, name: 'No such list' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('HTTP 404 · Not found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Show all lists' })).toBeInTheDocument();
  });

  it('renders copyable reference chips on trouble notices', async () => {
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    try {
      const writeText = vi.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText },
        configurable: true,
      });
      render(
        <Notice
          icon={TriangleAlert}
          title="Something went wrong"
          tone="trouble"
          code="Ref · 42"
          copyCode="42"
        >
          Broken.
        </Notice>,
      );
      expect(screen.getByText('Ref · 42')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(writeText).toHaveBeenCalledWith('42');
      expect(screen.getByRole('button', { name: 'Copied' })).toBeInTheDocument();
    } finally {
      if (origClipboard) Object.defineProperty(navigator, 'clipboard', origClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('does not claim Copied when clipboard API is absent or rejects', async () => {
    const origClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    try {
      Object.defineProperty(navigator, 'clipboard', {
        value: undefined,
        configurable: true,
      });
      const { rerender } = render(
        <Notice
          icon={TriangleAlert}
          title="Something went wrong"
          tone="trouble"
          code="Ref · 7"
          copyCode="7"
        >
          Broken.
        </Notice>,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();

      const failingWrite = vi.fn().mockRejectedValue(new Error('denied'));
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: failingWrite },
        configurable: true,
      });
      rerender(
        <Notice
          icon={TriangleAlert}
          title="Something went wrong"
          tone="trouble"
          code="Ref · 8"
          copyCode="8"
        >
          Broken.
        </Notice>,
      );
      await userEvent.click(screen.getByRole('button', { name: 'Copy' }));
      expect(failingWrite).toHaveBeenCalledWith('8');
      expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
    } finally {
      if (origClipboard) Object.defineProperty(navigator, 'clipboard', origClipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }
  });

  it('renders unified Callout banners and panels with Try again recovery', async () => {
    const retry = vi.fn();
    const { rerender } = render(
      <Callout layout="banner" tone="warning" role="alert" onRetry={retry}>
        Some data could not be loaded.
      </Callout>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Some data could not be loaded.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();

    rerender(
      <Callout layout="panel" tone="danger" title="Section failed" onRetry={retry}>
        Upstream returned 503.
      </Callout>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('Section failed');
    expect(screen.getByRole('alert')).toHaveTextContent('Upstream returned 503.');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(2);

    rerender(
      <Callout layout="panel" tone="warning">
        Check your settings.
      </Callout>,
    );
    const panel = screen.getByRole('status');
    expect(panel).toHaveTextContent('Check your settings.');
    expect(panel.querySelector('svg')).not.toBeNull();
  });

  it('renders InlineAlert box/compact/warning variants plus StatusPill route and hash links', () => {
    render(
      <>
        <InlineAlert>Invalid password.</InlineAlert>
        <InlineAlert variant="compact" as="span">
          Could not save rating.
        </InlineAlert>
        <InlineAlert tone="warning">Schema is older.</InlineAlert>
        <StatusPill tone="danger" href="/settings#sync">
          Sync error
        </StatusPill>
        <StatusPill tone="warning" href="#sync">
          Choose sync copy
        </StatusPill>
        <StatusPill tone="active" size="sm">
          Active
        </StatusPill>
      </>,
    );
    const alerts = screen.getAllByRole('alert');
    expect(alerts).toHaveLength(2);
    expect(alerts[0]).toHaveTextContent('Invalid password.');
    expect(alerts[1]).toHaveTextContent('Could not save rating.');
    expect(screen.getByRole('status')).toHaveTextContent('Schema is older.');

    const routeLink = screen.getByRole('link', { name: 'Sync error' });
    expect(routeLink).toHaveAttribute('href', '/settings#sync');
    expect(routeLink).not.toHaveAttribute('data-inert');

    const hashLink = screen.getByRole('link', { name: 'Choose sync copy' });
    expect(hashLink).toHaveAttribute('href', '#sync');
    expect(hashLink).toHaveAttribute('data-inert', '');

    expect(screen.getByText('Active')).toBeInTheDocument();
  });
});

describe('Tooltip', () => {
  // The timing that closed it on a real tap is the e2e's (navigation.spec);
  // this is what a tap on it and one elsewhere each do.
  it('stays open after the tap that opened it, and closes on a tap elsewhere', () => {
    render(
      <>
        <Tooltip label="Japanese">
          <span>ja</span>
        </Tooltip>
        <p>elsewhere</p>
      </>,
    );
    fireEvent.touchStart(screen.getByText('ja'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Japanese');
    fireEvent.touchStart(screen.getByText('elsewhere'));
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('closes on Escape (WCAG 1.4.13)', () => {
    render(
      <Tooltip label="Japanese">
        <span>ja</span>
      </Tooltip>,
    );
    fireEvent.mouseEnter(screen.getByText('ja'));
    expect(screen.getByRole('tooltip')).toHaveTextContent('Japanese');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('tooltip')).toBeNull();
  });
});

describe('placeholders', () => {
  it('stand in for text unseen by a screen reader, the last line short', () => {
    const { container } = render(<PlaceholderLines lines={3} />);
    const lines = [...container.firstElementChild!.children];
    expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
    expect(lines).toHaveLength(3);
    // The skeleton animation (globals.css) holds them back a beat, so a quick
    // answer never flashes one.
    expect(lines.every(l => l.classList.contains('skeleton'))).toBe(true);
    expect(lines[2]).toHaveClass('w-2/5');
    expect(lines[0]).toHaveClass('w-full');
  });

  it('take a size of their own', () => {
    const { container } = render(
      <Placeholder className="h-7 rounded-full" style={{ width: 40 }} />,
    );
    expect(container.firstElementChild).toHaveClass('skeleton', 'h-7', 'rounded-full');
    expect(container.firstElementChild).not.toHaveClass('rounded-lg');
    expect(container.firstElementChild).not.toHaveClass('skeleton-well');
    expect((container.firstElementChild as HTMLElement).style.width).toBe('40px');
  });

  it('uses the well tone for media slots so placeholders match bg-well', () => {
    const { container } = render(<Placeholder tone="well" className="aspect-[2/3] rounded-none" />);
    expect(container.firstElementChild).toHaveClass('skeleton', 'skeleton-well', 'aspect-[2/3]');
  });
});

describe('Navigation progress bar', () => {
  it('stays idle for fast navigations and completes to 100% before fading on slow ones', () => {
    vi.useFakeTimers();
    try {
      const { container } = render(<Navigation />);
      const track = () => container.querySelector<HTMLElement>('[data-nav-bar]')!;
      const fill = () => track().firstElementChild as HTMLElement;

      expect(track()).toHaveAttribute('data-nav-bar', 'idle');

      // Fast navigation (< 120ms quiet gate) never flashes the bar.
      act(() => {
        startNavigation('/v');
        vi.advanceTimersByTime(100);
        finishNavigation();
        vi.advanceTimersByTime(500);
      });
      expect(track()).toHaveAttribute('data-nav-bar', 'idle');

      // Slow navigation (>= 120ms quiet gate) grows active, then completes to w-full and fades cleanly.
      act(() => {
        startNavigation('/c');
        vi.advanceTimersByTime(140);
      });
      expect(track()).toHaveAttribute('data-nav-bar', 'active');
      expect(fill()).toHaveClass('nav-bar-sheen', 'w-[84%]', 'opacity-100');

      act(() => {
        finishNavigation();
      });
      expect(track()).toHaveAttribute('data-nav-bar', 'completing');
      expect(fill()).toHaveClass('w-full', 'opacity-100');

      act(() => {
        vi.advanceTimersByTime(180);
      });
      expect(track()).toHaveAttribute('data-nav-bar', 'fading');
      expect(fill()).toHaveClass('w-full', 'opacity-0');

      act(() => {
        vi.advanceTimersByTime(220);
      });
      expect(track()).toHaveAttribute('data-nav-bar', 'idle');
      expect(fill()).toHaveClass('w-0', 'opacity-0', 'transition-none');

      // A second slow navigation during the tail snaps to idle first (at t=120ms);
      // cancelling inside that 16ms reset frame stays idle instead of flashing 0 -> 100%.
      act(() => {
        startNavigation('/p');
        vi.advanceTimersByTime(140);
        finishNavigation();
        startNavigation('/r');
        vi.advanceTimersByTime(125);
      });
      expect(track()).toHaveAttribute('data-nav-bar', 'idle');
      act(() => {
        finishNavigation();
        vi.advanceTimersByTime(50);
      });
      expect(track()).toHaveAttribute('data-nav-bar', 'idle');
    } finally {
      finishNavigation();
      vi.useRealTimers();
    }
  });
});

describe('Rolling', () => {
  const plain = (n: number) => String(Math.round(n));

  it('shows its value on first paint, then counts its way to the next', () => {
    // The frames on a clock of the test's own: jsdom's real ones slow to a
    // crawl while every test file runs at once.
    vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
    try {
      const { container, rerender } = render(<Rolling value={10} format={plain} />);
      expect(container.textContent).toBe('10');
      rerender(<Rolling value={110} format={plain} />);
      const seen: number[] = [];
      for (let t = 0; t < 30; t++) {
        act(() => vi.advanceTimersByTime(20));
        seen.push(Number(container.textContent));
      }
      // Through the numbers between, never past the end.
      expect(seen.some(n => n > 10 && n < 110)).toBe(true);
      expect(Math.max(...seen)).toBe(110);
      expect(container.textContent).toBe('110');
    } finally {
      vi.useRealTimers();
    }
  });

  it('goes straight to the value when motion is reduced', () => {
    const was = window.matchMedia;
    window.matchMedia = (query: string) => ({ ...was(query), matches: true });
    try {
      const { container, rerender } = render(<Rolling value={1} format={plain} />);
      rerender(<Rolling value={500} format={plain} />);
      expect(container.textContent).toBe('500');
    } finally {
      window.matchMedia = was;
    }
  });
});

describe('holding still while a page loads', () => {
  it('clamps long prose from the first render, and offers the rest over the fade', async () => {
    // jsdom lays nothing out; this text measures tall.
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => 600,
    });
    try {
      const { container } = render(
        <Collapsible>
          <p>long</p>
        </Collapsible>,
      );
      const body = container.querySelector<HTMLElement>('.overflow-hidden')!;
      expect(body.style.maxHeight).toBe('220px');
      // In the fade, inside the clamped height: nothing below it moves. The
      // text fades itself, so the fade matches any card it is on.
      const more = screen.getByRole('button', { name: /show more/i });
      expect(more.parentElement).toHaveClass('absolute');
      expect(more).toHaveAttribute('aria-expanded', 'false');
      expect(body.className).toMatch(/mask-image/);
      await userEvent.click(more);
      expect(body.style.maxHeight).toBe('');
      expect(body.className).not.toMatch(/mask-image/);
      expect(screen.getByRole('button', { name: /show less/i })).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', was);
    }
  });

  // Clamped, the box keeps its height while its content grows: the content is
  // what is watched, or the text is cut off with no button.
  it('offers to unfold prose that grows past the clamp after the first measure', () => {
    let height = 100;
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get: () => height,
    });
    const watched: { el: Element; grew: () => void }[] = [];
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(readonly grew: () => void) {}
        observe(el: Element) {
          watched.push({ el, grew: this.grew });
        }
        disconnect() {}
      },
    );
    try {
      render(
        <Collapsible>
          <p>grows</p>
        </Collapsible>,
      );
      expect(screen.queryByRole('button', { name: /show more/i })).toBeNull();
      const [w] = watched;
      expect(w.el).toContainElement(screen.getByText('grows'));
      expect(w.el.className).not.toMatch(/overflow-hidden/);
      height = 600;
      act(() => w.grew());
      expect(screen.getByRole('button', { name: /show more/i })).toBeInTheDocument();
    } finally {
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', was);
      vi.unstubAllGlobals();
    }
  });

  it("draws the account control at last time's name while the session is asked for", () => {
    // A session that has not answered yet.
    vi.stubGlobal('fetch', () => new Promise(() => {}));
    try {
      const { container } = render(<UserMenu name="a-returning-reader" />);
      expect(container.textContent).toContain('a-returning-reader');
      expect(container.firstElementChild).toHaveAttribute('aria-hidden', 'true');
      expect(container.firstElementChild).toHaveClass('max-w-36', 'text-transparent');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
