/**
 * @file use-transcribe-notice.ts
 * @description P1857 round 12, D128: "{first name} started AI transcription", for everyone already in the call but the one
 * who started it. It reads what the call already reads (up to 15 s late) and asks for nothing itself. A transcript that ran
 * when you came in is not news: its label says so ("Transcribing everyone · started by"). Nor is one that somebody outside
 * the call makes, until someone in the call joins it.
 */
import { useEffect, useRef, useState } from 'react';
import { getFirstName } from '@/app/components/partners/utils';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { peopleOfCall, recorderInCall, recorderName } from '@/app/contexts/who-transcribes';
import type { UseCall } from '@/lib/calls/use-call';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { rewordNotice, sayInCall } from './call-notices';
import { PEOPLE_SETTLE_MS } from './use-people-notices';

const idOf = (roomId: string) => `transcribing:${roomId}`;

/** True once the people of the call have had time to appear; after a reconnect they get it again. */
function useSettled(on: boolean): boolean {
  const [settled, setSettled] = useState(false);
  if (!on && settled) setSettled(false);
  useEffect(() => {
    if (!on) return;
    const timer = setTimeout(() => setSettled(true), PEOPLE_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [on]);
  return on && settled;
}

/** `breakouts`: whoever starts it in one breakout room starts it for all of them (P1908). */
export function useTranscribeNotice(live: CallContextValue['live'], tiles: UseCall['tiles'], on: boolean, breakouts?: Breakouts): void {
  const ready = useSettled(on) && live !== undefined;
  const people = peopleOfCall(tiles, breakouts);
  const starter = live ? recorderInCall(live, people) : undefined;
  const room = live && starter !== undefined ? live.roomId : null;
  const mine = tiles.some((t) => t.isLocal && t.identity === starter);
  const text = live && starter !== undefined ? CALL_SCREEN_COPY.startedTranscribing(getFirstName(recorderName(live, starter, people) || CALL_SCREEN_COPY.someone)) : '';
  /** The rooms already told of, or running when this person came in; null until the call was first looked at. A new start is
   *  a new room (call-auto-transcribe.ts), so each start is told once. */
  const known = useRef<Set<string> | null>(null);
  /** Whom the last notice names: they may leave while it shows, and the next recorder did not start it. */
  const named = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!ready) return;
    const first = known.current === null;
    const rooms = (known.current ??= new Set());
    if (!room || rooms.has(room)) return;
    rooms.add(room);
    named.current = starter;
    if (!first && !mine) sayInCall({ id: idOf(room), kind: 'transcription', text });
  }, [ready, room, mine, text, starter]);
  // A name that came after it: only while the notice still shows.
  useEffect(() => { if (room && text && starter === named.current) rewordNotice(idOf(room), text); }, [room, text, starter]);
}
