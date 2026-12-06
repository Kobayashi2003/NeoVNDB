import { redirect } from 'next/navigation';

/** Legacy entry point; collections now live under /u/collections. */
export default function LegacyUserIndexPage() {
  redirect('/u/collections');
}
