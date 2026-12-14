/** Account details, password change, session sign-out, and irreversible
 *  account deletion, anchored under /settings#account. */
'use client';

import { useRef, useState } from 'react';
import { UserRound } from 'lucide-react';
import { ALERT_STYLES } from '@/lib/feedback';
import { errorText, RULES, UserError } from '@/lib/user';
import { cn } from '@/lib/utils';
import { useNavigate } from '@/hooks/useNavigate';
import { useSession } from '@/hooks/useSession';
import { actionButton, field } from '@/components/ui/Field';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { Placeholder, PlaceholderLines, surface } from '@/components/ui/Surface';
import { SectionSignIn } from './SectionSignIn';

const FIELD = field();

function AccountWaiting() {
  return (
    <div key="waiting" className="skeleton-stage flex flex-col gap-4" aria-hidden>
      <Placeholder className="h-5 w-32 rounded" />
      <div className={surface('flex flex-col gap-3 p-5')}>
        <Placeholder className="h-6 w-32" />
        <PlaceholderLines lines={2} className="w-3/4" />
      </div>
      <div className={surface('flex flex-col gap-4 p-5')}>
        <PlaceholderLines lines={2} />
        <Placeholder className="h-14" />
        <Placeholder className="h-14" />
        <Placeholder className="h-9 w-36 rounded-full" />
      </div>
      <div className={surface('flex items-center justify-between gap-4 p-5')}>
        <PlaceholderLines lines={2} className="w-1/2" />
        <Placeholder className="h-9 w-36 rounded-full" />
      </div>
      <Placeholder className="ml-1 h-3.5 w-24 rounded" />
    </div>
  );
}

export function AccountSection() {
  const session = useSession();

  if (session.status === 'unknown') return <AccountWaiting />;
  if (session.status === 'out' || !session.user) {
    return (
      <div key="account-out" className="flex flex-col gap-4">
        <div className="flex min-h-7 items-center">
          <h2 className="text-sm font-semibold text-white">Account &amp; security</h2>
        </div>
        <SectionSignIn next="/settings#account" icon={UserRound} title="Not signed in">
          This section is about your account, so it needs one.
        </SectionSignIn>
      </div>
    );
  }

  const { user } = session;

  return (
    <div key="account" className="animate-swap-in flex flex-col gap-4">
      <div className="flex min-h-7 items-center">
        <h2 className="text-sm font-semibold text-white">Account &amp; security</h2>
      </div>

      <section className={surface('p-5')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-bold text-white">{user.username}</h3>
          {user.is_admin && (
            <span className="rounded-full bg-accent/15 px-2.5 py-0.5 text-xs font-medium text-accent">
              Administrator
            </span>
          )}
        </div>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-xs">
          <dt className="text-subtle">Email</dt>
          <dd className="min-w-0 [overflow-wrap:anywhere] text-body">
            {user.email ?? <span className="text-muted">None</span>}
          </dd>
          <dt className="text-subtle">Joined</dt>
          {/* Date prefix straight from ISO string so server/client time zones never disagree. */}
          <dd className="tabular-nums text-body">{user.created_at.slice(0, 10)}</dd>
        </dl>
      </section>

      <PasswordForm />
      <SessionsCard />
      <DeleteForm />
    </div>
  );
}

function PasswordForm() {
  const session = useSession();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    const form = e.currentTarget;
    const data = new FormData(form);

    setBusy(true);
    setError(null);
    setDone(false);
    try {
      await session.setPassword(String(data.get('current') ?? ''), String(data.get('next') ?? ''));
      form.reset();
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={surface('flex flex-col gap-4 p-5')}>
      <div>
        <h3 className="text-sm font-semibold text-white">Change password</h3>
        <p className="mt-1 text-xs text-muted">
          This signs out every other browser. You stay signed in on this one.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted">Current password</span>
          <input
            name="current"
            type="password"
            autoComplete="current-password"
            required
            className={FIELD}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-medium text-muted">New password</span>
          <input
            name="next"
            type="password"
            autoComplete="new-password"
            required
            className={FIELD}
          />
        </label>
      </div>
      <p className="-mt-2 text-2xs text-muted">{RULES.password}</p>

      {error && <InlineAlert>{error}</InlineAlert>}
      {done && (
        <p role="status" className="text-xs text-accent">
          Changed.
        </p>
      )}

      <button
        type="submit"
        disabled={busy}
        className={actionButton({ size: 'md', className: 'self-start disabled:opacity-60' })}
      >
        {busy ? '…' : 'Change password'}
      </button>
    </form>
  );
}

function SessionsCard() {
  const session = useSession();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  async function signOutAll() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await session.signOutEverywhere();
    } catch (err) {
      if (err instanceof UserError && err.status === 401) {
        session.forget();
      } else {
        setError(errorText(err));
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <section className={surface('flex flex-col gap-3 p-5')}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-white">Active sessions</h3>
          <p className="mt-1 text-xs text-muted">
            Sign out on every device, including this browser.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={() => void signOutAll()}
          className={actionButton({ size: 'md', className: 'self-start sm:self-center' })}
        >
          {busy ? '…' : 'Sign out everywhere'}
        </button>
      </div>
      {error && <InlineAlert>{error}</InlineAlert>}
    </section>
  );
}

/** Folded until asked for, and asks for the password again: there is no undo,
 *  and a session alone may be a borrowed browser. */
function DeleteForm() {
  const session = useSession();
  const router = useNavigate();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="self-start px-1 text-xs text-muted transition-colors hover:text-red-400"
      >
        Delete account…
      </button>
    );
  }

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await session.deleteAccount(String(new FormData(e.currentTarget).get('password') ?? ''));
      router.push('/');
    } catch (err) {
      setError(errorText(err));
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className={cn('flex flex-col gap-4 rounded-lg border p-5', ALERT_STYLES.danger.panel)}
    >
      <div>
        <h3 className={cn('text-sm font-semibold', ALERT_STYLES.danger.text)}>Delete account</h3>
        <p className="mt-1 text-xs text-muted">
          Your lists, everything on them and your ratings go with it, and every browser is signed
          out. This cannot be undone.
        </p>
      </div>

      <label className="flex max-w-xs flex-col gap-1">
        <span className="text-xs font-medium text-muted">Password</span>
        <input
          name="password"
          type="password"
          autoComplete="current-password"
          required
          autoFocus
          className={FIELD}
        />
      </label>

      {error && <InlineAlert>{error}</InlineAlert>}

      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy}
          className="rounded-full bg-red-500/80 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-red-500 disabled:opacity-60"
        >
          {busy ? '…' : 'Delete my account'}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setOpen(false);
            setError(null);
          }}
          className={actionButton({ size: 'md' })}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}
