/**
 * @file use-room-parts.ts
 * @description What can be open in a call and how the parts make way for each other (P1857): the Mirror, the round, the
 * people list, the Record panel, More and the chat. Your own round is always on screen or one press away.
 */
import { useCallback, useRef, type RefObject } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { useCallChat } from './call-chat-panel-props';
import type { ScreenModel } from './call-screen-model';
import { panelViewOf, useCallListeningWiring, useEndedPairStays } from './use-call-listening-wiring';
import { useCallMirror } from './use-call-mirror';
import { usePhoneSheet } from './use-phone-round-over';
import { usePeopleWiring } from './use-call-screen-actions';
import { useSidePanels } from './use-record-panel';
import { focusSoon, useRoomPanels, useRoomSheets } from './room/use-room-sheets';

export interface RoomPartsInput {
  ctx: CallContextValue;
  model: ScreenModel;
  userId: string;
  authors?: Record<string, ChatAuthor>;
  root: RefObject<HTMLDivElement | null>;
  isDesktop: boolean;
  inCall: boolean;
  isEventCall: boolean;
  isGameCall: boolean;
  panelKey: string;
  chatOpen: boolean;
  setChatOpen: (open: boolean) => void;
  openPanel: () => void;
}

/** What of your own round stays after the other person ended it: a desktop's pair on the stage, a phone's sheet. */
function useOwnRoundStays({ wiring, tab, cover, chatOpen, isDesktop, inCall, userId, root }: Pick<RoomPartsInput, 'chatOpen' | 'isDesktop' | 'inCall' | 'userId' | 'root'> & {
  wiring: ReturnType<typeof useCallListeningWiring>;
  tab: string;
  cover: string | null;
}) {
  const view = panelViewOf(isDesktop, { chatOpen, activeThreadId: wiring.activeThreadId, tab, drafting: wiring.choosing, cover });
  const pinnedIds = useEndedPairStays(wiring.pinnedNow, wiring.listening.openRound, wiring.listening.rounds, userId, view);
  const sheet = usePhoneSheet({ on: !isDesktop && inCall, wiring: { ...wiring, userId }, covered: chatOpen || cover !== null, root });
  return { pinnedIds, sheet };
}

/** What Escape closes first: what stands over the chat, then the Mirror's open thread, then a phone's chat. */
function topToClose(over: readonly { open: boolean; close: () => void }[], mirror: ReturnType<typeof useCallMirror>, chatUp: boolean, closePhoneChat: (() => void) | null): (() => void) | null {
  const top = over.find((p) => p.open);
  if (top) return top.close;
  if (!chatUp) return null;
  if (mirror.mirror.rootId && mirror.tab === 'mirror') return mirror.mirror.back;
  return closePhoneChat;
}

export function useRoomParts({ ctx, model, userId, authors, root, isDesktop, inCall, isEventCall, isGameCall, panelKey, chatOpen, setChatOpen, openPanel }: RoomPartsInput) {
  // What stands over the chat steps aside for what the person just did: Clarify, or asking someone to listen.
  const clearWay = useRef<() => void>(() => undefined);
  const openClear = useCallback(() => { clearWay.current(); openPanel(); }, [openPanel]);
  const mirror = useCallMirror({ chatOpen, openPanel: openClear });
  const shownRound = useRef<string | null>(null);
  const isRoundShown = useCallback((rootId: string) => shownRound.current === rootId, []);
  const onAsked = () => { clearWay.current(); mirror.setTab('chat'); };
  const wiring = useCallListeningWiring({ ctx, model, isEventCall, isGameCall, userId, authors, chatOpen, setChatOpen, panelKey, isDesktop, closeMirror: () => { mirror.mirror.back(); mirror.showChat(); }, showChatTab: mirror.showChat, onAsked, isRoundShown });
  const { openThreadInCall: openThread } = wiring;
  const { setTab } = mirror;
  // Watch the round, a finished round from More: what the person chose is shown, whatever stood in its place.
  const openThreadInCall = useCallback((rootId: string) => { clearWay.current(); setTab('chat'); openThread(rootId); }, [openThread, setTab]);
  const { people, record } = useSidePanels(isDesktop, usePeopleWiring(ctx.call.tiles, inCall, authors, root), root);
  const panels = useRoomPanels({ sheets: useRoomSheets(inCall, root), people, record, ask: wiring.ask, isDesktop, root });
  // P1857 D39, D43: after someone else's End round the pair stays until your own panel changes: ×, a thread, the chat,
  // Your Mirror, the point-or-story choice, People, Record, More or who listens (round 3 review, rounds 2 and 3).
  const cover = people.open ? 'people' : record.open ? 'record' : panels.sheets.open ?? (wiring.ask.whoTopic ? 'who' : null);
  const { pinnedIds, sheet } = useOwnRoundStays({ wiring, tab: mirror.tab, cover, chatOpen, isDesktop, inCall, userId, root });
  const game = { ...wiring, openThreadInCall, pinnedIds, over: sheet.over };
  clearWay.current = panels.uncover;
  const chat = useCallChat({ game, chatOpen, isDesktop, panels, mirror, root, unread: (model.chat?.unreadCount ?? 0) > 0 });
  shownRound.current = chat.roundShown || sheet.inView ? wiring.round.rootId : null;
  const chatUp = inCall && chatOpen;

  return {
    mirror, game, panels, chat, chatUp, closeTop: topToClose([people, record], mirror, chatUp, isDesktop ? null : chat.close),
    openMirrorTab: () => { mirror.setTab('mirror'); openClear(); },
    returnToRound: isDesktop
      ? () => { chat.toRound(); focusSoon(root, 'call-chat-panel'); }
      : () => { panels.uncover(); game.round.unfold(); game.closeSheet(); focusSoon(root, 'call-chat'); },
  };
}
