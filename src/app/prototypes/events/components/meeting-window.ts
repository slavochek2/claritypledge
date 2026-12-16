/**
 * @file meeting-window.ts
 * @description P1746: when an online event's own room is open. Pure, and apart from meeting-room-model.ts so that a page which only
 * asks "is it open?" (the confirmation, P1855) does not load the calls.
 */
import type { EventWithHost } from '@/app/types';

export const MEETING_OPEN_BEFORE_MS = 45 * 60 * 1000;
export const MEETING_GRACE_AFTER_MS = 15 * 60 * 1000;
export const MEETING_MAX_DURATION_MS = 180 * 60 * 1000;

export type MeetingWindowState = 'cancelled' | 'too_early' | 'open' | 'ended';

export interface MeetingWindow {
  startMs: number;
  openAtMs: number;
  endAtMs: number | null;
  closeAtMs: number;
  state: MeetingWindowState;
}

export function computeMeetingWindow(
  event: Pick<EventWithHost, 'status' | 'datetime' | 'durationMinutes'>,
  nowMs: number,
): MeetingWindow {
  const startMs = new Date(event.datetime).getTime();
  const openAtMs = startMs - MEETING_OPEN_BEFORE_MS;
  const endAtMs = event.durationMinutes > 0 ? startMs + event.durationMinutes * 60_000 : null;
  const maxCloseMs = startMs + MEETING_MAX_DURATION_MS;
  const closeAtMs = endAtMs !== null ? Math.min(endAtMs + MEETING_GRACE_AFTER_MS, maxCloseMs) : maxCloseMs;
  const state: MeetingWindowState =
    event.status === 'cancelled'
      ? 'cancelled'
      : nowMs >= closeAtMs
        ? 'ended'
        : nowMs < openAtMs
          ? 'too_early'
          : 'open';
  return { startMs, openAtMs, endAtMs, closeAtMs, state };
}
