/**
 * @file hours-refused.ts
 * @description P1892: transcription in a room without a call was refused for the month's hours. It can be started from the chat,
 * a call, the event room and the Transcribe page, so the refusal is kept here and said in one place (HoursRefusedNotice).
 */
import { useSyncExternalStore } from 'react';
import type { HoursRefusal } from './MeetingHoursUsed';

interface Refused { who: HoursRefusal; userId: string }

let refused: Refused | null = null;
const listeners = new Set<() => void>();

/** Kept with the account it was said to, so the next person signed in here never reads it. */
export function setHoursRefused(next: Refused | null): void {
  refused = next;
  listeners.forEach((l) => l());
}

export const useHoursRefused = () => useSyncExternalStore(
  (l) => {
    listeners.add(l);
    return () => void listeners.delete(l);
  },
  () => refused,
  () => null,
);
