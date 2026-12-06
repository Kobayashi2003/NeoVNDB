/** Pure state, grouping, and label helpers for the collection-based Updates
 *  page (/u/updates). */

import type { UpdateBucket, UpdateItem, UpdateReason } from './api';
import { enumLabel, VN_RELATION } from './enums';
import { one, type Params } from './href';
import type { Collection } from './user';

/** Collection types that can drive an update timeline, matching the site's
 *  canonical entity order (Visual Novels, Producers, Staff, Tags, Traits). */
export const TRACKABLE_TYPES = ['v', 'p', 's', 'g', 'i'] as const;
export type TrackableType = (typeof TRACKABLE_TYPES)[number];

export type TargetType = 'v' | 'r' | 'c';
export type TimeView = 'upcoming' | 'recent' | 'added' | 'recent_vn';
export type DatePrecision = 'known' | 'month' | 'all';
export type SourceRole = 'all' | 'developer' | 'publisher' | 'staff' | 'seiyuu';

/** Which source an update feed page tracks: either all collections of one type
 *  (`/u/updates/p`) or a single collection by id (`/u/updates/42`). */
export type UpdateScope = { kind: 'all'; source: TrackableType } | { kind: 'list'; id: number };

export function isTrackableType(value: string | undefined): value is TrackableType {
  return value !== undefined && (TRACKABLE_TYPES as readonly string[]).includes(value);
}

/** Parses the `[scope]` route segment of `/u/updates/[scope]`. */
export function parseUpdateScope(raw: string | undefined): UpdateScope | null {
  if (!raw) return null;
  if (isTrackableType(raw)) return { kind: 'all', source: raw };
  if (/^\d+$/.test(raw)) {
    const id = Number(raw);
    if (Number.isSafeInteger(id) && id >= 1) return { kind: 'list', id };
  }
  return null;
}

/** Canonical path for an update feed scope. */
export function scopePath(scope: UpdateScope): string {
  return scope.kind === 'all' ? `/u/updates/${scope.source}` : `/u/updates/${scope.id}`;
}

/** The result types each source collection type can track. First is default. */
export const TARGETS_FOR: Record<TrackableType, { value: TargetType; label: string }[]> = {
  p: [
    { value: 'v', label: 'Visual Novels' },
    { value: 'r', label: 'Releases' },
  ],
  s: [
    { value: 'v', label: 'Visual Novels' },
    { value: 'r', label: 'Releases' },
    { value: 'c', label: 'Characters' },
  ],
  g: [
    { value: 'v', label: 'Visual Novels' },
    { value: 'r', label: 'Releases' },
  ],
  v: [
    { value: 'r', label: 'Releases' },
    { value: 'v', label: 'Related VNs' },
  ],
  i: [{ value: 'c', label: 'Characters' }],
};

/** Timeline views per target type. First is default. */
export function viewsFor(target: TargetType): { value: TimeView; label: string }[] {
  if (target === 'c') {
    return [
      { value: 'added', label: 'Newly added' },
      { value: 'recent_vn', label: 'Recent VN' },
    ];
  }
  return [
    { value: 'upcoming', label: 'Upcoming' },
    { value: 'recent', label: 'Recent' },
    { value: 'added', label: 'Newly added' },
  ];
}

export const DATE_PRECISIONS: { value: DatePrecision; label: string }[] = [
  { value: 'known', label: 'Known dates' },
  { value: 'month', label: 'Month & day' },
  { value: 'all', label: 'Include TBA' },
];

export const PRODUCER_ROLES: { value: SourceRole; label: string }[] = [
  { value: 'all', label: 'All roles' },
  { value: 'developer', label: 'Developer' },
  { value: 'publisher', label: 'Publisher' },
];

export const STAFF_ROLES: { value: SourceRole; label: string }[] = [
  { value: 'all', label: 'All credits' },
  { value: 'staff', label: 'Staff' },
  { value: 'seiyuu', label: 'Voice actor' },
];

/** Frequently filtered release languages, in scanning order. */
export const RELEASE_LANG_CODES = ['ja', 'en', 'zh-Hans', 'zh-Hant', 'ko', 'es', 'ru', 'fr', 'de'];

