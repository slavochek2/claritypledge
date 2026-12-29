/**
 * P1888: a public story, point or video that Support recommends, as the app's own card. Read with the viewer's own
 * access, and only once it is on screen. A card that cannot load says so (`onFail`) and the answer shows its link button instead.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useEffect, useState } from 'react';
import { Play } from 'lucide-react';
import { FeedPointCard } from '@/app/components/feed/feed-point-card';
import { FeedStoryCard } from '@/app/components/feed/feed-story-card';
import { loadAttachment, type Shareable } from '@/app/data/chat-ui-helpers';
import { HIDE_CARD_CHROME } from '@/app/pages/chat/AttachmentCard';
import { AttachmentSkeleton } from '@/app/pages/chat/AttachmentSkeleton';
import { FOCUS_RING } from '@/app/pages/chat/chat-kit';
import { useOnScreen } from '@/app/pages/chat/use-live-point';
import { cn } from '@/lib/utils';
import { videoPicture, type SupportCardLink } from './support-link-kind';

export const CARD_TIMEOUT_MS = 8_000;

function VideoCard({ card, onFail }: { card: SupportCardLink; onFail: () => void }) {
  const [shown, setShown] = useState(false);
  const [box, setBox] = useState<HTMLAnchorElement | null>(null);
  const onScreen = useOnScreen(box);
  useEffect(() => {
    if (shown || !onScreen) return;
    const timer = setTimeout(onFail, navigator.onLine === false ? 0 : CARD_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [shown, onScreen]); // eslint-disable-line react-hooks/exhaustive-deps -- onFail only sets a flag
  return (
    <a
      ref={setBox}
      href={card.link.to}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="support-card-video"
      className={cn('block w-full max-w-md overflow-hidden rounded-xl border bg-background', FOCUS_RING)}
    >
      <span className="relative block bg-black">
        <img src={videoPicture(card.id)} alt="" width={640} height={360} className="aspect-video w-full object-cover" onLoad={() => setShown(true)} onError={onFail} />
        <span aria-hidden="true" className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-14 w-14 items-center justify-center rounded-full bg-black/75 shadow-lg ring-2 ring-white/80">
            <Play className="h-6 w-6 translate-x-0.5 fill-white text-white" />
          </span>
        </span>
      </span>
      <span className="block px-4 py-3 text-[15px] font-medium leading-[22px] text-foreground">{card.link.label}</span>
    </a>
  );
}

function ItemCard({ card, kind, viewerId, onFail }: { card: SupportCardLink; kind: 'story' | 'point'; viewerId: string; onFail: () => void }) {
  useLanguage();
  const [item, setItem] = useState<Shareable | null>(null);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const onScreen = useOnScreen(box);
  const [wanted, setWanted] = useState(false);
  if (onScreen && !wanted) setWanted(true);

  useEffect(() => {
    if (!wanted) return;
    if (navigator.onLine === false) {
      onFail();
      return;
    }
    let live = true;
    const settle = (found: Shareable | null) => {
      if (!live) return;
      live = false;
      if (found?.story || found?.point) setItem(found);
      else onFail();
    };
    const timer = setTimeout(() => settle(null), CARD_TIMEOUT_MS);
    loadAttachment(kind, card.id, viewerId).then(settle, () => settle(null));
    return () => { live = false; clearTimeout(timer); };
  }, [wanted, kind, card.id, viewerId]); // eslint-disable-line react-hooks/exhaustive-deps -- onFail only sets a flag

  if (!item) return <div ref={setBox}><AttachmentSkeleton kind={kind} /></div>;
  return (
    <div className={cn('w-full max-w-md', HIDE_CARD_CHROME)} data-testid={`support-card-${kind}`}>
      {/* No video inside the card: its player would contact YouTube before anyone presses play. "Details" opens the story with it. */}
      {item.story && <FeedStoryCard story={{ ...item.story, videoUrl: undefined, videoQuotes: undefined }} inChat />}
      {item.point && (
        <>
          <FeedPointCard point={item.point} shareOnly />
          <p className="mt-1 text-xs text-muted-foreground"><Trans>Your position on a point is public.</Trans></p>
        </>
      )}
    </div>
  );
}

export function SupportCard({ card, viewerId, onFail }: { card: SupportCardLink; viewerId: string; onFail: () => void }) {
  if (card.kind === 'video') return <VideoCard card={card} onFail={onFail} />;
  return <ItemCard card={card} kind={card.kind} viewerId={viewerId} onFail={onFail} />;
}
