/** @vitest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsShell } from '@/components/settings/SettingsShell';
import { ViewerContext } from '@/hooks/viewerContext';
import { disablePrefsSync, linkPrefs } from '@/hooks/accountPrefs';
import { currentPrefs } from '@/hooks/usePrefs';
import { DEFAULTS } from '@/lib/prefs';
import { parseSettingsTab, settingsTabHref } from '@/lib/settings';
import type { SessionControl } from '@/hooks/useSession';
import { accountPrefs, saveAccountPrefs } from '@/lib/user';
import { router } from '../router';

const mockAccountPrefs = vi.mocked(accountPrefs);
const mockSaveAccountPrefs = vi.mocked(saveAccountPrefs);

let mockSession: SessionControl;

vi.mock('@/hooks/useSession', () => ({
  useSession: () => mockSession,
}));

vi.mock('@/lib/user', () => ({
  accountPrefs: vi.fn(),
  saveAccountPrefs: vi.fn(() => Promise.resolve()),
  errorText: (err: unknown) => (err instanceof Error ? err.message : 'Something went wrong.'),
  UserError: class UserError extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message);
    }
  },
  RULES: {
    username: '2 to 32 characters.',
    password: '8 to 72 characters.',
  },
}));

function signedInSession(overrides: Partial<SessionControl> = {}): SessionControl {
  return {
    status: 'in',
    user: {
      id: 1,
      username: 'reader',
      email: 'reader@example.com',
      is_admin: true,
      created_at: '2026-09-25T00:00:00Z',
    },
    signIn: vi.fn(async () => {}),
    signUp: vi.fn(async () => {}),
    signOut: vi.fn(async () => {}),
    signOutEverywhere: vi.fn(async () => {}),
    setPassword: vi.fn(async () => {}),
    deleteAccount: vi.fn(async () => {}),
    forget: vi.fn(),
    ...overrides,
  };
}

function signedOutSession(): SessionControl {
  return {
    ...signedInSession(),
    status: 'out',
    user: null,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  document.cookie = 'neovndb.prefs=; path=/; max-age=0';
  mockSession = signedInSession();
  mockAccountPrefs.mockResolvedValue({ ...DEFAULTS });
  linkPrefs(false);
});

afterEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
});

describe('SettingsShell', () => {
  it('parses settings tabs and builds canonical hrefs on the server/lib side', () => {
    expect(parseSettingsTab(undefined)).toBe('preferences');
    expect(parseSettingsTab('unknown')).toBe('preferences');
    expect(parseSettingsTab('sync')).toBe('sync');
    expect(parseSettingsTab('account')).toBe('account');
    expect(settingsTabHref('preferences')).toBe('/settings');
    expect(settingsTabHref('sync')).toBe('/settings?tab=sync');
    expect(settingsTabHref('account')).toBe('/settings?tab=account');
  });

  it('switches tabs in place without router navigation and keeps header DOM untouched', async () => {
    window.history.replaceState(null, '', '/settings');
    render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell tab="preferences" />
      </ViewerContext>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Settings' });
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    const syncLink = nav.querySelector('a[href="/settings?tab=sync"]')!;
    const accountLink = nav.querySelector('a[href="/settings?tab=account"]')!;
    expect(syncLink).toHaveAttribute('data-inert', '');
    expect(accountLink).toHaveAttribute('data-inert', '');

    await userEvent.click(syncLink);
    expect(screen.getByRole('heading', { level: 2, name: 'Cloud sync' })).toBeVisible();
    expect(window.location.pathname + window.location.search).toBe('/settings?tab=sync');
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBe(heading);

    await userEvent.click(accountLink);
    expect(screen.getByRole('heading', { level: 2, name: 'Account & security' })).toBeVisible();
    expect(window.location.pathname + window.location.search).toBe('/settings?tab=account');
    expect(router.push).not.toHaveBeenCalled();

    // Browser Back updates the active section from the URL.
    window.history.replaceState(null, '', '/settings?tab=sync');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(await screen.findByRole('heading', { level: 2, name: 'Cloud sync' })).toBeVisible();
  });

  it('updates reading preferences and resets back to defaults', async () => {
    render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell tab="preferences" />
      </ViewerContext>,
    );

    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    expect(screen.queryByRole('button', { name: /Reset to defaults/ })).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole('switch', { name: 'Original script' }));
    expect(currentPrefs().original).toBe(true);

    const reset = screen.getByRole('button', { name: /Reset to defaults/ });
    expect(reset).toBeVisible();
    await userEvent.click(reset);
    expect(currentPrefs().original).toBe(false);
  });

  it('shows all-ages notice instead of content sliders when viewer is masked', () => {
    mockSession = signedOutSession();
    render(
      <ViewerContext value={{ masked: true, reason: 'guest' }}>
        <SettingsShell tab="preferences" />
      </ViewerContext>,
    );

    expect(screen.getByText(/Only what is for all ages is shown while signed out/)).toBeVisible();
    expect(screen.queryByRole('radiogroup', { name: 'Sexual content' })).not.toBeInTheDocument();
  });

  it('guides guests to sign in on Cloud sync and Account tabs', () => {
    mockSession = signedOutSession();
    const { rerender } = render(<SettingsShell tab="sync" />);
    expect(screen.getByText('Sync preferences across devices')).toBeVisible();

    rerender(<SettingsShell tab="account" />);
    expect(screen.getByText('This section is about your account, so it needs one.')).toBeVisible();
  });

  it('surfaces a conflict prompt when re-enabling cloud sync with local edits', async () => {
    mockAccountPrefs.mockResolvedValue({ ...DEFAULTS, original: false });
    linkPrefs(true);
    await waitFor(() => expect(mockAccountPrefs).toHaveBeenCalled());

    disablePrefsSync();
    const { rerender } = render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell tab="preferences" />
      </ViewerContext>,
    );
    await userEvent.click(screen.getByRole('switch', { name: 'Original script' }));

    rerender(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell tab="sync" />
      </ViewerContext>,
    );

    await userEvent.click(screen.getByRole('switch', { name: 'Sync preferences to my account' }));
    expect(await screen.findByText('This device differs from your cloud copy')).toBeVisible();
    expect(screen.getByText(/Original script:/)).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Upload this device' }));
    await waitFor(() =>
      expect(mockSaveAccountPrefs).toHaveBeenCalledWith(
        expect.objectContaining({ original: true }),
      ),
    );
  });

  it('handles password change, sign out everywhere, and delete account confirmation', async () => {
    const setPassword = vi.fn(async () => {});
    const signOutEverywhere = vi.fn(async () => {});
    const deleteAccount = vi.fn(async () => {});
    mockSession = signedInSession({ setPassword, signOutEverywhere, deleteAccount });

    render(<SettingsShell tab="account" />);

    expect(screen.getByText('reader')).toBeVisible();
    expect(screen.getByText('reader@example.com')).toBeVisible();
    expect(screen.getByText('Administrator')).toBeVisible();

    await userEvent.type(screen.getByLabelText('Current password'), 'old-secret');
    await userEvent.type(screen.getByLabelText('New password'), 'new-secret-123');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    await waitFor(() => expect(setPassword).toHaveBeenCalledWith('old-secret', 'new-secret-123'));
    expect(await screen.findByText('Changed.')).toBeVisible();

    await userEvent.click(screen.getByRole('button', { name: 'Sign out everywhere' }));
    expect(signOutEverywhere).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole('button', { name: 'Delete account…' }));
    expect(screen.getByText(/This cannot be undone/)).toBeVisible();
    await userEvent.type(screen.getByLabelText('Password'), 'new-secret-123');
    await userEvent.click(screen.getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(deleteAccount).toHaveBeenCalledWith('new-secret-123'));
    expect(router.push).toHaveBeenCalledWith('/');
  });
});
