import { redirect } from 'next/navigation';
import { settingsSectionHref } from '@/lib/settings';

/** Legacy account address, now anchored under /settings#account. */
export default function AccountPage() {
  redirect(settingsSectionHref('account'));
}
