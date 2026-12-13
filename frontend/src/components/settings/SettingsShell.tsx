/** Single-page user settings hub: renders Preferences, Cloud sync, and Account
 *  as one continuous scrollable document inside a centred max-w-5xl frame.
 *  The sticky left sidebar (and compact pill strip below lg) tracks scroll
 *  position and jumps smoothly to each section without triggering page routes
 *  or re-rendering unrelated sections. */
'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Cloud, Shield, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { still } from '@/lib/viewTransitions';
import { parseSettingsSection, type SettingsSection } from '@/lib/settings';
import { usePrefsSync } from '@/hooks/accountPrefs';
import { useSession } from '@/hooks/useSession';
import { menuItem } from '@/components/ui/Menu';
import { pill } from '@/components/ui/Pill';
import { StatusPill } from '@/components/ui/StatusPill';
import { PreferencesSection } from './PreferencesSection';
import { SyncSection } from './SyncSection';
import { AccountSection } from './AccountSection';

interface SectionSpec {
  id: SettingsSection;
  label: string;
  hint: string;
  icon: LucideIcon;
}

export const SETTINGS_SECTIONS: readonly SectionSpec[] = [
  {
    id: 'preferences',
    label: 'Preferences',
    hint: 'Content, spoilers, graph',
    icon: SlidersHorizontal,
  },
  { id: 'sync', label: 'Cloud sync', hint: 'Optional backup', icon: Cloud },
  { id: 'account', label: 'Account', hint: 'Password & danger zone', icon: Shield },
];

/** Reading line offset below the sticky site header (px) for scroll-spy. */
const SPY_OFFSET_PX = 128;
/** Holds the clicked anchor active while smooth-scrolling so intermediate
 *  sections do not flash on the way past. */
const JUMP_LOCK_MS = 650;

