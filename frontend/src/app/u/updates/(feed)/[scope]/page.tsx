import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { parseUpdateScope } from '@/lib/updates';
import { UpdatesPanel } from '@/components/updates/UpdatesPanel';

export const metadata: Metadata = { title: 'Updates - NeoVNDB' };

export default async function UpdatesFeedPage({
  params,
  searchParams,
}: {
  params: Promise<{ scope: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { scope } = await params;
  const parsed = parseUpdateScope(scope);
  if (!parsed) notFound();

  const query = await searchParams;
  return <UpdatesPanel scope={parsed} params={query} />;
}
