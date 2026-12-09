/**
 * @file use-viewer-links.ts
 * @description P1813: the signed links the full-screen viewer shows. A link that fails to load is usually one that lapsed while the
 * viewer stayed open: the first error of such a link asks the server for fresh links for the whole message (merged by id). A link that
 * came from such a refetch and still fails, or a refetch that fails or comes back empty, marks that photo failed until Retry.
 */
import { useCallback, useRef, useState } from 'react';
import { forgetMessageMediaUrls, getMessageMediaUrls, type MessageMediaUrl } from '@/app/data/chat-media-service';

export function useViewerLinks(messageId: string, initial: MessageMediaUrl[]) {
  const [items, setItems] = useState(initial);
  const [failedId, setFailedId] = useState<string | null>(null);
  // Every URL a refetch handed out: an error from one of these is not a lapsed link we can fix by asking again.
  const fresh = useRef<Set<string>>(new Set());
  const pending = useRef(false);

  const refetch = useCallback((id: string) => {
    if (pending.current) return;
    pending.current = true;
    forgetMessageMediaUrls(messageId);
    void getMessageMediaUrls(messageId).then(
      (res) => {
        pending.current = false;
        // No fresh link for this photo (none at all, or it was removed meanwhile): asking again would loop on the old link.
        if (!res.items.some((f) => f.id === id)) { setFailedId(id); return; }
        for (const f of res.items) fresh.current.add(f.url);
        setItems((old) => old.map((o) => res.items.find((f) => f.id === o.id) ?? o));
        setFailedId(null);
      },
      () => { pending.current = false; setFailedId(id); },
    );
  }, [messageId]);

  const imageFailed = useCallback((item: MessageMediaUrl) => {
    if (fresh.current.has(item.url)) setFailedId(item.id);
    else refetch(item.id);
  }, [refetch]);

  const retry = useCallback((id: string) => { setFailedId(null); refetch(id); }, [refetch]);

  return { items, failedId, imageFailed, retry };
}
