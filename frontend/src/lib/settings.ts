/** Settings page section identifiers: pure helpers shared by the /settings
 *  server page, legacy /account redirect, and SettingsShell jump navigation. */

export type SettingsSection = 'preferences' | 'sync' | 'account';

export function parseSettingsSection(raw: string | undefined): SettingsSection | null {
  return raw === 'preferences' || raw === 'sync' || raw === 'account' ? raw : null;
}

export function settingsSectionHref(id: SettingsSection): string {
  return id === 'preferences' ? '/settings' : `/settings#${id}`;
}
