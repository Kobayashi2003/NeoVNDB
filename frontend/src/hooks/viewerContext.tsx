/** Pure context holding the viewer's all-ages mask state from the root layout.
 *  Kept separate from useViewer.tsx (which mounts session/site sync) so hooks
 *  like usePrefs can read mask state without creating a cycle with useSession. */
'use client';

import { createContext, useContext } from 'react';
import type { Viewer } from '@/lib/api';

export const ViewerContext = createContext<Viewer>({ masked: false, reason: null });

export function useViewer(): Viewer {
  return useContext(ViewerContext);
}
