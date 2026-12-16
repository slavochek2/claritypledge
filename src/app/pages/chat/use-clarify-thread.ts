/**
 * P1631: the drafts of one Clarify thread, read from the database. Read again when a run this tab started ends and every few
 * seconds while a draft is queued or running (another device may be the one running it); never while the tab is hidden, its first read included.
 * P1744: that poll backs off after failed reads, stops after five in a row, and gives up on a read that has not answered in 10 s.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { getClarifyThread, type ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyThreadMode, ClarifyThreadStart } from '@/app/data/clarify-story-types';
import { withDeadline } from '@/lib/with-deadline';
import { onClarifyRunEnded, onClarifyThreadTouched, runClarifyGuess } from './clarify-run';
import { useBackoffPoll, type PollResult } from './use-backoff-poll';

// 3 s while it works; after failures 3, 6, 12, 24 s (plus jitter), then stopped until a read works or the tab is shown again
const POLL = { intervalMs: 3_000, capMs: 30_000, maxFailures: 5 };
export const POLL_READ_DEADLINE_MS = 10_000;

/** P1632: what the owner's next message does, how long it may be, and what the thread was started for. Null on an old answer. */
interface ThreadMeta {
  mode: ClarifyThreadMode | null;
  messageLimit: number | null;
  start: ClarifyThreadStart | null;
}
const NO_META: ThreadMeta = { mode: null, messageLimit: null, start: null };

export interface ClarifyThreadState extends ThreadMeta {
  drafts: ClarifyDraft[];
  loaded: boolean;
  failed: boolean;
  reload: () => Promise<void>;
  /** The server has just queued this draft again (a Try again): show it as being made at once, before the next read confirms it. */
  markQueued: (draftId: string) => void;
}

