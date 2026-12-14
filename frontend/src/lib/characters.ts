/** `sex`/`gender` are apparent; `spoil_*` are what they turn out to be, shown
 *  only at spoiler level 2 but always hinted at so the reader knows to ask. */

import { enumLabel } from './enums';
import { allowedTraits } from './traits';
import type { Appearance, Character, CharacterDetail, Instance, Trait } from './types';

export interface SexReading {
  /** Always the apparent code. */
  code: string;
  label: string;
  reveal: string | null;
  withheld: boolean;
}

/** `n` is "no sex applies", which is an answer rather than a revelation. */
function spoils(value: string | null, apparent: string): boolean {
  return !!value && value !== apparent && value !== 'n';
}

/** Used for both axes, each with its own codes: sex, or gender with "GENDER". */
export function readSex(
  apparent: string | null,
  spoiler: string | null,
  spoilerLevel: number,
  labels: 'CHARACTER_SEX' | 'GENDER' = 'CHARACTER_SEX',
): SexReading | null {
  if (!apparent) return null;
  const hidden = spoils(spoiler, apparent);
  return {
    code: apparent,
    label: enumLabel(labels, apparent),
    reveal: hidden && spoilerLevel >= 2 ? enumLabel(labels, spoiler!) : null,
    withheld: hidden && spoilerLevel < 2,
  };
}

/** A description's [spoiler] passages count as major: that is the level at
 *  which they show (components/ui/Spoiler). */
function hasSpoilerMarkup(text: string | null | undefined): boolean {
  return !!text && /\[spoiler\]/i.test(text);
}

/** A sex or gender that turns out otherwise: the dump gives it no level, so it
 *  counts as major, the level readSex shows it at. */
function spoiledSex(c: Pick<Character, 'sex' | 'spoil_sex' | 'gender' | 'spoil_gender'>): boolean {
  return (
    (!!c.sex && spoils(c.spoil_sex, c.sex)) || (!!c.gender && spoils(c.spoil_gender, c.gender))
  );
}

/** Whether anything is hidden at each spoiler level on the expanded character
 *  cards, counting spoiler traits, spoiler aliases, spoiler markup, and spoiled
 *  sexes/genders. Sexual traits are left out: they are gated by the content
 *  level instead. */
export function spoilerExtent(
  characters: Character[],
  explicit: boolean,
): { minor: boolean; major: boolean } {
  let minor = false;
  let major = false;
  for (const c of characters) {
    if (c.spoiler === 1) minor = true;
    if (c.spoiler === 2 || hasSpoilerMarkup(c.description) || spoiledSex(c)) major = true;
    for (const a of c.aliases) {
      if (a.spoiler === 1) minor = true;
      if (a.spoiler === 2) major = true;
    }
    for (const t of allowedTraits(c.traits, explicit)) {
      if (t.spoiler === 1) minor = true;
      if (t.spoiler === 2) major = true;
    }
    if (minor && major) break;
  }
  return { minor, major };
}

/** Spoiler extent for the VN page's compact character tile grid, which only
 *  renders tile visibility (`c.spoiler`) and `readSex(sex, spoil_sex)`. */
export function tileSpoilerExtent(characters: Character[]): { minor: boolean; major: boolean } {
  let minor = false;
  let major = false;
  for (const c of characters) {
    if (c.spoiler === 1) minor = true;
    if (c.spoiler === 2 || (!!c.sex && spoils(c.spoil_sex, c.sex))) major = true;
    if (minor && major) break;
  }
  return { minor, major };
}

/** Unknown roles sort after these, alphabetically. */
export const ROLE_ORDER = ['main', 'primary', 'side', 'appears'];

export function byRole(characters: Character[]): [string, Character[]][] {
  const groups = new Map<string, Character[]>();
  for (const c of characters) {
    groups.set(c.role, [...(groups.get(c.role) ?? []), c]);
  }
  const known = ROLE_ORDER.filter(r => groups.has(r));
  const rest = [...groups.keys()].filter(r => !ROLE_ORDER.includes(r)).sort();
  return [...known, ...rest].map(r => [r, groups.get(r)!]);
}

/** Narrows voice credits to this VN; a character carries credits from every
 *  work they appear in. */
export function forVN(characters: Character[], vnId: string): Character[] {
  return characters.map(c => ({
    ...c,
    seiyuu: c.seiyuu.filter(s => s.vn === vnId),
  }));
}

