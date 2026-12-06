import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { pill } from '@/components/ui/Pill';
import { CollectionsPanel } from '@/components/user/CollectionsPanel';

export const metadata: Metadata = { title: 'Collections - NeoVNDB' };

export default function CollectionsPage() {
  return (
    // Keep `<main>` at `max-w-page` so view transitions to/from full-width
    // pages never rescale the page snapshot; the inner box holds the 3xl cap.
    <main className="mx-auto w-full max-w-page">
      <div className="mx-auto flex w-full max-w-3xl flex-col px-4 py-6 pb-12">
        <div className="mb-4 flex items-center justify-between gap-3">
          <h1 className="text-xl font-bold sm:text-2xl">Collections</h1>
          <Link
            href="/u/updates"
            className={pill({ tone: 'quiet', className: 'shrink-0 px-2.5 font-normal' })}
          >
            Updates
            <ArrowUpRight className="icon-text h-3.5 w-3.5" aria-hidden />
          </Link>
        </div>
        <CollectionsPanel />
      </div>
    </main>
  );
}
