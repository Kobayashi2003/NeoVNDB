/** Single-page user settings hub: renders Preferences, Cloud sync, and Account
 *  as one continuous scrollable document inside a centred max-w-5xl frame.
 *  The sticky left sidebar (and frosted pill strip below lg) tracks scroll
 *  position and jumps smoothly to each section without triggering page routes
 *  or re-rendering unrelated sections. */
'use client';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Cloud, Shield, SlidersHorizontal, type LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { parseSettingsSection, settingsSectionHref, type SettingsSection } from '@/lib/settings';
import { usePrefsSync } from '@/hooks/accountPrefs';
import { useSession } from '@/hooks/useSession';
import { menuItem } from '@/components/ui/Menu';
import { pill } from '@/components/ui/Pill';
import { StatusPill } from '@/components/ui/StatusPill';
import { FROSTED } from '@/components/ui/Surface';
import { PreferencesSection } from './PreferencesSection';
import { SyncSection } from './SyncSection';
import { AccountSection } from './AccountSection';

interface SectionSpec {
  id: SettingsSection;
  label: string;
  hint: string;
  icon: LucideIcon;
}

const SETTINGS_SECTIONS: readonly SectionSpec[] = [
  {
    id: 'preferences',
    label: 'Preferences',
    hint: 'Content, spoilers, graph',
    icon: SlidersHorizontal,
  },
  { id: 'sync', label: 'Cloud sync', hint: 'Optional backup', icon: Cloud },
  { id: 'account', label: 'Account', hint: 'Password & danger zone', icon: Shield },
];

/** Extra slack (px) below each section's computed `scroll-margin-top` so the
 *  heading counts as active the moment it settles under the sticky bar. */
const READING_SLACK_PX = 24;
/** Programmatic `scrollIntoView` settling windows: while settling, scroll
 *  events from the jump itself keep the clicked anchor pinned. Once settled,
 *  resizes still preserve the pinned anchor while real user scrolling releases it. */
const SMOOTH_SETTLE_MS = 1000;
const INSTANT_SETTLE_MS = 120;

