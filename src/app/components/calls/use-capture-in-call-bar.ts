/**
 * P1711 (founder, one bar outside the call) and P1863 (founder, after using it: "why two banners? … then it disappears and
 * this thing below appears"): while the call screen is minimised and this person is transcribing that call's chat, the call
 * bar stands for both, from the start of the transcript to its end, and says "Transcribing" after the timer. Its way back
 * leads to the call screen, where Clarify, Pause and Stop are. So the room capture bar stays out of the page.
 *
 * The room capture bar comes back for everything its status has to say (useCaptureStatus: paused by hand, a lost, silent or
 * switched microphone, audio not reaching us, stalled text, another tab recording) and offline. Not while it would only say
 * "Transcribing" or "Stopping…", nor "Muted", which the bar's own Mute shows; and not for the live read, which names who is
 * transcribing up to 15 s late.
 *
 * The call's end stops the transcript it started (use-call-end-notices.ts) and then saves the last words. The bar stays
 * folded over that, so hanging up does not bring up a bar that is on its way out. The stop can begin a render after the
 * call is gone; a transcript that goes on after the call gets its bar back after that moment (END_GRACE_MS).
 */
import { useEffect, useState } from 'react';
import { callBusy, useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { useRoomCapture, type RoomCaptureContextValue } from '@/app/contexts/room-capture-context';
import { useConnectivity } from '@/app/contexts/offline-status-context';
import { useCaptureStatus } from '@/app/components/session/capture-status';

/** How long after a call ended its transcript's stop may take to begin: renders, not requests. Nothing on screen says a
 *  transcript goes on during it, so it stays too short to notice. */
export const END_GRACE_MS = 300;

/** The capture is the last call's chat's. */
const ofThisCall = (ctx: CallContextValue, capture: RoomCaptureContextValue): boolean =>
  !!capture.conversationId && capture.conversationId === ctx.lastConversationId;

/** What the call bar can stand for, from the capture's own status; null when the room capture bar has something to say. */
function useFoldedStatus(): 'running' | 'muted' | 'stopping' | null {
  const { kind } = useCaptureStatus();
  const { offline } = useConnectivity();
  return !offline && (kind === 'running' || kind === 'muted' || kind === 'stopping') ? kind : null;
}

export function useCaptureInCallBar(): boolean {
  const ctx = useRoomCall();
  const capture = useRoomCapture();
  const { offline } = useConnectivity();
  const folded = useFoldedStatus();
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
  if (inCall) return !ctx.screenOpen && folded !== null;
  return afterCall && !offline;
}

/** Whether the call bar says "Transcribing": this person's words are being transcribed, or someone else's in the call.
 *  Never beside the room capture bar saying otherwise, and not while stopping. */
export function useCallBarTranscribing(ctx: CallContextValue): boolean {
  const capture = useRoomCapture();
  const folded = useFoldedStatus();
  const { live } = ctx;
  // While muted this person still has a seat in the transcript, so the live read counts them too.
  const others = !!live && live.recordingCount > (live.iAmRecording ? 1 : 0);
  if (!ofThisCall(ctx, capture) || !capture.barVisible) return !!live;   // nothing of this person's runs here
  return folded === 'running' || (folded === 'muted' && others);
}
