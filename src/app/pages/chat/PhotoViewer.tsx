/**
 * @file PhotoViewer.tsx
 * @description P1813: the full-screen look at the photos of one message. Previous / Next buttons, the arrow keys and a swipe move
 * between them, Escape and the Close button leave, and "N / M" says where you are. A lapsed link is refreshed (see use-viewer-links);
 * a photo that still will not load says so and offers Retry. Focus returns to where it was, Tab stays inside, the page does not scroll.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { t } from '@lingui/core/macro';
import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import type { MessageMediaUrl } from '@/app/data/chat-media-service';
import { FOCUS_RING } from './chat-kit';
import { useViewerLinks } from './use-viewer-links';

const OVERLAY_BUTTON = 'absolute flex h-10 w-10 items-center justify-center rounded-full bg-black/60 text-white ring-1 ring-white/40 [@media(hover:hover)]:hover:bg-black/80';
const SWIPE_PX = 50;

interface Props {
  messageId: string;
  items: MessageMediaUrl[];
  /** The index (into `items`) to open on. */
  start?: number;
  onClose: () => void;
}

/** Remember the focused element and lock page scroll while mounted; undo both on unmount. */
function useModalHold() {
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, []);
}

function trapTab(e: KeyboardEvent, dialog: HTMLElement | null) {
  const nodes = Array.from(dialog?.querySelectorAll<HTMLElement>('button') ?? []);
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (!first || !last) return;
  const active = document.activeElement;
  if (e.shiftKey && (active === first || !dialog?.contains(active))) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (active === last || !dialog?.contains(active))) { e.preventDefault(); first.focus(); }
}

export function PhotoViewer({ messageId, items: initial, start = 0, onClose }: Props) {
  useLanguage();
  const { items, isFailed, imageFailed, retry } = useViewerLinks(messageId, initial);
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), Math.max(initial.length - 1, 0)));
  const touchX = useRef<number | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  const count = items.length;
  useModalHold();

  const go = useCallback((delta: number) => setIndex((i) => Math.min(Math.max(i + delta, 0), Math.max(count - 1, 0))), [count]);

  // The caller's onClose may be a new function each render: held in a ref, so a re-render of the chat behind the viewer
  // neither re-binds the keys nor moves focus back to Close.
  const closeViewer = useRef(onClose);
  closeViewer.current = onClose;
  useEffect(() => {
    close.current?.focus();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeViewer.current();
      else if (e.key === 'ArrowLeft') go(-1);
      else if (e.key === 'ArrowRight') go(1);
      else if (e.key === 'Tab') trapTab(e, dialog.current);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [go]);

  const current = items[index];
  if (!current) return null;
  const failed = isFailed(current.id);
  return createPortal(
    <div
      ref={dialog}
      role="dialog"
      aria-modal="true"
      aria-label={t`Photo viewer`}
      data-testid="photo-viewer"
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black px-2 py-16 sm:px-14"
      onTouchStart={(e) => { touchX.current = e.touches[0]?.clientX ?? null; }}
      onTouchEnd={(e) => {
        const from = touchX.current;
        touchX.current = null;
        const to = e.changedTouches[0]?.clientX;
        if (from === null || to === undefined) return;
        if (to - from > SWIPE_PX) go(-1);
        else if (from - to > SWIPE_PX) go(1);
      }}
    >
      {failed ? (
        <div className="flex flex-col items-center gap-3 text-white">
          <p><Trans>Couldn&apos;t load this photo.</Trans></p>
          <Button type="button" onClick={() => retry(current.id)} className="h-10">
            <Trans>Retry</Trans>
          </Button>
        </div>
      ) : (
        <img key={current.url} src={current.url} alt={t`${index + 1} of ${count}`} className="max-h-full max-w-full object-contain" onError={() => imageFailed(current)} />
      )}
      <button ref={close} type="button" aria-label={t`Close`} onClick={onClose} className={cn(OVERLAY_BUTTON, 'right-3 top-3', FOCUS_RING)}>
        <X className="h-5 w-5" aria-hidden="true" />
      </button>
      {index > 0 && (
        <button type="button" aria-label={t`Previous photo`} onClick={() => go(-1)} className={cn(OVERLAY_BUTTON, 'left-3 top-1/2 -translate-y-1/2', FOCUS_RING)}>
          <ChevronLeft className="h-6 w-6" aria-hidden="true" />
        </button>
      )}
      {index < count - 1 && (
        <button type="button" aria-label={t`Next photo`} onClick={() => go(1)} className={cn(OVERLAY_BUTTON, 'right-3 top-1/2 -translate-y-1/2', FOCUS_RING)}>
          <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </button>
      )}
      <p className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded-full bg-black/50 px-3 py-1 text-sm text-white" aria-live="polite">
        {index + 1} / {count}
      </p>
    </div>,
    document.body,
  );
}
