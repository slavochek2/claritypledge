/**
 * @file call-chat-panel-props.ts
 * @description The call screen's chat: the Chat control, what closing it does, and the panel's props.
 *
 * P1857 (D12, D13): opening the chat never leaves the call. On a desktop your own round stands in the chat's place, so Chat
 * and the round take turns there: the round's × shows the chat, and closing the chat brings the round back. On a phone the
 * round has its own card, and the chat is a sheet over it.
 */
import { useCallback, type RefObject } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { CallChatPanel } from './CallChatPanel';
import type { TranscribeAction } from './CallControls';
import type { ScreenModel } from './call-screen-model';
import type { useCallMirror } from './use-call-mirror';
import type { useCallListeningWiring } from './use-call-listening-wiring';
import type { RoomPanels } from './room/use-room-sheets';

type Game = ReturnType<typeof useCallListeningWiring>;

export function useCallChat({ game, chatOpen, isDesktop, panels, root }: {
  game: Game; chatOpen: boolean; isDesktop: boolean; panels: RoomPanels; root: RefObject<HTMLDivElement | null>;
}) {
  const ownRoot = isDesktop ? game.round.rootId : null;
  const roundShown = chatOpen && ownRoot !== null && game.activeThreadId === ownRoot;
  const { openThreadInCall, showChat, closeSheet } = game;
  // Someone else's round being watched stands in the chat's place too: Chat then shows the chat, it does not "close" it.
  const watching = chatOpen && game.round.rootId === null && game.openRoundThreadId !== null && game.activeThreadId === game.openRoundThreadId;
  const { covering, uncover } = panels;

  const close = useCallback(() => {
    if (ownRoot && !roundShown) openThreadInCall(ownRoot);
    else closeSheet();
    root.current?.querySelector<HTMLElement>('[data-testid="call-chat"]')?.focus();
  }, [ownRoot, roundShown, openThreadInCall, closeSheet, root]);

  const press = useCallback(() => {
    if (covering) uncover();
    const chatShown = chatOpen && !roundShown && !watching;
    if (!chatShown) showChat();
    else if (!covering) close();
  }, [covering, uncover, chatOpen, roundShown, watching, showChat, close]);

  return { press, close, shown: chatOpen && !roundShown && !watching && !covering };
}

export function chatPanelProps(o: {
  model: ScreenModel;
  callCount: number;
  mirror: ReturnType<typeof useCallMirror>;
  isGameCall: boolean;
  userId: string;
  game: Game;
  tiles: CallContextValue['call']['tiles'];
  transcribe: TranscribeAction | null;
  onClose: () => void;
}): Parameters<typeof CallChatPanel>[0] {
  const { model, callCount, mirror, isGameCall, userId, game, tiles, transcribe, onClose } = o;
  return {
    model, callCount, mirror: mirror.mirror, tab: mirror.tab, onTab: mirror.setTab, transcribe,
    isEventCall: isGameCall, userId, listening: game.listening, tiles,
    authorNames: game.authorNames, activeThreadId: game.activeThreadId, onAsk: game.ask.askPerson,
    onOpenRoundThread: game.openThreadInCall, onCloseThread: game.showChat, onClose,
  };
}
