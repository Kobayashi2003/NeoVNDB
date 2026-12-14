/** Sign-in and sign-up in one form. The service's error messages are shown
 *  as written (it deliberately doesn't say which of name or password was
 *  wrong). */
'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { errorText, RULES } from '@/lib/user';
import { useNavigate } from '@/hooks/useNavigate';
import { useSession } from '@/hooks/useSession';
import { actionButton, field } from '@/components/ui/Field';
import { InlineAlert } from '@/components/ui/InlineAlert';
import { surface } from '@/components/ui/Surface';

/** These two, which are no place to arrive already signed in. */
const AUTH = new Set(['/login', '/register']);

/** Where to go afterwards: only a path on this site (an off-site `next`
 *  would be an open redirect), and never back to this page. The URL parser
 *  decides, since browsers read `/\host` and `/<tab>/host` as `//host`. */
function safe(next: string | undefined): string | null {
  if (!next?.startsWith('/')) return null;
  const here = 'http://here.invalid';
  let url: URL;
  try {
    url = new URL(next, here);
  } catch {
    return null;
  }
  if (url.origin !== here || AUTH.has(url.pathname.replace(/\/+$/, ''))) return null;
  return url.pathname + url.search + url.hash;
}

export function AuthForm({ mode, next }: { mode: 'login' | 'register'; next?: string }) {
  const session = useSession();
  const router = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const registering = mode === 'register';
  const carry = safe(next);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busyRef.current) return;
    busyRef.current = true;
    const form = new FormData(e.currentTarget);
    const username = String(form.get('username') ?? '');
    const password = String(form.get('password') ?? '');

    setBusy(true);
    setError(null);
    try {
      if (registering) {
        await session.signUp(username, password, String(form.get('email') ?? ''));
      } else {
        await session.signIn(username, password);
      }
      // FollowSession (hooks/useViewer.tsx) refreshes the root layout's viewer
      // mask once the session flips to signed in; here we only move on.
      router.push(carry ?? '/');
    } catch (err) {
      setError(errorText(err));
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className={surface('flex w-full max-w-sm flex-col gap-4 p-6')}>
      <div>
        <h1 className="text-lg font-bold">{registering ? 'Create an account' : 'Sign in'}</h1>
        <p className="mt-1 text-xs text-muted">
          {registering
            ? 'An account holds the lists you keep. Nothing else about you is stored.'
            : 'To reach the lists you keep.'}
        </p>
      </div>

      <Field
        name="username"
        label="Username"
        autoComplete="username"
        hint={registering ? RULES.username : undefined}
        required
      />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete={registering ? 'new-password' : 'current-password'}
        hint={registering ? RULES.password : undefined}
        required
      />
      {registering && (
        <Field
          name="email"
          label="Email"
          type="email"
          autoComplete="email"
          hint="Optional, and unused today -- there is nothing here that sends mail."
        />
      )}

      {error && <InlineAlert>{error}</InlineAlert>}

      <button
        type="submit"
        disabled={busy}
        className={actionButton({ tone: 'primary', size: 'md', className: 'disabled:opacity-60' })}
      >
        {busy ? '…' : registering ? 'Create account' : 'Sign in'}
      </button>

      <p className="text-xs text-muted">
        {registering ? 'Already have an account? ' : 'No account yet? '}
        <Link
          href={`${registering ? '/login' : '/register'}${carry ? `?next=${encodeURIComponent(carry)}` : ''}`}
          className="text-accent transition-colors hover:underline coarse:py-1"
        >
          {registering ? 'Sign in' : 'Create one'}
        </Link>
      </p>
    </form>
  );
}

function Field({
  name,
  label,
  hint,
  ...rest
}: { name: string; label: string; hint?: string } & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs font-medium text-muted">{label}</span>
      <input name={name} className={field()} {...rest} />
      {hint && <span className="text-2xs text-muted">{hint}</span>}
    </label>
  );
}
