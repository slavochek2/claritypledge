/**
 * @file call-chat-panel-props.ts
 * @description The call screen's chat: the Chat control, what closing it does, and the panel's props.
 *
 * P1857 (D12, D13): opening the chat never leaves the call. On a desktop your own round stands in the chat's place, so Chat
 * and the round take turns there. D65: the round's Hide and every other view's × close
 * the panel; the chat has the bar back to the round (D26), and with the panel closed the place above the tray leads back. On a
 * phone the round has its own card, and the chat is a sheet over it.
 */
import { useCallback, type RefObject } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { CallChatPanel } from './CallChatPanel';
import type { TranscribeAction } from './CallControls';
import type { ScreenModel } from './call-screen-model';
import type { useCallMirror } from './use-call-mirror';
import type { useCallListeningWiring } from './use-call-listening-wiring';
import { focusSoon, type RoomPanels } from './room/use-room-sheets';

type Game = ReturnType<typeof useCallListeningWiring>;

/** What stands in the chat's place in an open chat tab: your own round (`roundShown`), or anything that makes Chat show
 *  the chat rather than close it (`standsIn`). */
function inChatsPlace(game: Game, chatTabOpen: boolean, ownRoot: string | null) {
  const active = game.activeThreadId;
  const roundShown = chatTabOpen && ownRoot !== null && active === ownRoot;
  // Someone else's round being watched stands in the chat's place too: Chat then shows the chat, it does not "close" it.
  const watching = chatTabOpen && game.round.rootId === null && game.openRoundThreadId !== null && active === game.openRoundThreadId;
  // P1857 round 3, D43: so does a round that ended while the panel showed it (someone else's End round leaves it there),
  // so the Chat button does not change under you.
  const endedShown = chatTabOpen && active !== null && game.listening.rounds.some((r) => r.threadRootId === active);
  // D65: and so does the choice before a request.
  const choosing = chatTabOpen && active === null && game.choosing;
  return { roundShown, choosing, standsIn: roundShown || watching || endedShown || choosing };
}

export function useCallChat({ game, chatOpen, isDesktop, panels, mirror, root, unread = false }: {
  game: Game; chatOpen: boolean; isDesktop: boolean; panels: RoomPanels; mirror: Pick<ReturnType<typeof useCallMirror>, 'tab' | 'setTab'>; root: RefObject<HTMLDivElement | null>;
  /** The Chat button has its dot. */
  unread?: boolean;
}) {
  const ownRoot = isDesktop ? game.round.rootId : null;
  const { tab, setTab } = mirror;
  const onChatTab = tab === 'chat';
  const { roundShown, choosing, standsIn } = inChatsPlace(game, chatOpen && onChatTab, ownRoot);
  const { openThreadInCall, showChat, closeSheet } = game;
  const { covering, uncover } = panels;

  const toRound = useCallback(() => {
    uncover();
    setTab('chat');
    if (ownRoot) openThreadInCall(ownRoot);
  }, [ownRoot, uncover, setTab, openThreadInCall]);

  const close = useCallback(() => {
    closeSheet();
    // D82: × on the choice leads back to the ask that opened it.
    focusSoon(root, choosing ? 'call-request-to-listen' : 'call-round-return', 'call-chat');
  }, [closeSheet, choosing, root]);

  const press = useCallback(() => {
    if (covering) uncover();
    if (covering && choosing) return; // P1777: from under People or Record the choice comes back as it was
    const chatShown = chatOpen && !standsIn;
    // P1857 D57: the panel opens again on the tab it was left on, except that the dot on the button means the chat; so it
    // is when People or Record stood over it.
    if ((!chatOpen || covering) && unread) setTab('chat');
    if (!chatShown) showChat();
    else if (!covering) close();
  }, [covering, uncover, chatOpen, choosing, standsIn, unread, setTab, showChat, close]);

  // The chat panel carries a way back to the round (D26: its bar, on Meeting chat and Your Mirror alike); anything else
  // that stands in the round's place does not. Your Mirror shows no thread, so it carries the bar whatever thread is
  // open behind it (review round 1, Opus: a round accepted while the asker was on Your Mirror showed two ways back).
  const chatLeadsBack = chatOpen && (game.activeThreadId === null || !onChatTab);
  const roundAway = ownRoot !== null && (covering || (!roundShown && !chatLeadsBack));
  return { press, close, dot: unread, shown: chatOpen && !standsIn && !covering, choiceShown: choosing && !covering, roundShown: roundShown && !covering, roundAway, toRound };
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
  isDesktop: boolean;
  /** P1908: the thread of the breakout room this page is in. */
  breakoutRoot: string | null;
}): Parameters<typeof CallChatPanel>[0] {
  const { model, callCount, mirror, isGameCall, userId, game, tiles, transcribe, onClose, isDesktop, breakoutRoot } = o;
  return {
    model, callCount, mirror: mirror.mirror, tab: mirror.tab, onTab: mirror.setTab, transcribe,
    trayHasClarify: isDesktop, breakoutRoot,
    ownRoundRoot: isDesktop ? game.round.rootId : null,
    isEventCall: isGameCall, userId, listening: game.listening, choosing: game.choosing, tiles,
    authorNames: game.authorNames, activeThreadId: game.activeThreadId, onAsk: game.ask.askPerson,
    onOpenRoundThread: game.openThreadInCall, onCloseThread: game.showChat, onClose,
  };
}
