/**
 * @file call-screen-game-layout.ts
 * @description P1725 + P1776: the Listening Game's part of the call screen. Which calls offer it (events, and
 * one-on-one and group calls) and the phone drawer rule (D5). Every game call uses the meeting room stage (D4).
 */
import type { CallContextValue } from '@/app/contexts/call-context';
import { chatOffersListeningGame } from '@/app/data/call-listening-chat';
import type { ScreenModel } from './call-screen-model';
import type { CallMirror } from './use-call-mirror';
import { useCallListeningWiring } from './use-call-listening-wiring';
import type { ChatAuthor } from '@/app/data/chat-ui-helpers';

type Game = ReturnType<typeof useCallListeningWiring>;

/** Event calls as before; one-on-one and group calls offer the game too (the app switch lives in call-listening-chat). */
export function gameCallKinds(model: ScreenModel) {
  const inCall = model.mode === 'connecting' || model.mode === 'direct' || model.mode === 'group';
  const isEventCall = Boolean(inCall && model.chat?.kind === 'event' && model.chat.event?.id);
  const isGameCall = isEventCall || Boolean(inCall && model.chat?.kind !== 'event' && chatOffersListeningGame(model.chat?.kind));
  return { inCall, isEventCall, isGameCall };
}

/**
 * D5: the phone drawer under the tiles. Where the chat stays in the call (events; a guest's call, P1809 D11) it holds the
 * chat and the Mirror too; elsewhere it opens for the round only, and the plain chat button leaves the call screen (P1711).
 */
export function gameLayout(o: {
  inCall: boolean; isDesktop: boolean; chatInCall: boolean; isGameCall: boolean;
  chatOpen: boolean; mirror: CallMirror | null; game: Game;
}) {
  const drawer = o.chatInCall
    ? o.chatOpen || Boolean(o.mirror)
    : o.isGameCall && o.chatOpen && Boolean(o.game.openRoundThreadId || o.game.listening.drafting);
  return { mobileDrawer: o.inCall && !o.isDesktop && drawer };
}

/**
 * P1776 (founder, phone): a one-on-one or group call hides its name-and-timer block while its round is open under the
 * tiles, so the round gets that room. Its top row (Minimise, the transcription pill and its Stop) stays as it is. An event
 * call has no such block.
 */
export function hidesCallName(isEventCall: boolean, mobileDrawer: boolean): boolean {
  return !isEventCall && mobileDrawer;
}

/** The call screen's game: its state and side panel (use-call-listening-wiring) and the layout it decides. */
export function useCallGame(o: {
  ctx: CallContextValue; model: ScreenModel; inCall: boolean; isDesktop: boolean; isEventCall: boolean; chatInCall: boolean; isGameCall: boolean;
  userId: string; authors?: Record<string, ChatAuthor>; chatOpen: boolean; setChatOpen: (open: boolean) => void;
  panelKey: string; mirror: CallMirror | null;
}) {
  const game = useCallListeningWiring({ ...o, closeMirror: o.mirror?.close });
  return { game, ...gameLayout({ ...o, game }) };
}
