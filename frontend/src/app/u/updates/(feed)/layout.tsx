import { UpdatesFrame } from '@/components/updates/UpdatesFrame';

/** Around every update feed, so switching sources keeps the left column in
 *  place and redraws only the timeline beside it. */
export default function UpdatesFeedLayout({ children }: { children: React.ReactNode }) {
  return <UpdatesFrame>{children}</UpdatesFrame>;
}
