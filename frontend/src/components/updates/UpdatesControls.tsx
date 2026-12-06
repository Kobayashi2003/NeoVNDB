/** Sticky View & contextual Filter toolbar for an update feed (/u/updates/[scope]). */
'use client';

import { useMemo } from 'react';
import type { UpdateBucket } from '@/lib/api';
import { enumLabel } from '@/lib/enums';
import { rowKeys } from '@/lib/rowKeys';
import {
  DATE_PRECISIONS,
  PRODUCER_ROLES,
  RELEASE_LANG_CODES,
  STAFF_ROLES,
  viewsFor,
  type DatePrecision,
  type SourceRole,
  type UpdatesState,
} from '@/lib/updates';
import { cn } from '@/lib/utils';
import { ChoiceMenu, type MenuChoice } from '@/components/ui/ChoiceMenu';
import { ControlLabel } from '@/components/ui/ControlLabel';
import { pill } from '@/components/ui/Pill';
import { StickyBar } from '@/components/ui/StickyBar';
import { SelectToggle } from '@/components/results/Collecting';
import { YearJumpMenu } from './UpdatesScrubber';

export function UpdatesControls({
  path,
  state,
  hasOwnedTargets,
  canSelect,
  buckets,
  activeBucketKey,
  barRef,
  onQuery,
  onJump,
}: {
  path: string;
  state: UpdatesState;
  hasOwnedTargets: boolean;
  canSelect: boolean;
  buckets: UpdateBucket[];
  activeBucketKey: string;
  barRef?: (el: HTMLDivElement | null) => void;
  onQuery: (patch: Record<string, string | null>) => void;
  onJump: (bucket: UpdateBucket) => void;
}) {
  const views = viewsFor(state.target);

  const langChoices: MenuChoice<string>[] = useMemo(
    () => [
      { value: '', label: 'Any' },
      ...RELEASE_LANG_CODES.map(code => ({ value: code, label: enumLabel('LANGUAGE', code) })),
    ],
    [],
  );

  const hasFilters =
    state.view === 'upcoming' ||
    state.source === 'p' ||
    (state.source === 's' && state.target !== 'c') ||
    state.source === 'g' ||
    state.source === 'i' ||
    state.target === 'r' ||
    hasOwnedTargets;

  return (
    <StickyBar
      column
      stillName={`controls${path}`}
      barRef={barRef}
      end={canSelect ? <SelectToggle /> : undefined}
    >
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <div
          className="flex flex-wrap items-center gap-1"
          role="radiogroup"
          aria-label="Timeline"
          onKeyDown={rowKeys({ choose: true })}
        >
          <ControlLabel>View</ControlLabel>
          {views.map(v => {
            const here = state.view === v.value;
            return (
              <button
                key={v.value}
                type="button"
                role="radio"
                aria-checked={here}
                onClick={() =>
                  onQuery({
                    view: v.value === views[0].value ? null : v.value,
                    dates: v.value === 'upcoming' && state.dates !== 'known' ? state.dates : null,
                  })
                }
                className={pill({ tone: here ? 'on' : 'quiet', className: 'px-2.5' })}
              >
                {v.label}
              </button>
            );
          })}
        </div>

        {(hasFilters || buckets.length >= 2) && (
          <div className={cn('flex flex-wrap items-center gap-1', !hasFilters && 'md:hidden')}>
            {hasFilters && <ControlLabel>Filter</ControlLabel>}

            {state.view === 'upcoming' && (
              <ChoiceMenu<DatePrecision>
                label="Dates"
                prefix="Dates:"
                value={state.dates}
                tone={state.dates === 'known' ? 'quiet' : 'on'}
                choices={DATE_PRECISIONS}
                onChange={next => onQuery({ dates: next === 'known' ? null : next })}
              />
            )}

            {state.source === 'p' && (
              <ChoiceMenu<SourceRole>
                label="Producer role"
                value={state.role}
                tone={state.role === 'all' ? 'quiet' : 'on'}
                choices={PRODUCER_ROLES}
                onChange={next => onQuery({ role: next === 'all' ? null : next })}
              />
            )}

            {state.source === 's' && state.target !== 'c' && (
              <ChoiceMenu<SourceRole>
                label="Staff credit"
                value={state.role}
                tone={state.role === 'all' ? 'quiet' : 'on'}
                choices={STAFF_ROLES}
                onChange={next => onQuery({ role: next === 'all' ? null : next })}
              />
            )}

            {(state.source === 'g' || state.source === 'i') && (
              <FilterToggle
                active={state.direct}
                label="Direct only"
                title="Only direct assignments, excluding child tags or traits"
                onClick={() => onQuery({ direct: state.direct ? null : '1' })}
              />
            )}

            {state.target === 'r' && (
              <>
                <FilterToggle
                  active={state.official}
                  label="Official only"
                  onClick={() => onQuery({ official: state.official ? null : '1' })}
                />
                <FilterToggle
                  active={state.noMtl}
                  label="Hide MTL"
                  title="Exclude machine-translated releases"
                  onClick={() => onQuery({ nomtl: state.noMtl ? null : '1' })}
                />
                <ChoiceMenu<string>
                  label="Release language"
                  prefix="Language:"
                  value={state.lang}
                  tone={state.lang ? 'on' : 'quiet'}
                  choices={langChoices}
                  onChange={next => onQuery({ lang: next || null })}
                />
              </>
            )}

            {hasOwnedTargets && (
              <FilterToggle
                active={state.hideOwned}
                label="Hide saved"
                title="Hide entries already in your collections"
                onClick={() => onQuery({ hide: state.hideOwned ? null : '1' })}
              />
            )}

            <YearJumpMenu buckets={buckets} activeKey={activeBucketKey} onJump={onJump} />
          </div>
        )}
      </div>
    </StickyBar>
  );
}

function FilterToggle({
  active,
  label,
  title,
  onClick,
}: {
  active: boolean;
  label: string;
  title?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      title={title}
      className={pill({ tone: active ? 'accent' : 'quiet', className: 'shrink-0' })}
    >
      {label}
    </button>
  );
}
