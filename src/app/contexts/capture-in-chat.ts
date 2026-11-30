/**
 * @file capture-in-chat.ts
 * @description Is this person's room capture recording in a given chat? Either the capture knows the chat, or (an event chat
 * whose capture was started from the event page) only its event. Shared by the chat's Transcribe (P1604) and the call screen
 * (P1711), so both agree on when Transcribe is "on".
 */
import { LIVE_PHASES, type CapturePhase } from './room-capture-core';

type CaptureWhere = { phase: CapturePhase | string; conversationId: string | null; eventId: string | null };

const inChat = (capture: CaptureWhere, conversationId: string, eventId: string | null) =>
  capture.conversationId === conversationId || (!!eventId && capture.eventId === eventId);

export function capturingInChat(capture: CaptureWhere, conversationId: string, eventId: string | null): boolean {
  return LIVE_PHASES.has(capture.phase as CapturePhase) && inChat(capture, conversationId, eventId);
}

/** The capture is opening the microphone and the room for this chat (the call screen's "Starting…", P1711 review Codex 6). */
export function startingInChat(capture: CaptureWhere, conversationId: string, eventId: string | null): boolean {
  return capture.phase === 'starting' && inChat(capture, conversationId, eventId);
}
