import { redirect } from 'next/navigation';

/** Legacy account address, now consolidated under /settings?tab=account. */
export default function AccountPage() {
  redirect('/settings?tab=account');
}
