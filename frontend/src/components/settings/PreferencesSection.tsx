/** Reading and display preferences: content levels, spoilers, script choice,
 *  and relation-graph defaults. Stays live-synced with the header's ViewMenu
 *  through the shared usePrefs store. */
'use client';

import { RotateCcw, ShieldCheck } from 'lucide-react';
import { cn } from '@/lib/utils';
import { DEFAULTS, prefsEqual } from '@/lib/prefs';
import { SEXUAL_OPTIONS, SPOILER_OPTIONS, VIOLENCE_OPTIONS } from '@/lib/prefOptions';
import type { SpoilerLevel } from '@/lib/content';
import { usePrefs } from '@/hooks/usePrefs';
import { useViewer } from '@/hooks/useViewer';
import { Segmented } from '@/components/ui/Segmented';
import { Switch } from '@/components/ui/Switch';
import { surface } from '@/components/ui/Surface';
import { pill } from '@/components/ui/Pill';

const CARD_HEADING = 'text-3xs font-semibold uppercase tracking-wider text-subtle';

function ToggleRow({
  title,
  description,
  checked,
  onChange,
}: {
  title: string;
  description: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4">
      <div className="min-w-0">
        <p className="text-sm font-medium text-white">{title}</p>
        <p className="mt-0.5 text-xs text-muted">{description}</p>
      </div>
      <Switch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}

export function PreferencesSection({ animate = false }: { animate?: boolean }) {
  const prefs = usePrefs();
  const viewing = useViewer();
  const isDefault = prefsEqual(prefs, DEFAULTS);

  return (
    <div key="preferences" className={cn('flex flex-col gap-4', animate && 'animate-swap-in')}>
      <div className="flex min-h-7 flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-white">Preferences</h2>
        {!isDefault && (
          <button
            type="button"
            onClick={prefs.reset}
            className={pill({ tone: 'quiet', className: 'gap-1.5 px-2.5' })}
          >
            <RotateCcw className="icon-text size-3" aria-hidden />
            Reset to defaults
          </button>
        )}
      </div>

      <section className={surface('flex flex-col gap-4 p-5')}>
        <h3 className={CARD_HEADING}>Content visibility</h3>

        {viewing.masked ? (
          <div className="flex items-start gap-2.5 rounded-lg bg-white/[0.04] p-3 text-xs text-muted">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-accent" aria-hidden />
            <p>
              {viewing.reason === 'site'
                ? 'An administrator has set this site to show only what is for all ages.'
                : 'Only what is for all ages is shown while signed out. Sign in to choose suggestive or explicit levels.'}
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">Sexual content</p>
                <p className="mt-0.5 text-xs text-muted">
                  Controls cover and screenshot blur, and unlocks explicit tags
                </p>
              </div>
              <Segmented
                label="Sexual content"
                value={prefs.sexual}
                options={SEXUAL_OPTIONS}
                onChange={sexual => prefs.set({ sexual })}
                className="w-full sm:w-64"
              />
            </div>

            <div className="h-px bg-white/5" role="separator" />

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-sm font-medium text-white">Violent content</p>
                <p className="mt-0.5 text-xs text-muted">
                  Controls blur threshold for violent imagery
                </p>
              </div>
              <Segmented
                label="Violent content"
                value={prefs.violence}
                options={VIOLENCE_OPTIONS}
                onChange={violence => prefs.set({ violence })}
                className="w-full sm:w-64"
              />
            </div>
          </>
        )}
      </section>

      <section className={surface('flex flex-col gap-4 p-5')}>
        <h3 className={CARD_HEADING}>Reading &amp; names</h3>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="text-sm font-medium text-white">Default spoiler level</p>
            <p className="mt-0.5 text-xs text-muted">
              Starting level for tags, traits, and character roles on every page
            </p>
          </div>
          <Segmented
            label="Default spoiler level"
            value={String(prefs.spoiler)}
            options={SPOILER_OPTIONS}
            onChange={level => prefs.set({ spoiler: Number(level) as SpoilerLevel })}
            className="w-full sm:w-64"
          />
        </div>

        <div className="h-px bg-white/5" role="separator" />

        <ToggleRow
          title="Original script"
          description="Show names as first written; Japanese translations for tags and traits"
          checked={prefs.original}
          onChange={original => prefs.set({ original })}
        />
      </section>

      <section className={surface('flex flex-col gap-4 p-5')}>
        <h3 className={CARD_HEADING}>Relation graph defaults</h3>

        <ToggleRow
          title="Covers on cards"
          description="Display thumbnail covers on each visual novel node"
          checked={prefs.graphCovers}
          onChange={graphCovers => prefs.set({ graphCovers })}
        />

        <div className="h-px bg-white/5" role="separator" />

        <ToggleRow
          title="Release-year layers"
          description="Arrange graph nodes in release-year rows by default"
          checked={prefs.graphYears}
          onChange={graphYears => prefs.set({ graphYears })}
        />

        <div className="h-px bg-white/5" role="separator" />

        <ToggleRow
          title="Overview minimap"
          description="Show the corner overview map when opening a relation graph"
          checked={prefs.graphOverview}
          onChange={graphOverview => prefs.set({ graphOverview })}
        />
      </section>
    </div>
  );
}
