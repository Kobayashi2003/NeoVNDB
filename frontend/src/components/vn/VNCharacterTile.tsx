/** A character grid tile. Portraits are cropped to vndb's most common ratio
 *  so the grid stays uniform; the card shows them whole. */
'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';
import { thumbnailURL } from '@/lib/images';
import { iconOf } from '@/lib/icons';
import { CHARACTER_ROLE_TEXT, enumLabel } from '@/lib/enums';
import { readSex } from '@/lib/characters';
import { display } from '@/lib/format';
import { shouldBlur } from '@/lib/content';
import { ImageWithFallback } from '@/components/ui/ImageWithFallback';
import { Tooltip } from '@/components/ui/Tooltip';
import { usePrefs } from '@/hooks/usePrefs';
import { SexLine } from '@/components/ui/SexLine';
import type { Character } from '@/lib/types';
import { Name } from '@/components/ui/Name';

export function VNCharacterTile({
  character,
  spoilerLevel,
}: {
  character: Character;
  spoilerLevel: number;
}) {
  const { original, sexual, violence } = usePrefs();
  const blur =
    !!character.image &&
    shouldBlur(character.image.sexual, character.image.violence, sexual, violence);
  const sex = readSex(character.sex, character.spoil_sex, spoilerLevel);

  return (
    <div
      className={cn(
        'group relative flex h-full flex-col overflow-hidden rounded-lg border bg-surface transition-[transform,background-color,border-color] duration-200 hover:scale-[1.02] hover:bg-surface-hover has-[[data-card-link]:focus-visible]:ring-2 has-[[data-card-link]:focus-visible]:ring-accent/60',
        // The edge carries the character's own spoiler weight, so a revealed
        // one stands apart from the characters that were always shown.
        character.spoiler === 2
          ? 'border-orange-500/50 hover:border-orange-500/70'
          : character.spoiler === 1
            ? 'border-yellow-500/40 hover:border-yellow-500/60'
            : 'border-white/5 hover:border-white/20',
      )}
    >
      <div className="relative aspect-[17/20] w-full shrink-0 overflow-hidden bg-well">
        {character.image ? (
          <ImageWithFallback
            src={thumbnailURL(character.image)}
            alt={character.name}
            width={character.image.dims[0]}
            height={character.image.dims[1]}
            wrapperClassName="h-full w-full"
            className={cn(
              'h-full w-full object-cover object-top transition-[filter] duration-300',
              blur && 'scale-105 blur-xl',
            )}
          />
        ) : (
          <div className="flex h-full items-center justify-center text-xs text-muted">No image</div>
        )}
        <span
          className={cn(
            // A small dark badge rather than a fade: most portraits are on
            // white, where a fade the height of the text leaves the coloured
            // words on grey.
            'absolute bottom-1.5 left-1.5 rounded bg-black/75 px-1.5 py-0.5 text-xs font-medium backdrop-blur-sm',
            CHARACTER_ROLE_TEXT[character.role] ?? 'text-white/70',
          )}
        >
          {enumLabel('CHARACTER_ROLE', character.role)}
        </span>
      </div>

      <div className="flex min-h-18 flex-1 flex-col gap-0.5 overflow-hidden p-2">
        <p className="truncate text-xs font-semibold">
          <Link
            href={`/${character.id}`}
            data-card-link
            className="after:absolute after:inset-0 hover:text-accent focus-visible:outline-none"
          >
            {display(character.name, character.original, original)}
          </Link>
        </p>

        {sex && (
          <SexLine
            reading={sex}
            icon={iconOf('CHARACTER_SEX', sex.code)}
            className="text-xs text-muted/80"
          />
        )}

        {character.seiyuu.length > 0 && (
          <p className="truncate text-xs text-muted/80">
            <span className="text-muted/60">CV </span>
            {character.seiyuu.map((s, i) => (
              <span key={`${s.id}-${i}`}>
                {i > 0 && ', '}
                <Tooltip label={s.note} className="relative z-[1]">
                  <Link
                    href={`/${s.id}`}
                    className="relative z-[1] transition-colors hover:text-accent hover:underline focus-visible:rounded-sm focus-visible:text-accent focus-visible:underline focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-accent/70"
                  >
                    <Name name={s.name} original={s.original} />
                  </Link>
                </Tooltip>
              </span>
            ))}
          </p>
        )}
      </div>
    </div>
  );
}