export function useClarifyThread(threadRootId: string | null): ClarifyThreadState {
  const [drafts, setDrafts] = useState<ClarifyDraft[]>([]);
  const [meta, setMeta] = useState<ThreadMeta>(NO_META);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const alive = useRef(true);
  // the thread this hook currently shows; an answer for another root (the pane moved on) is dropped
  const currentRoot = useRef(threadRootId);
  currentRoot.current = threadRootId;
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; };
  }, []);

  // Requests are numbered; an answer older than one already applied is dropped, so a slow poll never overwrites a newer read.
  // All three numbers rise for the hook's whole life and a thread change never resets them, so comparisons across a change stay valid.
  const issued = useRef(0);
  const applied = useRef(0);
  // the sequence number of the last read actually applied; `applied` is also raised past reads it drops (a hidden event, Try again), so
  // only this one tells whether a given read's answer landed
  const landed = useRef(0);
  // what a catch-up read for is still owed unless a read numbered `seq` or later landed (that read settled it). Never decided by `applied`:
  // a hidden event raises it to exactly the number the next catch-up takes, whether or not that catch-up ever lands
  const stillOwed = useCallback((seq: number) => landed.current < seq, []);
  // an event missed while the tab was hidden, read once on show (see onShown); and that catch-up's own request, cancelled when a newer
  // catch-up replaces it, the thread changes or the hook unmounts
  const missed = useRef(false);
  const catchUp = useRef<AbortController | null>(null);
  const catchUpSeq = useRef(0); // the sequence number of that catch-up's read
  // cancel the catch-up still open (its answer would be dropped); `owed` keeps what it was reading for owed, unless that read or a newer
  // one already landed (it settled it; the catch-up's own answer can land a moment before its callback clears the ref)
  const cancelCatchUp = useCallback((owed: boolean) => {
    if (owed && catchUp.current && stillOwed(catchUpSeq.current)) missed.current = true;
    catchUp.current?.abort();
    catchUp.current = null;
  }, [stillOwed]);

  // 'ok' when the read answered and was applied. 'ignored' when its answer is not news (it changes nothing on screen, `loaded` included): an older read than one already applied, a thread the
  // pane has left, an unmounted hook, or a poll read the poll cancelled (it stopped or restarted). A poll read (it carries the poll's `signal`)
  // that has not answered in POLL_READ_DEADLINE_MS is 'failed', and the poll then cancels its request; a late answer is dropped.
  const read = useCallback(async (signal?: AbortSignal): Promise<PollResult> => {
    if (!threadRootId) return 'ignored';
    const seq = ++issued.current; // exactly one number per read with a thread (none without one), taken before the first await: onShown reads it right after calling read()
    const dropped = () => !alive.current || currentRoot.current !== threadRootId || seq < applied.current;
    try {
      const asked = signal ? getClarifyThread(threadRootId, signal) : getClarifyThread(threadRootId);
      const next = await (signal ? withDeadline(asked, POLL_READ_DEADLINE_MS, 'get_clarify_thread') : asked);
      if (signal?.aborted || dropped()) return 'ignored'; // a request the poll cancelled is never applied, even if it answered anyway
      applied.current = seq;
      landed.current = seq;
      // an applied read was sent after any event missed while hidden (older reads are dropped when one is missed), so it settles a catch-up
      // still owed
      missed.current = false;
      setDrafts(next);
      setMeta({ mode: next.mode ?? null, messageLimit: next.messageLimit ?? null, start: next.start ?? null });
      setFailed(false);
      setLoaded(true);
      return 'ok';
    } catch {
      if (signal?.aborted || dropped()) return 'ignored';
      setFailed(true);
      setLoaded(true); // a failure ends the skeleton too: the thread shows its error and Retry
      return 'failed';
    }
  }, [threadRootId]);
  // a read made outside the poll (an event, the tab shown, Retry) that worked brings a backed-off or stopped poll back to every 3 s
  const recoveredRef = useRef<() => void>(() => undefined);
  const reload = useCallback(async () => {
    if ((await read()) === 'ok') recoveredRef.current();
  }, [read]);

  // Event-driven reads wait while the tab is hidden and catch up once when it is shown again.
  useEffect(() => () => cancelCatchUp(false), [cancelCatchUp]);
  useEffect(() => {
    cancelCatchUp(false);
    setDrafts([]);
    setMeta(NO_META);
    setFailed(false);
    // no root: nothing to read, which is an empty thread, never a skeleton that never resolves
    setLoaded(!currentRoot.current);
    // a hidden tab makes no request (metered-services rule 3): a thread opened while hidden is read on show. Either way an event missed for
    // the previous thread is forgotten, since this thread gets its own first read.
    missed.current = !!currentRoot.current && document.visibilityState === 'hidden'; // no root: nothing to read on show either
    if (!missed.current) void reload();
  }, [reload, cancelCatchUp]);
  // also what the thread hands out as `reload`: a Retry or a publish that answers after the tab was hidden waits for the show (rule 3)
  const reloadIfVisible = useCallback(async () => {
    if (!currentRoot.current) return; // no thread: nothing to read now or on show
    if (document.visibilityState === 'hidden') {
      missed.current = true;
      // every read already in flight was sent before what this event reports, so its answer is dropped (as in markQueued): an older snapshot
      // can no longer land after the show's catch-up, whether that read works, fails or is still open
      applied.current = issued.current + 1;
      cancelCatchUp(false); // a catch-up still open is now older than what this event reports (and the event is owed anyway)
      return;
    }
    await reload();
  }, [reload, cancelCatchUp]);
  // the catch-up read on show for an event missed while hidden, sent now (after the show); the poll then makes no show read of its own. It
  // stands in for the poll's show read (one read per show, never counted among the poll's timed failures), so it keeps that read's deadline: a hung catch-up fails at POLL_READ_DEADLINE_MS and shows the thread's
  // error and Retry, and its request is then cancelled. A failed catch-up leaves the event owed (unless a newer read landed meanwhile), so the next show reads once more even
  // when no poll is running (every draft looked finished): one read per show, never a retry loop
  const onShown = useCallback(() => {
    if (!missed.current) return false;
    missed.current = false;
    // defensive, and unpinned because no path reaches it: every writer of `missed` cancels an open catch-up first, so none is open here.
    // Re-derive that when adding a writer of `missed`.
    cancelCatchUp(false);
    const request = new AbortController();
    catchUp.current = request;
    const before = issued.current;
    const reading = read(request.signal);
    // the number read() took (an async function runs up to its first await before returning); 0 when it took none (no thread), which no
    // landed read is below, so such a catch-up owes nothing; were read() ever to take more than one, this is the last, which errs toward owing
    const mine = issued.current > before ? issued.current : 0;
    catchUpSeq.current = mine;
    void reading.then((result) => {
      request.abort();
      if (catchUp.current === request) catchUp.current = null;
      if (result === 'ok') recoveredRef.current();
      // owed again unless a newer read landed between this failure and here (it settled what this read was for)
      else if (result === 'failed' && stillOwed(mine)) missed.current = true;
    });
    return true;
  }, [read, cancelCatchUp, stillOwed]);
  useEffect(() => onClarifyRunEnded(() => void reloadIfVisible()), [reloadIfVisible]);
  useEffect(() => onClarifyThreadTouched((root) => { if (root === threadRootId) void reloadIfVisible(); }), [reloadIfVisible, threadRootId]);

  // P1632 decision 26: a guess run waits behind a row whose state is the question's ('ask'). Places B, C and D are started by the start answer; places A and E are
  // born inside the server (after a publish, a press), so whoever reads the thread starts any queued guess run: once per row per tab (runClarifyGuess), and again
  // after a reload while one is still queued
  useEffect(() => {
    for (const d of drafts) if (d.runKind === 'guess' && d.guessState === 'queued') void runClarifyGuess(d.id);
  }, [drafts]);
  const working = drafts.some((d) => d.state === 'queued' || d.state === 'running' || (d.runKind === 'guess' && !!d.guessState));
  const { recovered } = useBackoffPoll(working, read, POLL, onShown);
  recoveredRef.current = recovered; // stable (useCallback with no deps), so a discarded render cannot leave a wrong one

  const markQueued = useCallback((draftId: string) => {
    // First, while the catch-up ref is still set: a catch-up still open was sent before this, and what it read for stays owed unless a read
    // already landed for it (the read that follows Try again may fail too).
    cancelCatchUp(true);
    // Then never older than a read already applied: `applied` goes one past the newest request issued so far, so every read already in
    // flight is older and is dropped, and none can put the failure back.
    applied.current = issued.current + 1;
    setDrafts((all) => all.map((d) => (d.id === draftId ? { ...d, state: 'queued', errorCode: null } : d)));
    recoveredRef.current(); // the server just answered (it queued the draft): a poll stopped by failed reads starts again
  }, [cancelCatchUp]);

  return { drafts, ...meta, loaded, failed, reload: reloadIfVisible, markQueued };
}
