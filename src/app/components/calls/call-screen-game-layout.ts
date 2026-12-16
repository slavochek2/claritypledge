/**
 * @file call-screen-game-layout.ts
 * @description P1725 + P1776: which calls offer the Listening Game: events, and one-on-one and group calls.
 */
import { chatOffersListeningGame } from '@/app/data/call-listening-chat';
import type { ScreenModel } from './call-screen-model';

/** Event calls as before; one-on-one and group calls offer the game too (the app switch lives in call-listening-chat). */
export function gameCallKinds(model: ScreenModel) {
  const inCall = model.mode === 'connecting' || model.mode === 'direct' || model.mode === 'group';
  const isEventCall = Boolean(inCall && model.chat?.kind === 'event' && model.chat.event?.id);
  const isGameCall = isEventCall || Boolean(inCall && model.chat?.kind !== 'event' && chatOffersListeningGame(model.chat?.kind));
  return { inCall, isEventCall, isGameCall };
}
