/**
 * @file PhotoGrid.tsx
 * @description P1813: the photos of a message, as thumbnails. One photo is a single image up to about 280px wide, two to four a
 * two-column grid, five to ten a three-column grid. Links are asked for when the grid scrolls into view; until they arrive each tile
 * is a neutral box of the photo's own shape. A photo the server no longer holds reads "Removed". A tap opens the full-screen viewer.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { ChatMediaItem } from '@/app/data/chat-mappers';
import { forgetMessageMediaUrls, getMessageMediaUrls, REMOVED_ITEM_TEXT, type MessageMediaUrl } from '@/app/data/chat-media-service';
import { FOCUS_RING } from './chat-kit';
import { PhotoViewer } from './PhotoViewer';

type Links = { state: 'loading' } | { state: 'failed' } | { state: 'ready'; byId: Map<string, MessageMediaUrl> };

/** True once the element has come near the screen (always, where there is no observer). */
function useNear(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const el = ref.current;
    if (near || !el) return;
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '600px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [near, ref]);
  return near;
}

/**
 * The signed links of a message. `reload` asks again (Retry). `imageFailed(url)` is for a thumbnail that did not load, usually
 * because its 120 s link lapsed before a lazy image was fetched. Expired links fail together, so every link in the set that is
 * being replaced is remembered and its errors ignored: the first error asks again once, and only a link from the new set failing
 * gives up into the failed state.
 */
function useLinks(messageId: string, wanted: boolean) {
  const [links, setLinks] = useState<Links>({ state: 'loading' });
  const [round, setRound] = useState(0);
  const refetched = useRef(false);
  const replaced = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!wanted) return;
    let cancelled = false;
    getMessageMediaUrls(messageId).then(
      (res) => !cancelled && setLinks({ state: 'ready', byId: new Map(res.items.map((i) => [i.id, i])) }),
      () => !cancelled && setLinks({ state: 'failed' }),
    );
    return () => { cancelled = true; };
  }, [messageId, wanted, round]);
  const reload = () => { refetched.current = false; forgetMessageMediaUrls(messageId); setLinks({ state: 'loading' }); setRound((n) => n + 1); };
  const imageFailed = (url: string) => {
    if (replaced.current.has(url)) return;
    if (refetched.current) { setLinks({ state: 'failed' }); return; }
    refetched.current = true;
    if (links.state === 'ready') for (const l of links.byId.values()) replaced.current.add(l.thumbUrl);
    forgetMessageMediaUrls(messageId);
    setRound((n) => n + 1);
  };
  return { links, reload, imageFailed };
}

const COLUMNS = (n: number) => (n === 1 ? '' : n <= 4 ? 'grid grid-cols-2 max-w-[280px]' : 'grid grid-cols-3 max-w-[320px]');

export function PhotoGrid({ messageId, items }: { messageId: string; items: ChatMediaItem[] }) {
  useLanguage();
  const root = useRef<HTMLDivElement>(null);
  const near = useNear(root);
  const { links, reload, imageFailed } = useLinks(messageId, near);
  const [viewing, setViewing] = useState<number | null>(null);
  const total = items.length;
  const single = total === 1;

  // The viewer walks the photos that still exist, in order.
  const present = links.state === 'ready' ? items.flatMap((it) => links.byId.get(it.id) ?? []) : [];
  const openAt = (i: number) => {
    if (links.state !== 'ready') return;
    const at = present.findIndex((p) => p.id === items[i]?.id);
    if (at >= 0) setViewing(at);
  };

  return (
    <div>
    <div ref={root} data-testid="photo-grid" className={cn('mt-1 gap-1', COLUMNS(total))}>
      {items.map((item, i) => {
        const link = links.state === 'ready' ? links.byId.get(item.id) : undefined;
        const shape = single
          ? { aspectRatio: `${item.width} / ${item.height}`, width: 'min(100%, 280px)', maxHeight: 360 }
          : { aspectRatio: '1 / 1' };
        if (links.state === 'ready' && !link) {
          return (
            <div key={item.id} style={shape} className="flex items-center justify-center rounded-lg bg-gray-100 px-1 text-center text-xs text-muted-foreground">
              {REMOVED_ITEM_TEXT}
            </div>
          );
        }
        return (
          <button
            key={item.id}
            type="button"
            aria-label={t`Open photo ${i + 1} of ${total}`}
            onClick={() => openAt(i)}
            style={shape}
            className={cn('relative block overflow-hidden rounded-lg bg-gray-100', links.state === 'ready' ? 'cursor-pointer' : 'cursor-default', FOCUS_RING)}
          >
            {link && <img src={link.thumbUrl} alt="" loading="lazy" onError={() => imageFailed(link.thumbUrl)} className="h-full w-full object-cover" />}
          </button>
        );
      })}
      {viewing !== null && <PhotoViewer messageId={messageId} items={present} start={viewing} onClose={() => setViewing(null)} />}
    </div>
    {links.state === 'failed' && (
      <div className="mt-1 flex items-center gap-3">
        <p className="text-sm text-muted-foreground"><Trans>Couldn&apos;t load photos.</Trans></p>
        <Button type="button" onClick={reload} className="h-10">
          <Trans>Retry</Trans>
        </Button>
      </div>
    )}
    </div>
  );
}
