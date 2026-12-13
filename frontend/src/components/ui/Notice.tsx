/** What a page or a part of one shows in place of what it would hold: signed
 *  out, not found, failed, nothing yet (Tier 1 StateCard). One card, centred
 *  in the room it is given, with a subtle semantic top glow and optional
 *  reference chip so every blocking state reads consistently across the site. */
import type { LucideIcon } from 'lucide-react';
import { NOTICE_STYLES, type NoticeTone } from '@/lib/feedback';
import { cn } from '@/lib/utils';
import { actionButton } from './Field';
import { RefChip } from './RefChip';
import { surface } from './Surface';

export function Notice({
  icon: Icon,
  title,
  tone = 'plain',
  code,
  copyCode,
  actions,
  className,
  page = false,
  children,
}: {
  icon: LucideIcon;
  title: string;
  /** It is the whole page, so its title is the page's h1. */
  page?: boolean;
  /** `trouble` when something failed rather than is simply absent. */
  tone?: NoticeTone;
  /** Optional technical reference label (e.g. `Ref · 283725502` or `HTTP 404 · Not found`). */
  code?: string;
  /** Raw string copied when the reader clicks Copy on `code`. */
  copyCode?: string;
  /** Links or buttons made with `noticeAction`. */
  actions?: React.ReactNode;
  /** Sizes the room it centres in; a page-sized one by default. */
  className?: string;
  children?: React.ReactNode;
}) {
  const Heading = page ? 'h1' : 'h2';
  const styles = NOTICE_STYLES[tone];

  return (
    <div className={cn('flex w-full items-center justify-center py-8 sm:min-h-[50dvh]', className)}>
      <div
        role={tone === 'trouble' ? 'alert' : undefined}
        className={surface(
          cn(
            'relative flex w-full max-w-sm flex-col items-center overflow-hidden rounded-xl px-6 py-10 text-center',
            'before:pointer-events-none before:absolute before:inset-x-0 before:top-0 before:h-px before:bg-gradient-to-r before:from-transparent before:to-transparent',
            styles.glow,
          ),
        )}
      >
        <span
          className={cn(
            'flex size-12 items-center justify-center rounded-full ring-1',
            styles.ring,
          )}
        >
          <Icon className="size-5" aria-hidden />
        </span>
        <Heading className="mt-4 text-base font-semibold">{title}</Heading>
        {children && <div className="mt-1.5 text-sm text-muted">{children}</div>}
        {code && <RefChip label={code} copyValue={copyCode} className="mt-3" />}
        {actions && (
          <div className="mt-6 flex w-full flex-col gap-2 sm:w-auto sm:flex-row sm:flex-wrap sm:justify-center">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
}

/** A notice's way on: the one to take first is `primary`. */
export function noticeAction(primary = false) {
  return actionButton({
    tone: primary ? 'primary' : 'secondary',
    size: 'md',
    className: 'px-5 text-center',
  });
}
