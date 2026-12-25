/**
 * @file app-call-window-model.ts
 * @description P1910: what the Android app's small floating window shows of a call, and when a call may become one.
 */
import type { CallShare, CallStatus, CallTile } from '@/lib/calls/call-config';
import { pickShownTile, type SpeakerMemory } from './floating-window-model';

export interface AppCallWindow {
  /** Leaving the app now shrinks the call to the small window. */
  mayFloat: boolean;
  /** Someone else's shared screen, shown before any person. */
  share: CallShare | null;
  /** The other person shown when there is no such screen. Never you. */
  person: CallTile | null;
}

const LIVE: readonly CallStatus[] = ['in-call', 'reconnecting'];

/**
 * A connected call with somebody else in it and at least one picture. Once it floats it stays until the call ends: a camera
 * switched off, or the other person leaving, does not make the window vanish under the person's eyes.
 */
export function appCallWindow(call: { status: CallStatus; tiles: readonly CallTile[]; share: CallShare | null }, memory: SpeakerMemory, floating: boolean): AppCallWindow {
  const others = call.tiles.filter((t) => !t.isLocal);
  const share = call.share && !call.share.isLocal && call.share.video ? call.share : null;
  // P1796's choice, but a person whose camera is on goes before one whose camera is off.
  const person = pickShownTile(others.filter((t) => t.video), memory) ?? pickShownTile(others, memory);
  const pictures = Boolean(call.share?.video) || call.tiles.some((t) => t.video);
  return { mayFloat: LIVE.includes(call.status) && (floating || (others.length > 0 && pictures)), share, person };
}
