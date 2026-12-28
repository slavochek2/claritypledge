/**
 * @file who-transcribes.ts
 * @description Who in this call transcribes it. The live read names everyone recording in the chat's room, a member outside
 * the call among them, so each answer here is matched with the people in the call: transcription is one switch for the main
 * call and all its breakout rooms (P1908).
 */
import type { ChatLiveTranscription } from '@/app/data/chat-live-transcription';
import type { CallTile } from '@/lib/calls/call-config';
import type { Breakouts } from './use-breakouts';

interface Person { id: string; name: string }

/** Everyone in the call: this page's own room, and those the server's copy has in another one. Their names are not known
 *  here (''), which the callers handle as they do a tile whose name has not arrived. */
export function peopleOfCall(tiles: readonly Pick<CallTile, 'identity' | 'name'>[], b: Pick<Breakouts, 'copy' | 'open'> | null | undefined): Person[] {
  const here = tiles.map((t) => ({ id: t.identity, name: t.name }));
  if (!b?.open || !b.copy) return here;
  const known = new Set(here.map((p) => p.id));
  return [...here, ...Object.entries(b.copy.people).filter(([id, p]) => p.present && !known.has(id)).map(([id]) => ({ id, name: '' }))];
}

/** The earliest of the recorders who is in this call, `except` one person (yourself); undefined when nobody in it records. */
export function recorderInCall(live: ChatLiveTranscription, people: readonly Person[], except: string | null = null): string | undefined {
  return live.recordingIds.find((id) => id !== except && people.some((p) => p.id === id));
}

/** A tile whose name has not arrived yet ('') gives way to the read's name (round 118, Gemini 5), but only when the read
 *  names this recorder: its name is the earliest recorder's, who may be outside the call (round 119, GLM 3). Otherwise ''
 *  and the caller says "Someone". */
export function recorderName(live: ChatLiveTranscription, recorder: string, people: readonly Person[]): string {
  return people.find((p) => p.id === recorder)?.name || (live.recordingIds[0] === recorder ? live.starterName : '');
}
