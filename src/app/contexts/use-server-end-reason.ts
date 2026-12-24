/**
 * @file use-server-end-reason.ts
 * @description P1711 D8: why the server ended this tab's call (the hour, the month's limit), for the end message. The direct
 * call flow hands over a reason it already holds; any other server end reads the call's row, when the tab is visible.
 * Split out of call-provider.tsx for the quality ratchet's function limit (review round 67, Codex 2).
 */
import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { whenVisible } from '@/lib/visible-poll';
import { withDeadline } from '@/lib/with-deadline';
import { takenOut } from '@/lib/calls/call-config';
import { getCall, type ChatCall, type ChatCallEndReason } from '@/app/data/chat-calls';
import { announceOtherEnded } from './use-call-end-notices';

interface ServerEndDeps {
  /** The engine call's state, its own "ended by the server" leave, and its plain leave. */
  call: { status: string; failure: string | null; endedByServer: () => Promise<void>; leave: () => Promise<void> };
  /** The call this tab joined, from its pass. */
  callIdRef: RefObject<string | null>;
  /** The direct call the last start was for, before its pass comes back (null for a group or event call). */
  targetCallRef: RefObject<string | null>;
  /** Another person cancels a read still pending for the previous one (review round 15, Gemini 1). */
  account: string | null;
  setEndReason: (reason: ChatCallEndReason | null) => void;
  /** Keeps the chat's running-call list current with the row read. */
  put: (conversationId: string, call: ChatCall) => void;
  /** Whether the end message was closed (D23); `dismiss` below sets it. */
  setDismissed: (dismissed: boolean) => void;
}

const SHOWN = new Set<ChatCallEndReason>(['hour', 'budget']);
/** How long the end reason's row read may go unanswered before it is cancelled (review round 74, Codex 2). */
export const READ_DEADLINE_MS = 8000;

/** The engine ending on the server's side (the row read below follows it), or on its way out. The server ends a group or
 *  event call by removing its people, so 'removed' is a server end too (review round 75, Gemini 1, Codex 1). */
function serverEnding(status: string, failure: string | null): boolean {
  return status === 'leaving' || (status === 'failed' && (failure === 'ended' || takenOut(failure)));
}

/** Returns the flow's `endedByServer` (records the reason, then leaves the engine call as ended) and its `quietEnd`, and
 *  `dismiss`, which closes the end message. Moved here from the provider for the quality ratchet's function limit. */
