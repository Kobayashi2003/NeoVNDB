import { describe, expect, it } from 'vitest';
import {
  bucketAtIndex,
  groupEntries,
  groupKey,
  localToday,
  parseUpdateScope,
  reasonDetail,
  reasonName,
  resolveUpdatesState,
  scopePath,
  selectScrubberLabels,
} from '@/lib/updates';
import type { Collection } from '@/lib/user';

const LISTS: Collection[] = [
  { id: 1, type: 'v', name: 'Played', count: 5, created_at: '2026-01-01' },
  { id: 2, type: 'p', name: 'Favorite studios', count: 3, created_at: '2026-01-01' },
  { id: 3, type: 's', name: 'Voice actors', count: 0, created_at: '2026-01-01' },
  { id: 4, type: 'i', name: 'Silver hair', count: 2, created_at: '2026-01-01' },
  { id: 5, type: 'c', name: 'Characters (not a source)', count: 4, created_at: '2026-01-01' },
];

describe('parseUpdateScope & scopePath', () => {
  it('accepts trackable type letters and positive integer ids, rejecting everything else', () => {
    expect(parseUpdateScope('p')).toEqual({ kind: 'all', source: 'p' });
    expect(parseUpdateScope('v')).toEqual({ kind: 'all', source: 'v' });
    expect(parseUpdateScope('42')).toEqual({ kind: 'list', id: 42 });
    expect(parseUpdateScope('c')).toBeNull();
    expect(parseUpdateScope('r')).toBeNull();
    expect(parseUpdateScope('0')).toBeNull();
    expect(parseUpdateScope('-3')).toBeNull();
    expect(parseUpdateScope('12abc')).toBeNull();
    expect(parseUpdateScope(undefined)).toBeNull();

    expect(scopePath({ kind: 'all', source: 'p' })).toBe('/u/updates/p');
    expect(scopePath({ kind: 'list', id: 42 })).toBe('/u/updates/42');
  });
});

describe('resolveUpdatesState', () => {
  it('resolves an all-type scope with defaults', () => {
    const state = resolveUpdatesState(LISTS, { kind: 'all', source: 'p' }, {});
    expect(state).toMatchObject({
      source: 'p',
      listId: null,
      target: 'v',
      view: 'upcoming',
      dates: 'known',
      role: 'all',
    });
  });

  it('returns null when a list scope points to a missing or non-trackable collection', () => {
    expect(resolveUpdatesState(LISTS, { kind: 'list', id: 5 }, {})).toBeNull();
    expect(resolveUpdatesState(LISTS, { kind: 'list', id: 999 }, {})).toBeNull();
  });

  it('resolves a specific collection scope and clamps incompatible target/view/role', () => {
    const trait = resolveUpdatesState(
      LISTS,
      { kind: 'list', id: 4 },
      { target: 'v', view: 'upcoming' },
    );
    expect(trait).toMatchObject({
      source: 'i',
      listId: 4,
      target: 'c',
      view: 'added',
    });

    const staffChars = resolveUpdatesState(
      LISTS,
      { kind: 'list', id: 3 },
      { target: 'c', view: 'recent_vn', role: 'staff' },
    );
    expect(staffChars).toMatchObject({
      source: 's',
      listId: 3,
      target: 'c',
      view: 'recent_vn',
      role: 'all',
    });
  });

  it('parses release filters and date precision only where applicable', () => {
    const rel = resolveUpdatesState(
      LISTS,
      { kind: 'list', id: 1 },
      {
        target: 'r',
        view: 'upcoming',
        dates: 'month',
        official: '1',
        nomtl: '1',
        lang: 'zh-Hans',
        hide: '1',
        page: '2',
      },
    );
    expect(rel).toMatchObject({
      source: 'v',
      listId: 1,
      target: 'r',
      view: 'upcoming',
      dates: 'month',
      official: true,
      noMtl: true,
      lang: 'zh-Hans',
      hideOwned: true,
    });
  });
});

