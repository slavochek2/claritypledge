/**
 * @file who-transcribes.ts
 * @description Who in this call transcribes it. The live read names everyone recording in the chat's room, a member outside
 * the call among them, so each answer here is matched with the people in the call.
 */
import type { ChatLiveTranscription } from '@/app/data/chat-live-transcription';

interface Person { id: string; name: string }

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
