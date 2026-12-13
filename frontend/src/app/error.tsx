/** Render error boundary for any route under the root layout. Uses neutral
 *  copy covering both backend outages and unexpected client/RSC failures, with
 *  a copyable error digest reference chip and a primary retry button. */
'use client';

import { useEffect } from 'react';
import { TriangleAlert } from 'lucide-react';
import { noticeAction } from '@/components/ui/Notice';
import { Trouble } from '@/components/ui/Trouble';

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // The server keeps the detail and hands the browser only a digest; this
    // puts the two ends of that in the same place for whoever is debugging.
    console.error('page failed', error);
  }, [error]);

  return (
    <Trouble
      icon={TriangleAlert}
      title="Something went wrong"
      tone="trouble"
      code={error.digest ? `Ref · ${error.digest}` : undefined}
      copyCode={error.digest}
      action={
        <button type="button" onClick={reset} className={noticeAction(true)}>
          Try again
        </button>
      }
    >
      This page could not be rendered right now. You can try again, or head back to a working page.
    </Trouble>
  );
}
