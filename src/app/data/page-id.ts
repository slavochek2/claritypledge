/**
 * @file page-id.ts
 * @description The id in a story or point address: the row's own id, or a short code ("st7") to look up through the
 * offline read cache. Shared by both pages (moved out of them, P1848).
 */
import { readThrough } from '@/lib/offline-read-cache';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The row's id, null for "no such code", or 'offline'. `onLate`: the answer came after 'offline' was returned. */
export async function resolvePageId(
  type: 'story-slug' | 'point-slug',
  id: string,
  resolve: (code: string) => Promise<string | null>,
  onLate: (id: string | null) => void,
): Promise<string | null> {
  if (UUID_RE.test(id)) return id;
  // late: resolves to an id and redirects; the page's own read carries the strip.
  const read = await readThrough(type, id, () => resolve(id), { onLate });
  return read.source === 'offline' ? 'offline' : read.data;
}
