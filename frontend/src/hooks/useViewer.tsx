/** How the read API answers this reader: in full, or masked to all ages (a
 *  guest always; everyone while the administrator says so). Asked once per
 *  page by the root layout; what is masked never reaches the page at all, so
 *  this only lets the page say why, and stop offering what cannot be shown. */
'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { viewer, type Viewer } from '@/lib/api';
import { useSession } from './useSession';
import { ViewerContext, useViewer } from './viewerContext';

export { useViewer };

export function ViewerRendered({ value, children }: { value: Viewer; children: React.ReactNode }) {
  return (
    <ViewerContext value={value}>
      <FollowSession rendered={value} />
      <FollowSite rendered={value} />
      {children}
    </ViewerContext>
  );
}

/** Signing in or out changes what the read API shows, but the layout that
 *  asked is kept across navigations: the server tree is drawn again, as the
 *  new viewer. Not on the first answer when it only confirms the cookie the
 *  page was drawn with -- except when a guest signs in before that first
 *  answer returns (`unknown -> in` while rendered as a guest). */
function FollowSession({ rendered }: { rendered: Viewer }) {
  const { status } = useSession();
  const router = useRouter();
  const seen = useRef(status);
  useEffect(() => {
    const was = seen.current;
    seen.current = status;
    if (was === status || status === 'unknown') return;
    if (was !== 'unknown' || (status === 'in' && rendered.reason === 'guest')) {
      router.refresh();
    }
  }, [status, rendered.reason, router]);
  return null;
}

/** The administrator turning all-ages mode on or off changes it too, with no
 *  sign of it here: the read API masks at once, but the layout keeps the
 *  answer it was drawn with. So each move to another page asks again. */
function FollowSite({ rendered }: { rendered: Viewer }) {
  const pathname = usePathname();
  const router = useRouter();
  const { masked, reason } = rendered;
  // The page drawn first is already current; and one redraw per page at most,
  // so an answer that keeps disagreeing (a failed ask reads as unmasked) does
  // not redraw it over and over. Marked only once the request settles so
  // Strict Mode cleanups do not swallow the probe.
  const asked = useRef(pathname);
  useEffect(() => {
    if (asked.current === pathname) return;
    let live = true;
    void viewer().then(now => {
      if (!live) return;
      asked.current = pathname;
      if (now.masked !== masked || now.reason !== reason) router.refresh();
    });
    return () => {
      live = false;
    };
  }, [pathname, masked, reason, router]);
  return null;
}
