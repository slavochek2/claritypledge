/**
 * @file call-join-mic.ts
 * @description P1857 D84: the microphone of one join. Every join opens it, and one that is refused ends the call. A join that
 * may go without (`JoinOptions.micOptional`: someone who asked to join a meeting) opens none while it starts muted, or starts
 * by itself (`unpressed`), and the browser has not allowed it, so nothing asks without a press; one that is refused goes on muted.
 */
import type { JoinOptions, Session } from './call-config';
import { micPermission } from './mic-permission';

/** `opened`: the session holds the stream and this call's copy. `none`: the call goes on without a microphone. */
export type JoinMic = 'opened' | 'none' | 'refused';

export async function openJoinMic(mine: Session, acquireMic: () => Promise<MediaStream>, opts?: JoinOptions): Promise<JoinMic> {
  const without = opts?.micOptional ? 'none' : 'refused';
  if (opts?.micOptional && (mine.muted || opts.unpressed) && (await micPermission()) !== 'granted') return 'none';
  try {
    mine.micStream = await acquireMic();
  } catch {
    return without;
  }
  const original = mine.micStream.getAudioTracks()[0];
  if (!original) return without;
  mine.clone = original.clone();
  return 'opened';
}
