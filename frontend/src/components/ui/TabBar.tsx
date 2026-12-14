/** A row of mutually exclusive filters, each carrying how many it would show. */
'use client';

import { commas } from '@/lib/format';
import { rowKeys } from '@/lib/rowKeys';
import { pill } from './Pill';

export interface Tab {
  value: string;
  label: string;
  count?: number;
}

export function TabBar({
  tabs,
  active,
  onChange,
}: {
  tabs: Tab[];
  active: string;
  onChange: (value: string) => void;
}) {
  const activeIndex = tabs.findIndex(t => t.value === active);
  const focusable = activeIndex === -1 ? 0 : activeIndex;

  return (
    <div className="flex flex-wrap gap-1" role="tablist" onKeyDown={rowKeys({ choose: true })}>
      {tabs.map((tab, i) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={active === tab.value}
          tabIndex={i === focusable ? 0 : -1}
          onClick={() => onChange(tab.value)}
          className={pill({ tone: active === tab.value ? 'on' : 'quiet', className: 'gap-1.5' })}
        >
          {tab.label}
          {tab.count !== undefined && (
            <span className="tabular-nums text-muted">{commas(tab.count)}</span>
          )}
        </button>
      ))}
    </div>
  );
}
