/**
 * @file leave-live-room.ts
 * @description Fix B: a sign-out ends the live room this tab holds (its creator) or gives up the seat (its joiner), before
 * the session goes. Best effort, and bounded (P1912): a request that never gets an answer must not hold the sign-out.
 */
import { clearSessionJoiner, patchClaritySessionLiveState } from '@/app/data/api';

const LEAVE_ROOM_BOUND_MS = 2_000;

export async function leaveLiveRoom(): Promise<void> {
  // P1058: release_joiner_seat needs the room code to authorize an ANONYMOUS release. This
  // path only runs while signing OUT, so the caller is signed in and is authorized on
  // auth.uid() alone — the code is read for symmetry with the other two call sites and is
  // harmless when absent. clarity-live-page.tsx writes both keys to the same sessionStorage.
  const leave = async () => {
    try {
      const sessionId = sessionStorage.getItem('clarity_live_session_id');
      if (!sessionId) return;
      const sessionCode = sessionStorage.getItem('clarity_live_session_code');
      const isCreator = sessionStorage.getItem('clarity_live_is_creator') === 'true';
      if (isCreator) {
        await patchClaritySessionLiveState(sessionId, { sessionEnded: true, sessionEndedAt: new Date().toISOString() });
      } else {
        await clearSessionJoiner(sessionId, sessionCode);
      }
    } catch { /* best effort, blocked storage included: the sign-out goes on */ }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([leave(), new Promise<void>((resolve) => { timer = setTimeout(resolve, LEAVE_ROOM_BOUND_MS); })]);
  clearTimeout(timer);
}
