import { notFound, redirect } from 'next/navigation';
import { withParams } from '@/lib/href';

/** Legacy single-collection path; redirects to /u/collections/[id] preserving query params. */
export default async function LegacyCollectionPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { id } = await params;
  const list = Number(id);
  if (!Number.isInteger(list) || list < 1) notFound();
  const query = await searchParams;
  redirect(withParams(`/u/collections/${list}`, query, {}));
}
