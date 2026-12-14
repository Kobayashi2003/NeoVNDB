/** Device-local cloud sync controls for reading preferences. Turning sync off
 *  leaves the cloud copy intact and keeps this browser independent; turning it
 *  back on compares both copies and asks before overwriting either side. */
'use client';

import { Cloud, Loader2, RefreshCw } from 'lucide-react';
import { prefsDiffKeys } from '@/lib/prefs';
import { formatPrefValue, PREF_LABELS } from '@/lib/prefOptions';
import {
  disablePrefsSync,
  enablePrefsSync,
  resolvePrefsConflict,
  syncPrefsNow,
  usePrefsSync,
} from '@/hooks/accountPrefs';
import { useStoredPrefs } from '@/hooks/usePrefs';
import { useSession } from '@/hooks/useSession';
import { Callout } from '@/components/ui/Callout';
import { actionButton } from '@/components/ui/Field';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Placeholder, PlaceholderLines, surface } from '@/components/ui/Surface';
import { Switch } from '@/components/ui/Switch';
import { SectionSignIn } from './SectionSignIn';

function SyncWaiting() {
  return (
    <div key="waiting" className="skeleton-stage flex flex-col gap-4" aria-hidden>
      <Placeholder className="h-5 w-24 rounded" />
      <div className={surface('flex flex-col gap-4 p-5')}>
        <div className="flex items-start justify-between gap-4">
          <PlaceholderLines lines={2} className="flex-1" />
          <Placeholder className="h-5 w-9 shrink-0 rounded-full" />
        </div>
        <div className="h-px bg-white/5" />
        <div className="flex items-center justify-between gap-2">
          <Placeholder className="h-3.5 w-36 rounded" />
          <Placeholder className="h-7 w-24 rounded-full" />
        </div>
      </div>
      <div className={surface('grid grid-cols-1 gap-4 p-5 sm:grid-cols-2')}>
        <PlaceholderLines lines={4} />
        <PlaceholderLines lines={4} />
      </div>
    </div>
  );
}

function formatSyncedAt(ts: number | null): string {
  if (ts === null) return 'Synced with your account';
  return `Last synced at ${new Date(ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  })}`;
}

export function SyncSection() {
  const session = useSession();
  const prefs = useStoredPrefs();
  const sync = usePrefsSync();

  if (session.status === 'unknown') return <SyncWaiting />;
  if (session.status === 'out' || !session.user) {
    return (
      <div key="sync-out" className="flex flex-col gap-4">
        <div className="flex min-h-7 items-center">
          <h2 className="text-sm font-semibold text-white">Cloud sync</h2>
        </div>
        <SectionSignIn next="/settings#sync" icon={Cloud} title="Sync preferences across devices">
          Your reading preferences are already saved in this browser. Sign in to back them up to
          your account and keep other devices in step.
        </SectionSignIn>
      </div>
    );
  }

  const busy = sync.status === 'checking' || sync.status === 'saving';
  const conflictKeys =
    sync.status === 'conflict' && sync.cloud ? prefsDiffKeys(prefs, sync.cloud) : [];

  function toggleSync(next: boolean) {
    if (sync.status === 'conflict') {
      void resolvePrefsConflict('cancel');
      return;
    }
    if (next) void enablePrefsSync();
    else disablePrefsSync();
  }

  return (
    <div key="sync" className="animate-swap-in flex flex-col gap-4">
      <div className="flex min-h-7 items-center">
        <h2 className="text-sm font-semibold text-white">Cloud sync</h2>
      </div>

      <section className={surface('flex flex-col gap-4 p-5')}>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white">Sync preferences to my account</p>
            <p className="mt-1 text-xs text-muted">
              This setting applies only to <span className="text-body">this browser</span>. Turning
              it off keeps local changes on this device without changing your account or other
              browsers.
            </p>
          </div>
          <Switch
            checked={
              sync.enabled ||
              sync.status === 'conflict' ||
              (sync.status === 'saving' && sync.cloud !== null)
            }
            onChange={toggleSync}
            disabled={busy}
            label="Sync preferences to my account"
            className="mt-0.5"
          />
        </div>

        {sync.status === 'conflict' && sync.cloud && (
          <Callout
            layout="panel"
            tone="warning"
            role="region"
            ariaLabel="Choose preference copy"
            title="This device differs from your cloud copy"
            action={
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void resolvePrefsConflict('cloud')}
                  className={actionButton({ tone: 'primary' })}
                >
                  Use cloud copy
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void resolvePrefsConflict('local')}
                  className={actionButton({ tone: 'secondary' })}
                >
                  Upload this device
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void resolvePrefsConflict('cancel')}
                  className="rounded-full px-3 py-1.5 text-xs font-medium text-muted transition-colors hover:text-white"
                >
                  Keep off
                </button>
              </>
            }
          >
            {conflictKeys.length > 0 ? (
              <ul className="flex flex-col gap-1">
                {conflictKeys.map(key => (
                  <li key={key} className="flex flex-wrap gap-x-1.5">
                    <span className="font-medium text-white">{PREF_LABELS[key]}:</span>
                    <span className="text-muted">
                      this device {formatPrefValue(key, prefs[key])} vs cloud{' '}
                      {formatPrefValue(key, sync.cloud![key])}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted">This device now matches your cloud copy.</p>
            )}
          </Callout>
        )}

        {sync.error && <InlineAlert>{sync.error}</InlineAlert>}

        <div className="h-px bg-white/5" role="separator" />

        <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
          <span className="inline-flex items-center gap-1.5 text-muted">
            {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            {sync.status === 'checking'
              ? 'Checking cloud copy…'
              : sync.status === 'saving'
                ? 'Saving to account…'
                : sync.enabled && sync.status === 'error'
                  ? sync.lastSyncedAt === null
                    ? 'Not synced yet'
                    : `Sync failed · ${formatSyncedAt(sync.lastSyncedAt)}`
                  : sync.enabled
                    ? formatSyncedAt(sync.lastSyncedAt)
                    : 'Sync paused on this browser (cloud copy stays untouched)'}
          </span>

          <button
            type="button"
            disabled={!sync.enabled || busy}
            onClick={() => void syncPrefsNow()}
            className={actionButton({ tone: 'secondary', className: 'gap-1.5' })}
          >
            <RefreshCw className="icon-text size-3" aria-hidden />
            Sync now
          </button>
        </div>
      </section>

      <section className={surface('grid grid-cols-1 gap-4 p-5 text-xs sm:grid-cols-2')}>
        <div>
          <h3 className="font-semibold text-white">Always saved on your account</h3>
          <ul className="mt-1.5 flex flex-col gap-1 text-muted">
            <li>Collections and saved items</li>
            <li>Ratings and saved searches</li>
            <li>Password and active sessions</li>
          </ul>
        </div>
        <div className="border-t border-white/5 pt-4 sm:border-l sm:border-t-0 sm:pl-4 sm:pt-0">
          <h3 className="font-semibold text-white">Controlled by this switch</h3>
          <ul className="mt-1.5 flex flex-col gap-1 text-muted">
            <li>Sexual and violent content levels</li>
            <li>Default spoiler level and original script</li>
            <li>Relation graph defaults</li>
          </ul>
        </div>
      </section>
    </div>
  );
}