export interface UpdatesState {
  source: TrackableType;
  /** Null means "All collections of `source` type". */
  listId: number | null;
  target: TargetType;
  view: TimeView;
  dates: DatePrecision;
  role: SourceRole;
  direct: boolean;
  official: boolean;
  noMtl: boolean;
  lang: string;
  hideOwned: boolean;
}

/** Local calendar date YYYY-MM-DD so "Upcoming" vs "Recent" agrees with the
 *  reader's own clock. */
export function localToday(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Normalises URL query parameters for a feed `scope` against the reader's
 *  collections. Returns null when `scope` points to a missing or untrackable
 *  collection id. */
export function resolveUpdatesState(
  lists: Collection[],
  scope: UpdateScope,
  params: Params,
): UpdatesState | null {
  let source: TrackableType;
  let listId: number | null = null;

  if (scope.kind === 'list') {
    const picked = lists.find(l => l.id === scope.id);
    if (!picked || !isTrackableType(picked.type)) return null;
    source = picked.type;
    listId = picked.id;
  } else {
    source = scope.source;
  }

  const allowedTargets = TARGETS_FOR[source];
  const rawTarget = one(params, 'target');
  const target = allowedTargets.find(t => t.value === rawTarget)?.value ?? allowedTargets[0].value;

  const allowedViews = viewsFor(target);
  const rawView = one(params, 'view');
  const view = allowedViews.find(v => v.value === rawView)?.value ?? allowedViews[0].value;

  const rawDates = one(params, 'dates');
  const dates: DatePrecision =
    rawDates === 'month' || rawDates === 'all' || rawDates === 'known' ? rawDates : 'known';

  const rawRole = one(params, 'role');
  let role: SourceRole = 'all';
  if (source === 'p' && (rawRole === 'developer' || rawRole === 'publisher')) {
    role = rawRole;
  } else if (source === 's' && target !== 'c' && (rawRole === 'staff' || rawRole === 'seiyuu')) {
    role = rawRole;
  }

  const direct = (source === 'g' || source === 'i') && one(params, 'direct') === '1';
  const official = target === 'r' && one(params, 'official') === '1';
  const noMtl = target === 'r' && one(params, 'nomtl') === '1';
  const lang = target === 'r' ? (one(params, 'lang') ?? '') : '';
  const hideOwned = one(params, 'hide') === '1';

  return {
    source,
    listId,
    target,
    view,
    dates,
    role,
    direct,
    official,
    noMtl,
    lang,
    hideOwned,
  };
}

/** Month/section header key and human label for one update entry under `view`. */
export function groupKey(item: UpdateItem, view: TimeView): { key: string; label: string } {
  if (view === 'added') {
    const created = item.created ?? '';
    if (/^\d{4}-\d{2}/.test(created)) {
      const ym = created.slice(0, 7);
      return { key: `added:${ym}`, label: `Added ${ym}` };
    }
    return { key: 'added:unknown', label: 'Added date unknown' };
  }

  const d = (item.date ?? '').trim();
  if (/^\d{4}-\d{2}/.test(d)) {
    const ym = d.slice(0, 7);
    return { key: ym, label: ym };
  }
  if (/^\d{4}$/.test(d)) {
    return view === 'upcoming'
      ? { key: `${d}-tbd`, label: `${d} · Month TBD` }
      : { key: `${d}-unknown`, label: `${d} · Month unknown` };
  }
  if (view === 'upcoming') {
    return { key: 'tba', label: 'TBA' };
  }
  return { key: 'unknown', label: 'Date unknown' };
}

export interface TimelineGroup<T> {
  key: string;
  label: string;
  entries: T[];
}

/** Groups already-ordered timeline entries under consecutive date/month headings. */
export function groupEntries<T extends { meta: UpdateItem }>(
  entries: T[],
  view: TimeView,
): TimelineGroup<T>[] {
  const groups: TimelineGroup<T>[] = [];
  for (const entry of entries) {
    const heading = groupKey(entry.meta, view);
    const last = groups[groups.length - 1];
    if (last && last.key === heading.key) {
      last.entries.push(entry);
    } else {
      groups.push({ key: heading.key, label: heading.label, entries: [entry] });
    }
  }
  return groups;
}

/** Returns the year bucket containing 0-based `index`, clamped to the ends. */
export function bucketAtIndex(
  buckets: readonly UpdateBucket[],
  index: number,
): UpdateBucket | null {
  if (buckets.length === 0) return null;
  if (index <= buckets[0].offset) return buckets[0];
  const last = buckets[buckets.length - 1];
  if (index >= last.offset) return last;

  let lo = 0;
  let hi = buckets.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const b = buckets[mid];
    if (index < b.offset) {
      hi = mid - 1;
    } else if (index >= b.offset + b.count) {
      lo = mid + 1;
    } else {
      return b;
    }
  }
  return buckets[Math.max(0, Math.min(buckets.length - 1, hi))];
}

