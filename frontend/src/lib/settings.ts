/** Settings route tabs: pure values shared by the /settings server page and
 *  SettingsShell client component (kept out of 'use client' modules so the
 *  server page can call parseSettingsTab directly). */

export type SettingsTab = 'preferences' | 'sync' | 'account';

export function parseSettingsTab(raw: string | undefined): SettingsTab {
  return raw === 'sync' || raw === 'account' ? raw : 'preferences';
}

export function settingsTabHref(id: SettingsTab): string {
  return id === 'preferences' ? '/settings' : `/settings?tab=${id}`;
}
