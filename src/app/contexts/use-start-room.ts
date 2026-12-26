/**
 * @file use-start-room.ts
 * @description How Call, Join and Rejoin start or join a chat's call from outside the direct-call flow (moved out of
 * call-provider.tsx unchanged, plus P1799's join notice).
 * - Review round 1 (Codex 9): a group or event call started by the person leaves their own direct call and withdraws a
 *   ring still going out (the engine-only leave inside start would leave the direct flow holding the call, or ringing
 *   on). The direct flow's own connect goes through start, never through this.
 * - P1920 D3: the direct call ends for both once the switch goes ahead (after the recording notice, while the press is
 *   still current): a deliberate departure, as the red button.
 * - Review round 5n (Opus 3): nor during a sign-out from this tab, as Call and Accept: its pass would be issued in a
 *   login about to be deleted.
 * - P1799 (b): a call already recording asks Join / Leave first. Every press asks the server, also when this tab knows of
 *   no running call: it may not have heard yet, and then Call joined a recorded call without asking (seen 2026-12-12 in
 *   machine check 3). A direct call's connect asks every time too. Review r4 (Codex 2): a newer press while the question or its read is out wins, and a
 *   sign-out begun meanwhile stops it. So do Leave, another account and the provider going away: the press takes a number
 *   from the provider's own switch counter (`attempt`), which each of those moves on. `tryStartRoom` resolves false when nothing was started (Leave, or overtaken).
 */
import { useCallback, useEffect, useState, type MutableRefObject } from 'react';
import { signOutUnderWay } from '@/app/data/before-sign-out';
import type { JoinOptions } from '@/lib/calls/use-call';
import { useRecordingJoinNotice, type RecordingJoinNoticeState } from './use-recording-join-notice';
import type { DirectDeparture } from './use-direct-leave';

export function useStartRoom(
  account: string | null,
  attempt: MutableRefObject<number>,
  closeOutgoing: () => void,
  leaveDirect: (departure: DirectDeparture) => unknown,
  start: (id: string, opts?: JoinOptions) => Promise<void>,
): {
  startRoom: (id: string, opts?: JoinOptions) => Promise<void>;
  tryStartRoom: (id: string, opts?: JoinOptions) => Promise<boolean>;
  joinNotice: RecordingJoinNoticeState;
  /** P1928: a press is under way, from the recording check and its question to the join: nothing may cover it. */
  starting: boolean;
} {
  const joinNotice = useRecordingJoinNotice();
  const [presses, setPresses] = useState(0);
  const { confirm, answer } = joinNotice;
  // A question asked for one account does not stay on the page after a sign-out or a switch to another.
  useEffect(() => () => answer(false), [account, answer]);
  const tryStartRoom = useCallback(async (id: string, opts?: JoinOptions) => {
    if (!account || signOutUnderWay()) return false;
    const mine = ++attempt.current;
    const current = () => attempt.current === mine && !signOutUnderWay();
    setPresses((n) => n + 1);
    try {
      if (!(await confirm(id, current)) || !current()) return false;
      closeOutgoing();
      // P1920 D3 (founder decision, metered-services rule 3's sixth exception): this press's hang-up goes out even if the
      // tab was hidden while the recording check (and, for a recorded call, its question) settled.
      leaveDirect('switch');
      await start(id, opts);
      return true;
    } finally {
      setPresses((n) => n - 1);
    }
  }, [account, attempt, closeOutgoing, confirm, leaveDirect, start]);
  const startRoom = useCallback(async (id: string, opts?: JoinOptions) => { await tryStartRoom(id, opts); }, [tryStartRoom]);
  return { startRoom, tryStartRoom, joinNotice, starting: presses > 0 };
}
