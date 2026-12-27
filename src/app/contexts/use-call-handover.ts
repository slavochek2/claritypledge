/**
 * @file use-call-handover.ts
 * @description P1921: a call accepted on the phone's own call screen (P1738 Part B) shows as connecting, never as ringing
 * in again. From the app's confirmation until the page's own Accept hands the call to the call screen, the incoming layer
 * draws it connecting (`handover`), with one red button that declines it (`giveUpHandover`). Before the page's call list
 * has loaded it shows from the marker alone. The incoming call itself is still built, so use-store-app-call.ts still
 * answers it. The hand-over ends, and the person sees what became of the call, when:
 * - the page's Accept resolved: joined (the call screen's Connecting… takes over) or refused (Accept's own note);
 * - the microphone was refused for that Accept: the ordinary card, with its microphone help, so they can allow it and press
 *   Accept (a refusal left from an earlier Accept of the same call does not end a later hand-over, P1940);
 * - the call ended, or was answered on another device, before the page's Accept started: the short note (from the call
 *   list, or from the hand-over's own read and row events when the list never held the call);
 * - it lapsed before the page's Accept started (the call never showed): the end note, unless the call now rings.
 * While the app has not yet confirmed the hand-over (`handoverPending`), the call's ordinary card is not drawn either, so
 * Accept never flashes up on a page that already held the call; a refusal ends the hand-over and the card returns.
 */
import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { currentHandover, endHandover, onHandoverLapse, subscribeHandover, type Handover } from '@/lib/store-app-calls';
import type { Answering, IncomingClosed, Ref } from './direct-call-shared';
import type { KnownCall } from './use-direct-calls';
import { getCall, onChatCall, type ChatCall } from '@/app/data/chat-calls';

/** What the connecting screen shows of a handed-over call: the caller once the call list knows it. */
export interface HandoverView {
  callId: string;
  conversationId: string | null;
  video: boolean;
  callerName: string | null;
  callerAvatarUrl: string | null;
}

interface Args {
  calls: ReadonlyMap<string, KnownCall>;
  endedCall: (id: string) => ChatCall | undefined;
  answering: Answering | null;
  /** The call the page's own Accept started for while it was handed over (set by accept, use-incoming-call.ts). */
  started: Ref<string | null>;
  setIncomingClosed: (note: IncomingClosed) => void;
  declineCall: (id: string) => void;
}

/** Why a confirmed hand-over whose Accept has not started is over, or null while it goes on. */
function goneNote(id: string, calls: ReadonlyMap<string, KnownCall>, endedCall: (id: string) => ChatCall | undefined): IncomingClosed | null {
  const k = calls.get(id);
  if (endedCall(id) || k?.call.endedAt) return 'ended';
  return k?.call.answeredAt ? 'elsewhere' : null;
}

/** The call still rings for this person (it may wait behind an older one, so it need not be the one shown). */
function stillRings(k: KnownCall | undefined): boolean {
  return !!k?.call.ringUntil && !k.call.answeredAt && !k.call.endedAt;
}

/** The connecting screen's view of a hand-over: the caller once the call list holds the call, the marker before. */
function viewOf(live: Handover, k: KnownCall | undefined): HandoverView {
  return {
    callId: live.id,
    conversationId: k?.call.conversationId ?? live.conversationId,
    video: k?.call.video ?? false,
    callerName: k?.callerName ?? null,
    callerAvatarUrl: k?.callerAvatarUrl ?? null,
  };
}

export function useCallHandover({ calls, endedCall, answering, started, setIncomingClosed, declineCall }: Args) {
  const h = useSyncExternalStore(subscribeHandover, currentHandover, () => null);
  const live = h?.confirmed ? h : null;
  const mine = live && answering?.callId === live.id ? answering : null;

  useEffect(() => {
    if (!live) return;
    const { id } = live;
    if (mine && !mine.micBlocked) return; // the page's Accept is under way
    // This hand-over's own Accept resolved: joined (the call screen's Connecting… is up), refused (its own note is up), or
    // the microphone was refused (the ordinary card shows its help, P1711 D21). A refusal left from an earlier Accept of
    // the call is not this hand-over's: it neither ends it nor keeps the gone check below from running (P1940).
    if (started.current === id) {
      started.current = null;
      endHandover(id);
      return;
    }
    const note = goneNote(id, calls, endedCall);
    if (note) {
      setIncomingClosed(note);
      endHandover(id);
    }
  }, [live, mine, calls, endedCall, started, setIncomingClosed]);

  // The call list may never hold the call: the caller hung up before this page loaded (no event will come), or its end
  // arrived before the list held it (the list ignores an end for a call it never had). So the hand-over reads its own
  // call once and hears its own row events, until it ends. Read-only, and only while the list does not hold the call.
  const watched = live && started.current !== live.id && !calls.has(live.id) ? live.id : null;
  useEffect(() => {
    if (!watched) return;
    let on = true;
    const settle = (call: ChatCall | null) => {
      if (!on || !call || call.id !== watched || currentHandover()?.id !== watched || started.current === watched) return;
      const note: IncomingClosed | null = call.endedAt ? 'ended' : call.answeredAt ? 'elsewhere' : null;
      if (!note) return;
      setIncomingClosed(note);
      endHandover(watched);
    };
    const ac = new AbortController();
    void getCall(watched, ac.signal).then(settle);
    const off = onChatCall(settle);
    return () => {
      on = false;
      ac.abort();
      off();
    };
  }, [watched, started, setIncomingClosed]);

  const callsRef = useRef(calls);
  callsRef.current = calls;
  useEffect(() => onHandoverLapse((lapsed) => {
    if (!stillRings(callsRef.current.get(lapsed.id))) setIncomingClosed('ended');
  }), [setIncomingClosed]);

  const giveUpHandover = useCallback(() => {
    const cur = currentHandover();
    if (!cur?.confirmed) return; // only an Accept the app confirmed declines anything (P1738 security review)
    endHandover(cur.id);
    declineCall(cur.id);
  }, [declineCall]);

  const handover = live ? viewOf(live, calls.get(live.id)) : null;
  const handoverPending = h && !h.confirmed ? h.id : null;
  return { handover, handoverPending, giveUpHandover };
}
