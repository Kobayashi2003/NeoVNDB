/** Root-layout error boundary: Next.js mounts this in place of `layout.tsx`, so
 *  it ships its own dark obsidian styling inline and never flashes a default
 *  white fallback screen. */
'use client';

import { useEffect } from 'react';
import { TriangleAlert } from 'lucide-react';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('root layout failed', error);
  }, [error]);

  return (
    <html lang="en">
      <body
        style={{
          margin: 0,
          minHeight: '100dvh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px 16px',
          backgroundColor: '#0e0e10',
          backgroundImage:
            'radial-gradient(circle at 16% 8%, rgba(52, 52, 58, 0.55) 0%, rgba(14, 14, 16, 0) 46%), radial-gradient(circle at 86% -6%, rgba(29, 185, 84, 0.14) 0%, rgba(14, 14, 16, 0) 42%)',
          color: '#ffffff',
          fontFamily:
            "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Hiragino Sans', 'Yu Gothic UI', 'Noto Sans JP', Roboto, sans-serif",
          WebkitFontSmoothing: 'antialiased',
        }}
      >
        <main style={{ width: '100%', maxWidth: '24rem' }}>
          <div
            role="alert"
            style={{
              position: 'relative',
              overflow: 'hidden',
              width: '100%',
              borderRadius: '14px',
              border: '1px solid rgba(255, 255, 255, 0.06)',
              background: 'rgba(28, 28, 32, 0.78)',
              padding: '40px 24px 32px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
            }}
          >
            <span
              aria-hidden
              style={{
                position: 'absolute',
                inset: '0 0 auto 0',
                height: '1px',
                background:
                  'linear-gradient(90deg, transparent, rgba(248, 113, 113, 0.55), transparent)',
              }}
            />
            <span
              style={{
                display: 'flex',
                width: '48px',
                height: '48px',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: '9999px',
                background: 'rgba(239, 68, 68, 0.08)',
                color: '#f87171',
                boxShadow: 'inset 0 0 0 1px rgba(239, 68, 68, 0.25)',
              }}
            >
              <TriangleAlert size={20} aria-hidden />
            </span>
            <h1 style={{ margin: '16px 0 0', fontSize: '16px', fontWeight: 600 }}>
              NeoVNDB could not start this page
            </h1>
            <p style={{ margin: '6px 0 0', fontSize: '14px', lineHeight: 1.5, color: '#b3b3b3' }}>
              An unexpected layout error interrupted the page. Reloading usually clears it.
            </p>
            {error.digest && (
              <span
                style={{
                  marginTop: '12px',
                  display: 'inline-flex',
                  alignItems: 'center',
                  borderRadius: '9999px',
                  border: '1px solid rgba(255, 255, 255, 0.06)',
                  background: 'rgba(255, 255, 255, 0.04)',
                  padding: '2px 10px',
                  fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                  fontSize: '11px',
                  color: '#86868f',
                }}
              >
                Ref · {error.digest}
              </span>
            )}
            <div
              style={{
                marginTop: '24px',
                display: 'flex',
                flexWrap: 'wrap',
                justifyContent: 'center',
                gap: '8px',
              }}
            >
              <button
                type="button"
                onClick={reset}
                style={{
                  height: '36px',
                  borderRadius: '9999px',
                  border: 'none',
                  background: '#1db954',
                  color: '#0e0e10',
                  padding: '0 20px',
                  fontSize: '14px',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Try again
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{
                  height: '36px',
                  borderRadius: '9999px',
                  border: 'none',
                  background: 'rgba(255, 255, 255, 0.1)',
                  color: '#ffffff',
                  padding: '0 20px',
                  fontSize: '14px',
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                Reload site
              </button>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
