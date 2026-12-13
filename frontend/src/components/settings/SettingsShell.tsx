/** User settings shell: centred inside max-w-page (matching /u/collections and
 *  /u/updates) so wide monitors stay balanced while preserving view-transition
 *  width. Top header spans both columns; left nav pins gently on desktop and
 *  folds into pill tabs below lg. */
'use client';

import Link from 'next/link';
import { Cloud, Shield, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { still } from '@/lib/viewTransitions';
import { settingsTabHref, type SettingsTab } from '@/lib/settings';
import { usePrefsSync } from '@/hooks/accountPrefs';
import { useSession } from '@/hooks/useSession';
import { menuItem } from '@/components/ui/Menu';
import { pill } from '@/components/ui/Pill';
import { PreferencesSection } from './PreferencesSection';
import { SyncSection } from './SyncSection';
import { AccountSection } from './AccountSection';

interface TabSpec {
  id: SettingsTab;
  label: string;
  hint: string;
  icon: LucideIcon;
}

export const SETTINGS_TABS: readonly TabSpec[] = [
  {
    id: 'preferences',
    label: 'Preferences',
    hint: 'Content, spoilers, graph',
    icon: SlidersHorizontal,
  },
  { id: 'sync', label: 'Cloud sync', hint: 'Optional backup', icon: Cloud },
  { id: 'account', label: 'Account', hint: 'Password & danger zone', icon: Shield },
];

function SyncStatusPill() {
  const session = useSession();
  const sync = usePrefsSync();

  if (session.status === 'unknown') {
    return <span className="skeleton inline-flex h-7 w-28 shrink-0 rounded-full" aria-hidden />;
  }

  if (session.status !== 'in') {
    return (
      <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-muted">
        <span className="size-1.5 rounded-full bg-subtle" aria-hidden />
        Local only
      </span>
    );
  }

  if (sync.status === 'conflict') {
    return (
      <Link
        href={settingsTabHref('sync')}
        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-yellow-500/40 bg-yellow-500/10 px-3 text-xs font-medium text-yellow-300 transition-colors hover:bg-yellow-500/20"
      >
        <span className="size-1.5 rounded-full bg-yellow-400" aria-hidden />
        Choose sync copy
      </Link>
    );
  }

  if (sync.status === 'error') {
    return (
      <Link
        href={settingsTabHref('sync')}
        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-red-500/35 bg-red-500/10 px-3 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20"
      >
        <span className="size-1.5 rounded-full bg-red-400" aria-hidden />
        Sync error
      </Link>
    );
  }

  if (sync.enabled) {
    return (
      <Link
        href={settingsTabHref('sync')}
        className="inline-flex h-7 items-center gap-1.5 rounded-full border border-accent/30 bg-accent/10 px-3 text-xs font-medium text-accent transition-colors hover:bg-accent/20"
      >
        <span className="size-1.5 rounded-full bg-accent" aria-hidden />
        Cloud sync on
      </Link>
    );
  }

  return (
    <Link
      href={settingsTabHref('sync')}
      className="inline-flex h-7 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-muted transition-colors hover:bg-white/10 hover:text-white"
    >
      <span className="size-1.5 rounded-full bg-subtle" aria-hidden />
      Cloud sync off
    </Link>
  );
}

export function SettingsShell({ tab }: { tab: SettingsTab }) {
  return (
    // Keep `<main>` at `max-w-page` so view transitions to/from full-width
    // pages never rescale the page snapshot; the inner `max-w-5xl` box keeps
    // the two-column settings layout balanced and centred on wide screens.
    <main data-scroll-top className="mx-auto w-full max-w-page">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 pb-12">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold sm:text-2xl">Settings</h1>
            <p className="mt-0.5 text-xs text-muted">
              Reading preferences, cloud sync on this device, and account security.
            </p>
          </div>
          <SyncStatusPill />
        </header>

        {/* Below lg the left column folds into a single row of pills. */}
        <nav aria-label="Settings sections" className="flex flex-wrap gap-1 lg:hidden">
          {SETTINGS_TABS.map(item => (
            <Link
              key={item.id}
              href={settingsTabHref(item.id)}
              aria-current={item.id === tab ? 'page' : undefined}
              className={pill({ tone: item.id === tab ? 'on' : 'quiet', className: 'px-3' })}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
          <nav
            aria-label="Settings"
            style={still('settings-nav')}
            className="hidden w-56 shrink-0 flex-col gap-1 lg:sticky lg:top-[calc(var(--header-h)+1.5rem)] lg:flex"
          >
            {SETTINGS_TABS.map(item => {
              const Icon = item.icon;
              const active = item.id === tab;
              return (
                <Link
                  key={item.id}
                  href={settingsTabHref(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={menuItem({ current: active, className: 'items-start py-2' })}
                >
                  <Icon
                    className={cn(
                      'mt-0.5 size-3.5 shrink-0',
                      active ? 'text-accent' : 'text-muted',
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{item.label}</span>
                    <span className="block text-2xs text-subtle">{item.hint}</span>
                  </span>
                </Link>
              );
            })}
          </nav>

          <div className="min-w-0 flex-1">
            {tab === 'preferences' && <PreferencesSection />}
            {tab === 'sync' && <SyncSection />}
            {tab === 'account' && <AccountSection />}
          </div>
        </div>
      </div>
    </main>
  );
}
