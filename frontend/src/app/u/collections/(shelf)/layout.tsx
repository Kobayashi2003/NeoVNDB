import { Shelf } from '@/components/user/Shelf';

/** Around every collection, so moving between collections keeps the column and
 *  redraws only the collection beside it. */
export default function ShelfLayout({ children }: { children: React.ReactNode }) {
  return <Shelf>{children}</Shelf>;
}
