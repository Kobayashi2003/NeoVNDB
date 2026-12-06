import { Shelf } from '@/components/user/Shelf';

/** Around every collection, so moving between collections keeps the column and
 *  redraws only the collection beside it. */
export default function ShelfLayout({ children }: { children: React.ReactNode }) {
  return (
    // From lg up the page is a viewport-high box whose columns scroll on their
    // own, so its own vertical padding moves into the columns.
    <main className="mx-auto flex w-full max-w-page flex-col px-4 py-6 pb-12 lg:h-[calc(100vh-var(--header-h,0px))] lg:overflow-hidden lg:py-0">
      <Shelf>{children}</Shelf>
    </main>
  );
}
