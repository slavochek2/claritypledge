/**
 * @file use-call-listening-wiring.ts
 * @description P1725 (2026-12-02 redesign): bundles Listening Game state, side-panel thread/draft
 * routing, Review principle overlay state, and ListeningGameContext value for CallScreen.
 */
import { pinnedPairIds } from './call-stage-listening';
import { roundState } from './room/room-step';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';
import { useListeningGame } from '@/app/hooks/use-listening-game';
import { isInRoundPair, type ListeningRound } from '@/app/data/call-listening-game';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { usePreloadRoundTopics } from '@/app/pages/chat/call/round-topics';
import { NEWEST_MESSAGE } from '@/app/pages/chat/published-cards';
import type { ScreenModel } from './call-screen-model';
import { useRoomAsk } from './use-room-ask';
import { othersInCall, soleOtherInCall } from '@/app/hooks/listening-partners';
import { rememberCallPanel } from './call-panel-memory';
import { focusCallChatCard } from '@/app/pages/chat/call/call-chat-focus';
import { usePanelThroughRound, useRoundPanel, type RoundPanelInput, type RoundPanelState } from './use-round-panel';

interface WiringInput extends RoundPanelInput {
  ctx: CallContextValue;
  model: ScreenModel;
  isEventCall: boolean;
  /** P1776: the game is offered here (an event call, or a one-on-one or group call). */
  isGameCall?: boolean;
  userId: string;
  authors?: Record<string, ChatAuthor>;
  closeMirror?: () => void;
  /** The person asked or accepted, so what stands over the round steps aside. */
  onAsked?: () => void;
  /** D74: your own round's view is on screen in the side panel, which then says how it ended. */
  isRoundShown?: (rootId: string) => boolean;
}

/** The room's game: the wiring, and the stage's pair as useRoomParts holds it (useEndedPairStays). */
export type RoomGame = ReturnType<typeof useCallListeningWiring> & {
  pinnedIds: string[] | undefined;
  /** D74: a phone's own round that is over and still on its sheet (use-phone-round-over.ts). */
  over?: { round: ListeningRound; close: () => void } | null;
};

export function useCallListeningWiring(input: WiringInput) {
  const { ctx, model, isEventCall, isGameCall = isEventCall, userId, isDesktop } = input;
  const [principleOpen, setPrincipleOpen] = useState(false);
  const { tileNotices, showTileNotice } = useTileNotices();

  const authorNames = useAuthorNames(input.authors, ctx.call.tiles);
  const panel = useRoundPanel(input);

  const listening = useGameOfCall(input, isGameCall, authorNames, panel);

  useEffect(() => {
    if (!isGameCall && principleOpen) setPrincipleOpen(false);
  }, [isGameCall, principleOpen]);

  const participantIds = useMemo(() => ctx.call.tiles.map((t) => t.identity), [ctx.call.tiles]);
  const round = useOwnRound(listening, userId, panel.fold);
  panel.ownRoot.current = round.rootId;
  useOwnRoundPlace(round, input, panel);
  const ask = useRoomAsk({ listening, userId, participantIds, authorNames, principleOpen, setPrincipleOpen, onActed: input.onAsked, onDone: isDesktop ? undefined : panel.closeSheet });
  const chatAsk = useChatAsk(listening, ask.requestToListen, userId, participantIds, authorNames);

  const published = usePublishedInCall(input, panel);

  const listeningCtxValue = useGameForChat(listening, authorNames, panel.openThreadInCall, chatAsk, published);
  // The stage's pair as the round has it now; useRoomParts holds it after someone else's end (useEndedPairStays), since
  // only it knows every panel the person may switch to.
  const pinnedNow = useMemo(() => pinnedPairIds(listening.openRound), [listening.openRound]);

  const openRoundThreadId = listening.openRound?.threadRootId ?? null;
  const ready = listening.enabled && listening.selfOptedIn;
  usePreloadRoundTopics(model.conversationId, userId, ready);
  usePreloadRoundPanel(ready);
  usePanelThroughRound(listening, openRoundThreadId, input, panel, userId);
  useSayWhyAfterOwnDecline(listening.rounds, userId, showTileNotice);

  const { activeThreadId, setActiveThreadId, openThreadInCall, showChat, closeSheet } = panel;
  const choosing = listening.drafting && !panel.choiceAway;
  return {
    choosing,
    listening, ask, round, authorNames, activeThreadId, setActiveThreadId, openRoundThreadId, principleOpen, setPrincipleOpen, tileNotices,
    showTileNotice, openThreadInCall, showChat, closeSheet, listeningCtxValue, pinnedNow,
  };
}

