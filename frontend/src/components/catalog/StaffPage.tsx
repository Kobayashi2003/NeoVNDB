/** A person: the works they are credited on, the works they voiced in, and
 *  the characters they voiced, as tabs. Credits and voice work are separate
 *  tables upstream, so a voice actor is credited on few works or none.
 *  Aliases get their own card, since credits elsewhere show the alias used;
 *  the person's own name is marked. */

import Link from 'next/link';
import { facet } from '@/lib/api';
import { ROLE_ORDER } from '@/lib/characters';
import { iconOf } from '@/lib/icons';
import { enumLabel } from '@/lib/enums';
import { commas } from '@/lib/format';
import { BBCode } from '@/components/ui/BBCode';
import { cn } from '@/lib/utils';
import { one, withParams, type Params } from '@/lib/href';
import { countOf } from '@/lib/results';
import { Collapsible } from '@/components/ui/Collapsible';
import { ControlLabel } from '@/components/ui/ControlLabel';
import { Icon } from '@/components/ui/Icon';
import { InfoCard, InfoRow, TitledCard } from '@/components/ui/InfoCard';
import { Name } from '@/components/ui/Name';
import { pill } from '@/components/ui/Pill';
import { DetailControls } from '@/components/user/DetailControls';
import type { Tab } from '@/components/results/Tabs';
import { CatalogPage, resolveTabs } from './CatalogPage';
import type { StaffDetail } from '@/lib/types';

export async function StaffPage({ staff: s, params }: { staff: StaffDetail; params: Params }) {
  const path = `/${s.id}`;
  const [credited, voicedIn, voiced] = await Promise.all([
    countOf('v', { staff: s.id }),
    countOf('v', { seiyuu: s.id }),
    countOf('c', { seiyuu: s.id }),
  ]);
  const credits: Tab = {
    value: 'credited',
    label: 'Credited on',
    count: credited,
    type: 'v',
    filters: { staff: s.id },
  };
  const works: Tab = {
    value: 'voiced-in',
    label: 'Voiced in',
    count: voicedIn,
    type: 'v',
    filters: { seiyuu: s.id },
  };
  const characters: Tab = {
    value: 'voiced',
    label: 'Voiced characters',
    count: voiced,
    type: 'c',
    filters: { seiyuu: s.id },
  };

  // The first tab is the one opened, so it is whichever kind of work the
  // person has done more of: a voice actor's few song credits come second.
  const ordered: [Tab, Tab, Tab] =
    voicedIn > credited ? [works, characters, credits] : [credits, works, characters];
  const { active: activeTab } = resolveTabs(ordered, params);

  let activeRole: string | null = null;
  let roleControls: React.ReactNode;
  if (activeTab.value === 'voiced' && voiced > 0) {
    const rawRole = one(params, 'role');
    activeRole = rawRole && ROLE_ORDER.includes(rawRole) ? rawRole : null;
    if (activeRole) {
      characters.filters = { seiyuu: s.id, role: activeRole };
    }
    const roleCounts = await facet('character', 'role', ROLE_ORDER, { seiyuu: s.id }).catch(
      () => null,
    );
    const available = ROLE_ORDER.filter(
      r => !roleCounts || (roleCounts[r] ?? 0) > 0 || r === activeRole,
    );
    if (available.length >= 2 || activeRole) {
      roleControls = (
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Character role">
          <ControlLabel>Role</ControlLabel>
          <Link
            href={withParams(path, params, { role: null, page: null })}
            aria-current={!activeRole ? 'page' : undefined}
            className={pill({ tone: !activeRole ? 'on' : 'quiet', className: 'gap-1.5 px-2.5' })}
          >
            All
            <span className="tabular-nums text-muted">{commas(voiced)}</span>
          </Link>
          {available.map(r => {
            const on = activeRole === r;
            const n = roleCounts?.[r];
            return (
              <Link
                key={r}
                href={withParams(path, params, { role: r, page: null })}
                aria-current={on ? 'page' : undefined}
                className={pill({ tone: on ? 'on' : 'quiet', className: 'gap-1.5 px-2.5' })}
              >
                {enumLabel('CHARACTER_ROLE', r)}
                {n !== undefined && <span className="tabular-nums text-muted">{commas(n)}</span>}
              </Link>
            );
          })}
        </div>
      );
    }
  }

  return (
    <CatalogPage
      title={<Name name={s.name} original={s.original} fallback={s.id} />}
      subtitle={
        s.original && (
          <p className="mt-1 text-sm text-muted">
            <Name name={s.original} original={s.name} />
          </p>
        )
      }
      path={path}
      params={params}
      empty={
        activeRole ? 'No characters match this role.' : 'No works are credited to this person.'
      }
      tabs={ordered}
      controls={roleControls}
      action={<DetailControls id={s.id} />}
      aside={
        <>
          <InfoCard>
            <InfoRow label="Language">
              <Icon cls={iconOf('LANGUAGE', s.lang)} title={enumLabel('LANGUAGE', s.lang)} />
              <span>{enumLabel('LANGUAGE', s.lang)}</span>
            </InfoRow>
            {s.gender && (
              <InfoRow label="Gender">
                <Icon
                  cls={iconOf('CHARACTER_SEX', s.gender)}
                  title={enumLabel('GENDER', s.gender)}
                />
                <span>{enumLabel('GENDER', s.gender)}</span>
              </InfoRow>
            )}
          </InfoCard>

          {s.description && (
            <TitledCard title="About">
              <Collapsible>
                <BBCode text={s.description} />
              </Collapsible>
            </TitledCard>
          )}

          {s.aliases.length > 1 && (
            <TitledCard title="Names">
              <div className="flex flex-col gap-1 text-xs">
                {s.aliases.map(a => (
                  <span
                    key={a.aid}
                    className={cn('truncate', a.ismain ? 'text-body' : 'text-muted')}
                  >
                    <Name name={a.name} original={a.original} />
                    {a.ismain && <span className="ml-1.5 text-muted">(own name)</span>}
                  </span>
                ))}
              </div>
            </TitledCard>
          )}

          {s.extlinks.length > 0 && (
            <TitledCard title="Links">
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                {s.extlinks.map((l, i) => (
                  <a
                    key={`${l.site}-${i}`}
                    href={l.url}
                    rel="noreferrer noopener"
                    className="text-body hover:text-accent coarse:py-1"
                  >
                    {l.label}
                  </a>
                ))}
              </div>
            </TitledCard>
          )}
        </>
      }
    />
  );
}
