/**
 * @file ListeningRoundStoryCard.tsx
 * @description P1778 (UAT 1): the story a listening round is about, drawn as the normal story card
 * (FeedStoryCard): its linked points behind their toggle, collapsed (founder UAT 2026-12-08). No other stories
 * under the points: the story page shows none, and nested stories read as a story inside the story (founder UAT
 * 2026-12-08). Every read is the viewer's own, as a chat attachment card's is: a viewer who cannot read the story gets the one-line preview.
 */
import { useLanguage } from '@/i18n/use-language';
import { Trans } from '@lingui/react/macro';
import { useEffect, useState } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { FeedStoryCard } from '@/app/components/feed/feed-story-card';
import { loadAttachment } from '@/app/data/chat-ui-helpers';
import type { PointSummary, StoryWithAuthor } from '@/app/types';
import { HIDE_CARD_CHROME } from '../AttachmentCard';
import { gated } from './listening-round-point-read';
import { EVERY_WORD } from './use-topic-open';

type StoryRead =
  | { key: string; status: 'ready'; story: StoryWithAuthor; linkedPoints: PointSummary[] }
  | { key: string; status: 'unreadable' };

/**
 * Reads the story with its linked points, only from a visible tab (metered-services rule 3). A read is abandoned when the id changes or the card unmounts.
 */
// The last read story, kept so the card does not flash back to loading when it remounts (picker to round, founder UAT 2026-12-08).
let lastRead: StoryRead | null = null;

function useRoundStory(storyId: string, viewerId: string): StoryRead | null {
  const key = `${storyId}|${viewerId}`;
  const [read, setRead] = useState<StoryRead | null>(() => (lastRead?.key === key ? lastRead : null));
  useEffect(() => {
    const ctrl = new AbortController();
    const settle = (next: StoryRead) => {
      if (ctrl.signal.aborted) return;
      if (next.status === 'ready') lastRead = next;
      setRead(next);
    };
    void (async () => {
      const item = await gated(ctrl.signal, () => loadAttachment('story', storyId, viewerId));
      if (!item?.story) return settle({ key, status: 'unreadable' });
      settle({ key, status: 'ready', story: item.story, linkedPoints: item.linkedPoints ?? [] });
    })().catch(() => settle({ key, status: 'unreadable' }));
    return () => ctrl.abort();
  }, [key, storyId, viewerId]);
  return read?.key === key ? read : null;
}

/** The story's words on one line, or nothing when they are not known. */
function StoryLine({ text, loading }: { text: string | null; loading: boolean }) {
  // While loading, a placeholder in the card's shape, never the words that the card then replaces (founder UAT 2026-12-08).
  if (loading) return <Skeleton data-testid="listening-round-story-loading" className="h-24 w-full rounded-lg" />;
  if (!text) return null;
  return (
    <div data-testid="listening-topic-preview" aria-busy={false} className="rounded-lg border bg-white px-3 py-2 text-xs shadow-sm">
      <span className="mr-1.5 shrink-0 rounded bg-blue-50 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-blue-700"><Trans>story</Trans></span>
      <span className="text-foreground">{text}</span>
    </div>
  );
}

export function ListeningRoundStoryCard({ storyId, viewerId, fallbackText }: {
  storyId: string;
  viewerId: string;
  fallbackText: string | null;
}) {
  useLanguage();
  const read = useRoundStory(storyId, viewerId);
  if (!read) return <StoryLine text={fallbackText} loading />;
  if (read.status === 'unreadable') return <StoryLine text={fallbackText} loading={false} />;
  return (
    <div data-testid="listening-round-story-card" className={`${HIDE_CARD_CHROME} ${EVERY_WORD}`}>
      <FeedStoryCard
        story={read.story}
        linkedPoints={read.linkedPoints}
        currentUserId={viewerId}
      />
    </div>
  );
}
