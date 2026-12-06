import { UpdatesFrame } from '@/components/updates/UpdatesFrame';

/** Around every update feed, so switching sources keeps the left column in
 *  place and redraws only the timeline beside it. */
export default function UpdatesFeedLayout({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex w-full max-w-page flex-col px-4 py-6 pb-12 lg:h-[calc(100vh-var(--header-h,0px))] lg:overflow-hidden lg:py-0">
      <UpdatesFrame>{children}</UpdatesFrame>
    </main>
  );
}
