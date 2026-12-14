/** Monospace reference pill used inside Notice cards for error digests or
 *  HTTP status codes, with optional one-click copy. */
'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

export function RefChip({
  label,
  copyValue,
  className,
}: {
  label: string;
  /** When set, shows a compact Copy button that copies this value. */
  copyValue?: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (timer.current !== null) window.clearTimeout(timer.current);
    };
  }, []);

  async function copy() {
    if (!copyValue || typeof navigator === 'undefined' || !navigator.clipboard?.writeText) return;
    try {
      await navigator.clipboard.writeText(copyValue);
      if (!mounted.current) return;
      setCopied(true);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (mounted.current) setCopied(false);
      }, 1400);
    } catch {
      // Clipboard may be unavailable in restricted contexts; fail quietly.
    }
  }

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border border-white/[0.06] bg-white/[0.04] px-2.5 py-0.5 font-mono text-2xs text-subtle',
        className,
      )}
    >
      <span>{label}</span>
      {copyValue && (
        <button
          type="button"
          onClick={() => void copy()}
          className="rounded px-1.5 py-0.5 font-sans text-2xs text-muted transition-colors hover:bg-white/10 hover:text-white"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      )}
    </span>
  );
}
