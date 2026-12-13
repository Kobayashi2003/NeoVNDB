/** Compact in-section sign-in prompt for signed-out readers on the single-page
 *  /settings view: keeps the section rhythm tight instead of stacking multiple
 *  full-height Notice screens down one scrollable page. */
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import { actionButton } from '@/components/ui/Field';
import { surface } from '@/components/ui/Surface';

export function SectionSignIn({
  next,
  icon: Icon,
  title,
  children,
}: {
  next: string;
  icon: LucideIcon;
  title: string;
  children: React.ReactNode;
}) {
  const carry = `?next=${encodeURIComponent(next)}`;
  return (
    <div
      className={surface('flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between')}
    >
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-accent/10 text-accent ring-1 ring-accent/25">
          <Icon className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-semibold text-white">{title}</p>
          <p className="mt-0.5 text-xs text-muted">{children}</p>
        </div>
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Link href={`/login${carry}`} className={actionButton({ tone: 'primary', size: 'sm' })}>
          Sign in
        </Link>
        <Link
          href={`/register${carry}`}
          className={actionButton({ tone: 'secondary', size: 'sm' })}
        >
          Create an account
        </Link>
      </div>
    </div>
  );
}