/** A trait as one character holds it: id, spoiler level and whether it is a
 *  lie, as a tuple since a cast holds a thousand or more. The rest is the
 *  trait's own, the same for every character, and goes once in a `TraitBook`. */
export type HeldTrait = [id: string, spoiler: number, lie?: 1];
export type TraitBook = Record<string, Omit<Trait, 'id' | 'spoiler' | 'lie'>>;
export type Packed<C extends { traits: Trait[] }> = Omit<C, 'traits'> & { traits: HeldTrait[] };

/** Takes each trait's name, group and translations out of the characters and
 *  into one book, for handing a cast from the server to the browser: a cast
 *  repeats them, and v11's 31 characters carried 212 KB of them, most of the
 *  page's data. */
export function packTraits<C extends { traits: Trait[] }>(
  characters: C[],
): { characters: Packed<C>[]; book: TraitBook } {
  const book: TraitBook = {};
  const packed = characters.map(c => ({
    ...c,
    traits: c.traits.map(({ id, spoiler, lie, ...own }): HeldTrait => {
      book[id] ??= own;
      return lie ? [id, spoiler, 1] : [id, spoiler];
    }),
  }));
  return { characters: packed, book };
}

export function unpackTraits<C extends { traits: Trait[] }>(
  characters: Packed<C>[],
  book: TraitBook,
): C[] {
  return characters.map(
    c =>
      ({
        ...c,
        traits: c.traits.map(([id, spoiler, lie]) => ({ ...book[id], id, spoiler, lie: !!lie })),
      }) as C,
  );
}

/** One work as a character's page lists it. */
export interface WorkAppearance extends Omit<Appearance, 'release'> {
  /** The releases it is limited to; empty when it is in the work as a whole. */
  releases: string[];
}

/** A character's works, once each. vndb records a character per release, each
 *  time with its own role and spoiler level, so one work can come back several
 *  times: it keeps the weightiest role, the mildest spoiler level (no secret in
 *  a release that shows it openly), and the releases only if every row named
 *  one. */
export function byWork(appearances: Appearance[]): WorkAppearance[] {
  const works = new Map<string, WorkAppearance & { everywhere: boolean }>();
  for (const a of appearances) {
    const seen = works.get(a.id);
    if (!seen) {
      const { release, ...rest } = a;
      works.set(a.id, { ...rest, releases: release ? [release] : [], everywhere: !release });
      continue;
    }
    if (roleRank(a.role) < roleRank(seen.role)) seen.role = a.role;
    seen.spoiler = Math.min(seen.spoiler, a.spoiler);
    if (a.release) seen.releases.push(a.release);
    else seen.everywhere = true;
  }
  return [...works.values()].map(({ everywhere, ...w }) => ({
    ...w,
    releases: everywhere ? [] : w.releases,
  }));
}

/** The work a character's card names: their weightiest role, among works where
 *  appearing is no spoiler. */
export function mainWork<V extends { role: string; spoiler: number }>(vns: V[]): V | null {
  let best: V | null = null;
  for (const v of vns) {
    if (v.spoiler === 0 && (!best || roleRank(v.role) < roleRank(best.role))) best = v;
  }
  return best;
}

/** Where a role sits in ROLE_ORDER; unknown ones after all of them. */
export function roleRank(role: string): number {
  const at = ROLE_ORDER.indexOf(role);
  return at === -1 ? ROLE_ORDER.length : at;
}

/** Spoiler extent for the character page's single control: traits, vns,
 *  instances (including sibling instances via `parent`), aliases and spoiled
 *  sex/gender. */
export function characterSpoilerExtent(
  character: CharacterDetail,
  explicit: boolean,
  parent?: { character: Instance; instances: Instance[] } | null,
): { minor: boolean; major: boolean } {
  const group = parent
    ? parent.instances
        .filter(i => i.id !== character.id)
        .map(i => Math.max(parent.character.spoiler, i.spoiler))
    : character.instances.map(i => i.spoiler);
  const parentSpoiler = parent ? parent.character.spoiler : character.instance_of_spoiler;
  const levels: number[] = [
    ...allowedTraits(character.traits, explicit).map(t => t.spoiler),
    ...byWork(character.vns).map(v => v.spoiler),
    ...group,
    ...character.aliases.map(a => a.spoiler),
  ];
  if (hasSpoilerMarkup(character.description) || spoiledSex(character) || parentSpoiler === 2) {
    levels.push(2);
  }
  if (parentSpoiler === 1) levels.push(1);

  return { minor: levels.includes(1), major: levels.includes(2) };
}
