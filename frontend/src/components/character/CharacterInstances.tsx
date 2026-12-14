/** The instance group: one recurring character as several entries, linked
 *  to a parent through chars.main (one direction only, so the group is read
 *  from the parent). Each link carries its own spoiler level. */
'use client';

import Link from 'next/link';
import { cn } from '@/lib/utils';
import { thumbnailURL } from '@/lib/images';
import { display } from '@/lib/format';
import { shouldBlur } from '@/lib/content';
import { ImageWithFallback } from '@/components/ui/ImageWithFallback';
import { SpoilerReveals } from '@/components/ui/SpoilerReveals';
import { usePrefs } from '@/hooks/usePrefs';
import type { SpoilerControl } from '@/hooks/useSpoilerLevel';
import type { Instance } from '@/lib/types';

export function CharacterInstances({
  parent,
  instances,
  currentId,
  spoiler,
}: {
  /** The character at the top of the group, when this page is not it. */
  parent: Instance | null;
  instances: Instance[];
  currentId: string;
  spoiler: SpoilerControl;
}) {
  // The one this page is an instance of has a spoiler level too: that this
  // character is secretly that one can be the twist. On a secret child page,
  // siblings are gated by the parent link as well so they never leak the group,
  // and the page itself is excluded from hidden counts.
  const effectiveSpoiler = (c: Instance) =>
    parent ? Math.max(parent.spoiler, c.spoiler) : c.spoiler;
  const shown = instances.filter(c => effectiveSpoiler(c) <= spoiler.level);
  const parentShown = parent !== null && parent.spoiler <= spoiler.level;
  const others: { spoiler: number }[] = [
    ...(parent ? [{ spoiler: parent.spoiler }] : []),
    ...instances.filter(c => c.id !== currentId).map(c => ({ spoiler: effectiveSpoiler(c) })),
  ];
  const hiddenMinor = others.filter(c => c.spoiler === 1 && spoiler.level < 1).length;
  const hiddenMajor = others.filter(c => c.spoiler === 2 && spoiler.level < 2).length;

  return (
    <div className="flex flex-col gap-3">
      {(parentShown || shown.length > 0) && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-3 xl:grid-cols-4">
          {parentShown && <InstanceTile character={parent} currentId={currentId} isParent />}
          {shown.map(c => (
            <InstanceTile key={c.id} character={c} currentId={currentId} />
          ))}
        </div>
      )}

      {(hiddenMinor > 0 || hiddenMajor > 0) && (
        <div className="flex flex-wrap gap-1.5">
          <SpoilerReveals
            minor={hiddenMinor}
            major={hiddenMajor}
            noun="instance"
            className="py-1"
            onReveal={spoiler.set}
          />
        </div>
      )}
    </div>
  );
}

function InstanceTile({
  character,
  currentId,
  isParent,
}: {
  character: Instance;
  currentId: string;
  isParent?: boolean;
}) {
  const { original, sexual, violence } = usePrefs();
  const here = character.id === currentId;
  const blur =
    !!character.image &&
    shouldBlur(character.image.sexual, character.image.violence, sexual, violence);

  const body = (
    <>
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
      </div>
      <div className="flex flex-col gap-0.5 p-2">
        <p className="truncate text-xs font-semibold">
          {display(character.name, character.original, original)}
        </p>
        {(isParent || here) && (
          <p className="text-xs text-muted">{here ? 'This page' : 'The original'}</p>
        )}
      </div>
    </>
  );

  const frame = cn(
    'flex h-full flex-col overflow-hidden rounded-lg border bg-surface',
    !here && 'transition-colors hover:bg-surface-hover',
    here
      ? 'border-accent/50'
      : character.spoiler === 2
        ? 'border-orange-500/50'
        : character.spoiler === 1
          ? 'border-yellow-500/40'
          : 'border-white/5',
  );

  // The entry the reader is already on is shown for context, not as a way back
  // to itself.
  if (here) return <div className={frame}>{body}</div>;

  return (
    <Link
      href={`/${character.id}`}
      className={cn(
        frame,
        'transition-transform duration-200 hover:scale-[1.02] hover:border-white/20',
      )}
    >
      {body}
    </Link>
  );
}
