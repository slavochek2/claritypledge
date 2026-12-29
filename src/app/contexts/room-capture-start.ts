/**
 * @file room-capture-start.ts
 * @description What a start of the room capture is asked for and answers, and what is said when the server refuses one, or
 * ends a running one, because the month's meeting hours are used up (P1892). Used by room-capture-context.tsx.
 */
import { toast } from 'sonner';
import { HoursUsedError } from '@/app/data/transcribe-service';
import { setHoursRefused } from '@/app/components/plans/hours-refused';
import { ROOM_ENDED_NOTICE } from '@/app/components/session/capture-notice-copy';
import { captureCapRemainingMs, type CaptureRoomInfo, type CaptureState } from './room-capture-core';

/** The room a capture is in, as the callers of startCapture see it. */
export type CaptureRoomView = CaptureRoomInfo;

export interface StartCaptureOptions {
  eventId: string | null;
  displayName: string;
  /** P1604: start in THIS chat (its event room, or its own room). The server checks the caller may read it. */
  conversationId?: string | null;
  /** Join THIS room (a /transcribe/:code link) rather than the event's, the chat's or a new plain room. */
  room?: CaptureRoomView;
}

/**
 * What startCapture did. A person can be JOINED without capture having STARTED: the join RPC
 * recorded consent, then the microphone could not be opened (denied, absent, busy). Nothing
 * is captured in that case, the server records the end, and the caller decides what to show —
 * the ready screen shows its could-not-start message, the room page still shows the room.
 */
export interface CaptureStartResult {
  started: boolean;
  /** Set when the person joined, whether or not capture started. */
  room?: CaptureRoomView;
  /** `hours` (P1892): the month's hours are used up; HoursRefusedNotice says so, the caller shows nothing.
   *  `connection` (P1924): the recording bar's file did not download, so the microphone was never asked for. */
  reason?: 'join' | 'microphone' | 'hours' | 'connection';
}

/** A new start takes the last refusal's notice away. */
export const clearRefusedStart = () => setHoursRefused(null);

/** The answer of a start that failed. For the month's hours, the notice is raised for this person. */
export function refusedStart(err: unknown, userId: string): CaptureStartResult {
  if (!(err instanceof HoursUsedError)) return { started: false, reason: 'join' };
  setHoursRefused({ who: err.who, userId });
  return { started: false, reason: 'hours' };
}

/** The server rolls or ends a room 4 minutes before the cap; the refusal can come a little before or after that. */
const ROLL_WINDOW_MS = 10 * 60_000;

/** At the three hours a room normally goes on as Part 2; with the month's hours used up it does not. Never silently. */
export function sayIfNotCarriedOn(state: CaptureState): void {
  if (captureCapRemainingMs(state, Date.now()) < ROLL_WINDOW_MS) toast(ROOM_ENDED_NOTICE);
}
