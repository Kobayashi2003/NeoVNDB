import type { Metadata } from 'next';
import { one, type Params } from '@/lib/href';
import { parseSettingsTab } from '@/lib/settings';
import { SettingsShell } from '@/components/settings/SettingsShell';

export const metadata: Metadata = { title: 'Settings - NeoVNDB' };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const query = await searchParams;
  const tab = parseSettingsTab(one(query, 'tab'));
  return <SettingsShell tab={tab} />;
}
