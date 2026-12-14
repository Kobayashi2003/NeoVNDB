/** Tag and trait names and descriptions, beside what they are called in the
 *  target language. Edits are live at once; exporting keeps them in the repo.
 *  The admin page's last group. */
'use client';

import { useEffect, useState } from 'react';
import {
  EXPORT_URL,
  translatable,
  translate,
  type Category,
  type Translatable,
  type TranslatablePage,
} from '@/lib/admin';
import { commas } from '@/lib/format';
import { errorText } from '@/lib/user';
import { cn } from '@/lib/utils';
import { Segmented } from '@/components/ui/Segmented';
import { Placeholder, PlaceholderLines, surface } from '@/components/ui/Surface';
import { Button, FIELD, Failure } from './parts';

/** The count line and a few entries, each a name, its field and its
 *  description beside the field for it. */
function EntriesWaiting() {
  return (
    <div className="skeleton-stage flex flex-col gap-4" aria-hidden>
      <Placeholder className="h-3 w-3/5 rounded" />
      <div className="flex flex-col gap-3">
        {[0, 1, 2].map(i => (
          <div key={i} className={surface('flex flex-col gap-3 p-4')}>
            <Placeholder className="h-4 w-48 rounded" />
            <Placeholder className="h-9" />
            <div className="grid gap-3 lg:grid-cols-2">
              <PlaceholderLines lines={4} className="rounded-lg bg-background/40 p-3" />
              <Placeholder className="h-24" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Before the session answers: the controls' row held too. */
export function TranslationsWaiting() {
  return (
    <div className="skeleton-stage flex flex-col gap-4" aria-hidden>
      <div className="flex flex-wrap items-center gap-3">
        <Placeholder className="h-7 w-40 rounded-full" />
        <Placeholder className="h-3 w-28 rounded" />
        <Placeholder className="h-7 w-56 rounded-full" />
      </div>
      <EntriesWaiting />
    </div>
  );
}

export function Translations() {
  const [category, setCategory] = useState<Category>('tag');
  const [missing, setMissing] = useState(true);
  const [query, setQuery] = useState('');
  const [asked, setAsked] = useState('');
  const [page, setPage] = useState(1);
  // Tagged with the category it came from so rows from the previous tab are
  // never rendered or saved under the newly chosen category while switching.
  const [held, setHeld] = useState<{ category: Category; data: TranslatablePage } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reads, setReads] = useState(0);
  const retry = () => {
    setError(null);
    setReads(n => n + 1);
  };

  useEffect(() => {
    let live = true;
    translatable(category, page, missing, asked).then(
      got => {
        if (!live) return;
        setHeld({ category, data: got });
        setError(null);
      },
      err => {
        if (live) setError(errorText(err));
      },
    );
    return () => {
      live = false;
    };
  }, [category, page, missing, asked, reads]);

  const current = held?.category === category ? held.data : null;
  const pages = current ? Math.max(1, Math.ceil(current.count / current.page_size)) : 1;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          label="What to translate"
          value={category}
          options={[
            { value: 'tag', label: 'Tags' },
            { value: 'trait', label: 'Traits' },
          ]}
          onChange={v => {
            setCategory(v);
            setPage(1);
            setError(null);
          }}
          className="w-40"
        />
        <label className="flex items-center gap-2 text-xs text-muted">
          <input
            type="checkbox"
            checked={missing}
            onChange={e => {
              setMissing(e.target.checked);
              setPage(1);
            }}
          />
          Untranslated only
        </label>
        <form
          onSubmit={e => {
            e.preventDefault();
            setAsked(query.trim());
            setPage(1);
          }}
        >
          <input
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder="Name, group or translation"
            aria-label="Search translations"
            className={cn(FIELD, 'h-7 w-56 rounded-full py-0 text-xs')}
          />
        </form>
        <a
          href={EXPORT_URL}
          download="init.json"
          className="ml-auto text-xs text-accent hover:underline"
        >
          Export corpus
        </a>
      </div>

      {current && (
        <p className="text-xs text-muted tabular-nums">
          {commas(current.total)} {category}s: {commas(current.missing_names)} names and{' '}
          {commas(current.missing_descriptions)} descriptions untranslated. Edits show at once;
          export the corpus to keep them in the repository as internal/trans/init.json.
        </p>
      )}
      <Failure text={error} onRetry={retry} />
      {!current && !error && <EntriesWaiting />}

      {current && current.results.length === 0 && (
        <p className="text-sm text-muted">Nothing here.</p>
      )}
      <div className="flex flex-col gap-3">
        {current?.results.map(t => (
          // Keyed by the stored text too, so a saved row starts from what was
          // saved, and by category: tag 12 and trait 12 are different rows, and
          // a draft kept across the switch was saved to the other one.
          <Row
            key={`${category}:${t.id}:${t.name_to}:${t.description_to}`}
            category={category}
            item={t}
          />
        ))}
      </div>

      {pages > 1 && (
        <div className="flex items-center justify-center gap-3 text-xs">
          <Button disabled={page <= 1} onClick={() => setPage(page - 1)}>
            Previous
          </Button>
          <span className="tabular-nums text-muted">
            {page} / {pages}
          </span>
          <Button disabled={page >= pages} onClick={() => setPage(page + 1)}>
            Next
          </Button>
        </div>
      )}
    </div>
  );
}

function Row({ category, item }: { category: Category; item: Translatable }) {
  const letter = category === 'tag' ? 'g' : 'i';
  return (
    <article className={surface('flex flex-col gap-3 p-4')}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <a
          href={`/${letter}${item.id}`}
          target="_blank"
          rel="noreferrer"
          className="font-semibold hover:underline"
        >
          {item.name}
        </a>
        {item.group && <span className="text-xs text-muted">in {item.group}</span>}
        <span className="text-xs text-muted tabular-nums">
          {letter}
          {item.id} · {commas(item.items)} uses
        </span>
      </div>
      <Field category={category} id={item.id} field="name" saved={item.name_to} />
      {item.description && (
        <div className="grid gap-3 lg:grid-cols-2">
          {/* anywhere: a description's [url=…] has no space to break at. */}
          <p className="min-w-0 whitespace-pre-wrap rounded-lg bg-background/40 p-3 text-xs leading-relaxed text-body [overflow-wrap:anywhere]">
            {item.description}
          </p>
          <Field category={category} id={item.id} field="description" saved={item.description_to} />
        </div>
      )}
    </article>
  );
}

function Field({
  category,
  id,
  field,
  saved,
}: {
  category: Category;
  id: number;
  field: 'name' | 'description';
  saved: string;
}) {
  const [draft, setDraft] = useState(saved);
  const [stored, setStored] = useState(saved);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      await translate(category, id, field, draft);
      setStored(draft.trim());
    } catch (err) {
      setError(errorText(err));
    }
    setBusy(false);
  }

  const changed = draft.trim() !== stored;
  const label = field === 'name' ? 'Name translation' : 'Description translation';
  return (
    <div className="flex flex-col gap-1.5">
      {field === 'name' ? (
        <input
          value={draft}
          disabled={busy}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={e => {
            if (e.key === 'Enter' && changed && !busy) void save();
          }}
          aria-label={label}
          placeholder="Untranslated"
          className={FIELD}
        />
      ) : (
        <textarea
          value={draft}
          disabled={busy}
          onChange={e => setDraft(e.target.value)}
          aria-label={label}
          placeholder="Untranslated. Keep the markup ([url=…], [spoiler]) exactly as in the English."
          rows={5}
          className={`${FIELD} min-h-24 text-xs leading-relaxed`}
        />
      )}
      <div className="flex items-center gap-2">
        {changed && (
          <Button disabled={busy} onClick={() => void save()}>
            {draft.trim() === '' ? 'Remove' : 'Save'}
          </Button>
        )}
        {!changed && stored && <span className="text-2xs text-muted">Saved</span>}
        <Failure text={error} />
      </div>
    </div>
  );
}
