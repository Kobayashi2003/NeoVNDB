/** The reader's 1-5 rating. Clicking the lit star clears it (no opinion is
 *  not one star). Per item rather than per list; hidden when signed out. */
'use client';

import { useEffect, useRef, useState } from 'react';
import { Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import { clearRating, errorText, rating as readRating, setRating } from '@/lib/user';
import { useSession } from '@/hooks/useSession';
import { InlineAlert } from '@/components/ui/InlineAlert';

const STARS = [1, 2, 3, 4, 5];

export function RatingStars({ id }: { id: string }) {
  const session = useSession();
  const signedIn = session.status === 'in';

  // Keyed by `id` so switching items drops stale state immediately without
  // synchronous setState inside an effect.
  const [state, setState] = useState<{
    id: string;
    mine: number | null;
    trouble: string | null;
  }>({ id, mine: null, trouble: null });
  const [hover, setHover] = useState(0);

  const mine = state.id === id ? state.mine : null;
  const trouble = state.id === id ? state.trouble : null;

  // Monotonic sequence gates stale initial reads and error rollbacks; `chain`
  // serialises server writes so rapid clicks always land in click order.
  const seq = useRef(0);
  const epoch = useRef(0);
  const chain = useRef(Promise.resolve());
  const latest = useRef<{ id: string; value: number | null }>({ id, value: null });
  const committed = useRef<{ id: string; value: number | null }>({ id, value: null });
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    const base = ++seq.current;
    const itemEpoch = ++epoch.current;
    latest.current = { id, value: null };
    committed.current = { id, value: null };
    if (!signedIn) return;
    readRating(id).then(
      got => {
        if (!mounted.current || epoch.current !== itemEpoch) return;
        committed.current = { id, value: got };
        if (seq.current === base) {
          latest.current = { id, value: got };
          setState({ id, mine: got, trouble: null });
        }
      },
      () => {
        // Not worth saying anything for: the stars simply start empty, and
        // trying to set one will say so out loud if it is still broken.
      },
    );
  }, [signedIn, id]);

  if (!signedIn) return null;

  function choose(star: number) {
    const current = latest.current.id === id ? latest.current.value : null;
    const next = star === current ? null : star;
    const callSeq = ++seq.current;
    const itemEpoch = epoch.current;
    latest.current = { id, value: next };
    // Moved first: a star that waits for a round trip before lighting reads as
    // one that did not register the click.
    setState({ id, mine: next, trouble: null });

    chain.current = chain.current.then(async () => {
      try {
        if (next === null) await clearRating(id);
        else await setRating(id, next);
        if (epoch.current === itemEpoch) {
          committed.current = { id, value: next };
        }
      } catch (err) {
        if (!mounted.current || seq.current !== callSeq || epoch.current !== itemEpoch) return;
        const rollback = committed.current.id === id ? committed.current.value : null;
        latest.current = { id, value: rollback };
        setState({ id, mine: rollback, trouble: errorText(err) });
      }
    });
  }

  const lit = hover || mine || 0;

  return (
    <div className="flex items-center">
      <div className="flex items-center" onMouseLeave={() => setHover(0)}>
        {STARS.map(star => (
          <button
            key={star}
            type="button"
            onMouseEnter={() => setHover(star)}
            onClick={() => choose(star)}
            aria-label={star === mine ? 'Clear your rating' : `Rate ${star} of 5`}
            aria-pressed={mine !== null && star <= mine}
            className="rounded p-0.5 transition-colors"
          >
            <Star
              className={cn(
                'h-4 w-4 transition-colors',
                star <= lit ? 'fill-yellow-400 text-yellow-400' : 'fill-transparent text-faint',
              )}
              aria-hidden
            />
          </button>
        ))}
      </div>
      {trouble && (
        <InlineAlert variant="compact" as="span" className="ml-2">
          {trouble}
        </InlineAlert>
      )}
    </div>
  );
}
