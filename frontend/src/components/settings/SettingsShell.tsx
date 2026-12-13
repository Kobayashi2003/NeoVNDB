/** User settings shell: centred inside max-w-page (matching /u/collections and
 *  /u/updates) so wide monitors stay balanced while preserving view-transition
 *  width. Tab switches happen purely in client state + shallow `history.pushState`
 *  so the page header, sync status pill, and sidebar never trigger a full-route
 *  ViewTransition or re-render when moving between tabs. */
'use client';

import { memo, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Cloud, Shield, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { still } from '@/lib/viewTransitions';
import { parseSettingsTab, settingsTabHref, type SettingsTab } from '@/lib/settings';
import { usePrefsSync } from '@/hooks/accountPrefs';
import { useSession } from '@/hooks/useSession';
import { menuItem } from '@/components/ui/Menu';
import { pill } from '@/components/ui/Pill';
import { StatusPill } from '@/components/ui/StatusPill';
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

function isPlainClick(e: React.MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

const SyncStatusPill = memo(function SyncStatusPill({
  onOpenSync,
}: {
  onOpenSync: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const session = useSession();
  const sync = usePrefsSync();

  if (session.status === 'unknown') {
    return <span className="skeleton inline-flex h-7 w-28 shrink-0 rounded-full" aria-hidden />;
  }

  if (session.status !== 'in') {
    return <StatusPill tone="muted">Local only</StatusPill>;
  }

  const href = settingsTabHref('sync');

  if (sync.status === 'conflict') {
    return (
      <StatusPill tone="warning" href={href} onClick={onOpenSync} inertNav>
        Choose sync copy
      </StatusPill>
    );
  }

  if (sync.status === 'error') {
    return (
      <StatusPill tone="danger" href={href} onClick={onOpenSync} inertNav>
        Sync error
      </StatusPill>
    );
  }

  if (sync.enabled) {
    return (
      <StatusPill tone="active" href={href} onClick={onOpenSync} inertNav>
        Cloud sync on
      </StatusPill>
    );
  }

  return (
    <StatusPill tone="muted" href={href} onClick={onOpenSync} inertNav>
      Cloud sync off
    </StatusPill>
  );
});

/** Static page title + sync badge kept memoized and marked `still` so switching
 *  tabs never re-renders or fades the header chrome. */
const SettingsHeader = memo(function SettingsHeader({
  onOpenSync,
}: {
  onOpenSync: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <header
      style={still('head/settings')}
      className="flex flex-wrap items-center justify-between gap-3"
    >
      <div>
        <h1 className="text-xl font-bold sm:text-2xl">Settings</h1>
        <p className="mt-0.5 text-xs text-muted">
          Reading preferences, cloud sync on this device, and account security.
        </p>
      </div>
      <SyncStatusPill onOpenSync={onOpenSync} />
    </header>
  );
});

/** Observes external URL `?tab=` changes (e.g. clicking Settings in UserMenu
 *  while already on another tab, or router/history traversal) without opting
 *  SettingsShell itself out of non-Suspense rendering. */
function TabUrlSync({ onTab }: { onTab: (tab: SettingsTab) => void }) {
  const searchTab = useSearchParams().get('tab');
  const prev = useRef(searchTab);
  useEffect(() => {
    if (prev.current === searchTab) return;
    prev.current = searchTab;
    onTab(parseSettingsTab(searchTab ?? undefined));
  }, [searchTab, onTab]);
  return null;
}

export function SettingsShell({ tab }: { tab: SettingsTab }) {
  // Derived sync with incoming `tab` prop (SSR / external router navigation)
  // while keeping in-page tab switches instantaneous in local state.
  const [local, setLocal] = useState<{ base: SettingsTab; active: SettingsTab; switched: boolean }>(
    { base: tab, active: tab, switched: false },
  );
  const activeTab = local.base === tab ? local.active : tab;
  const switched = local.base === tab && local.switched;

  const selectTab = useCallback(
    (next: SettingsTab) => {
      setLocal(prev => {
        const current = prev.base === tab ? prev.active : tab;
        if (current === next) return prev;
        return { base: tab, active: next, switched: true };
      });
      if (typeof window !== 'undefined') {
        const target = settingsTabHref(next);
        if (window.location.pathname + window.location.search !== target) {
          window.history.pushState(null, '', target);
        }
      }
    },
    [tab],
  );

  const handleTabClick = useCallback(
    (next: SettingsTab) => (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainClick(e)) return;
      e.preventDefault();
      selectTab(next);
    },
    [selectTab],
  );

  const handleOpenSync = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainClick(e)) return;
      e.preventDefault();
      selectTab('sync');
    },
    [selectTab],
  );

  const syncTabFromUrl = useCallback(
    (next: SettingsTab) => {
      setLocal(prev => {
        const current = prev.base === tab ? prev.active : tab;
        if (current === next) return prev;
        return { base: tab, active: next, switched: true };
      });
    },
    [tab],
  );

  // Sync browser Back/Forward navigation within `/settings?tab=...`.
  useEffect(() => {
    const onPopState = () => {
      if (window.location.pathname !== '/settings') return;
      syncTabFromUrl(
        parseSettingsTab(new URLSearchParams(window.location.search).get('tab') ?? undefined),
      );
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [syncTabFromUrl]);

  return (
    // Keep `<main>` at `max-w-page` so view transitions to/from full-width
    // pages never rescale the page snapshot; the inner `max-w-5xl` box keeps
    // the two-column settings layout balanced and centred on wide screens.
    <main data-scroll-top className="mx-auto w-full max-w-page">
      <Suspense fallback={null}>
        <TabUrlSync onTab={syncTabFromUrl} />
      </Suspense>
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 pb-12">
        <SettingsHeader onOpenSync={handleOpenSync} />

        {/* Below lg the left column folds into a single row of pills. */}
        <nav
          aria-label="Settings sections"
          style={still('tabs/settings')}
          className="flex flex-wrap gap-1 lg:hidden"
        >
          {SETTINGS_TABS.map(item => (
            <Link
              key={item.id}
              href={settingsTabHref(item.id)}
              onClick={handleTabClick(item.id)}
              data-inert=""
              aria-current={item.id === activeTab ? 'page' : undefined}
              className={pill({
                tone: item.id === activeTab ? 'on' : 'quiet',
                className: 'px-3',
              })}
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
              const active = item.id === activeTab;
              return (
                <Link
                  key={item.id}
                  href={settingsTabHref(item.id)}
                  onClick={handleTabClick(item.id)}
                  data-inert=""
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
            {activeTab === 'preferences' && <PreferencesSection animate={switched} />}
            {activeTab === 'sync' && <SyncSection />}
            {activeTab === 'account' && <AccountSection />}
          </div>
        </div>
      </div>
    </main>
  );
}
