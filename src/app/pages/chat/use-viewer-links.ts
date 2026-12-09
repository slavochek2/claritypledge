/**
 * @file use-viewer-links.ts
 * @description P1813: the signed links the full-screen viewer shows. A link that fails to load is usually one that lapsed while the
 * viewer stayed open: the first error of such a link asks the server for fresh links for the whole message (merged by id). A link that
 * came from such a refetch and still fails, or a refetch that fails or has no link for that photo, marks that photo failed until Retry.
 * Each photo keeps its own failed mark, and a photo that fails while a refetch is already on its way waits for that answer.
 */
import { useCallback, useRef, useState } from 'react';
import { forgetMessageMediaUrls, getMessageMediaUrls, type MessageMediaUrl } from '@/app/data/chat-media-service';

export function useViewerLinks(messageId: string, initial: MessageMediaUrl[]) {
  const [items, setItems] = useState(initial);
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  // Every URL a refetch handed out: an error from one of these is not a lapsed link we can fix by asking again.
  const fresh = useRef<Set<string>>(new Set());
  // The photos waiting on the refetch in flight (at most one refetch at a time); each is settled by its answer.
  const waiting = useRef<Set<string>>(new Set());
  const pending = useRef(false);

  const mark = useCallback((add: string[], clear: string[] = []) => {
    setFailed((prev) => {
      const next = new Set(prev);
      for (const id of clear) next.delete(id);
      for (const id of add) next.add(id);
      return next;
    });
  }, []);

  const refetch = useCallback((id: string) => {
    waiting.current.add(id);
    if (pending.current) return;
    pending.current = true;
    forgetMessageMediaUrls(messageId);
    const settle = () => {
      pending.current = false;
      const ids = [...waiting.current];
      waiting.current.clear();
      return ids;
    };
    void getMessageMediaUrls(messageId).then(
      (res) => {
        const ids = settle();
        for (const f of res.items) fresh.current.add(f.url);
        setItems((old) => old.map((o) => res.items.find((f) => f.id === o.id) ?? o));
        // No fresh link for a photo (none at all, or it was removed meanwhile): asking again would loop on the old link.
        const missing = ids.filter((w) => !res.items.some((f) => f.id === w));
        mark(missing, ids);
      },
      () => mark(settle()),
    );
  }, [messageId, mark]);

  const imageFailed = useCallback((item: MessageMediaUrl) => {
    if (fresh.current.has(item.url)) mark([item.id]);
    else refetch(item.id);
  }, [mark, refetch]);

  const retry = useCallback((id: string) => {
    mark([], [id]);
    refetch(id);
  }, [mark, refetch]);

  const isFailed = useCallback((id: string) => failed.has(id), [failed]);

  return { items, isFailed, imageFailed, retry };
}