function isPlainClick(e: React.MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

const SyncStatusPill = memo(function SyncStatusPill({
  onJumpSync,
}: {
  onJumpSync: (e: React.MouseEvent<HTMLAnchorElement>) => void;
}) {
  const session = useSession();
  const sync = usePrefsSync();

  if (session.status === 'unknown') {
    return <span className="skeleton inline-flex h-7 w-28 shrink-0 rounded-full" aria-hidden />;
  }

  if (session.status !== 'in') {
    return <StatusPill tone="muted">Local only</StatusPill>;
  }

  if (sync.status === 'conflict') {
    return (
      <StatusPill tone="warning" href="#sync" onClick={onJumpSync} inertNav>
        Choose sync copy
      </StatusPill>
    );
  }

  if (sync.status === 'error') {
    return (
      <StatusPill tone="danger" href="#sync" onClick={onJumpSync} inertNav>
        Sync error
      </StatusPill>
    );
  }

  if (sync.enabled) {
    return (
      <StatusPill tone="active" href="#sync" onClick={onJumpSync} inertNav>
        Cloud sync on
      </StatusPill>
    );
  }

  return (
    <StatusPill tone="muted" href="#sync" onClick={onJumpSync} inertNav>
      Cloud sync off
    </StatusPill>
  );
});

const SettingsHeader = memo(function SettingsHeader({
  onJumpSync,
}: {
  onJumpSync: (e: React.MouseEvent<HTMLAnchorElement>) => void;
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
      <SyncStatusPill onJumpSync={onJumpSync} />
    </header>
  );
});

const SECTION_CLASS =
  'scroll-mt-[calc(var(--header-h)+4rem)] lg:scroll-mt-[calc(var(--header-h)+1.5rem)]';

export function SettingsShell({
  initialSection = null,
}: {
  /** Optional target from legacy `?tab=` links; `#hash` is also read on mount. */
  initialSection?: SettingsSection | null;
} = {}) {
  const [active, setActive] = useState<SettingsSection>(initialSection ?? 'preferences');
  const jumpLock = useRef<{ id: SettingsSection; until: number } | null>(null);

  const scrollToSection = useCallback((id: SettingsSection, instant = false) => {
    if (typeof window === 'undefined') return;
    const target = document.getElementById(id);
    if (!target) return;
    const reduced = instant || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    jumpLock.current = reduced ? null : { id, until: Date.now() + JUMP_LOCK_MS };
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }, []);

  const jumpTo = useCallback(
    (id: SettingsSection) => {
      setActive(id);
      scrollToSection(id, false);
    },
    [scrollToSection],
  );

  const handleJumpClick = useCallback(
    (id: SettingsSection) => (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainClick(e)) return;
      e.preventDefault();
      jumpTo(id);
    },
    [jumpTo],
  );

  const handleJumpSync = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainClick(e)) return;
      e.preventDefault();
      jumpTo('sync');
    },
    [jumpTo],
  );

  // Scroll-spy: highlights whichever section sits under the reading line, and
  // locks onto the bottom section when scrolled to the very end of the page.
  useEffect(() => {
    const read = () => {
      const lock = jumpLock.current;
      if (lock && Date.now() < lock.until) {
        setActive(lock.id);
        return;
      }
      jumpLock.current = null;

      let current: SettingsSection = SETTINGS_SECTIONS[0].id;
      for (const spec of SETTINGS_SECTIONS) {
        const el = document.getElementById(spec.id);
        if (el && el.getBoundingClientRect().top <= SPY_OFFSET_PX) {
          current = spec.id;
        }
      }
      const atBottom =
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      if (atBottom) current = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id;
      setActive(current);
    };

    const releaseLock = () => {
      jumpLock.current = null;
    };

    // Honour `#sync` / `#account` (including `/account` redirect) or legacy `?tab=` on arrival.
    const hashTarget = parseSettingsSection(window.location.hash.replace(/^#/, ''));
    const target = hashTarget ?? initialSection;
    if (target && target !== 'preferences') {
      scrollToSection(target, true);
    }
    const raf = window.requestAnimationFrame(read);

    window.addEventListener('scroll', read, { passive: true });
    window.addEventListener('resize', read, { passive: true });
    window.addEventListener('wheel', releaseLock, { passive: true });
    window.addEventListener('touchstart', releaseLock, { passive: true });
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', read);
      window.removeEventListener('resize', read);
      window.removeEventListener('wheel', releaseLock);
      window.removeEventListener('touchstart', releaseLock);
    };
  }, [initialSection, scrollToSection]);

  return (
    // Keep `<main>` at `max-w-page` so view transitions to/from full-width
    // pages never rescale the page snapshot; the inner `max-w-5xl` box keeps
    // the two-column settings layout balanced and centred on wide screens.
    <main data-scroll-top className="mx-auto w-full max-w-page">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 pb-12">
        <SettingsHeader onJumpSync={handleJumpSync} />

        {/* Below lg the left jump column folds into a sticky horizontal pill strip. */}
        <nav
          aria-label="Settings sections"
          style={still('tabs/settings')}
          className="sticky top-[calc(var(--header-h)+0.5rem)] z-[25] -mx-1 flex flex-wrap gap-1 rounded-full bg-surface-solid/90 p-1 backdrop-blur-md lg:hidden"
        >
          {SETTINGS_SECTIONS.map(item => (
            <a
              key={item.id}
              href={`#${item.id}`}
              onClick={handleJumpClick(item.id)}
              data-inert=""
              aria-current={item.id === active ? 'location' : undefined}
              className={pill({
                tone: item.id === active ? 'on' : 'quiet',
                className: 'px-3',
              })}
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
          <nav
            aria-label="Settings"
            style={still('settings-nav')}
            className="hidden w-56 shrink-0 flex-col gap-1 lg:sticky lg:top-[calc(var(--header-h)+1.5rem)] lg:flex"
          >
            {SETTINGS_SECTIONS.map(item => {
              const Icon = item.icon;
              const current = item.id === active;
              return (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={handleJumpClick(item.id)}
                  data-inert=""
                  aria-current={current ? 'location' : undefined}
                  className={menuItem({ current, className: 'items-start py-2' })}
                >
                  <Icon
                    className={cn(
                      'mt-0.5 size-3.5 shrink-0',
                      current ? 'text-accent' : 'text-muted',
                    )}
                    aria-hidden
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium">{item.label}</span>
                    <span className="block text-2xs text-subtle">{item.hint}</span>
                  </span>
                </a>
              );
            })}
          </nav>

          <div className="flex min-w-0 flex-1 flex-col gap-10">
            <section id="preferences" className={SECTION_CLASS}>
              <PreferencesSection />
            </section>
            <section id="sync" className={SECTION_CLASS}>
              <SyncSection />
            </section>
            <section id="account" className={SECTION_CLASS}>
              <AccountSection />
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
