/** @vitest-environment jsdom */
import { act, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { UserMenu } from '@/components/user/UserMenu';
import { useSession } from '@/hooks/useSession';
import { router } from '../router';

afterEach(() => {
  vi.unstubAllGlobals();
  router.push.mockReset();
  window.history.replaceState(null, '', '/');
});

describe('UserMenu', () => {
  it('says why signing out did not happen, and stays signed in', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request) => {
        const path = new URL(String(input), 'http://x').pathname;
        if (path === '/userserve/session') {
          return new Response(
            JSON.stringify({
              user: { id: 1, username: 'reader', email: null, is_admin: false, created_at: '' },
            }),
          );
        }
        return new Response(JSON.stringify({ error: 'The account service is not answering.' }), {
          status: 503,
        });
      }),
    );
    render(<UserMenu name="reader" />);
    await userEvent.click(await screen.findByRole('button', { name: /reader/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The account service is not answering.',
    );
    // Still open on the menu, and still the signed-in button.
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeVisible();
  });

  it('preserves hash on sign-in and keeps existing ?next= when already on auth pages', async () => {
    const { result } = renderHook(() => useSession());
    act(() => result.current.forget());

    window.history.replaceState(null, '', '/v17?tab=tags#releases');
    const { unmount } = render(<UserMenu name={null} />);
    await userEvent.click(await screen.findByRole('link', { name: 'Sign in' }));
    expect(router.push).toHaveBeenCalledWith(
      `/login?next=${encodeURIComponent('/v17?tab=tags#releases')}`,
    );
    unmount();

    router.push.mockReset();
    window.history.replaceState(null, '', '/register?next=%2Fv17');
    render(<UserMenu name={null} />);
    await userEvent.click(await screen.findByRole('link', { name: 'Sign in' }));
    expect(router.push).toHaveBeenCalledWith('/login?next=%2Fv17');
  });
});