describe('groupKey & groupEntries', () => {
  it('labels exact, month-only, year-only, and TBA cleanly in upcoming vs recent', () => {
    expect(
      groupKey({ id: 'v1', date: '2026-12-18', because: [], total_reasons: 0 }, 'upcoming'),
    ).toEqual({
      key: '2026-12',
      label: '2026-12',
    });
    expect(
      groupKey({ id: 'v2', date: '2026-12', because: [], total_reasons: 0 }, 'upcoming'),
    ).toEqual({
      key: '2026-12',
      label: '2026-12',
    });
    expect(groupKey({ id: 'v3', date: '2027', because: [], total_reasons: 0 }, 'upcoming')).toEqual(
      {
        key: '2027-tbd',
        label: '2027 · Month TBD',
      },
    );
    expect(groupKey({ id: 'v4', date: 'TBA', because: [], total_reasons: 0 }, 'upcoming')).toEqual({
      key: 'tba',
      label: 'TBA',
    });
    expect(groupKey({ id: 'v5', date: '2025', because: [], total_reasons: 0 }, 'recent')).toEqual({
      key: '2025-unknown',
      label: '2025 · Month unknown',
    });
    expect(
      groupKey(
        { id: 'v6', date: 'TBA', created: '2026-12-02', because: [], total_reasons: 0 },
        'added',
      ),
    ).toEqual({
      key: 'added:2026-12',
      label: 'Added 2026-12',
    });
  });

  it('groups consecutive entries sharing a heading while keeping order', () => {
    const groups = groupEntries(
      [
        { meta: { id: 'v1', date: '2026-12-18', because: [], total_reasons: 0 }, row: 'A' },
        { meta: { id: 'v2', date: '2026-12', because: [], total_reasons: 0 }, row: 'B' },
        { meta: { id: 'v3', date: '2027', because: [], total_reasons: 0 }, row: 'C' },
      ],
      'upcoming',
    );
    expect(groups.map(g => [g.label, g.entries.map(e => e.row)])).toEqual([
      ['2026-12', ['A', 'B']],
      ['2027 · Month TBD', ['C']],
    ]);
  });
});

describe('reason formatting & localToday', () => {
  it('formats reason qualifiers and names across entity types', () => {
    expect(reasonDetail('p', 'v', 'developer')).toBe('dev');
    expect(reasonDetail('s', 'v', 'seiyuu')).toBe('CV');
    expect(reasonDetail('v', 'v', 'seq')).toBe('Sequel');
    expect(reasonDetail('v', 'r', 'complete')).toBeNull();
    expect(reasonDetail('v', 'r', 'trial')).toBe('Trial');

    expect(reasonName('p', { id: 'p1', name: 'Key', original: '鍵' }, true)).toBe('鍵');
    expect(reasonName('g', { id: 'g1', name: 'School', translation: '学校' }, true)).toBe('学校');
    expect(reasonName('g', { id: 'g1', name: 'School', translation: '学校' }, false)).toBe(
      'School',
    );
  });

  it('formats local calendar dates as YYYY-MM-DD', () => {
    expect(localToday(new Date(2026, 11, 3))).toBe('2026-12-03');
  });
});

describe('bucketAtIndex & selectScrubberLabels', () => {
  const buckets = [
    { key: '2026', label: '2026', offset: 0, count: 10 },
    { key: '2025', label: '2025', offset: 10, count: 25 },
    { key: '2024', label: '2024', offset: 35, count: 15 },
    { key: 'unknown', label: 'Unknown', offset: 50, count: 4 },
  ];

  it('finds the bucket containing any 0-based index and clamps endpoints', () => {
    expect(bucketAtIndex([], 0)).toBeNull();
    expect(bucketAtIndex(buckets, -5)?.key).toBe('2026');
    expect(bucketAtIndex(buckets, 0)?.key).toBe('2026');
    expect(bucketAtIndex(buckets, 9)?.key).toBe('2026');
    expect(bucketAtIndex(buckets, 10)?.key).toBe('2025');
    expect(bucketAtIndex(buckets, 34)?.key).toBe('2025');
    expect(bucketAtIndex(buckets, 35)?.key).toBe('2024');
    expect(bucketAtIndex(buckets, 50)?.key).toBe('unknown');
    expect(bucketAtIndex(buckets, 999)?.key).toBe('unknown');
  });

  it('keeps every label when short and thins multi-decade timelines evenly without adjacent clumping', () => {
    expect(selectScrubberLabels(buckets, 12)).toEqual(new Set(['2026', '2025', '2024', 'unknown']));

    const span22 = Array.from({ length: 22 }, (_, i) => ({
      key: String(2026 - i),
      label: String(2026 - i),
      offset: i * 10,
      count: 10,
    }));
    const picked22 = selectScrubberLabels(span22, 12);
    expect(picked22.has('2026')).toBe(true);
    expect(picked22.has('2005')).toBe(true);
    const idxs22 = span22.map((b, i) => (picked22.has(b.key) ? i : -1)).filter(i => i >= 0);
    for (let i = 1; i < idxs22.length; i++) {
      expect(idxs22[i] - idxs22[i - 1]).toBeGreaterThanOrEqual(2);
    }

    const decades = Array.from({ length: 30 }, (_, i) => ({
      key: String(2026 - i),
      label: String(2026 - i),
      offset: i * 10,
      count: 10,
    }));
    const picked = selectScrubberLabels(decades, 10);
    expect(picked.size).toBeLessThanOrEqual(10);
    expect(picked.size).toBeGreaterThanOrEqual(6);
    expect(picked.has('2026')).toBe(true);
    expect(picked.has('1997')).toBe(true);
    const idxs30 = decades.map((b, i) => (picked.has(b.key) ? i : -1)).filter(i => i >= 0);
    for (let i = 1; i < idxs30.length; i++) {
      expect(idxs30[i] - idxs30[i - 1]).toBeGreaterThanOrEqual(2);
    }
  });
});
