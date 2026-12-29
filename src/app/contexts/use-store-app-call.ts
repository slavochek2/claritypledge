/**
 * @file use-store-app-call.ts
 * @description P1738 Part B, inside the store app only (every call below is a no-op elsewhere):
 * - Accept on the app's call screen opens the chat with `#answer=<call>`: the app confirms it at once, and once that call
 *   shows here as ringing the page runs P1711's own Accept for exactly it (microphone first, then accept). A marker for
 *   any other call, or a call no longer ringing, does nothing; what the person sees meanwhile is use-call-handover.ts's.
 * - A connected call starts the app's ongoing-call service (kept alive with the screen locked); it stops at the end.
 * - A phone call answered meanwhile holds the Clarity call: the microphone and the sound go off, and come back after.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  onCallEndedBySystem, onCallHold, reportCallState, takeAnswerMarker, confirmAnswerWithApp, confirmHandover, currentHandover, endHandover,
  subscribeHandover, type Handover,
} from '@/lib/store-app-calls';
import { watchCallSound } from '@/lib/store-app-call-sound';

export type LeaveBySystem = (opts: { bySystem: true }) => unknown;

interface Args {
  incomingCallId: string | null;
  accept: () => void;
  connected: boolean;
  conversationId: string | null;
  muted: boolean;
  toggleMute: () => unknown;
  /** Accept was pressed on the page's own card (Android's microphone question may now pause the app). */
  answering?: boolean;
  /** Android ended the call from outside the page (a headset's hang-up): the provider's leave, so the direct flow lets go of
   *  a one-to-one too (P1949), told that the phone did it: only this person goes (P1963). */
  leave?: LeaveBySystem;
}

export function useStoreAppCall({ incomingCallId, accept, connected, conversationId, muted, toggleMute, leave, answering }: Args): void {
  const acceptRef = useRef(accept);
  acceptRef.current = accept;
  // A marker read, once per Accept: `n` tells a second Accept of the same call from a re-render.
  const [marker, setMarker] = useState<{ id: string; n: number } | null>(() => {
    const id = takeAnswerMarker();
    return id ? { id, n: 0 } : null;
  });
  // The app reuses the page for a later Accept: the address changes by its fragment only.
  useEffect(() => {
    const read = () => {
      const id = takeAnswerMarker();
      if (id) setMarker((m) => ({ id, n: (m?.n ?? 0) + 1 }));
    };
    window.addEventListener('hashchange', read);
    return () => window.removeEventListener('hashchange', read);
  }, []);
  // P1921: the app confirms the marker at once, not once the call shows, so the page can show the call connecting
  // before its call list has loaded. A marker it refuses (a link in a chat) ends the hand-over and shows nothing.
  useEffect(() => {
    if (!marker) return;
    const { id } = marker;
    void confirmAnswerWithApp(id).then((ok) => (ok ? confirmHandover(id) : endHandover(id)));
  }, [marker]);
  // Answers only an Accept the app itself handed over, and only while that call rings here (security review), once per
  // hand-over. Ending the hand-over (the red button, the call gone) disarms it.
  const handover = useSyncExternalStore(subscribeHandover, currentHandover, () => null);
  const answered = useRef<Handover | null>(null);
  useEffect(() => {
    if (!handover?.confirmed || incomingCallId !== handover.id || answered.current === handover) return;
    answered.current = handover;
    acceptRef.current();
  }, [handover, incomingCallId]);

  // The page's ring ended here (answered, declined, or gone): a ring the app held back must not ring natively when the
  // app is then put away (review round 2).
  const hadRing = useRef(false);
  useEffect(() => {
    // Accept pressed on the page counts as handled at once: Android's microphone question pauses the app, and a
    // held-back ring must not ring over it (review round 4).
    if (incomingCallId && answering) {
      hadRing.current = false;
      void reportCallState('ringDone');
    } else if (incomingCallId) hadRing.current = true;
    else if (hadRing.current) {
      hadRing.current = false;
      void reportCallState('ringDone');
    }
  }, [incomingCallId, answering]);

  // The ongoing-call service, for as long as the call is connected.
  useEffect(() => {
    if (!connected || !conversationId) return;
    void reportCallState('connected', conversationId);
    const stopSound = watchCallSound(); // P1942
    return () => {
      stopSound();
      void reportCallState('ended', conversationId);
    };
  }, [connected, conversationId]);

  // Hold: mute what was not muted, and bring back only that.
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const toggleRef = useRef(toggleMute);
  toggleRef.current = toggleMute;
  useEffect(() => {
    if (!connected) return;
    let mutedByHold = false;
    let held = false;
    const setSound = (off: boolean) => {
      document.querySelectorAll('audio').forEach((el) => { el.muted = off; });
    };
    // A voice that arrives during the hold (a reconnect adds new audio elements) stays silent too.
    const watch = new MutationObserver(() => { if (held) setSound(true); });
    watch.observe(document.body, { childList: true, subtree: true });
    const off = onCallHold((h) => {
      held = h;
      if (h) {
        setSound(true);
        if (!mutedRef.current) {
          mutedByHold = true;
          void toggleRef.current();
        }
      } else {
        setSound(false);
        if (mutedByHold && mutedRef.current) void toggleRef.current();
        mutedByHold = false;
      }
    });
    return () => {
      off();
      watch.disconnect();
      setSound(false);
    };
  }, [connected]);

  const leaveRef = useRef(leave);
  leaveRef.current = leave;
  useEffect(() => {
    if (!connected) return;
    return onCallEndedBySystem(() => { void leaveRef.current?.({ bySystem: true }); });
  }, [connected]);
}

/** The provider's one-line form: reads what it needs from the direct-call flow and the call engine. */
export function useStoreAppCallFor(
  direct: { incoming: { callId: string; noticeOnly?: boolean; answering?: boolean } | null; accept: () => void },
  call: { status: string; muted: boolean; toggleMute: () => unknown },
  conversationId: string | null,
  leave?: LeaveBySystem,
): void {
  useStoreAppCall({
    incomingCallId: direct.incoming && !direct.incoming.noticeOnly ? direct.incoming.callId : null,
    accept: direct.accept,
    connected: call.status === 'in-call' || call.status === 'reconnecting',
    conversationId,
    muted: call.muted,
    toggleMute: call.toggleMute,
    leave,
    answering: direct.incoming?.answering === true,
  });
}
