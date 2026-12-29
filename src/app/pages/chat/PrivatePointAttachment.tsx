/**
 * @file PrivatePointAttachment.tsx
 * @description P1631: a published private point as a chat card. The feed card, with the owner row of the other person in a 1:1 (and no row when they hold no position);
 * in a group or an event chat no person row, only the spread of positions and Details. "Add a story" opens the Mirror with this point as the fixed partner (P1632 decision 31). When the Mirror cannot
 * draft, it works as on the canvas card: a NEW private story bound to this point (point_chat_add_story), readable by exactly the people who can read this card (migration 20261113110000). No Copy link (the chat card chrome is hidden by the caller), and the position buttons write through the ordinary upsert,
 * which the database allows for the people the point is shared with.
 */
import { useLanguage } from '@/i18n/use-language';
import { t } from '@lingui/core/macro';
import { useContext, useState } from 'react';
import { useAuth } from '@/auth';
import { FeedPointCard } from '@/app/components/feed/feed-point-card';
import { CanvasAddStoryDialog, type CanvasAddStoryState } from '@/app/components/canvas/canvas-add-story-dialog';
import { addChatPointStory } from '@/app/data/chat-point-stories-service';
import { useSharedPointStories } from './use-shared-point-stories';
import { InlineError } from './chat-kit';
import type { PointWithUserPosition, PositionType } from '@/app/types';
import { ChatContext } from './chat-state';
import { liveOwnerRow, useLivePoint } from './use-live-point';
import { CHAT_VISIBILITY } from '@/app/data/story-visibility-options';
import { TodaysStoryPage } from './clarify-story-start';
import { pointPress } from './story-press';
import { useStartStory } from './use-start-story';

/** The other person of a 1:1; null for any other chat. */
function useOtherId(conversationId: string | undefined): string | null {
  const chats = useContext(ChatContext)?.chats;
  return conversationId ? chats?.find((c) => c.conversationId === conversationId && c.kind === 'dm')?.other?.id ?? null : null;
}

type Props = { point: PointWithUserPosition; conversationId?: string; messageId?: string; onPositionSaved?: () => void; onPositionChange?: (position: PositionType | null) => void; viewerId?: string; active?: boolean };

/**
 * P1632 decision 31: "+ Add a story" here opens the Mirror with this point as the fixed partner, exactly as on the feed card. Chat cards otherwise open today's page
 * (TodaysStoryPage), so this card says it does not.
 */
export function PrivatePointAttachment(props: Props) {
  return <TodaysStoryPage.Provider value={false}><PrivatePointCard {...props} /></TodaysStoryPage.Provider>;
}

/** `active`: the card is on screen, so its other person's position is kept live (P1772). */
function PrivatePointCard({ point, conversationId, messageId, onPositionSaved, onPositionChange, viewerId = '', active = true }: Props) {
  useLanguage();
  // P1631: the 1:1's other person, only when they hold a position (no "No position" row on a private card). P1772: live.
  const otherId = useOtherId(conversationId);
  const owner = liveOwnerRow(useLivePoint(otherId ? point.id : null, viewerId, otherId, active), undefined, true);
  const startStory = useStartStory();
  // Reading the stories on this card needs only a signed-in viewer of the card (messageId); WRITING one needs a verified account, as the database requires. The card offers
  // "Add a story" only once the viewer has a position (unverified accounts cannot take one), and only when it is handed onAddStory here.
  const { session, user } = useAuth();
  const canRead = !!session?.user && !!messageId;
  const canAdd = canRead && !!user?.isVerified;
  const { stories, failed, reload } = useSharedPointStories(point.id, canRead);
  const [dialog, setDialog] = useState<CanvasAddStoryState | null>(null);
  // the feed card's start; when the Mirror cannot draft, today's form is this card's own story dialog, so the chat stays open
  const press = pointPress(point.id, 'point_card');
  // beside: the Mirror opens in this chat's side panel, so the owner stays in the conversation
  // the card's message id rides with the start, so Publish puts the story under this card in the chat
  const addStory = () => startStory({ ...press.start, ...(messageId ? { cardMessageId: messageId } : {}) },() => setDialog({ pointId: point.id, position: point.userPosition?.position ?? undefined }), press.place, { beside: true });
  return (
    <>
      <FeedPointCard
        point={point}
        owner={owner}
        linkedStories={canRead ? stories : undefined}
        onPositionSaved={onPositionSaved}
        onPositionChange={onPositionChange}
        onAddStory={canAdd && stories ? addStory : undefined}
      />
      {/* a failed read: neither a story row nor "Add a story" (the card gets no linkedStories), and a way to read again. Copy: the chat's existing load-failure line. */}
      {canRead && failed && <InlineError message={t`Could not load the stories. Try again.`} onRetry={reload} compact />}
      {canAdd && messageId && (
        <CanvasAddStoryDialog
          state={dialog}
          // [FOUNDER DECISION: wording] Who reads a story written on a shared card (also the "This chat" badge's description, decision 33).
          audienceNote={CHAT_VISIBILITY.description}
          onSave={(pointId, content) => addChatPointStory(pointId, messageId, content).then(() => undefined)}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); reload(); }}
        />
      )}
    </>
  );
}
