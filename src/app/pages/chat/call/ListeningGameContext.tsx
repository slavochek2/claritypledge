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
  /** Open a point-linked listening round partner picker from a point card inside an active event call. */
  startFromPoint?: (pointId: string) => void;
  /** After a publish inside the call screen: the Mirror closes and the call's panel shows the card, in its thread when it went into one (P1775). Answers false for a card in another chat, which the caller then opens as outside a call. */
  onPublishedInCall?: (published: { conversationId: string; threadRootId: string | null }) => boolean;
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
