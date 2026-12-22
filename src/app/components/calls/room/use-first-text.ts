/**
 * @file use-first-text.ts
 * @description P1857 round 9, D114: Your Mirror says it is listening until this call's live text has its first words. Read
 * only while the tab is on screen and nothing has come yet, one request at a time, and slower once a minute has passed.
 */
import { useEffect, useState } from 'react';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { roomHasText } from '@/app/data/room-has-text';
import { oneReadAtATime } from '@/lib/one-read-at-a-time';
import { startVisiblePoll } from '@/lib/visible-poll';

export const FIRST_TEXT_POLL_MS = 3000;
const SLOW_POLL_MS = 15_000;
const SLOW_AFTER_MS = 60_000;

/** Rooms whose first words were seen: they stay. */
const spoken = new Set<string>();
export const firstWordsSeen = (roomId: string): boolean => spoken.has(roomId);

/** null: not known yet. `on`: this call is being transcribed and the answer is on screen. */
export function useFirstText(on: boolean): boolean | null {
  const { roomId, destination } = useRoomCapture();
  const [answer, setAnswer] = useState<{ roomId: string; has: boolean } | null>(null);
  // The server has stored a line of your own.
  if (roomId && destination) spoken.add(roomId);
  const known = roomId !== null && (spoken.has(roomId) || (answer?.roomId === roomId && answer.has));
  const [slow, setSlow] = useState(false);
  const waits = on && roomId !== null && !known;
  useEffect(() => {
    if (!waits) return;
    const timer = setTimeout(() => setSlow(true), SLOW_AFTER_MS);
    return () => { clearTimeout(timer); setSlow(false); };
  }, [waits]);
  useEffect(() => {
    if (!waits || !roomId) return;
    const reader = oneReadAtATime(
      (signal) => roomHasText(roomId, signal),
      (has) => { if (has) spoken.add(roomId); setAnswer({ roomId, has }); },
      'the first words read',
    );
    if (document.visibilityState !== 'hidden') reader.read();
    const stop = startVisiblePoll(reader.read, slow ? SLOW_POLL_MS : FIRST_TEXT_POLL_MS);
    return () => { stop(); reader.cancel(); };
  }, [waits, roomId, slow]);
  if (!roomId) return null;
  return known || (answer?.roomId === roomId ? answer.has : null);
}
