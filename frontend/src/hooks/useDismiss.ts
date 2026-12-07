/** Closes a popover on a pointer down outside the ref'd element or on
 *  Escape. Put the ref on the wrapper holding both the button and the panel,
 *  so clicking the button to close is not also an outside click. */
'use client';

import { useEffect, useRef } from 'react';

export function useDismiss<T extends HTMLElement>(open: boolean, close: () => void) {
  const inside = useRef<T>(null);
  // Kept in a ref so the listeners are bound once per opening rather than once
  // per render: callers pass a fresh closure every time.
  const latest = useRef(close);

  useEffect(() => {
    latest.current = close;
  });

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!inside.current?.contains(e.target as Node)) latest.current();
    };
    // In the capture phase and marked handled: one Escape closes the nearest
    // thing, this popover, and not also what it was opened over (a selection).
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      latest.current();
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', escape, true);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', escape, true);
    };
  }, [open]);

  return inside;
}
