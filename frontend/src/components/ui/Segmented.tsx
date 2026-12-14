/** Mutually exclusive options in one pill, for scales where every step
 *  should be visible. Options can set their own active colour. */
'use client';

import { cn } from '@/lib/utils';
import { rowKeys } from '@/lib/rowKeys';
import type { Option } from '@/lib/prefOptions';
import { CONTROL_H } from './Pill';

export type { Option };

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  className,
  disabled,
}: {
  value: T;
  options: Option<T>[];
  onChange: (value: T) => void;
  /** Names the group for a screen reader, which cannot read the colours. */
  label: string;
  className?: string;
  /** While what it sets is being saved. */
  disabled?: boolean;
}) {
  const activeIndex = options.findIndex(o => o.value === value);
  const focusable = activeIndex === -1 ? 0 : activeIndex;

  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={rowKeys({ choose: true })}
      className={cn(
        'flex shrink-0 items-stretch overflow-hidden rounded-full border border-white/10',
        CONTROL_H,
        className,
      )}
    >
      {options.map((option, i) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={value === option.value}
          tabIndex={i === focusable ? 0 : -1}
          disabled={disabled}
          onClick={() => onChange(option.value)}
          className={cn(
            'flex flex-1 items-center justify-center whitespace-nowrap px-2.5 text-xs font-medium transition-colors disabled:opacity-50',
            value === option.value
              ? (option.activeClass ?? 'bg-white/20 text-white')
              : 'text-muted enabled:hover:bg-white/10 enabled:hover:text-white',
          )}
        >
          {option.short ? (
            <>
              <span className="sm:hidden">{option.short}</span>
              <span className="hidden sm:inline">{option.label}</span>
            </>
          ) : (
            option.label
          )}
        </button>
      ))}
    </div>
  );
}