type KeptPair = { root: string; ids: string[]; ran: boolean; atEnd?: string; released?: boolean };

/** What shows on the desktop's right, as one key the stage's hold compares: a panel over the chat (People, Record,
 *  More), and the chat panel's tab, thread and point-or-story choice, or nothing. Any part changing is your panel
 *  changing. Points is a view inside the chat panel's own state and is not seen. */
export function panelViewOf(isDesktop: boolean, v: { chatOpen: boolean; activeThreadId: string | null; tab: string; drafting: boolean; cover: string | null }): string | null {
  if (!isDesktop) return null;
  const chat = v.chatOpen ? `${v.tab}|${v.activeThreadId ?? ''}|${v.drafting ? 'choice' : ''}` : 'closed';
  return `${v.cover ?? ''}|${chat}`;
}

/**
 * P1857 round 3, D39 and D43: on a desktop a round someone else ended keeps its pair on the stage until your own panel
 * changes (your ×, Back, opening the chat, another thread), whatever it showed when they ended it, open on the round,
 * on the chat or closed; so their End round moves nothing. Once your panel has moved on the pair is let go for good,
 * so opening that round again later does not pin it. `panelView` is panelViewOf's value; null (a phone) never holds.
 */
export function useEndedPairStays(
  pinned: string[] | undefined,
  openRound: ListeningRound | null,
  rounds: readonly ListeningRound[],
  userId: string,
  panelView: string | null,
): string[] | undefined {
  const [kept, setKept] = useState<KeptPair | null>(null);
  // Remembered while it is pinned (state set during render: the stage must not show one frame without it).
  const remember = pairToRemember(kept, openRound, pinned);
  if (remember) setKept(remember);
  if (pinned?.length || !kept?.ran || kept.released || panelView === null) return pinned;
  const { hold, next } = holdAfterEnd(kept, rounds, userId, panelView);
  if (next) setKept(next);
  return hold ? kept.ids : pinned;
}

/** The pair to remember while a round is pinned, or null when the remembered one already matches. A request that never
 *  ran (declined, withdrawn, expired) is marked so: there was no round on the stage to hold. */
function pairToRemember(kept: KeptPair | null, openRound: ListeningRound | null, pinned: string[] | undefined): KeptPair | null {
  const openRoot = openRound?.threadRootId ?? null;
  if (!openRoot || !pinned?.length) return null;
  const ran = openRound?.status === 'active' || (kept !== null && kept.root === openRoot && kept.ran);
  const same = kept !== null && kept.root === openRoot && kept.ids.join(',') === pinned.join(',') && kept.ran === ran;
  return same ? null : { root: openRoot, ids: pinned, ran };
}

/** After the round ended: someone else's end holds the pair while your panel shows what it showed then (recorded on the
 *  first render after it); your own panel change lets it go for good. */
function holdAfterEnd(kept: KeptPair, rounds: readonly ListeningRound[], userId: string, panelView: string): { hold: boolean; next?: KeptPair } {
  const ended = rounds.find((r) => r.threadRootId === kept.root);
  // A round gone from the list (read again, cut short) lets the pair go for good, so it cannot pin again later.
  if (!ended) return { hold: false, next: { ...kept, released: true } };
  const byOther = ended.status !== 'pending' && ended.status !== 'active' && ended.endedBy !== userId;
  if (!byOther) return { hold: false };
  if (kept.atEnd === undefined) return { hold: true, next: { ...kept, atEnd: panelView } };
  if (panelView === kept.atEnd) return { hold: true };
  return { hold: false, next: { ...kept, released: true } };
}

/** The game of this call: the event's own, or the one of a one-on-one or group chat. */
function useGameOfCall(
  { ctx, model, isEventCall, userId, isRoundShown }: WiringInput,
  isGameCall: boolean,
  authorNames: Record<string, string>,
  panel: RoundPanelState,
) {
  return useListeningGame({
    conversationId: isGameCall ? model.conversationId : null,
    eventId: isEventCall ? model.chat?.event?.id ?? null : null,
    chatGame: isGameCall && !isEventCall,
    inCall: isGameCall && ctx.call.status !== 'leaving',
    userId: userId || null,
    userName: (userId && authorNames[userId]) || 'Participant',
    authorNames,
    onOpenThread: panel.openRoundPanel,
    onOpenDraftPanel: panel.openDraftPanel,
    isRoundShown,
  });
}

