/** The rounded search field that searches on submit, not per keystroke: a
 *  list page's, a collection's and the header's. What differs between them
 *  goes in `before` (a label) and `after` (a clear link). */
'use client';

import { useEffect, useRef } from 'react';
import { Search } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FIELD_FOCUS_WITHIN } from './Field';
import { CONTROL_H } from './Pill';

export function SearchPill({
  name,
  initial = '',
  label,
  placeholder = 'Search',
  onSearch,
  autoFocus,
  role,
  className,
  before,
  after,
}: {
  name: string;
  initial?: string;
  label: string;
  placeholder?: string;
  onSearch: (term: string) => void;
  autoFocus?: boolean;
  role?: 'search';
  className?: string;
  before?: React.ReactNode;
  after?: React.ReactNode;
}) {
  const inputRef = useRef<HTMLInputElement>(null);

  // Sync URL-driven changes without remounting `<input>` so keyboard focus is
  // preserved across submissions.
  useEffect(() => {
    if (inputRef.current) inputRef.current.value = initial;
  }, [initial]);

  return (
    <form
      role={role}
      onSubmit={e => {
        e.preventDefault();
        onSearch(String(new FormData(e.currentTarget).get(name) ?? ''));
      }}
      className={cn(
        'flex min-w-0 items-center gap-2 rounded-full border border-white/10 bg-surface px-3 transition-colors hover:bg-surface-hover',
        FIELD_FOCUS_WITHIN,
        // Inside a stuck StickyBar island the outer island carries the frosted
        // capsule & focus ring, so this dissolves its inner chrome cleanly.
        'in-data-stuck:border-transparent in-data-stuck:bg-transparent in-data-stuck:hover:bg-transparent in-data-stuck:focus-within:border-transparent in-data-stuck:focus-within:ring-0',
        CONTROL_H,
        className,
      )}
    >
      {before}
      <Search className="icon-text size-3.5 shrink-0 text-muted" aria-hidden />
      <input
        ref={inputRef}
        name={name}
        type="search"
        defaultValue={initial}
        autoFocus={autoFocus}
        placeholder={placeholder}
        aria-label={label}
        className="h-full min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted"
      />
      {after}
    </form>
  );
}
