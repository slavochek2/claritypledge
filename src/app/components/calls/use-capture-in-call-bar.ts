/**
 * P1711 (founder, one bar outside the call): while the call screen is minimised and this person is transcribing that call's
 * chat, the call's green strip stands for both. Its transcribing line says so, and its name returns to the call screen,
 * where the transcription banner keeps Clarify, Pause and Stop. So the room capture bar stays out of the page, and the two
 * bars no longer stack for one session.
 *
 * Folded only while the strip can actually say it (review: Gemini 2 and 3, GLM 5): the strip has its "{name} is transcribing"
 * line (the live read answers up to 15 s after a start, and not at all offline), and the capture runs cleanly. A pause, a
 * lost or silent microphone, lost audio, a stalled send, a stop in progress or a lost connection (review round 2, Gemini 2) is said only by the transcription bar, so
 * then it shows again.
 */
import { callBusy, useRoomCall } from '@/app/contexts/call-context';
import { useRoomCapture } from '@/app/contexts/room-capture-context';
import { useConnectivity } from '@/app/contexts/offline-status-context';

export function useCaptureInCallBar(): boolean {
  const ctx = useRoomCall();
  const capture = useRoomCapture();
  const { offline } = useConnectivity();
  if (!ctx || ctx.screenOpen || !callBusy(ctx.call.status) || !ctx.live?.starterName) return false;
  if (!capture.conversationId || capture.conversationId !== ctx.lastConversationId) return false;
  const clean = !offline && capture.phase === 'capturing' && !capture.micLost && !capture.audioLost && !capture.inputSilent
    && !capture.tapDown && !capture.stopping && !capture.micSwitched;
  return clean;
}