/** What the chat inside the call needs of the game: who may be asked, what opens a round, and where Publish goes. */
function useGameForChat(
  game: ReturnType<typeof useListeningGame>,
  authorNames: Record<string, string>,
  openThreadInCall: (rootId: string) => void,
  chatAsk: ReturnType<typeof useChatAsk>,
  published: ReturnType<typeof usePublishedInCall>,
) {
  return useMemo(
    () => ({ game, authorNames, openThreadInCall, ...chatAsk, ...published }),
    [game, authorNames, openThreadInCall, chatAsk, published],
  );
}

/** Everyone's name: the chat's own people, and whoever else is in the call. */
function useAuthorNames(authors: Record<string, ChatAuthor> | undefined, tiles: CallContextValue['call']['tiles']) {
  return useMemo(() => {
    const map: Record<string, string> = {};
    if (authors) {
      for (const [id, a] of Object.entries(authors)) map[id] = a.name;
    }
    for (const t of tiles) {
      if (!map[t.identity]) map[t.identity] = t.name;
    }
    return map;
  }, [authors, tiles]);
}

/** What Publish does in a call: the person stays in it, with the thread the card went to. */
function usePublishedInCall({ ctx, model, panelKey, closeMirror, setChatOpen }: WiringInput, { setActiveThreadId, beforeRound }: RoundPanelState) {
  const { status } = ctx.call;
  const ownConversationId = model.conversationId;
  const liveNow = status !== 'leaving' && status !== 'failed' && status !== 'idle'; // P1775 review: an ended call hands the publish to the chat page

  const handlePublishedInCall = useCallback(({ conversationId, threadRootId, messageId = null }: { conversationId: string; threadRootId: string | null; messageId?: string | null }) => {
    if (conversationId !== ownConversationId) return false; // P1775 review: a card in another chat is opened as outside a call
    focusCallChatCard(threadRootId ? null : messageId); // round 7, D98: the chat opens on the new card (a thread's card is shown by its thread)
    closeMirror?.();
    setActiveThreadId(threadRootId); // P1775 review: a card posted into a thread opens that thread, as the chat page does
    beforeRound.current = null; // P1775 review: the panel is the person's now; a round ending later leaves it alone
    setChatOpen(true);
    // P1775 review: memory is only re-saved when chatOpen or the thread changes; an already-open panel would keep the old beforeRound across a remount
    rememberCallPanel(panelKey, { chatOpen: true, activeThreadId: threadRootId, beforeRound: null });
    return true;
  }, [closeMirror, setChatOpen, setActiveThreadId, beforeRound, ownConversationId, panelKey]);
  // Round 7, D98: "Open meeting chat" after a publish: the same move, on the published card or at the newest message.
  const openMeetingChat = useCallback((cardId: string | null) => {
    // A story's card is the chat's newest: the chat goes there even when it was scrolled up before.
    handlePublishedInCall({ conversationId: ownConversationId, threadRootId: null, messageId: cardId ?? NEWEST_MESSAGE });
  }, [handlePublishedInCall, ownConversationId]);
  return useMemo(() => ({
    onPublishedInCall: liveNow ? handlePublishedInCall : undefined,
    openMeetingChat: liveNow ? openMeetingChat : undefined,
    meetingChatId: liveNow ? ownConversationId : undefined,
  }), [liveNow, handlePublishedInCall, openMeetingChat, ownConversationId]); // P1775 review: a call that is ending hands the publish to the chat page; P1775: every call keeps the person in it after Publish (the Mirror closes, the call's chat shows); before, a DM or group call left for the chat page
}

/** This person's own open round: where it stands, and whether its card is folded. Folding lasts for the step it was pressed on. */
function useOwnRound(listening: ReturnType<typeof useListeningGame>, userId: string, fold: { foldedOn: string | null; setFoldedOn: (key: string | null) => void }) {
  const open = listening.openRound;
  const own = open && isInRoundPair(open, userId) ? open : null;
  const state = own ? roundState(listening, own, userId) : null;
  const stepKey = own ? `${own.id}:${typeof state === 'number' ? (state === 10 ? 'ten' : 'live') : state}` : null;
  const { foldedOn, setFoldedOn } = fold;
  return {
    rootId: own?.threadRootId ?? null,
    stepKey,
    folded: stepKey !== null && foldedOn === stepKey,
    fold: useCallback(() => setFoldedOn(stepKey), [setFoldedOn, stepKey]),
    unfold: useCallback(() => setFoldedOn(null), [setFoldedOn]),
  };
}

/** Rounds whose panel this page has already opened by itself, or left closed because the person closed it. */
const shownByItself = new Set<string>();

