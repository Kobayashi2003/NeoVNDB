/** @vitest-environment jsdom */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SettingsShell } from '@/components/settings/SettingsShell';
import { ViewMenu } from '@/components/layout/ViewMenu';
import { ViewerContext } from '@/hooks/viewerContext';
import { disablePrefsSync, enablePrefsSync, linkPrefs } from '@/hooks/accountPrefs';
import { adoptPrefs, currentPrefs } from '@/hooks/usePrefs';
import { DEFAULTS } from '@/lib/prefs';
import { parseSettingsSection, settingsSectionHref } from '@/lib/settings';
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
  window.history.replaceState(null, '', '/settings');
  document.cookie = 'neovndb.prefs=; path=/; max-age=0';
  adoptPrefs(DEFAULTS);
  mockSession = signedInSession();
  mockAccountPrefs.mockResolvedValue({ ...DEFAULTS });
  linkPrefs(false);
});

afterEach(() => {
  router.push.mockReset();
  router.replace.mockReset();
});

describe('SettingsShell', () => {
  it('parses settings section identifiers and builds hash hrefs on the server/lib side', () => {
    expect(parseSettingsSection(undefined)).toBeNull();
    expect(parseSettingsSection('unknown')).toBeNull();
    expect(parseSettingsSection('preferences')).toBe('preferences');
    expect(parseSettingsSection('sync')).toBe('sync');
    expect(parseSettingsSection('account')).toBe('account');
    expect(settingsSectionHref('preferences')).toBe('/settings');
    expect(settingsSectionHref('sync')).toBe('/settings#sync');
    expect(settingsSectionHref('account')).toBe('/settings#account');
  });

  it('renders all sections on one continuous page and jumps via left sidebar without route transitions', async () => {
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell />
      </ViewerContext>,
    );

    const heading = screen.getByRole('heading', { level: 1, name: 'Settings' });
    expect(screen.getByRole('heading', { level: 2, name: 'Preferences' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'Cloud sync' })).toBeVisible();
    expect(screen.getByRole('heading', { level: 2, name: 'Account & security' })).toBeVisible();

    const nav = screen.getByRole('navigation', { name: 'Settings' });
    const syncLink = nav.querySelector('a[href="#sync"]')!;
    const accountLink = nav.querySelector('a[href="#account"]')!;
    expect(syncLink).toHaveAttribute('data-inert', '');
    expect(accountLink).toHaveAttribute('data-inert', '');

    await userEvent.click(syncLink);
    expect(syncLink).toHaveAttribute('aria-current', 'location');
    expect(scrollSpy).toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { level: 1, name: 'Settings' })).toBe(heading);

    await userEvent.click(accountLink);
    expect(accountLink).toHaveAttribute('aria-current', 'location');
    expect(router.push).not.toHaveBeenCalled();
    scrollSpy.mockRestore();
  });

  it('updates reading preferences and resets back to defaults', async () => {
    render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell />
      </ViewerContext>,
    );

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
        <SettingsShell />
      </ViewerContext>,
    );

    expect(screen.getByText(/Only what is for all ages is shown while signed out/)).toBeVisible();
    expect(screen.queryByRole('radiogroup', { name: 'Sexual content' })).not.toBeInTheDocument();
  });

  it('guides guests to sign in inline within Cloud sync and Account sections', () => {
    mockSession = signedOutSession();
    render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell />
      </ViewerContext>,
    );
    expect(screen.getByText('Sync preferences across devices')).toBeVisible();
    expect(screen.getByText('This section is about your account, so it needs one.')).toBeVisible();
  });

  it('surfaces a conflict prompt when re-enabling cloud sync with local edits', async () => {
    mockAccountPrefs.mockResolvedValue({ ...DEFAULTS, original: false });
    linkPrefs(true);
    await waitFor(() => expect(mockAccountPrefs).toHaveBeenCalled());

    disablePrefsSync();
    render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell />
      </ViewerContext>,
    );
    await userEvent.click(screen.getByRole('switch', { name: 'Original script' }));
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

    render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell />
      </ViewerContext>,
    );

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

  it('scrolls to legacy initialSection or URL hash on mount and jumps via the header status pill', async () => {
    const scrollSpy = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    const { unmount } = render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell initialSection="account" />
      </ViewerContext>,
    );

    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
    expect(scrollSpy.mock.instances[0]).toBe(document.getElementById('account'));
    const nav = screen.getByRole('navigation', { name: 'Settings' });
    expect(nav.querySelector('a[href="#account"]')).toHaveAttribute('aria-current', 'location');

    // Clicking the header sync status pill jumps cleanly to #sync without a route transition.
    scrollSpy.mockClear();
    await userEvent.click(screen.getByRole('link', { name: 'Cloud sync on' }));
    expect(scrollSpy).toHaveBeenCalled();
    expect(scrollSpy.mock.instances[0]).toBe(document.getElementById('sync'));
    expect(nav.querySelector('a[href="#sync"]')).toHaveAttribute('aria-current', 'location');
    expect(router.push).not.toHaveBeenCalled();
    unmount();

    // Direct #sync hash also scrolls to #sync on mount.
    scrollSpy.mockClear();
    window.history.replaceState(null, '', '/settings#sync');
    render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <SettingsShell />
      </ViewerContext>,
    );
    await waitFor(() => expect(scrollSpy).toHaveBeenCalled());
    expect(scrollSpy.mock.instances[0]).toBe(document.getElementById('sync'));
    scrollSpy.mockRestore();
  });

  it('diffs unmasked stored content preferences during sync conflicts under site-wide all-ages masking', async () => {
    mockAccountPrefs.mockResolvedValue({ ...DEFAULTS, sexual: 'safe' });
    linkPrefs(true);
    await waitFor(() => expect(mockAccountPrefs).toHaveBeenCalled());

    disablePrefsSync();
    adoptPrefs({ ...DEFAULTS, sexual: 'explicit' });

    render(
      <ViewerContext value={{ masked: true, reason: 'site' }}>
        <SettingsShell />
      </ViewerContext>,
    );

    await userEvent.click(screen.getByRole('switch', { name: 'Sync preferences to my account' }));
    expect(await screen.findByText('This device differs from your cloud copy')).toBeVisible();
    expect(screen.getByText(/Sexual content:/)).toBeVisible();
    expect(screen.getByText('this device Explicit vs cloud Safe')).toBeVisible();
  });

  it('surfaces Sync error and Conflict states in ViewMenu All settings row', async () => {
    mockAccountPrefs.mockRejectedValueOnce(new Error('user service down'));
    linkPrefs(true);

    const { rerender } = render(
      <ViewerContext value={{ masked: false, reason: null }}>
        <ViewMenu />
      </ViewerContext>,
    );
    await userEvent.click(screen.getByRole('button', { name: 'What to show' }));
    expect(await screen.findByText('Sync error')).toBeVisible();

    // Switch to conflict state and verify the warning label.
    mockAccountPrefs.mockResolvedValue({ ...DEFAULTS, original: false });
    disablePrefsSync();
    adoptPrefs({ ...DEFAULTS, original: true });
    await enablePrefsSync();
    rerender(
      <ViewerContext value={{ masked: false, reason: null }}>
        <ViewMenu />
      </ViewerContext>,
    );
    expect(await screen.findByText('Conflict')).toBeVisible();
  });
});
