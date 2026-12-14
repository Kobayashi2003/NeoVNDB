/** Unified region-level error / warning surface (Tier 2):
 *  - `layout="banner"`: full-width compact bar for listing query failures,
 *    partial-data degradation, and admin card-level service outages.
 *  - `layout="panel"`: structured retry or conflict-resolution block for
 *    failed chunks, sub-modules (Recommendations, RelationGraph), and
 *    user-decision notices (cloud sync conflicts). */

import { CircleAlert, TriangleAlert } from 'lucide-react';
import { ALERT_STYLES, type AlertTone } from '@/lib/feedback';
import { cn } from '@/lib/utils';
import { actionButton } from './Field';

export function Callout({
  layout = 'banner',
  tone = 'danger',
  title,
  action,
  onRetry,
  retryLabel = 'Try again',
  align,
  role,
  ariaLabel,
  className,
  style,
  children,
}: {
  layout?: 'banner' | 'panel';
  tone?: AlertTone;
  /** Optional concise heading rendered above `children` in panel layout (or
   *  emphasized ahead of details in banner layout). */
  title?: React.ReactNode;
  /** Custom action buttons; takes precedence over `onRetry`. */
  action?: React.ReactNode;
  /** Convenience retry callback rendered as a unified secondary `Try again` button. */
  onRetry?: () => void;
  retryLabel?: string;
  /** Defaults to `center` for danger panels and `start` for warning panels. */
  align?: 'start' | 'center';
  role?: 'alert' | 'status' | 'region';
  ariaLabel?: string;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}) {
  const styles = ALERT_STYLES[tone];
  const Icon = tone === 'danger' ? CircleAlert : TriangleAlert;
  const resolvedRole = role ?? (tone === 'danger' ? 'alert' : 'status');
  const controls =
    action ??
    (onRetry ? (
      <button
        type="button"
        onClick={onRetry}
        className={actionButton({ tone: 'secondary', size: 'sm', className: 'shrink-0' })}
      >
        {retryLabel}
      </button>
    ) : null);

  if (layout === 'panel') {
    const centered = (align ?? (tone === 'danger' ? 'center' : 'start')) === 'center';
    return (
      <div
        role={resolvedRole}
        aria-label={ariaLabel}
        style={style}
        className={cn(
          'flex flex-col rounded-lg border',
          styles.panel,
          centered
            ? 'items-center justify-center gap-2 px-5 py-6 text-center'
            : 'items-start gap-3 p-4 text-left',
          className,
        )}
      >
        {centered ? (
          <>
            <Icon className={cn('size-[18px] shrink-0', styles.icon)} aria-hidden />
            {title && <p className={cn('text-sm font-semibold', styles.text)}>{title}</p>}
            {children && (
              <div className={cn('text-xs', title ? 'text-muted' : styles.text)}>{children}</div>
            )}
          </>
        ) : title ? (
          <div className="flex w-full flex-col gap-2">
            <div className="flex items-center gap-2">
              <Icon className={cn('size-4 shrink-0', styles.icon)} aria-hidden />
              <p className={cn('text-xs font-semibold', styles.text)}>{title}</p>
            </div>
            {children && <div className="text-xs text-body">{children}</div>}
          </div>
        ) : (
          <div className={cn('flex w-full items-start gap-2 text-xs', styles.text)}>
            <Icon className={cn('mt-0.5 size-4 shrink-0', styles.icon)} aria-hidden />
            {children && <div className="min-w-0 flex-1">{children}</div>}
          </div>
        )}
        {controls && (
          <div className={cn('flex flex-wrap gap-2', centered ? 'mt-1 justify-center' : 'mt-0.5')}>
            {controls}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      role={resolvedRole}
      aria-label={ariaLabel}
      style={style}
      className={cn(
        'flex flex-wrap items-center justify-between gap-2.5 rounded-lg border px-3.5 py-2.5 text-xs',
        styles.surface,
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <Icon className={cn('mt-0.5 size-3.5 shrink-0', styles.icon)} aria-hidden />
        <div className="min-w-0 flex-1 leading-relaxed">
          {title && <span className="font-semibold text-white">{title}</span>}
          {title && children && <span className="mx-1.5 text-white/30">—</span>}
          {children}
        </div>
      </div>
      {controls}
    </div>
  );
}