export function useServerEndReason({ call, callIdRef, targetCallRef, account, setEndReason, setDismissed, put }: ServerEndDeps) {
  // Review round 67 (Codex 2): the direct flow already holds the reason of a call it ends at the hour or the month's limit,
  // so the message does not wait on a second read of the row, which could fail and show the plain end instead. A reason the
  // row read below found is kept here too, so a quiet end that comes later keeps its message (review round 69, Codex 1).
  const knownEnd = useRef<{ callId: string; reason: ChatCallEndReason } | null>(null);
  // The call whose end message was last closed before its reason was known, so a reason found after the person pressed OK
  // opens it again with that reason (review round 76, Codex 1). A message that already showed the reason is not opened again
  // when the same reason arrives a second time (review round 78, Codex 1).
  const dismissedCall = useRef<string | null>(null);
  const dismiss = useCallback(() => {
    const id = callIdRef.current;
    dismissedCall.current = id && knownEnd.current?.callId !== id ? id : null;
    setEndReason(null);
    setDismissed(true);
  }, [setEndReason, setDismissed, callIdRef]);
  const { endedByServer: engineEndedByServer, leave: engineLeave, status, failure } = call;
  // The engine's state and the person now, for an end the flow hands over after this render (review round 70).
  const latest = useRef({ status, failure, account });
  useLayoutEffect(() => {
    latest.current = { status, failure, account };
  });
  // A plain end the flow handed over while the engine was already ending on its own: held until the engine's row read (D8)
  // answers, or the engine lands elsewhere, so the reason that read finds decides what is said (review round 71). It
  // belongs to the person it was handed to (review round 72, Gemini 1).
  const heldEnd = useRef<{ callId: string; account: string | null } | null>(null);
  // The row read's answer for a call, whatever it found, so a plain end handed over after it is not held for a read that
  // has already answered (review round 72, Codex 2).
  const readEnd = useRef<{ callId: string; reason: ChatCallEndReason | null } | null>(null);
  // The calls whose end was said and closed here, so the flow's own end of one, arriving later, adds nothing (review round
  // 73, Codex 2); every such call, not only the last (round 74, Gemini 3).
  const closedEnds = useRef(new Set<string>());
  // The engine is this call's: joined on its pass, or joining it with the pass still out. A call started since (a group or
  // event call, while the flow had not yet heard this one end) is not, and an end that arrives late must not leave it or
  // put this call's message on it (review round 73, Gemini 1 and 2).
  const owns = useCallback(
    (id: string) => callIdRef.current === id || (callIdRef.current === null && targetCallRef.current === id),
    [callIdRef, targetCallRef],
  );
  // An end is said only for the call that owns the engine, or with nothing else on (idle), never over a call taken up
  // since (review round 74, Gemini 2; round 75, Codex 2: the known-reason path too).
  const sayable = useCallback((id: string) => owns(id) || latest.current.status === 'idle', [owns]);
  const endedByServer = useCallback(async (ended: ChatCall, reason: 'hour' | 'budget') => {
    // A plain end held for this call is this end: said here, not again later (review round 72, Gemini 4).
    if (heldEnd.current?.callId === ended.id) heldEnd.current = null;
    // The ended call leaves its chat's running calls, as the row read below does (review round 68, Gemini 1): the flow may
    // have learnt of the end from its own row read, with no chat event for the running list to hear.
    put(ended.conversationId, ended);
    knownEnd.current = { callId: ended.id, reason };
    if (sayable(ended.id)) announceOtherEnded(reason);
    if (!owns(ended.id)) return;
    setEndReason(reason);
    // OK pressed on the plain message before this reason came: it opens again with it (review round 77, Gemini 1, Codex 1).
    if (dismissedCall.current === ended.id) setDismissed(false);
    await engineEndedByServer();
  }, [engineEndedByServer, setEndReason, setDismissed, put, owns, sayable]);
  // Any other end the flow learnt of: a hang-up, or no reason known (its own row read failed). The call leaves the running
  // calls (review round 69, Codex 2, Gemini 1). Review round 70 (Codex 1 and 2, Gemini 1 and 2): when the engine's own end
  // already shows the message, nothing here undoes it. That is so once the row read found the hour or the month's limit, and
  // while the engine has ended (or is ending) with no reason known to the flow, so the row read still decides the message.
  // Leaving the engine there would land it on idle and close that message, and the plain notice would sit on top of it.
  // That end is held, not dropped: it is said and closed once the row read answers (round 71).
  // Says the end, leaves the engine and closes the message. Another person signed in while the engine left: their end
  // message is not theirs to close (review round 70, Gemini 3).
  // A call started since is not left (review round 73, Gemini 1), and its end is not said over that call either, as a held
  // end is not (round 72): only with nothing else on (idle). Once per call (round 74, Gemini 2 and 3).
  const closeQuietly = useCallback((reason: ChatCallEndReason | null, callId: string) => {
    if (closedEnds.current.has(callId)) return;
    closedEnds.current.add(callId);
    if (sayable(callId)) announceOtherEnded(reason);
    if (!owns(callId)) return;
    const who = latest.current.account;
    void engineLeave().then(() => {
      if (latest.current.account === who) dismiss();
    });
  }, [engineLeave, dismiss, owns, sayable]);
  const quietEnd = useCallback((ended: ChatCall) => {
    put(ended.conversationId, ended);
    if (closedEnds.current.has(ended.id)) return;
    const known = knownEnd.current?.callId === ended.id ? knownEnd.current.reason : null;
    if (known) {
      if (sayable(ended.id)) announceOtherEnded(known);
      return;
    }
    // Ending on its own: a server end, which the row read below follows, or on its way out. A failure of the engine's own
    // (its connection, the microphone) has no row read to wait for (review round 71, Gemini 2).
    const { status: now, failure: why, account: who } = latest.current;
    const read = readEnd.current?.callId === ended.id ? readEnd.current : null;
    if (ended.endReason === null && serverEnding(now, why) && !read && callIdRef.current === ended.id) {
      heldEnd.current = { callId: ended.id, account: who };
      return;
    }
    closeQuietly(ended.endReason ?? read?.reason ?? null, ended.id);
  }, [put, closeQuietly, callIdRef, sayable]);
  // The engine's way out landed with no row read to follow. Review round 72 (Gemini 1 and 3, Codex 1): only while the held
  // call still owns the engine and the same person is signed in; a new call started meanwhile, or another person, drops it
  // unsaid. On idle there is nothing left to leave or close, so it is only said; a failure of the engine's own is said and
  // closed.
  useEffect(() => {
    const held = heldEnd.current;
    if (!held || serverEnding(status, failure)) return;
    heldEnd.current = null;
    if (held.account !== account || callIdRef.current !== held.callId) return;
    if (status === 'idle') announceOtherEnded(null);
    else if (status === 'failed') closeQuietly(null, held.callId);
  }, [status, failure, account, callIdRef, closeQuietly]);

  // The D8 row read's answer for a call, while its effect still stands. Split out of the effect below for the quality
  // ratchet's complexity limit (review round 76).
  const answerRead = useCallback((callId: string, row: ChatCall | null) => {
    if (knownEnd.current?.callId === callId) {
      // The flow's own end said it (review round 72, Gemini 4).
      if (heldEnd.current?.callId === callId) heldEnd.current = null;
      return;
    }
    const reason = row?.endReason ?? null;
    const shown = !!reason && SHOWN.has(reason);
    if (reason && shown) knownEnd.current = { callId, reason };
    readEnd.current = { callId, reason };
    if (row) put(row.conversationId, row);
    // The end the flow handed over while this read was out (review round 71, Codex 1, Gemini 1): a hang-up, or no reason
    // found, is said and closed as any plain end; the hour or the month's limit keeps its message, with its tone. A hang-up
    // is said and closed even before the flow has heard of it, as its event may be late or lost (review round 73, Codex 2;
    // D23: a hang-up shows no message). A call started since (its start has not yet moved the engine on) gets nothing of
    // this one's end (review round 76, Gemini 3 and 5).
    const held = heldEnd.current?.callId === callId;
    if (held) heldEnd.current = null;
    if (!owns(callId)) return;
    if ((held || reason === 'hung_up') && !shown) return closeQuietly(reason, callId);
    if (held) announceOtherEnded(reason);
    setEndReason(reason);
    if (shown && dismissedCall.current === callId) setDismissed(false);
  }, [put, owns, closeQuietly, setEndReason, setDismissed]);

  // D8: a server end reads the call row's reason, unless the reason came with the end. Review round 74 (Codex 1): the
  // server ends a call by removing its people before it deletes the room, so a removal is read too; the row says whether
  // the call ended (its reason is then shown) or this person alone was removed from a call that goes on (no reason).
  useEffect(() => {
    const callId = callIdRef.current;
    if (status !== 'failed' || (failure !== 'ended' && !takenOut(failure)) || !callId) return;
    const known = knownEnd.current;
    if (known?.callId === callId) {
      setEndReason(known.reason);
      return;
    }
    let cancelled = false;
    const deadline = new AbortController();
    // Review round 10 (Codex 3): an end while the tab is hidden reads the reason when the tab is shown. Review round 74
    // (Codex 2): a read with no answer after READ_DEADLINE_MS answers as no reason found, so a held end is said and closed
    // rather than waiting on it; the wait ends then even if the request does not (round 75, Gemini 2, Codex 3), and the
    // request is cancelled.
    const cancelRead = whenVisible(() => {
      void withDeadline((async () => getCall(callId, deadline.signal))(), READ_DEADLINE_MS, 'the end reason read')
        .catch(() => null).then((row) => {
        deadline.abort();
        // The flow can hand the reason over while this read is out (the engine's end arrived first): a later, failed read
        // does not turn it back into the plain end (review round 68, Gemini 3).
        if (!cancelled) answerRead(callId, row);
      });
    });
    return () => {
      cancelled = true;
      deadline.abort();
      cancelRead();
    };
  }, [status, failure, account, callIdRef, setEndReason, answerRead]);

  return { endedByServer, quietEnd, dismiss };
}