/**
 * On a desktop your running round opens in the chat's place by itself, also after a reload. An open chat is left alone
 * then: it carries the way back to the round. A window that turns from one layout into the other takes the round along:
 * the same round is never in two places, or in none. P1857 D55: your own request waits there too, so a reload opens the
 * panel on it and Cancel is in reach; the yes to it then opens nothing again, so a chat being read stays and a closed
 * panel stays closed. A request to you never opens there (D72: its notice stands at the top of the call), so a panel
 * showing it gives it back: on a phone the sheet closes, on a desktop the panel shows the chat again.
 */
function useOwnRoundPlace(
  { rootId, stepKey }: ReturnType<typeof useOwnRound>,
  { isDesktop, chatOpen }: WiringInput,
  { activeThreadId, setActiveThreadId, openRoundPanel, closeSheet }: RoundPanelState,
) {
  const showsIt = activeThreadId !== null && activeThreadId === rootId;
  const askedOfMe = stepKey?.endsWith(':incoming') === true;
  const wasDesktop = useRef(isDesktop);
  useEffect(() => {
    const turned = wasDesktop.current !== isDesktop;
    wasDesktop.current = isDesktop;
    if (!rootId) return;
    if (!isDesktop || askedOfMe) {
      if (showsIt && isDesktop) setActiveThreadId(null);
      else if (showsIt) closeSheet();
      return;
    }
    const seen = shownByItself.has(rootId);
    shownByItself.add(rootId);
    if (!chatOpen && (turned || !seen)) openRoundPanel(rootId);
  }, [rootId, askedOfMe, isDesktop, chatOpen, showsIt, openRoundPanel, closeSheet, setActiveThreadId]);
}

/** P1857 (D5): a round about a point or story starts in the chat: on the card itself, or from the picker. */
function useChatAsk(
  listening: ReturnType<typeof useListeningGame>,
  requestToListen: ReturnType<typeof useRoomAsk>['requestToListen'],
  userId: string,
  participantIds: readonly string[],
  authorNames: Record<string, string>,
) {
  const { enabled, openRound, openDraft } = listening;
  const sole = soleOtherInCall(userId, participantIds);
  const canAsk = enabled && !openRound && othersInCall(userId, participantIds).length > 0;
  const askName = sole ? authorNames[sole] ?? null : null;
  return useMemo(() => ({
    canAsk,
    askName,
    startFromPoint: (pointId: string) => requestToListen({ pointId }),
    startFromStory: (storyId: string) => requestToListen({ storyId }),
    openTopicPicker: () => openDraft({ partnerId: sole }),
  }), [canAsk, askName, requestToListen, openDraft, sole]);
}

/** P1767: the round's panel is fetched before the first round, so opening it does not wait for code. */
function usePreloadRoundPanel(on: boolean) {
  useEffect(() => { if (on) void import('@/app/pages/chat/ThreadPanel').catch(() => undefined); }, [on]);
}

const TILE_NOTICE_MS = 4000;

/**
 * UAT round 2: after you say Not now, your tile shows "Say why out loud". Driven by the round actually moving from
 * pending to declined, so it shows only when the decline landed, whether it was said on the tile or in the panel.
 */
export function useSayWhyAfterOwnDecline(
  rounds: readonly ListeningRound[],
  userId: string,
  showTileNotice: (identity: string, text: string) => void,
) {
  const seen = useRef(new Map<string, ListeningRound['status']>());
  useEffect(() => {
    for (const r of rounds) {
      const before = seen.current.get(r.id);
      seen.current.set(r.id, r.status);
      if (userId && r.partnerId === userId && before === 'pending' && r.status === 'declined') {
        showTileNotice(userId, LISTENING_GAME_UI.sayWhyOutLoud);
      }
    }
  }, [rounds, userId, showTileNotice]);
}

/** One short line per tile that fades after a few seconds ("Say why out loud", "No one else has opted in yet"). */
function useTileNotices() {
  const [tileNotices, setTileNotices] = useState<Record<string, string>>({});
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    const map = timers.current;
    return () => { for (const t of map.values()) clearTimeout(t); };
  }, []);
  const showTileNotice = useCallback((identity: string, text: string) => {
    setTileNotices((prev) => ({ ...prev, [identity]: text }));
    const prior = timers.current.get(identity);
    if (prior) clearTimeout(prior);
    timers.current.set(identity, setTimeout(() => {
      timers.current.delete(identity);
      setTileNotices((prev) => Object.fromEntries(Object.entries(prev).filter(([k]) => k !== identity)));
    }, TILE_NOTICE_MS));
  }, []);
  return { tileNotices, showTileNotice };
}
