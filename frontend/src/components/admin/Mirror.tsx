/** The services' state and the scheduled work behind them, with a button for
 *  each piece of that work and the settings it runs on. The admin page's first
 *  group. */
'use client';

import { useEffect, useState } from 'react';
import {
  backUp,
  backups as readBackups,
  buildAllAges,
  changeImageSettings,
  changeServeSettings,
  imageSettings,
  imageStatus,
  mirrorStatus,
  rollback,
  serveSettings,
  startCrawl,
  startUpdate,
  type Backups,
  type ImageStatus,
  type MirrorStatus,
} from '@/lib/admin';
import { commas } from '@/lib/format';
import { errorText } from '@/lib/user';
import { Callout } from '@/components/ui/Callout';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { StatusPill } from '@/components/ui/StatusPill';
import { Placeholder, PlaceholderLines } from '@/components/ui/Surface';
import { Button, Card, Facts, Failure, JobFacts, Output, bytes, span, when } from './parts';
import {
  ALL_AGES_FIELDS,
  IMAGE_FIELDS,
  SERVE_FIELDS,
  SettingsCard,
  SettingsWaiting,
} from './Settings';

/** What the all-ages list holds, by the letter it files each type under. */
const WITHHELD: [string, string][] = [
  ['v', 'works'],
  ['r', 'releases'],
  ['c', 'characters'],
  ['g', 'tags'],
  ['i', 'traits'],
];

/** While something runs the page follows it; otherwise it reads once. */
const FOLLOW_MS = 2000;

/** A schedule's interval of 0 turns it off. */
const off = (every: string) => span(every) === '0s';

/** One service's answer, or why there is none. */
type Read<T> = { value: T | null; error: string | null };

async function read<T>(get: () => Promise<T>): Promise<Read<T>> {
  try {
    return { value: await get(), error: null };
  } catch (err) {
    return { value: null, error: errorText(err) };
  }
}

/** The cards with their titles, what they report still to come. */
export function MirrorWaiting() {
  const action = <Placeholder className="h-7 w-24 rounded-full" />;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title="Generations" aside={action}>
        <PlaceholderLines lines={5} className="skeleton-stage" />
      </Card>
      <Card title="Update" aside={action}>
        <PlaceholderLines lines={4} className="skeleton-stage" />
      </Card>
      <Card title="Images" aside={action}>
        <div className="skeleton-stage flex flex-col gap-3" aria-hidden>
          <Placeholder className="h-2 rounded-full" />
          <PlaceholderLines lines={4} />
        </div>
      </Card>
      <Card title="User database backups" aside={action}>
        <PlaceholderLines lines={3} className="skeleton-stage" />
      </Card>
      <SettingsWaiting
        title="All ages"
        rows={ALL_AGES_FIELDS.length}
        intro
        className="lg:col-span-2"
      />
      <SettingsWaiting title="Update settings" rows={SERVE_FIELDS.length} />
      <SettingsWaiting title="Image settings" rows={IMAGE_FIELDS.length} />
    </div>
  );
}

