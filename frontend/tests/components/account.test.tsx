/** @vitest-environment jsdom */
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { router } from '../router';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { AuthForm } from '@/components/user/AuthForm';
import { ViewMenu } from '@/components/layout/ViewMenu';
import { SortMenu } from '@/components/results/SortMenu';
import { LIST } from '@/lib/list';
import { PREFS_COOKIE } from '@/lib/prefs';
import { addMarks, BULK_BATCH } from '@/lib/user';

afterEach(() => {
  vi.unstubAllGlobals();
});

/** The user service, answering sign-in with `status`. */
function service(status: number) {
  const fetch = vi.fn(async (input: string | URL | Request) => {
    const path = new URL(String(input), 'http://x').pathname;
    if (path === '/userserve/session') return new Response('{"user":null}', { status: 200 });
    return status === 200
      ? new Response(JSON.stringify({ id: 1, username: 'reader' }), { status })
      : new Response(JSON.stringify({ error: 'That username and password do not match.' }), {
          status,
        });
  });
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

async function signIn() {
  await userEvent.type(screen.getByLabelText('Username'), 'reader');
  // A value made up for this test; the form never leaves jsdom.
  await userEvent.type(screen.getByLabelText('Password'), 'test-only-value');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('a choice gathered across pages', () => {
  it('goes to the service a batch at a time, the counts added up', async () => {
    const sent: number[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_: string, init?: RequestInit) => {
        const { items } = JSON.parse(String(init?.body)) as { items: string[] };
        sent.push(items.length);
        return new Response(JSON.stringify({ changed: items.length }), { status: 200 });
      }),
    );
    const ids = Array.from({ length: 250 }, (_, i) => `v${i + 1}`);
    const { changed } = await addMarks(1, ids);
    expect(sent).toEqual([BULK_BATCH, BULK_BATCH, 50]);
    expect(changed).toBe(250);
  });
});

describe('AuthForm', () => {
  it('goes back to where the reader came from', async () => {
    service(200);
    render(<AuthForm mode="login" next="/u/ratings" />);
    await signIn();
    expect(router.push).toHaveBeenCalledWith('/u/ratings');
  });

  it('never follows a next that leaves the site or loops back here', async () => {
    for (const next of [
      '//evil.example',
      'https://evil.example',
      '/\\evil.example',
      '/\t/evil.example',
      '/login?next=/u',
      '/login/',
    ]) {
      service(200);
      // Each round's own push: the last one standing would pass a round that
      // went nowhere.
      router.push.mockClear();
      const { unmount } = render(<AuthForm mode="login" next={next} />);
      await signIn();
      expect(router.push, next).toHaveBeenCalledExactlyOnceWith('/');
      unmount();
    }
  });

  it("shows the service's own words when it refuses", async () => {
    service(401);
    render(<AuthForm mode="login" />);
    await signIn();
    expect(await screen.findByText('That username and password do not match.')).toBeVisible();
    expect(router.push).not.toHaveBeenCalled();
  });

  it('spells out the rules when creating an account', () => {
    render(<AuthForm mode="register" />);
    expect(screen.getByText(/2 to 32 characters/)).toBeInTheDocument();
    expect(screen.getByLabelText(/^Email/)).not.toBeRequired();
  });

  it('ignores rapid double submits while a sign-in request is still in flight', async () => {
    let resolveLogin!: () => void;
    let loginCalls = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const path = new URL(String(input), 'http://x').pathname;
        if (path === '/userserve/session') return new Response('{"user":null}', { status: 200 });
        loginCalls++;
        await new Promise<void>(r => {
          resolveLogin = r;
        });
        return new Response(JSON.stringify({ id: 1, username: 'reader' }), { status: 200 });
      }),
    );
    render(<AuthForm mode="login" />);
    await userEvent.type(screen.getByLabelText('Username'), 'reader');
    const password = screen.getByLabelText('Password');
    await userEvent.type(password, 'test-only-value');
    // Two rapid Enter presses before the first request resolves.
    await userEvent.keyboard('{Enter}{Enter}');
    expect(loginCalls).toBe(1);
    resolveLogin();
  });
});

describe('ViewMenu', () => {
  it('raises a content level and keeps it in the cookie', async () => {
    render(<ViewMenu />);
    await userEvent.click(screen.getByRole('button', { name: 'What to show' }));
    await userEvent.click(screen.getAllByRole('radio', { name: /explicit|expl/i })[0]);
    expect(decodeURIComponent(document.cookie)).toContain(`${PREFS_COOKIE}=`);
    expect(decodeURIComponent(document.cookie)).toContain('"sexual":"explicit"');
    expect(
      screen.getByRole('button', { name: 'What to show (more than the safest is on)' }),
    ).toBeInTheDocument();
  });

  it('moves vertically between controls on ArrowDown without mutating Segmented radios', async () => {
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get() {
        return this.parentElement;
      },
    });
    onTestFinished(() => {
      Object.defineProperty(HTMLElement.prototype, 'offsetParent', was);
    });

    // Reset prefs back to defaults via cookie before rendering.
    document.cookie = `${PREFS_COOKIE}=; path=/; max-age=0`;
    render(<ViewMenu />);
    await userEvent.click(screen.getByRole('button', { name: /What to show/ }));

    // Ensure sexual is Safe before testing keyboard navigation.
    const safe = screen.getByRole('radio', { name: 'Safe' });
    await userEvent.click(safe);
    safe.focus();

    // ArrowDown must move focus to Violent content's active radio (Tame), NOT
    // double-step into Suggestive/Explicit and mutate sexual content.
    await userEvent.keyboard('{ArrowDown}');
    expect(safe).toHaveAttribute('aria-checked', 'true');
    expect(document.activeElement).toBe(screen.getByRole('radio', { name: 'Tame' }));

    // ArrowRight inside Violent content selects Violent.
    await userEvent.keyboard('{ArrowRight}');
    expect(screen.getByRole('radio', { name: /violent/i })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('menus', () => {
  it('move with the arrow keys and close on Escape', async () => {
    // Hidden items are skipped by offsetParent, which jsdom, laying nothing out,
    // leaves null for everything.
    const was = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetParent')!;
    Object.defineProperty(HTMLElement.prototype, 'offsetParent', {
      configurable: true,
      get() {
        return this.parentElement;
      },
    });
    onTestFinished(() => {
      Object.defineProperty(HTMLElement.prototype, 'offsetParent', was);
    });
    render(<SortMenu path="/v" params={{}} sorts={LIST.v.sorts} active="title" reverse={false} />);
    const button = screen.getByRole('button', { name: /sort/i });
    await userEvent.click(button);
    const items = screen.getAllByRole('link');
    await userEvent.keyboard('{ArrowDown}');
    expect(items).toContain(document.activeElement);
    const first = document.activeElement;
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).not.toBe(first);
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
