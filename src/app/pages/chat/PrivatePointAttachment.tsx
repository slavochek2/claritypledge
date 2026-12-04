/**
 * @file PrivatePointAttachment.tsx
 * @description P1631: a published private point as a chat card. The feed card, with the owner row of the other person in a 1:1 (and no row when they hold no position);
 * in a group or an event chat no person row, only the spread of positions and Details. "Add a story" works as on the canvas card: a NEW private story bound to this point (point_chat_add_story), readable by
 * exactly the people who can read this card (migration 20261113110000). No Copy link (the chat card chrome is hidden by the caller), and the position buttons write through the ordinary upsert,
 * which the database allows for the people the point is shared with.
 */
import { useContext, useState } from 'react';
import { useAuth } from '@/auth';
import { FeedPointCard } from '@/app/components/feed/feed-point-card';
import { CanvasAddStoryDialog, type CanvasAddStoryState } from '@/app/components/canvas/canvas-add-story-dialog';
import { addChatPointStory } from '@/app/data/chat-point-stories-service';
import { useSharedPointStories } from './use-shared-point-stories';
import { InlineError } from './chat-kit';
import type { PointWithUserPosition } from '@/app/types';
import { ChatContext } from './chat-state';
import { liveOwnerRow, useLivePoint } from './use-live-point';

/** [FOUNDER DECISION: wording] Who reads a story written on a shared card. */
const STORY_AUDIENCE_NOTE = 'Visible to you and everyone who can read this card.';

/** The other person of a 1:1; null for any other chat. */
function useOtherId(conversationId: string | undefined): string | null {
  const chats = useContext(ChatContext)?.chats;
  return conversationId ? chats?.find((c) => c.conversationId === conversationId && c.kind === 'dm')?.other?.id ?? null : null;
}

/** `active`: the card is on screen, so its other person's position is kept live (P1772). */
export function PrivatePointAttachment({ point, conversationId, messageId, onPositionSaved, viewerId = '', active = true }: { point: PointWithUserPosition; conversationId?: string; messageId?: string; onPositionSaved?: () => void; viewerId?: string; active?: boolean }) {
  // P1631: the 1:1's other person, only when they hold a position (no "No position" row on a private card). P1772: live.
  const otherId = useOtherId(conversationId);
  const owner = liveOwnerRow(useLivePoint(otherId ? point.id : null, viewerId, otherId, active), undefined, true);
  // Reading the stories on this card needs only a signed-in viewer of the card (messageId); WRITING one needs a verified account, as the database requires. The card offers
  // "Add a story" only once the viewer has a position (unverified accounts cannot take one), and only when it is handed onAddStory here.
  const { session, user } = useAuth();
  const canRead = !!session?.user && !!messageId;
  const canAdd = canRead && !!user?.isVerified;
  const { stories, failed, reload } = useSharedPointStories(point.id, canRead);
  const [dialog, setDialog] = useState<CanvasAddStoryState | null>(null);
  return (
    <>
      <FeedPointCard
        point={point}
        owner={owner}
        linkedStories={canRead ? stories : undefined}
        onPositionSaved={onPositionSaved}
        onAddStory={canAdd && stories ? () => setDialog({ pointId: point.id, position: point.userPosition?.position ?? undefined }) : undefined}
      />
      {/* a failed read: neither a story row nor "Add a story" (the card gets no linkedStories), and a way to read again. Copy: the chat's existing load-failure line. */}
      {canRead && failed && <InlineError what="the stories" onRetry={reload} compact />}
      {canAdd && messageId && (
        <CanvasAddStoryDialog
          state={dialog}
          audienceNote={STORY_AUDIENCE_NOTE}
          onSave={(pointId, content) => addChatPointStory(pointId, messageId, content).then(() => undefined)}
          onClose={() => setDialog(null)}
          onSaved={() => { setDialog(null); reload(); }}
        />
      )}
    </>
  );
}