export function Mirror() {
  const [mirror, setMirror] = useState<Read<MirrorStatus> | null>(null);
  const [images, setImages] = useState<Read<ImageStatus> | null>(null);
  const [saved, setSaved] = useState<Read<Backups> | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const [reads, setReads] = useState(0);
  const refresh = () => setReads(n => n + 1);

  useEffect(() => {
    const ac = new AbortController();
    Promise.all([
      read(() => mirrorStatus(ac.signal)),
      read(() => imageStatus(ac.signal)),
      read(() => readBackups(ac.signal)),
    ]).then(([m, i, b]) => {
      if (ac.signal.aborted) return;
      setMirror(m);
      setImages(i);
      setSaved(b);
    });
    return () => {
      ac.abort();
    };
  }, [reads]);

  const running = !!mirror?.value?.update.running || !!images?.value?.crawl.running;
  useEffect(() => {
    if (!running) return;
    const ac = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;

    // Schedule the next poll only after the current round settles so slow
    // endpoints never pile up or discard in-flight answers. Backups do not
    // move during mirror/crawl jobs, so only poll the two job statuses here.
    const poll = () => {
      timer = setTimeout(async () => {
        const [m, i] = await Promise.all([
          read(() => mirrorStatus(ac.signal)),
          read(() => imageStatus(ac.signal)),
        ]);
        if (ac.signal.aborted) return;
        setMirror(m);
        setImages(i);
        if (m.value?.update.running || i.value?.crawl.running) poll();
      }, FOLLOW_MS);
    };

    poll();
    return () => {
      if (timer) clearTimeout(timer);
      ac.abort();
    };
  }, [running]);

  async function act(change: () => Promise<unknown>) {
    setBusy(true);
    setTrouble(null);
    try {
      await change();
    } catch (err) {
      setTrouble(errorText(err));
    }
    setConfirming(false);
    setBusy(false);
    refresh();
  }

  if (!mirror || !images || !saved) return <MirrorWaiting />;

  const m = mirror.value;
  const live = m?.generations.find(g => g.schema === 'vndb');
  const prev = m?.generations.find(g => g.schema === 'vndb_prev');
  const crawl = images.value?.crawl;
  const report = crawl?.result;

  return (
    <div className="flex flex-col gap-4">
      <Failure text={trouble} />

      <div className="grid gap-4 lg:grid-cols-2">
        <Card
          title="Generations"
          aside={
            mirror.error ? (
              <StatusPill tone="danger" size="sm">
                Unreachable
              </StatusPill>
            ) : (
              prev &&
              (confirming ? (
                <span className="flex items-center gap-2 text-xs">
                  Roll back to {prev.code}?
                  <Button danger disabled={busy} onClick={() => act(rollback)}>
                    Roll back
                  </Button>
                  <Button disabled={busy} onClick={() => setConfirming(false)}>
                    Keep
                  </Button>
                </span>
              ) : (
                <Button disabled={busy || m?.update.running} onClick={() => setConfirming(true)}>
                  Roll back…
                </Button>
              ))
            )
          }
        >
          <Failure text={mirror.error} onRetry={refresh} />
          {m && (
            <>
              <div className="overflow-x-auto">
                <table className="w-full whitespace-nowrap text-left text-xs [&_td]:pr-3 [&_th]:pr-3">
                  <thead className="text-muted">
                    <tr>
                      <th className="py-1 font-medium">Schema</th>
                      <th className="py-1 font-medium">Dump</th>
                      <th className="py-1 font-medium">Published</th>
                      <th className="py-1 font-medium">Imported</th>
                    </tr>
                  </thead>
                  <tbody className="tabular-nums">
                    {m.generations.map(g => (
                      <tr key={g.schema} className="border-t border-white/5">
                        <td className="py-1 font-mono">{g.schema}</td>
                        <td className="py-1">{g.code}</td>
                        <td className="py-1">{when(g.published_at)}</td>
                        <td className="py-1">
                          {g.finished_at ? (
                            when(g.finished_at)
                          ) : (
                            <StatusPill tone="danger" size="sm">
                              Unfinished
                            </StatusPill>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {m.ddl_stale && (
                <InlineAlert variant="box" tone="warning">
                  The live generation was built by older schema code; the next import picks the
                  changes up.
                </InlineAlert>
              )}
              <Facts
                rows={[
                  ['Database', `${bytes(m.database.bytes)}, ${m.database.server}`],
                  [
                    'Translations',
                    `${commas(m.translations.terms)} names, ${commas(m.translations.passages)} descriptions (${m.translations.lang})`,
                  ],
                ]}
              />
            </>
          )}
        </Card>

        <Card
          title="Update"
          aside={
            mirror.error ? (
              <StatusPill tone="danger" size="sm">
                Unreachable
              </StatusPill>
            ) : (
              m && (
                <Button disabled={busy || m.update.running} onClick={() => act(startUpdate)}>
                  {m.update.running ? 'Updating…' : 'Check now'}
                </Button>
              )
            )
          }
        >
          <Failure text={mirror.error} onRetry={refresh} />
          {m && (
            <>
              <JobFacts
                job={m.update}
                extra={[
                  [
                    'Schedule',
                    off(m.schedule.every)
                      ? 'off'
                      : `every ${span(m.schedule.every)}; after a failed download, ${span(m.schedule.retry_after)}`,
                  ],
                  [
                    'Serving',
                    live ? (
                      live.code
                    ) : (
                      <StatusPill tone="danger" size="sm">
                        Nothing
                      </StatusPill>
                    ),
                  ],
                ]}
              />
              <Output lines={m.update.output} />
              {m.archives && m.archives.length > 0 && (
                <div className="text-xs">
                  <p className="mb-1 text-muted">
                    Archives (
                    {m.dump_keep
                      ? `the newest ${m.dump_keep} are kept after each update`
                      : 'all are kept'}
                    )
                  </p>
                  <ul className="tabular-nums">
                    {m.archives.map(a => (
                      <li key={a.name} className="flex justify-between gap-3">
                        <span className="font-mono">{a.name}</span>
                        <span className="text-muted">{bytes(a.bytes)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </Card>

        <Card
          title="Images"
          aside={
            images.error ? (
              <StatusPill tone="danger" size="sm">
                Unreachable
              </StatusPill>
            ) : (
              crawl && (
                <Button disabled={busy || crawl.running} onClick={() => act(startCrawl)}>
                  {crawl.running ? 'Crawling…' : 'Crawl now'}
                </Button>
              )
            )
          }
        >
          <Failure text={images.error} onRetry={refresh} />
          {crawl && images.value && (
            <>
              {report && report.known > 0 && (
                <Coverage held={report.held + report.fetched} known={report.known} />
              )}
              <JobFacts
                job={crawl}
                extra={[
                  [
                    'Last report',
                    report
                      ? `fetched ${commas(report.fetched)}, ${commas(report.left)} still missing`
                      : 'none yet',
                  ],
                  [
                    'Schedule',
                    off(images.value.schedule.every)
                      ? 'off'
                      : `every ${span(images.value.schedule.every)}, ${images.value.schedule.per_run || 'all'} per run, ${span(images.value.schedule.delay)} apart`,
                  ],
                  [
                    'Not on disk',
                    images.value.miss === 'redirect'
                      ? 'the reader is sent to vndb; fetched behind them'
                      : 'fetched while the reader waits',
                  ],
                ]}
              />
            </>
          )}
        </Card>

        <Card
          title="User database backups"
          aside={
            saved.error ? (
              <StatusPill tone="danger" size="sm">
                Unreachable
              </StatusPill>
            ) : (
              saved.value && (
                <Button disabled={busy} onClick={() => act(backUp)}>
                  Back up now
                </Button>
              )
            )
          }
        >
          <Failure text={saved.error} onRetry={refresh} />
          {saved.value && (
            <>
              <Facts
                rows={[
                  [
                    'Schedule',
                    // What is kept applies to a backup made with the button too.
                    `${
                      off(saved.value.every)
                        ? 'off'
                        : `when the newest is older than ${span(saved.value.every)} (checked every ${span(saved.value.check_every)})`
                    }; keeps ${saved.value.keep || 'all'}`,
                  ],
                ]}
              />
              {saved.value.results.length === 0 ? (
                <p className="text-xs text-muted">No backups yet.</p>
              ) : (
                <ul className="text-xs tabular-nums">
                  {saved.value.results.map(c => (
                    <li key={c.name} className="flex justify-between gap-3">
                      <span>{when(c.taken)}</span>
                      <span className="text-muted">{bytes(c.bytes)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </Card>

        <SettingsCard
          title="All ages"
          className="lg:col-span-2"
          fields={ALL_AGES_FIELDS}
          read={serveSettings}
          change={changeServeSettings}
          onSaved={refresh}
          intro={
            m &&
            (m.all_ages ? (
              <p className="text-xs text-muted tabular-nums">
                Held back:{' '}
                {WITHHELD.map(([kind, noun]) => `${commas(m.all_ages?.[kind] ?? 0)} ${noun}`).join(
                  ', ',
                )}
                .
              </p>
            ) : (
              <Callout
                layout="banner"
                tone="warning"
                action={
                  <Button disabled={busy || m.update.running} onClick={() => act(buildAllAges)}>
                    Build the list
                  </Button>
                }
              >
                The live generation has no all-ages list, or one older than this version reads, so
                nothing is held back from anyone yet. It can be built from what the generation
                already holds, in a few seconds; every import builds one after this.
              </Callout>
            ))
          }
        />
        <SettingsCard
          title="Update settings"
          fields={SERVE_FIELDS}
          read={serveSettings}
          change={changeServeSettings}
          onSaved={refresh}
        />
        <SettingsCard
          title="Image settings"
          fields={IMAGE_FIELDS}
          read={imageSettings}
          change={changeImageSettings}
          onSaved={refresh}
        />
      </div>
    </div>
  );
}

function Coverage({ held, known }: { held: number; known: number }) {
  const share = held / known;
  return (
    <div className="flex flex-col gap-1">
      <div className="h-2 overflow-hidden rounded-full bg-white/10">
        <div className="h-full bg-accent" style={{ width: `${(share * 100).toFixed(2)}%` }} />
      </div>
      <p className="text-xs text-muted tabular-nums">
        {commas(held)} of {commas(known)} images on disk ({(share * 100).toFixed(1)}%)
      </p>
    </div>
  );
}
