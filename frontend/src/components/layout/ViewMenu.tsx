/** Content levels, starting spoiler level and names, adjustable from any
 *  page. The dot on the button shows when a content level is above its
 *  gentlest setting. */
'use client';

import { useState, type RefObject } from 'react';
import Link from 'next/link';
import {
  Eye,
  EyeOff,
  Flame,
  Keyboard,
  Languages,
  Settings,
  ShieldCheck,
  Swords,
} from 'lucide-react';
import { ALERT_STYLES } from '@/lib/feedback';
import { cn } from '@/lib/utils';
import { usePrefsSync } from '@/hooks/accountPrefs';
import { usePref, usePrefs } from '@/hooks/usePrefs';
import { useSession } from '@/hooks/useSession';
import { useViewer } from '@/hooks/useViewer';
import { useMenu } from '@/hooks/useMenu';
import { Segmented } from '@/components/ui/Segmented';
import type { SpoilerLevel } from '@/lib/content';
import { SEXUAL_OPTIONS, SPOILER_OPTIONS, VIOLENCE_OPTIONS } from '@/lib/prefOptions';
import { MenuDivider, MenuLabel, MenuMark, MenuPanel, menuItem } from '@/components/ui/Menu';
import { SHOW_SHORTCUTS } from './Shortcuts';

export function ViewMenu() {
  const sexual = usePref('sexual');
  const violence = usePref('violence');
  const [open, setOpen] = useState(false);
  // Hung from the right of a button that, on a phone, is not far from the left.
  const { box, panel: menu } = useMenu(open, setOpen);
  const raised = sexual !== 'safe' || violence !== 'tame';

  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        aria-expanded={open}
        aria-label={raised ? 'What to show (more than the safest is on)' : 'What to show'}
        title="What to show"
        className={cn(
          'relative flex size-7 items-center justify-center rounded-full transition-colors',
          open ? 'bg-white/15 text-white' : 'text-muted hover:bg-white/10 hover:text-white',
        )}
      >
        <Eye className="size-4" aria-hidden />
        {raised && (
          <span
            className={cn(
              'absolute right-0.5 top-0.5 size-2 rounded-full ring-2 ring-background',
              sexual === 'explicit' || violence === 'brutal' ? 'bg-red-500' : 'bg-yellow-500',
            )}
            aria-hidden
          />
        )}
      </button>

      {open && <ViewMenuPanel panelRef={menu} onClose={() => setOpen(false)} />}
    </div>
  );
}

/** Mounted only while open so toggling unrelated preferences (`original`,
 *  `spoiler`, graph toggles) never re-renders the closed header button. */
function ViewMenuPanel({
  panelRef,
  onClose,
}: {
  panelRef: RefObject<HTMLDivElement | null>;
  onClose: () => void;
}) {
  const p = usePrefs();
  const viewing = useViewer();

  return (
    // Fixed width: the scales are controls, not rows, and read best at the
    // same size every time.
    <MenuPanel ref={panelRef} align="end" className="w-72 p-1.5">
      {viewing.masked ? (
        // Nothing past these levels reaches the page, so there is nothing
        // to choose; the reader is told why instead.
        <>
          <MenuLabel icon={<ShieldCheck className="size-3.5" aria-hidden />}>All ages</MenuLabel>
          <p className="px-2.5 pb-2 text-xs text-muted">
            {viewing.reason === 'site'
              ? 'An administrator has set this site to show only what is for all ages.'
              : 'Only what is for all ages is shown. Sign in to choose what else to see.'}
          </p>
        </>
      ) : (
        <>
          <MenuLabel icon={<Flame className="size-3.5" aria-hidden />}>Sexual content</MenuLabel>
          <div className="px-1 pb-2">
            <Segmented
              label="Sexual content"
              value={p.sexual}
              options={SEXUAL_OPTIONS}
              onChange={sexual => p.set({ sexual })}
              className="w-full"
            />
          </div>
          <MenuLabel icon={<Swords className="size-3.5" aria-hidden />}>Violent content</MenuLabel>
          <div className="px-1 pb-1">
            <Segmented
              label="Violent content"
              value={p.violence}
              options={VIOLENCE_OPTIONS}
              onChange={violence => p.set({ violence })}
              className="w-full"
            />
          </div>
        </>
      )}
      <MenuLabel icon={<EyeOff className="size-3.5" aria-hidden />}>Spoilers</MenuLabel>
      <div className="px-1 pb-1">
        <Segmented
          label="Spoilers"
          value={String(p.spoiler)}
          options={SPOILER_OPTIONS}
          onChange={level => p.set({ spoiler: Number(level) as SpoilerLevel })}
          className="w-full"
        />
      </div>
      <MenuDivider />
      <MenuLabel icon={<Languages className="size-3.5" aria-hidden />}>Names</MenuLabel>
      <button
        type="button"
        onClick={() => p.set({ original: !p.original })}
        aria-pressed={p.original}
        className={menuItem({ className: p.original ? 'text-white' : undefined })}
      >
        <MenuMark kind="check" on={p.original} />
        <span className="min-w-0 flex-1">
          Original script
          <span className="block text-2xs text-muted">
            Names as first written; Japanese for tags and traits
          </span>
        </span>
      </button>
      <MenuDivider />
      <AllSettingsRow onClose={onClose} />
      {/* Where the keys can be found without knowing to press ?. */}
      <button
        type="button"
        onClick={() => {
          onClose();
          window.dispatchEvent(new Event(SHOW_SHORTCUTS));
        }}
        className={menuItem()}
      >
        <Keyboard className="size-3.5 shrink-0 text-muted" aria-hidden />
        <span className="flex-1">Keyboard shortcuts</span>
        <kbd className="font-mono text-2xs text-muted">?</kbd>
      </button>
    </MenuPanel>
  );
}

/** Mounted only while the menu is open so background sync updates never re-render the header. */
function AllSettingsRow({ onClose }: { onClose: () => void }) {
  const session = useSession();
  const sync = usePrefsSync();
  const status =
    sync.status === 'error'
      ? { label: 'Sync error', tone: ALERT_STYLES.danger.text }
      : sync.status === 'conflict'
        ? { label: 'Conflict', tone: ALERT_STYLES.warning.text }
        : sync.enabled
          ? { label: 'Synced', tone: 'text-subtle' }
          : { label: 'Local', tone: 'text-subtle' };
  return (
    <Link href="/settings" onClick={onClose} className={menuItem()}>
      <Settings className="size-3.5 shrink-0 text-muted" aria-hidden />
      <span className="flex-1">All settings</span>
      {session.status === 'in' && (
        <span className={cn('text-2xs', status.tone)}>{status.label}</span>
      )}
    </Link>
  );
}
