'use client';

import { useMemo } from 'react';
import { useRouter } from 'next/navigation';
import { startNavigation } from '@/lib/navigating';

/** router.push and replace, with the bar along the top that a link click
 *  shows (components/layout/Navigation.tsx). Memoized on `router` so effects
 *  depending on the returned control do not churn listeners on every render. */
export function useNavigate() {
  const router = useRouter();
  return useMemo(
    () => ({
      push(href: string) {
        startNavigation(href);
        router.push(href);
      },
      replace(href: string) {
        startNavigation(href);
        router.replace(href);
      },
    }),
    [router],
  );
}
