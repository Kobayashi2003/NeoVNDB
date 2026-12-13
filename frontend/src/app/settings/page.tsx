import type { Metadata } from 'next';
import { one, type Params } from '@/lib/href';
import { parseSettingsSection } from '@/lib/settings';
import { SettingsShell } from '@/components/settings/SettingsShell';

export const metadata: Metadata = { title: 'Settings - NeoVNDB' };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const query = await searchParams;
  // Still honour legacy `?tab=sync` / `?tab=account` bookmarks by scrolling
  // straight to that section on mount.
  const initialSection = parseSettingsSection(one(query, 'tab'));
  return <SettingsShell initialSection={initialSection} />;
}
