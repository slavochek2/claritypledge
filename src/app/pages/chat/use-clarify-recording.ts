/**
 * P1631: Clarify on the live recording (the Clarify button on the recording banner). `press()` asks the server for a thread on this person's own read set of the room
 * (a table's round, their own lines, or the whole room in a DM or group: the server decides, once, at the press), then opens the Mirror beside the room's chat exactly as the
 * chat-row Clarify does. `pending` is true while the press is in flight, so the button can be disabled.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { startRecordingClarify, type StartClarifyChatResult } from '@/app/data/clarify-service';
import { RECORDING_NOTHING_YET_TOAST } from '@/app/components/session/capture-copy';
import { CLARIFY_FAILED_TOAST } from './clarify-copy';
import { pressClarify } from './clarify-press';
import { trackClarifyStart } from './clarify-run';
import { chatPath } from './chat-view-model';
import { askCallMirror, useClarifyKeepsCall } from '@/app/components/calls/use-call-mirror';
import { firstWordsSeen } from '@/app/components/calls/room/use-first-text';

/** `onNoWords` (P1857 D114): what a press does while the recording has no words yet, in place of "Nothing recorded yet". */
export function useClarifyRecording(roomId: string | null, conversationId: string | null, onNoWords?: () => void): { press: () => void; pending: boolean } {
  const noWords = useRef(onNoWords);
  noWords.current = onNoWords;
  const navigate = useNavigate();
  const location = useLocation();
  const inCallScreen = useClarifyKeepsCall();
  const locationRef = useRef(location);
  locationRef.current = location;
  const mounted = useRef(true);
  const inFlight = useRef(false);
  const [pending, setPending] = useState(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const press = useCallback(() => {
    if (!roomId || !conversationId || inFlight.current) return;
    inFlight.current = true;
    setPending(true);
    const startedAt = locationRef.current.pathname;
    const keep = inCallScreen.current;
    void (async () => {
      try {
        const answer: StartClarifyChatResult = await trackClarifyStart(async (threadKnown) => {
          const r = await startRecordingClarify(roomId);
          if (r.status === 'started') threadKnown(r.threadRootId);
          return r;
        });
        if (answer.status === 'empty') {
          // Someone's words are in, only none this person may read: Your Mirror would not say so, the toast does.
          if (noWords.current && mounted.current && !firstWordsSeen(roomId)) noWords.current();
          else toast(RECORDING_NOTHING_YET_TOAST);
          return;
        }
        pressClarify({
          start: () => Promise.resolve(answer),
          navigate, here: () => locationRef.current, alive: () => mounted.current,
          startedAt, openOn: keep ? startedAt : chatPath(conversationId), run: true, place: 'recording',
          onOpened: askCallMirror, // P1846: at every width, or a second press on the same recording goes unseen
        });
      } catch {
        toast.error(CLARIFY_FAILED_TOAST);
      } finally {
        inFlight.current = false;
        if (mounted.current) setPending(false);
      }
    })();
  }, [roomId, conversationId, navigate, inCallScreen]);
  return { press, pending };
}
