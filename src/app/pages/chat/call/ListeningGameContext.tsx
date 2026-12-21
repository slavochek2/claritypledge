/**
 * @file ListeningGameContext.tsx
 * @description P1725: shares active call listening-game state and batched point-linked round
 * summaries with embedded chat panes, thread panels, and point cards (without N+1 queries).
 */
import { createContext, useContext } from 'react';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { PointListeningSummary } from '@/app/data/call-listening-game';

export interface ListeningGameContextValue {
  /** Active call listening game state (null outside an active event call). */
  game: ListeningGameState | null;
  /** Names of the people in the call, for anybody the chat has not loaded yet. */
  authorNames?: Record<string, string>;
  /** Open a thread inside the call's chat panel/drawer without leaving the call. */
  openThreadInCall?: (rootId: string) => void;
  /** P1857: someone else is in the call and no round is open, so a request can be sent from the chat. */
  canAsk?: boolean;
  /** The one other person in the call, or null when there is a choice. */
  askName?: string | null;
  /** Ask someone in the call to listen about this point or story. */
  startFromPoint?: (pointId: string) => void;
  startFromStory?: (storyId: string) => void;
  /** Open the picker with your own stories and the canvas points. */
  openTopicPicker?: () => void;
  /** After a publish inside the call screen: the Mirror closes and the call's panel shows the card, in its thread when it went into one (P1775). Answers false for a card in another chat, which the caller then opens as outside a call. */
  onPublishedInCall?: (published: { conversationId: string; threadRootId: string | null; messageId?: string | null }) => boolean;
  /** P1857 round 7, D98: in a live call, "Open meeting chat" after a publish: Meeting chat, on the card, or the thread the card went into. */
  openMeetingChat?: (cardId: string, threadRootId: string | null) => void;
  /** The call's own chat, Meeting chat, while the call is live. */
  meetingChatId?: string;
}
export const ListeningGameContext = createContext<ListeningGameContextValue | null>(null);

export function useListeningGameContext(): ListeningGameContextValue | null {
  return useContext(ListeningGameContext);
}

export interface PointListeningSummariesContextValue {
  summariesByPoint: Record<string, PointListeningSummary[]>;
  onOpenRoundThread?: (rootId: string) => void;
}

export const PointListeningSummariesContext = createContext<PointListeningSummariesContextValue | null>(null);

export function usePointListeningSummaries(pointId: string): {
  summaries: PointListeningSummary[];
  onOpenRoundThread?: (rootId: string) => void;
} {
  const ctx = useContext(PointListeningSummariesContext);
  return {
    summaries: ctx?.summariesByPoint[pointId] ?? [],
    onOpenRoundThread: ctx?.onOpenRoundThread,
  };
}
