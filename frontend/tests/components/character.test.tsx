/** @vitest-environment jsdom */
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CharacterInstances } from '@/components/character/CharacterInstances';
import { characterSpoilerExtent } from '@/lib/characters';
import type { SpoilerControl } from '@/hooks/useSpoilerLevel';
import type { CharacterDetail, Instance } from '@/lib/types';

const at = (level: 0 | 1 | 2): SpoilerControl => ({
  level,
  set: () => {},
  any: true,
  cycle: () => {},
  label: '',
  tone: 'none',
  className: '',
});

const instance = (id: string, name: string, spoiler: number): Instance => ({
  id,
  name,
  original: null,
  image: null,
  spoiler,
});

describe('CharacterInstances', () => {
  // That this character is secretly that one can be the twist.
  it('holds back the one this is an instance of while that is a spoiler', () => {
    const parent = instance('c1', 'The Culprit', 2);
    const here = instance('c2', 'The Stranger', 0);
    const { rerender } = render(
      <CharacterInstances parent={parent} instances={[here]} currentId="c2" spoiler={at(0)} />,
    );
    expect(screen.queryByText('The Culprit')).toBeNull();
    expect(screen.getByRole('button', { name: /1 major/i })).toBeVisible();

    rerender(
      <CharacterInstances parent={parent} instances={[here]} currentId="c2" spoiler={at(2)} />,
    );
    expect(screen.getByText('The Culprit')).toBeVisible();
  });

  it('hides non-spoiler siblings on a secret child page and excludes currentId from hidden counts', () => {
    const parent = instance('c1', 'Original', 2);
    const sibling = instance('c2', 'Public Form', 0);
    const secret = instance('c3', 'Secret Form', 2);

    const { rerender } = render(
      <CharacterInstances
        parent={parent}
        instances={[sibling, secret]}
        currentId="c3"
        spoiler={at(0)}
      />,
    );
    // Neither parent nor non-spoiler sibling leaks at level 0.
    expect(screen.queryByText('Original')).toBeNull();
    expect(screen.queryByText('Public Form')).toBeNull();
    // Only the 2 other instances (parent + sibling) are counted, not c3 itself.
    expect(screen.getByRole('button', { name: /\+2 major spoiler instances/i })).toBeVisible();

    rerender(
      <CharacterInstances
        parent={parent}
        instances={[sibling, secret]}
        currentId="c3"
        spoiler={at(2)}
      />,
    );
    expect(screen.getByText('Original')).toBeVisible();
    expect(screen.getByText('Public Form')).toBeVisible();
    expect(screen.getByText('Secret Form')).toBeVisible();
  });

  it('includes sibling instances in characterSpoilerExtent so sibling pages show the header spoiler toggle', () => {
    const base: CharacterDetail = {
      id: 'c2',
      name: 'Public Form',
      original: null,
      description: null,
      image: null,
      sex: null,
      spoil_sex: null,
      gender: null,
      spoil_gender: null,
      age: null,
      birthday: null,
      blood_type: null,
      height: null,
      weight: null,
      bust: null,
      waist: null,
      hips: null,
      cup: null,
      aliases: [],
      traits: [],
      vns: [],
      seiyuu: [],
      instances: [],
      instance_of: 'c1',
      instance_of_spoiler: 0,
      role: 'main',
      spoiler: 0,
    };
    const parent = {
      character: instance('c1', 'Original', 0),
      instances: [instance('c2', 'Public Form', 0), instance('c3', 'Secret Form', 2)],
    };
    expect(characterSpoilerExtent(base, false, parent)).toEqual({ minor: false, major: true });
  });
});
