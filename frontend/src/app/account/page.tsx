import { redirect } from 'next/navigation';

/** Legacy account address, now anchored under /settings#account. */
export default function AccountPage() {
  redirect('/settings#account');
}