/** Chooses which bucket keys show a permanent text label along the vertical
 *  scrubber so long multi-decade timelines stay legible without crowding.
 *  Always keeps the first and last buckets; intermediate ticks stay interactive
 *  and reveal their year on hover, drag, or active highlight. */
export function selectScrubberLabels(
  buckets: readonly UpdateBucket[],
  maxLabels = 12,
): Set<string> {
  const out = new Set<string>();
  const n = buckets.length;
  if (n === 0) return out;
  if (n <= maxLabels || maxLabels <= 2) {
    if (n <= maxLabels) {
      for (const b of buckets) out.add(b.key);
    } else {
      out.add(buckets[0].key);
      out.add(buckets[n - 1].key);
    }
    return out;
  }

  out.add(buckets[0].key);
  out.add(buckets[n - 1].key);
  const innerSlots = maxLabels - 2;
  const span = n - 1;
  for (let i = 1; i <= innerSlots; i++) {
    const idx = Math.round((i * span) / (innerSlots + 1));
    if (idx > 0 && idx < n - 1) out.add(buckets[idx].key);
  }
  return out;
}

/** Human-readable qualifier beside a reason link ("dev", "CV", "Sequel", ...). */
export function reasonDetail(
  source: TrackableType,
  target: TargetType,
  detail: string | undefined,
): string | null {
  if (!detail) return null;
  if (source === 'p') {
    if (detail === 'developer') return 'dev';
    if (detail === 'publisher') return 'pub';
    return null;
  }
  if (source === 's') {
    return detail === 'seiyuu' ? 'CV' : enumLabel('STAFF_ROLE', detail);
  }
  if (source === 'v' && target === 'v') {
    return VN_RELATION[detail] ?? detail;
  }
  if (source === 'v' && target === 'r') {
    return detail === 'complete' ? null : enumLabel('RTYPE', detail);
  }
  return null;
}

/** Display text of one matched source reason, respecting the original-script pref. */
export function reasonName(source: TrackableType, reason: UpdateReason, original: boolean): string {
  if (source === 'g' || source === 'i') {
    return (original && reason.translation) || reason.name || reason.id;
  }
  return (original && reason.original) || reason.name || reason.id;
}

/** Prefix before the reason links on a card ("by", "from", ...). */
export function reasonPrefix(source: TrackableType, target: TargetType): string {
  switch (source) {
    case 'p':
      return 'by';
    case 's':
      return target === 'c' ? 'CV' : 'with';
    case 'g':
      return 'tag';
    case 'v':
      return target === 'v' ? 'related to' : 'for';
    case 'i':
      return 'trait';
  }
}

/** "All <type>" label for the sidebar and page heading. */
export function allLabel(source: TrackableType): string {
  switch (source) {
    case 'p':
      return 'All producers';
    case 's':
      return 'All staff';
    case 'g':
      return 'All tags';
    case 'v':
      return 'All visual novels';
    case 'i':
      return 'All traits';
  }
}

/** Short noun for source entity counts ("12 producers", "1 staff member", ...). */
export function sourceNoun(source: TrackableType, count: number): string {
  switch (source) {
    case 'p':
      return count === 1 ? 'producer' : 'producers';
    case 's':
      return 'staff';
    case 'g':
      return count === 1 ? 'tag' : 'tags';
    case 'v':
      return count === 1 ? 'visual novel' : 'visual novels';
    case 'i':
      return count === 1 ? 'trait' : 'traits';
  }
}
