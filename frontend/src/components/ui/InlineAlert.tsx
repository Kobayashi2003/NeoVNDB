/** Unified inline error / warning primitive (Tier 3) anchored inside forms,
 *  popover menus, floating action bars, and next to tight controls:
 *  - `variant="box"` (default): soft semantic border + subtle tinted fill with
 *    a leading icon, separating errors cleanly from inputs and menu rows.
 *  - `variant="compact"`: frameless icon + text for tight inline slots such as
 *    field validation hints and RatingStars. */

import { CircleAlert, TriangleAlert } from 'lucide-react';
import { ALERT_STYLES, type AlertTone } from '@/lib/feedback';
import { cn } from '@/lib/utils';

export function InlineAlert({
  variant = 'box',
  tone = 'danger',
  as = variant === 'box' ? 'div' : 'p',
  role,
  icon = true,
  className,
  children,
}: {
  variant?: 'box' | 'compact';
  tone?: AlertTone;
  as?: 'div' | 'p' | 'span';
  /** Defaults to assertive `alert` for danger and polite `status` for warnings. */
  role?: 'alert' | 'status';
  /** Set false only for ultra-narrow micro slots where an icon would crowd. */
  icon?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  const styles = ALERT_STYLES[tone];
  const Icon = tone === 'danger' ? CircleAlert : TriangleAlert;
  const Tag = as;

  return (
    <Tag
      role={role ?? (tone === 'danger' ? 'alert' : 'status')}
      className={cn(
        variant === 'box'
          ? cn(
              'flex items-start gap-2 rounded-lg border px-3 py-2 text-xs leading-relaxed',
              styles.surface,
            )
          : cn(
              as === 'span' ? 'inline-flex' : 'flex',
              'items-center gap-1.5 text-xs leading-relaxed',
              styles.text,
            ),
        className,
      )}
    >
      {icon && (
        <Icon
          className={cn('shrink-0', variant === 'box' ? 'mt-0.5 size-3.5' : 'size-3', styles.icon)}
          aria-hidden
        />
      )}
      <span className="min-w-0">{children}</span>
    </Tag>
  );
}
