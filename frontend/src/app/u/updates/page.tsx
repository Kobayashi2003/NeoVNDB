import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import { one, withParams } from '@/lib/href';
import { isTrackableType, parseUpdateScope, scopePath } from '@/lib/updates';
import { UpdatesIndexPanel } from '@/components/updates/UpdatesIndexPanel';

export const metadata: Metadata = { title: 'Updates - NeoVNDB' };

export default async function UpdatesIndexPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;

  // Redirect legacy query-based feed links (?list=123 / ?source=p) to their
  // dedicated feed route while keeping any filter parameters.
  const rawList = one(query, 'list');
  const rawSource = one(query, 'source');
  const listScope = rawList && /^\d+$/.test(rawList) ? parseUpdateScope(rawList) : null;
  const sourceScope = rawSource && isTrackableType(rawSource) ? parseUpdateScope(rawSource) : null;
  const legacyScope = listScope ?? sourceScope;
  if (legacyScope) {
    redirect(withParams(scopePath(legacyScope), query, { list: null, source: null }));
  }

  return (
    // Keep `<main>` at `max-w-page` so view transitions to/from /u/updates/[scope]
    // never rescale the page snapshot; the inner box holds the 3xl cap.
    <main className="mx-auto w-full max-w-page">
      <div className="mx-auto flex w-full max-w-3xl flex-col px-4 py-6 pb-12">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold sm:text-2xl">Updates</h1>
          <Link
            href="/u/collections"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs text-muted transition-colors hover:bg-white/10 hover:text-white"
          >
            Collections
            <ArrowUpRight className="icon-text h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
        <UpdatesIndexPanel />
      </div>
    </main>
  );
}
