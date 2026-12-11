/**
 * @file call-chat-panel-props.ts
 * @description The call screen's chat panel props, built in one place (moved out of CallScreen.tsx to keep it in its size
 * limit when P1799 added the Record panel). Closing the panel also closes its round and gives focus back to Chat.
 */
import type { RefObject } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { CallChatPanel } from './CallChatPanel';
import type { ScreenModel } from './call-screen-model';
import type { CallMirror } from './use-call-mirror';
import type { useCallGame } from './call-screen-game-layout';

/** Close the side panel and its round, and give focus back to the Chat control. */
function closeSidePanel(root: RefObject<HTMLDivElement | null>, setChatOpen: (open: boolean) => void, setActiveThreadId: (id: string | null) => void) {
  setChatOpen(false);
  setActiveThreadId(null);
  root.current?.querySelector<HTMLElement>('[data-testid="call-chat"]')?.focus();
}

export function chatPanelProps(o: {
  model: ScreenModel;
  callCount: number;
  mirror: CallMirror | null;
  isGameCall: boolean;
  userId: string;
  game: ReturnType<typeof useCallGame>['game'];
  tiles: CallContextValue['call']['tiles'];
  root: RefObject<HTMLDivElement | null>;
  setChatOpen: (open: boolean) => void;
}): Parameters<typeof CallChatPanel>[0] {
  const { model, callCount, mirror, isGameCall, userId, game, tiles, root, setChatOpen } = o;
  return {
    model, callCount, mirror, isEventCall: isGameCall, userId, listening: game.listening, tiles,
    authorNames: game.authorNames, activeThreadId: game.activeThreadId,
    onOpenRoundThread: game.openThreadInCall, onCloseThread: () => game.setActiveThreadId(null), onClose: () => closeSidePanel(root, setChatOpen, game.setActiveThreadId),
  };
}
