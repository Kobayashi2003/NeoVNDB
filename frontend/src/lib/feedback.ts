/** Unified semantic tokens for errors, warnings, access gates, and status
 *  indicators across the site. Every feedback primitive (Notice, Callout,
 *  InlineAlert, StatusPill) reads from this single table so no component
 *  hand-rolls ad-hoc red/amber shades. */

export type AlertTone = 'danger' | 'warning';
export type NoticeTone = 'plain' | 'trouble';
export type StatusTone = 'active' | 'warning' | 'danger' | 'muted';

/** Shared surface, border, icon, and foreground styles for alert primitives. */
export const ALERT_STYLES: Record<
  AlertTone,
  {
    surface: string;
    panel: string;
    box: string;
    text: string;
    title: string;
    icon: string;
  }
> = {
  danger: {
    surface: 'border-red-500/25 bg-red-500/[0.08] text-red-300',
    panel: 'border-red-500/25 bg-red-500/[0.06]',
    box: 'border-red-500/25 bg-red-500/[0.08] text-red-300',
    text: 'text-red-300',
    title: 'text-red-300',
    icon: 'text-red-400',
  },
  warning: {
    surface: 'border-amber-500/30 bg-amber-500/[0.08] text-amber-200',
    panel: 'border-amber-500/30 bg-amber-500/[0.08]',
    box: 'border-amber-500/30 bg-amber-500/[0.08] text-amber-200',
    text: 'text-amber-200',
    title: 'text-amber-200',
    icon: 'text-amber-400',
  },
};

/** Ring badge and top hairline glow for full-page / in-page Notice cards. */
export const NOTICE_STYLES: Record<NoticeTone, { ring: string; glow: string }> = {
  plain: {
    ring: 'bg-accent/10 text-accent ring-accent/25',
    glow: 'before:via-accent/45',
  },
  trouble: {
    ring: 'bg-red-500/[0.08] text-red-400 ring-red-500/25',
    glow: 'before:via-red-400/55',
  },
};

/** Dot and pill styles for compact StatusPill indicators (Settings, Admin). */
export const STATUS_STYLES: Record<StatusTone, { pill: string; hover: string; dot: string }> = {
  active: {
    pill: 'border-accent/25 bg-accent/10 text-accent',
    hover: 'hover:bg-accent/20',
    dot: 'bg-accent',
  },
  warning: {
    pill: 'border-amber-500/30 bg-amber-500/[0.08] text-amber-200',
    hover: 'hover:bg-amber-500/20',
    dot: 'bg-amber-400',
  },
  danger: {
    pill: 'border-red-500/25 bg-red-500/[0.08] text-red-300',
    hover: 'hover:bg-red-500/20',
    dot: 'bg-red-400',
  },
  muted: {
    pill: 'border-white/10 bg-white/[0.04] text-muted',
    hover: 'hover:bg-white/10 hover:text-white',
    dot: 'bg-subtle',
  },
};

/** Shared invalid-input ring for validated text inputs and textareas. */
export const FIELD_ERROR = 'border-red-500/50 outline-none focus:ring-2 focus:ring-red-500/20';
