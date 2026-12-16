/**
 * P1711 (founder, one bar outside the call) and P1863 (founder, after using it: "why two banners? … then it disappears and
 * this thing below appears"): while the call screen is minimised and this person is transcribing that call's chat, the call
 * bar stands for both, from the start of the transcript to its end, and says "Transcribing" after the timer. Its way back
 * leads to the call screen, where Clarify, Pause and Stop are. So the room capture bar stays out of the page.
 *
 * The room capture bar comes back only for what it alone can say or fix: a pause by hand, a lost or silent microphone, lost
 * audio, a stalled send, a microphone switch, no connection. Not while muted in the call (the bar's own Mute shows that), not
 * while stopping, and not in the seconds before the live read names who is transcribing.
 *
 * The call's end stops the transcript it started (use-call-end-notices.ts), a moment after the call itself is gone, and
 * then saves the last words. The bar stays folded over that, so hanging up does not bring up a bar that is on its way out;
 * a transcript that goes on after the call (it was running before it) gets its bar back after END_GRACE_MS.
 */
import { useEffect, useState } from 'react';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture, type RoomCaptureContextValue } from '@/app/contexts/room-capture-context';
import { useConnectivity } from '@/app/contexts/offline-status-context';

/** How long after a call ended its transcript's stop may take to begin. */
export const END_GRACE_MS = 2_000;

/** The capture is the last call's chat's. */
const ofThisCall = (ctx: CallContextValue, capture: RoomCaptureContextValue): boolean =>
  !!capture.conversationId && capture.conversationId === ctx.lastConversationId;

/** Nothing about the capture needs this person. */
function runsCleanly(c: RoomCaptureContextValue, offline: boolean): boolean {
  if (offline) return false;
  if (c.stopping) return true;
  if (c.micLost || c.audioLost || c.inputSilent || c.tapDown || c.micSwitched) return false;
  return c.phase === 'capturing' || c.pausedForMute;
}

export function useCaptureInCallBar(): boolean {
  const ctx = useRoomCall();
  const capture = useRoomCapture();
  const { offline } = useConnectivity();
  const mine = !!ctx && ofThisCall(ctx, capture);
  const inCall = !!ctx && callBusy(ctx.call.status);
  // Set during the call, cleared a moment after it: the transcript's own stop has begun by then, or it goes on by itself.
  const [afterCall, setAfterCall] = useState(false);
  if (inCall && mine && !afterCall) setAfterCall(true);
  const waiting = afterCall && !(inCall && mine) && !capture.stopping;
  useEffect(() => {
    if (!waiting) return;
    const t = setTimeout(() => setAfterCall(false), END_GRACE_MS);
    return () => clearTimeout(t);
  }, [waiting]);
  if (!ctx || !mine) return false;
  if (inCall) return !ctx.screenOpen && runsCleanly(capture, offline);
  return afterCall && !offline;
}

/** Whether the call bar says "Transcribing": this person's words are being transcribed, or someone else's in the call.
 *  Never beside the room capture bar saying otherwise, and not while stopping. */
export function useCallBarTranscribing(ctx: CallContextValue): boolean {
  const capture = useRoomCapture();
  const { offline } = useConnectivity();
  const someone = !!ctx.live?.starterName;
  if (!ofThisCall(ctx, capture)) return someone;
  if (capture.stopping || !runsCleanly(capture, offline)) return false;
  return capture.pausedForMute ? someone : true;
}
