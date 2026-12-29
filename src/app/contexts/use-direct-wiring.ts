/**
 * @file use-direct-wiring.ts
 * @description The direct call's wiring (ring first, connect on the answer, the P1799 recording join notice) and the call's
 * signals (ring sound and title, P1738's store-app ongoing-call service). Split from call-provider.tsx (quality ratchet).
 */
import { useMemo, useRef, type MutableRefObject } from 'react';
import type { JoinOptions, UseCall } from '@/lib/calls/use-call';
import { useDirectConnect } from './use-direct-connect';
import { useDirectCallFlow } from './use-direct-call-flow';
import { useRingSignals } from './use-ring-signals';
import { useConnectedSound } from './use-connected-sound';
import { useStoreAppCallFor, type LeaveBySystem } from './use-store-app-call';

/**
 * The ring's sound and title (useRingSignals), and P1738: inside the store app, a connected call (direct, group, or an
 * event room, which runs on this engine through useRoomCall) starts the app's ongoing-call service, so a tapped link
 * only brings the app forward (Solution 11).
 */
export function useCallSignals(
  direct: ReturnType<typeof useDirectCallFlow>,
  call: UseCall,
  conversationId: string | null,
  leaveCall: LeaveBySystem,
) {
  useRingSignals(direct.incoming, direct.outgoing);
  useConnectedSound(direct.directCallId, call.status === 'in-call', call.tiles.some((t) => !t.isLocal));
  useStoreAppCallFor(direct, call, conversationId, leaveCall);
}


/** D16-D23: a direct call rings first and connects only after the answer (split from CallProvider, quality ratchet). P1799:
 *  `askJoin` and `declineJoin` are set once the recording join notice exists. */
export function useDirectWiring(
  call: UseCall, start: (id: string, opts?: JoinOptions) => Promise<void>, setScreenOpen: (open: boolean) => void, attempt: MutableRefObject<number>,
  o: { account: string | null; accessToken: string | null; busy: boolean; endedByServer: Parameters<typeof useDirectCallFlow>[0]['endedByServer']; quietEnd: Parameters<typeof useDirectCallFlow>[0]['quietEnd'] },
) {
  const askJoin = useRef<((id: string, current?: () => boolean) => Promise<boolean>) | null>(null);
  const declineJoin = useRef<(() => void) | null>(null);
  const { turnCameraOn, connect, opening, toggleOpeningMute } = useDirectConnect(call.cameraOn, call.toggleCamera, start, setScreenOpen, askJoin, declineJoin, attempt);
  const direct = useDirectCallFlow({
    ...o,
    connect,
    leaveEngine: call.leave,
    engineStatus: call.status,
    engineFailure: call.failure,
    othersHere: call.tiles.some((t) => !t.isLocal),
    turnCameraOn,
    cameraOn: call.cameraOn,
    muted: call.muted,
    toggleMute: call.toggleMute,
  });
  // Only while the call is still this tab's: Leave, or the other person hanging up, closes the screen at once.
  const now = direct.directCallId === null || o.busy ? null : opening;
  // Before the engine has a join its Mute is the coming join's, and until the call connects so is its Camera.
  const connecting = now !== null || (direct.directCallId !== null && call.status === 'joining');
  const { joinCameraOn, toggleJoinCamera } = direct;
  const shownCall = useMemo(() => (connecting ? {
    ...call,
    ...(now && { muted: now.muted, toggleMute: toggleOpeningMute }),
    cameraOn: joinCameraOn,
    toggleCamera: toggleJoinCamera,
  } : call), [connecting, call, now, toggleOpeningMute, joinCameraOn, toggleJoinCamera]);
  return { direct, askJoin, declineJoin, opening: now?.id ?? null, shownCall };
}
