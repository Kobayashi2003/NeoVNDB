/** The header's account control. The session is unknown during the server
 *  render, so a same-size placeholder is drawn first to avoid a jump: the
 *  size of "Sign in", or of the name signed in last time (NAME_COOKIE), whose
 *  button is wider and would otherwise push the search field aside. */
'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  KeyRound,
  LayoutDashboard,
  ListChecks,
  LogOut,
  MonitorSmartphone,
  Rss,
  Star,
  Wrench,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { errorText, UserError } from '@/lib/user';
import { useNavigate } from '@/hooks/useNavigate';
import { useSession } from '@/hooks/useSession';
import { useMenu } from '@/hooks/useMenu';
import { MenuDivider, MenuLabel, MenuPanel, menuItem } from '@/components/ui/Menu';
import { Chevron, CONTROL_H, pill } from '@/components/ui/Pill';

/** The signed-in button's shape, which the placeholder copies. */
const NAME_BUTTON = `flex ${CONTROL_H} max-w-36 items-center gap-1 rounded-full px-3 text-xs font-medium`;

export function UserMenu({ name }: { name: string | null }) {
  const session = useSession();

  if (session.status === 'unknown') {
    if (name) {
      // The signed-in button's own shape, with the name drawn but unseen.
      return (
        <span
          className={cn(NAME_BUTTON, 'skeleton shrink-0 bg-white/5 text-transparent')}
          aria-hidden
        >
          <span className="truncate">{name}</span>
          <Chevron open={false} />
        </span>
      );
    }
    // The sign-in link's size.
    return (
      <span
        className={cn(CONTROL_H, 'skeleton w-16 shrink-0 rounded-full bg-white/5')}
        aria-hidden
      />
    );
  }
  if (session.status === 'out') return <SignInLink />;
  return <SignedIn />;
}

/** The sign-in link returns to the current address. Read at click time:
 *  reading it during render needs useSearchParams, which opts the page out of
 *  static rendering. */
function SignInLink() {
  const router = useNavigate();

  return (
    <Link
      href="/login"
      onClick={e => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        router.push(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
      }}
      className={pill({ className: 'w-16 shrink-0 justify-center' })}
    >
      Sign in
    </Link>
  );
}

function SignedIn() {
  const session = useSession();
  const router = useNavigate();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const { box } = useMenu(open, o => {
    setOpen(o);
    setTrouble(null);
  });

  async function leave(everywhere: boolean) {
    setTrouble(null);
    try {
      await (everywhere ? session.signOutEverywhere() : session.signOut());
    } catch (err) {
      // A 401 means the session is already gone. Any other failure keeps the
      // signed-in bar, since the cookie is still live, and the menu open to
      // say why: closed without a word, it looked as if nothing was tried.
      if (!(err instanceof UserError && err.status === 401)) {
        setTrouble(errorText(err));
        return;
      }
      session.forget();
    }
    setOpen(false);
    // Every other page is still worth reading signed out. This one is about
    // an account the reader no longer has here.
    if (pathname === '/account') router.push('/');
  }

  return (
    <div ref={box} className="relative shrink-0">
      <button
        type="button"
        onClick={() => {
          setOpen(o => !o);
          setTrouble(null);
        }}
        aria-expanded={open}
        // One cap at every width. When the bar runs out of room it is the
        // browse control beside this that gives way, not the name: that label
        // is a shorthand for a menu one tap away, and a name is who you are.
        className={cn(NAME_BUTTON, 'bg-white/10 transition-colors hover:bg-white/20')}
      >
        <span className="truncate">{session.user?.username}</span>
        <Chevron open={open} />
      </button>

      {open && (
        <MenuPanel align="end">
          <MenuLabel>
            {/* The name as it was chosen: the label's capitals would change it. */}
            Signed in as{' '}
            <span className="break-all font-medium normal-case tracking-normal text-white/80">
              {session.user?.username}
            </span>
          </MenuLabel>
          <Link href="/u/collections" onClick={() => setOpen(false)} className={menuItem()}>
            <ListChecks className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            Collections
          </Link>
          <Link href="/u/ratings" onClick={() => setOpen(false)} className={menuItem()}>
            <Star className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            Ratings
          </Link>
          <Link href="/u/dashboard" onClick={() => setOpen(false)} className={menuItem()}>
            <LayoutDashboard className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            Dashboard
          </Link>
          <Link href="/u/updates" onClick={() => setOpen(false)} className={menuItem()}>
            <Rss className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            Updates
          </Link>
          {session.user?.is_admin && (
            <Link href="/admin" onClick={() => setOpen(false)} className={menuItem()}>
              <Wrench className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
              Administration
            </Link>
          )}
          <MenuDivider />
          {/* The account's own business, with leaving it. */}
          <Link href="/account" onClick={() => setOpen(false)} className={menuItem()}>
            <KeyRound className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            Change password
          </Link>
          <button type="button" onClick={() => leave(false)} className={menuItem()}>
            <LogOut className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            Sign out
          </button>
          <button type="button" onClick={() => leave(true)} className={menuItem()}>
            <MonitorSmartphone className="icon-text h-3.5 w-3.5 shrink-0 text-muted" aria-hidden />
            Sign out everywhere
          </button>
          {trouble && (
            <p role="alert" className="max-w-56 px-3 py-1.5 text-xs text-red-400">
              {trouble}
            </p>
          )}
        </MenuPanel>
      )}
    </div>
  );
}
