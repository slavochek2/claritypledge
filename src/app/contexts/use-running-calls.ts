/**
 * @file use-running-calls.ts
 * @description The running calls this tab knows of (P1711), split from call-provider.tsx (P1908, quality ratchet).
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getRunningCall, onChatCall, onChatResync, type ChatCall } from '@/app/data/chat-calls';
import type { JoinOptions } from '@/lib/calls/use-call';
import { whenVisible } from '@/lib/visible-poll';
import { isNewerBreakout, noteServerTime, roomToRejoin, serverNow, type Breakout } from '@/lib/calls/breakout';

/** P1908: how long a join waits for a read of the chat's call that is already out. */
const KNOW_ROOM_MS = 2_000;

/** Both signs of a return (the tab is shown, the channel is back) make one read. */
const BACK_MS = 500;

/** P1908: the call you are in is read once after the live connection was lost: what the host did to the breakout rooms
 *  meanwhile sent this page no event. The chat page does this for the chat it shows (CallControl); someone who came by a
 *  meeting link has none open. */
export function useOwnCallAfterReconnect(own: string | null, readChat: (conversationId: string) => void): void {
  useEffect(() => {
    if (!own) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stop: () => void = () => undefined;
    const off = onChatResync(() => {
      clearTimeout(timer);
      stop();
      timer = setTimeout(() => { stop = whenVisible(() => readChat(own)); }, BACK_MS);
    });
    return () => { off(); clearTimeout(timer); stop(); };
  }, [own, readChat]);
}

/** P1908: the same call changes only by a newer copy of its rooms; an event or a read without one keeps what was known. */
function withCall(prev: ReadonlyMap<string, ChatCall>, conversationId: string, call: ChatCall): ReadonlyMap<string, ChatCall> {
  const had = prev.get(conversationId);
  if (had?.id !== call.id) return new Map(prev).set(conversationId, call);
  if (!isNewerBreakout(call.breakout, had.breakout)) return prev;
  return new Map(prev).set(conversationId, { ...had, breakout: call.breakout });
}

/** The running calls this tab knows of, kept current from chat-open reads and the chat channel's events. Cleared whenever the
 *  account changes, signed out or another account signed in (review round 14, Opus M1). */
export function useRunningCalls(account: string | null) {
  const [running, setRunning] = useState<ReadonlyMap<string, ChatCall>>(new Map());
  const latest = useRef(running);
  latest.current = running;
  // Review round 10 (Codex 5): a read that answers after a newer read started, or after a call STARTED in that chat, is
  // older than what the tab knows and is dropped. Review round 11 (Codex 8): an END only drops a read that returns that
  // same call; an end for some other call says nothing about the read. One counter for all chats, so clearing the map
  // on sign-out drops every read still pending (none can refill the cleared list).
  const seq = useRef(0);
  const revs = useRef(new Map<string, number>());
  const ended = useRef(new Set<string>());
  const reading = useRef(new Map<string, Promise<ChatCall | null>>());
  const bumpRev = useCallback((id: string) => {
    const n = ++seq.current;
    revs.current.set(id, n);
    return n;
  }, []);
  const put = useCallback((conversationId: string, call: ChatCall | null) => {
    // Review round 12 (Codex 7): a call this tab has seen end never comes back as running, whichever read is late.
    if (call && !call.endedAt && ended.current.has(call.id)) return;
    if (call?.endedAt) ended.current.add(call.id);
    else bumpRev(conversationId);
    setRunning((prev) => {
      const had = prev.get(conversationId);
      if (!call || call.endedAt) {
        if (!had || (call && had.id !== call.id)) return prev;
        const next = new Map(prev);
        next.delete(conversationId);
        return next;
      }
      return withCall(prev, conversationId, call);
    });
  }, [bumpRev]);
  useEffect(() => {
    // A read still pending for the previous account finds no matching revision and is dropped.
    revs.current.clear();
    ended.current.clear();
    reading.current.clear();
    setRunning((prev) => (prev.size ? new Map() : prev));
    if (!account) return;
    return onChatCall((call) => {
      // P1908: an event with a newer copy of the rooms than the one this tab had arrived as it was written.
      const had = latest.current.get(call.conversationId);
      if (call.breakout && had?.id === call.id && isNewerBreakout(call.breakout, had.breakout)) noteServerTime(call.breakout.at);
      put(call.conversationId, call);
    });
  }, [account, put]);
  const readChat = useCallback((conversationId: string) => {
    const rev = bumpRev(conversationId);
    const read = getRunningCall(conversationId).then((answer) => {
      if (revs.current.get(conversationId) !== rev || answer === undefined) return null; // a failed read changes nothing
      // Review round 12 (Gemini 1): a call that ended while the read was out counts as no call, so it also clears a
      // stale entry the tab still had for this chat (one whose end event never arrived).
      const call = answer && ended.current.has(answer.id) ? null : answer;
      // A read with no running call clears what this tab had (ended, a block, access gone).
      setRunning((prev) => {
        if (!call) {
          if (!prev.has(conversationId)) return prev;
          const next = new Map(prev);
          next.delete(conversationId);
          return next;
        }
        return withCall(prev, conversationId, call);
      });
      return call;
    }).catch(() => null).finally(() => {
      if (reading.current.get(conversationId) === read) reading.current.delete(conversationId);
    });
    reading.current.set(conversationId, read);
  }, [bumpRev]);
  /** P1908: the copy of the rooms the server answered the host's own press with. */
  const putBreakout = useCallback((conversationId: string, breakout: Breakout | null) => {
    setRunning((prev) => {
      const had = prev.get(conversationId);
      return had && breakout ? withCall(prev, conversationId, { ...had, breakout }) : prev;
    });
  }, []);
  /** P1908: a join comes back to the breakout room the server last let this person into. After a refresh the button can be
   *  pressed before the read of the chat's call has answered: the join waits for that read (no request of its own), and if
   *  it is slow goes to the main room, where the server asks them back to their room. */
  const inRoom = useCallback(async (conversationId: string, opts?: JoinOptions): Promise<JoinOptions | undefined> => {
    let call = latest.current.get(conversationId) ?? null;
    const read = reading.current.get(conversationId);
    if (!call && read) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), KNOW_ROOM_MS); });
      call = (await Promise.race([read, late])) ?? latest.current.get(conversationId) ?? null;
      clearTimeout(timer);
    }
    const room = roomToRejoin(call?.breakout, account, serverNow());
    return call && room ? { ...opts, room, roomOf: call.id } : opts;
  }, [account]);
  return { running, put, readChat, putBreakout, inRoom };
}
