/** Unified dot-prefixed status capsule (Tier 4) shared by Settings and Admin
 *  surfaces so health, sync, and job statuses speak one visual language. */

import Link from 'next/link';
import { STATUS_STYLES, type StatusTone } from '@/lib/feedback';
import { cn } from '@/lib/utils';

export function StatusPill({
  tone,
  size = 'md',
  href,
  className,
  children,
}: {
  tone: StatusTone;
  size?: 'sm' | 'md';
  href?: string;
  className?: string;
  children: React.ReactNode;
}) {
  const styles = STATUS_STYLES[tone];
  const classes = cn(
    'inline-flex shrink-0 items-center gap-1.5 rounded-full border font-medium transition-colors',
    size === 'sm' ? 'h-[22px] px-2 text-2xs' : 'h-7 px-3 text-xs',
    styles.pill,
    href && styles.hover,
    className,
  );
  const dot = <span className={cn('size-1.5 shrink-0 rounded-full', styles.dot)} aria-hidden />;

  if (href) {
    return (
      <Link href={href} className={classes}>
        {dot}
        {children}
      </Link>
    );
  }
  return (
    <span className={classes}>
      {dot}
      {children}
    </span>
  );
}
