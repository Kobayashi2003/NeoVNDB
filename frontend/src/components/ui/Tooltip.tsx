/** A label on hover, focus and tap (`title` is slow and unreachable by
 *  touch). Portalled to the body to escape scroll clipping; closes on scroll,
 *  so its position is set once when it opens. */
'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { cn } from '@/lib/utils';

export function Tooltip({
  label,
  className,
  children,
}: {
  label: React.ReactNode;
  className?: string;
  children: React.ReactNode;
}) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);
  const tipRef = useRef<HTMLSpanElement>(null);

  const show = useCallback(() => {
    const box = ref.current?.getBoundingClientRect();
    if (box) setAt({ x: box.left + box.width / 2, y: box.top });
  }, []);
  const hide = useCallback(() => setAt(null), []);

  useLayoutEffect(() => {
    const el = tipRef.current;
    if (!at || !el) return;
    const pad = 8;
    const half = el.getBoundingClientRect().width / 2;
    const minX = half + pad;
    const maxX = Math.max(minX, window.innerWidth - half - pad);
    el.style.left = `${Math.min(Math.max(at.x, minX), maxX)}px`;
  }, [at]);

  useEffect(() => {
    if (!at) return;
    // A touch on this one is not one elsewhere. React runs this effect before
    // the opening touch reaches the window, so that touch came here too and
    // closed what it had just opened.
    const away = (e: TouchEvent) => {
      if (!ref.current?.contains(e.target as Node)) hide();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') hide();
    };
    window.addEventListener('scroll', hide, true);
    window.addEventListener('touchstart', away);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('touchstart', away);
      window.removeEventListener('keydown', onKey);
    };
  }, [at, hide]);

  if (label === null || label === undefined || label === '') return <>{children}</>;

  return (
    <span
      ref={ref}
      className={cn('inline-flex', className)}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onTouchStart={show}
    >
      {children}
      {at &&
        createPortal(
          <span
            ref={tipRef}
            role="tooltip"
            style={{ left: at.x, top: at.y }}
            className="pointer-events-none fixed z-60 -mt-1.5 max-w-[min(20rem,90vw)] -translate-x-1/2 -translate-y-full rounded border border-white/10 bg-black/90 px-1.5 py-0.5 text-2xs leading-tight text-body shadow-lg"
          >
            {label}
          </span>,
          document.body,
        )}
    </span>
  );
}