const SCROLL_KEYS = new Set(['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' ']);

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

function isPlainClick(e: React.MouseEvent): boolean {
  return e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}

/** Updates the browser hash silently without invoking Next's patched
 *  history.replaceState (which would start a router transition). */
function syncHash(id: SettingsSection): void {
  if (typeof window === 'undefined') return;
  const next = settingsSectionHref(id);
  if (window.location.pathname + window.location.search + window.location.hash === next) return;
  History.prototype.replaceState.call(window.history, window.history.state, '', next);
}

/** Reads the section's CSS `scroll-margin-top` so scroll-spy adapts cleanly
 *  to viewport breakpoints, browser zoom, and root font-size changes. */
function readingLineFor(el: HTMLElement): number {
  const margin = Number.parseFloat(window.getComputedStyle(el).scrollMarginTop);
  return (Number.isFinite(margin) && margin > 0 ? margin : 96) + READING_SLACK_PX;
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
      <StatusPill tone="warning" href="#sync" onClick={onJumpSync}>
        Choose sync copy
      </StatusPill>
    );
  }

  if (sync.status === 'error') {
    return (
      <StatusPill tone="danger" href="#sync" onClick={onJumpSync}>
        Sync error
      </StatusPill>
    );
  }

  if (sync.enabled) {
    return (
      <StatusPill tone="active" href="#sync" onClick={onJumpSync}>
        Cloud sync on
      </StatusPill>
    );
  }

  return (
    <StatusPill tone="muted" href="#sync" onClick={onJumpSync}>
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
    <header className="flex flex-wrap items-center justify-between gap-3">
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

const MemoPreferences = memo(PreferencesSection);
const MemoSync = memo(SyncSection);
const MemoAccount = memo(AccountSection);

const SECTION_CLASS =
  'scroll-mt-[calc(var(--header-h)+4rem)] lg:scroll-mt-[calc(var(--header-h)+1.5rem)]';

export function SettingsShell({
  initialSection = null,
}: {
  /** Optional target from legacy `?tab=` links; `#hash` is also read on mount. */
  initialSection?: SettingsSection | null;
} = {}) {
  const sessionStatus = useSession().status;
  const [active, setActive] = useState<SettingsSection>(initialSection ?? 'preferences');
  const pinned = useRef<{ id: SettingsSection; until: number } | null>(null);
  const initialTarget = useRef<SettingsSection | null>(initialSection);
  const prevSession = useRef(sessionStatus);
  const userInteracted = useRef(false);

  const scrollToSection = useCallback((id: SettingsSection, instant = false) => {
    if (typeof window === 'undefined') return;
    const target = document.getElementById(id);
    if (!target) return;
    const reduced = instant || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // Pin the requested anchor across programmatic scroll events and future
    // resizes so short pages (`atBottom`) never steal `#sync` or `#account`;
    // real user scrolling releases the pin immediately.
    pinned.current = { id, until: Date.now() + (reduced ? INSTANT_SETTLE_MS : SMOOTH_SETTLE_MS) };
    target.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }, []);

  const jumpTo = useCallback(
    (id: SettingsSection) => {
      userInteracted.current = true;
      setActive(id);
      syncHash(id);
      scrollToSection(id, false);
    },
    [scrollToSection],
  );

  function onJump(id: SettingsSection, e: React.MouseEvent<HTMLAnchorElement>) {
    if (!isPlainClick(e)) return;
    e.preventDefault();
    jumpTo(id);
  }

  const handleJumpSync = useCallback(
    (e: React.MouseEvent<HTMLAnchorElement>) => {
      if (!isPlainClick(e)) return;
      e.preventDefault();
      jumpTo('sync');
    },
    [jumpTo],
  );

  // Scroll-spy + initial `#hash` / legacy `?tab=` positioning + `hashchange`.
  useEffect(() => {
    const computeActive = (): SettingsSection => {
      let current: SettingsSection = SETTINGS_SECTIONS[0].id;
      for (const spec of SETTINGS_SECTIONS) {
        const el = document.getElementById(spec.id);
        if (el && el.getBoundingClientRect().top <= readingLineFor(el)) {
          current = spec.id;
        }
      }
      const atBottom =
        window.scrollY > 0 &&
        window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      if (atBottom) current = SETTINGS_SECTIONS[SETTINGS_SECTIONS.length - 1].id;
      return current;
    };

    const readFromScroll = () => {
      const lock = pinned.current;
      if (lock) {
        if (Date.now() < lock.until) {
          setActive(lock.id);
          return;
        }
        // A real scroll event after programmatic settling (e.g. scrollbar drag).
        pinned.current = null;
      }
      setActive(computeActive());
    };

    const readFromResize = () => {
      // Window resizes are not user scrolling: preserve an explicitly pinned
      // anchor and shield it from the clamped scroll event a resize may emit.
      if (pinned.current) {
        pinned.current.until = Math.max(pinned.current.until, Date.now() + INSTANT_SETTLE_MS);
        setActive(pinned.current.id);
        return;
      }
      setActive(computeActive());
    };

    const onScrollEnd = () => {
      // Programmatic scroll settled: next real scroll can release the pin immediately,
      // while resizes still preserve the pinned section.
      if (pinned.current) pinned.current.until = 0;
    };

    const releaseLock = () => {
      userInteracted.current = true;
      pinned.current = null;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (!SCROLL_KEYS.has(e.key) || isEditableTarget(e.target)) return;
      releaseLock();
    };

    const onHashChange = () => {
      const raw = window.location.hash.replace(/^#/, '');
      const target = raw === '' ? 'preferences' : parseSettingsSection(raw);
      if (target) {
        userInteracted.current = true;
        setActive(target);
        scrollToSection(target, false);
      }
    };

    const hashTarget = parseSettingsSection(window.location.hash.replace(/^#/, ''));
    const target = hashTarget ?? initialSection;
    initialTarget.current = target;
    if (target && target !== 'preferences') {
      scrollToSection(target, true);
    }
    const raf = window.requestAnimationFrame(readFromResize);

    window.addEventListener('scroll', readFromScroll, { passive: true });
    window.addEventListener('resize', readFromResize, { passive: true });
    window.addEventListener('scrollend', onScrollEnd, { passive: true });
    window.addEventListener('hashchange', onHashChange);
    window.addEventListener('wheel', releaseLock, { passive: true });
    window.addEventListener('touchstart', releaseLock, { passive: true });
    window.addEventListener('keydown', onKeyDown, { passive: true });
    return () => {
      window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', readFromScroll);
      window.removeEventListener('resize', readFromResize);
      window.removeEventListener('scrollend', onScrollEnd);
      window.removeEventListener('hashchange', onHashChange);
      window.removeEventListener('wheel', releaseLock);
      window.removeEventListener('touchstart', releaseLock);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [initialSection, scrollToSection]);

  // Once an initial `'unknown'` session resolves (replacing taller waiting
  // skeletons with real cards or compact guest prompts), re-align an untouched
  // initial deep-link target once.
  useEffect(() => {
    const wasUnknown = prevSession.current === 'unknown';
    prevSession.current = sessionStatus;
    if (!wasUnknown || sessionStatus === 'unknown' || userInteracted.current) return;
    const target = initialTarget.current;
    if (!target || target === 'preferences') return;
    scrollToSection(target, true);
    const raf = window.requestAnimationFrame(() => setActive(target));
    return () => window.cancelAnimationFrame(raf);
  }, [sessionStatus, scrollToSection]);

  return (
    // Keep `<main>` at `max-w-page` so view transitions to/from full-width
    // pages never rescale the page snapshot; the inner `max-w-5xl` box keeps
    // the two-column settings layout balanced and centred on wide screens.
    <main data-scroll-top className="mx-auto w-full max-w-page">
      <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 px-4 py-6 pb-12">
        <SettingsHeader onJumpSync={handleJumpSync} />

        {/* Below lg the left jump column folds into a sticky frosted pill strip. */}
        <nav
          aria-label="Settings sections"
          className={cn(
            'sticky top-[calc(var(--header-h)+0.5rem)] z-[25] flex w-fit max-w-full gap-1 overflow-x-auto rounded-full border p-0.5 [scrollbar-width:none] lg:hidden',
            FROSTED,
          )}
        >
          {SETTINGS_SECTIONS.map(item => (
            <a
              key={item.id}
              href={`#${item.id}`}
              onClick={e => onJump(item.id, e)}
              data-inert=""
              aria-current={item.id === active ? 'location' : undefined}
              className={pill({
                tone: item.id === active ? 'on' : 'quiet',
                className: 'shrink-0 px-3',
              })}
            >
              {item.label}
            </a>
          ))}
        </nav>

        <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:gap-8">
          <nav
            aria-label="Settings"
            className="hidden w-56 shrink-0 flex-col gap-1 lg:sticky lg:top-[calc(var(--header-h)+1.5rem)] lg:flex"
          >
            {SETTINGS_SECTIONS.map(item => {
              const Icon = item.icon;
              const current = item.id === active;
              return (
                <a
                  key={item.id}
                  href={`#${item.id}`}
                  onClick={e => onJump(item.id, e)}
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
              <MemoPreferences />
            </section>
            <section id="sync" className={SECTION_CLASS}>
              <MemoSync />
            </section>
            <section id="account" className={SECTION_CLASS}>
              <MemoAccount />
            </section>
          </div>
        </div>
      </div>
    </main>
  );
}
