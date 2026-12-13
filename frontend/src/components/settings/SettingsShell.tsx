/** User settings shell: shares ColumnShell's persistent two-column frame on
 *  desktop (with horizontal pill tabs below lg). Each section is registered
 *  in SETTINGS_TABS so upcoming rating-mode and condition settings plug in
 *  without reshaping the page. */
'use client';

import Link from 'next/link';
import { Cloud, Shield, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { still } from '@/lib/viewTransitions';
import { settingsTabHref, type SettingsTab } from '@/lib/settings';
import { usePrefsSync } from '@/hooks/accountPrefs';
import { useSession } from '@/hooks/useSession';
import { ColumnShell, SPLIT_SIDEBAR } from '@/components/user/ColumnShell';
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
  const sidebar = (
    <nav
      aria-label="Settings"
      style={still('settings-nav')}
      className={cn(SPLIT_SIDEBAR, 'flex-col gap-1')}
    >
      <p className="px-2.5 pb-1 text-3xs font-semibold uppercase tracking-wider text-subtle">
        Settings
      </p>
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
              className={cn('mt-0.5 size-3.5 shrink-0', active ? 'text-accent' : 'text-muted')}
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
  );

  return (
    <ColumnShell sidebar={sidebar}>
      <div className="flex w-full max-w-2xl flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold sm:text-2xl">Settings</h1>
            <p className="mt-0.5 text-xs text-muted">
              Reading preferences, cloud sync on this device, and account security.
            </p>
          </div>
          <SyncStatusPill />
        </div>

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

        {tab === 'preferences' && <PreferencesSection />}
        {tab === 'sync' && <SyncSection />}
        {tab === 'account' && <AccountSection />}
      </div>
    </ColumnShell>
  );
}
