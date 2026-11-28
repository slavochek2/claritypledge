/**
 * @file use-clarify-topics.ts
 * @description P1733: the topic list of one Clarify thread. Read when the thread's drafts change (their ids and states, so a pick's draft
 * finishing refreshes the rows) and after "Show 5 more" returns; no polling, only the two bounded follow-up reads of a run seen running
 * (MORE_SETTLE_READS_MS). One action at a time.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { retryClarify, type ClarifyDraft } from '@/app/data/clarify-service';
import { getClarifyTopics, invokeClarifyTopicsMore, pickClarifyTopic, type ClarifyTopicSet, type MoreTopicsResult } from '@/app/data/clarify-topics-service';
import { RequestTimeoutError, withDeadline } from '@/lib/with-deadline';
import { CLARIFY_FAILED_TOAST } from './clarify-copy';
import { forgetClarifyRun, runClarifyDraft, touchClarifyThread } from './clarify-run';

export interface ClarifyTopicsControl {
  /** The newest set only (the last by created_at): an older set's list is not drawn in this version. */
  set: ClarifyTopicSet | null;
  loaded: boolean;
  pick: (topicId: string) => void;
  /** Try again on a failed row's draft. */
  retry: (draftId: string) => void;
  showMore: () => void;
  more: 'idle' | 'loading';
  /** The last "Show 5 more" answer worth words, for the set it was asked on (null for any other set): capped shows the cap line; failed has already toasted. */
  moreResult: 'capped' | 'failed' | null;
  /** When that answer came (ms). A list opened after it offers "Show 5 more" again, since the cap is daily. Absent: the answer is current. */
  moreResultAt?: number;
}

/** A failed read is asked once more after this pause (tab visible), then waits for the next change or the next show. */
export const READ_RETRY_MS = 3_000;
/** the retry waits READ_RETRY_MS to twice that, jittered, so tabs that failed together do not retry together (metered-services rule 4) */
export const READ_RETRY_MAX_MS = 2 * READ_RETRY_MS;
/**
 * A "Show 5 more" run that still reads as running (this tab's call ended while the server worked on, or the run is another tab's or an earlier visit's) is
 * read again at these times after the read that first showed it running, or after this tab's own call ended: once soon, and once just past the 5 minutes
 * after which the server reads an unfinished run as failed. At most one such pair per run in one visit of the thread (Codex r18 #1).
 */
export const MORE_SETTLE_READS_MS = [30_000, 305_000] as const;
/** A topic read that has not answered by then counts as failed: requests have no default timeout, and an unanswered read would hold the tap's
 * "loading" and the one-action guard for the whole visit (Codex r24 #2, decisions.md 2026-11-05 P1549). The request itself is not cancelled. */
export const TOPICS_READ_DEADLINE_MS = 15_000;
/** "Show 5 more" is one model call (90 s timeout on the server, CLARIFY_CALL_TIMEOUT_MS): the client waits 30 s longer for sign-in, setup and storing; a
 * call slower than that in total counts as timed out, and the reads that follow show its topics (Gemini r37 #2) */
export const SHOW_MORE_DEADLINE_MS = 120_000;
/** a pick or a retry is database calls with no model call inside. Its own value, equal to the read deadline today, so retuning one does not move the
 * other (GLM r42 #9) */
export const TOPIC_ACTION_DEADLINE_MS = 15_000;
/** each follow-up waits up to this much longer, never less, so tabs whose calls ended together do not read together (metered-services rule 4, Codex r16 #2) */
export const MORE_SETTLE_JITTER_MS = 5_000;

/** Scrolls a draft's card into view (the Mirror thread's card carries data-testid clarify-draft-<id>). */
export function scrollToDraftCard(draftId: string): void {
  const want = `clarify-draft-${draftId}`;
  const el = document.querySelector(`[data-testid="${want}"]`); // draft ids are server uuids: hex and hyphens only
  el?.scrollIntoView({ block: 'nearest' });
}


const newest = (sets: ClarifyTopicSet[]): ClarifyTopicSet | null =>
  sets.reduce<ClarifyTopicSet | null>((best, s) => (!best || Date.parse(s.createdAt) >= Date.parse(best.createdAt) ? s : best), null);

export function useClarifyTopics(rootId: string | null, drafts: ClarifyDraft[]): ClarifyTopicsControl {
  const [sets, setSets] = useState<ClarifyTopicSet[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [more, setMore] = useState<'idle' | 'loading'>('idle');
  const [moreAnswer, setMoreAnswer] = useState<{ setId: string; result: 'capped' | 'failed'; at: number } | null>(null);
  const alive = useRef(true);
  const currentRoot = useRef(rootId);
  currentRoot.current = rootId;
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; timers.current.forEach(clearTimeout); timers.current = []; };
  }, []);
  // a timer leaves the list when it fires, so the list holds only timers still to come (Gemini r14 #5)
  const later = useCallback((ms: number, run: () => void) => {
    const handle = setTimeout(() => { timers.current = timers.current.filter((h) => h !== handle); run(); }, ms);
    timers.current.push(handle);
  }, []);

  // numbered reads: an answer older than one already applied is dropped
  const issued = useRef(0);
  const applied = useRef(0);
  // metered-services rule 3: a hidden tab makes no request; a read asked for while hidden is made once when the tab is shown again
  const missed = useRef(false);
  // the number of the newest read issued when a read was last missed or failed: only an answer to a read issued after that answers the miss (an older
  // answer arriving late reflects the drafts before the change that was missed, Codex r14 #3)
  const missedAt = useRef(0);
  // when the newest mark was set by a read that failed (timed out), that read's number: its own late answer answers it too (Gemini r26 #1, GLM r26 #4)
  const missedBy = useRef(0);
  // counts changes of thread: a follow-up started in one visit of a thread does nothing in a later visit, even of the same thread (Codex r17 #5)
  const visit = useRef(0);
  // the sets with a follow-up pair under way in this visit, each with its pair's token: any applied read that shows the run ended releases the pair,
  // whose pending read is then not made (Codex r20 #1, Opus r19 F2); a pair replaced by a newer run's pair reads nothing more either
  // `from`: the first read number that may end it. A guessed pair takes the first read issued after its call returned, so a read issued before the
  // tap that answers late (past its deadline too) cannot end it (Codex r26 #1)
  const settling = useRef(new Map<string, { token: object; from: number }>());
  // the runs this visit has followed, as `<set id>:<more_runs>`. more_runs rises when a charged run ends, so the count names the run under way: a run
  // gets one pair per visit however many reads show it running and in whatever order they answer (Codex r22 #2, r23 #1 #2), and a run the server
  // keeps reporting as running gets two reads in all. An applied read that lists the set not running forgets the set's runs: reads apply in the
  // order they were issued, so a later read showing the same count running shows a newer run, one whose predecessor ended uncharged (Codex r20 #1)
  const followed = useRef(new Set<string>());
  const lastApplied = useRef<ClarifyTopicSet[]>([]); // the sets of the newest read applied, whichever read that was
  // set below, once the follow-up reads exist: each applied read ends the pairs of runs it shows ended and follows a run it shows running
  const watch = useRef<(sets: ClarifyTopicSet[], seq: number) => void>(() => undefined);
  const reload = useCallback(async (retried = false): Promise<ClarifyTopicSet[] | null> => {
    if (!rootId || currentRoot.current !== rootId) return null; // a timer of a thread no longer shown reads nothing
    if (document.visibilityState === 'hidden') { missed.current = true; missedAt.current = issued.current; missedBy.current = 0; return null; }
    const seq = ++issued.current;
    const v = visit.current; // a read answers only the visit that issued it: going A -> B -> A starts a new visit with its own mount read (Opus r18 F3)
    const apply = (next: ClarifyTopicSet[]): ClarifyTopicSet[] | null => {
      if (!alive.current || currentRoot.current !== rootId || visit.current !== v || seq < applied.current) return null;
      applied.current = seq;
      lastApplied.current = next;
      if (seq > missedAt.current || seq === missedBy.current) missed.current = false; // a read issued after the miss answers it
      setSets(next);
      watch.current(next, seq);
      return next;
    };
    const read = getClarifyTopics(rootId);
    try {
      return apply(await withDeadline(read, TOPICS_READ_DEADLINE_MS, 'topic read'));
    } catch (e) {
      // slow is not offline (decisions.md 2026-10-05, P1337): past the deadline the read counts as failed, and its answer, if it comes, is still
      // applied unless a newer read's already was; it then makes a pending retry moot (Codex r25 #1, GLM r25 #1)
      if (e instanceof RequestTimeoutError) read.then(apply, () => undefined);
      if (!alive.current || currentRoot.current !== rootId || visit.current !== v) return null; // the old thread's (or visit's) failure is not the new one's to retry (GLM r14 #2, Opus r18 F3)
      if (seq < applied.current) return null; // a newer read already answered: this failure changes nothing (Codex r14b #6)
      // a failed read keeps what is shown and is asked once more after a pause; after that, at the next change of the drafts or when the tab is next
      // shown (no polling). A refused press's list is its only next step, so one failed read must not hide it for good.
      if (retried) { missed.current = true; if (seq > missedAt.current) missedBy.current = seq; missedAt.current = Math.max(missedAt.current, seq); } // a read issued after this one answers the miss; a newer miss keeps its own mark (Codex r15 #2), and a tie is a hidden-tab miss marked while this read was out, which its own answer does not clear (Codex r27 #2)
      // a read issued after this one that has answered since, or this one's own late answer, makes the retry moot (Codex r19 #2, r25 #1)
      else later(READ_RETRY_MS + Math.random() * (READ_RETRY_MAX_MS - READ_RETRY_MS), () => { if (alive.current && currentRoot.current === rootId && visit.current === v && applied.current < seq) void reload(true); });
      return null;
    } finally {
      if (alive.current && currentRoot.current === rootId && visit.current === v) setLoaded(true);
    }
  }, [rootId, later]);

  // a ref, not state: a second tap in the same tick must see the first. A token, so an action of a thread no longer shown cannot release the guard
  // of the thread now shown
  const pending = useRef<object | null>(null);
  const guarded = useCallback(async (work: () => Promise<void>) => {
    if (pending.current) return;
    const mine = {};
    pending.current = mine;
    try {
      await work();
    } catch {
      toast.error(CLARIFY_FAILED_TOAST);
    } finally {
      if (pending.current === mine) pending.current = null;
    }
  }, []);

  // declared before the reads below, so on a change of thread it runs first: every timer left is a retry or follow-up read of the old thread, and a
  // read the old thread missed while hidden is not the new thread's to make
  useEffect(() => {
    visit.current += 1;
    settling.current.clear();
    followed.current.clear();
    lastApplied.current = []; // only read once a read of this visit has applied (it is then that read's), cleared so nothing of the old thread lingers
    timers.current.forEach(clearTimeout);
    timers.current = [];
    missed.current = false;
    missedAt.current = 0;
    missedBy.current = 0;
    pending.current = null; // an action still running for the old thread does not block this one (Codex r14 #7)
    setSets([]); setLoaded(false); setMoreAnswer(null); setMore('idle');
  }, [rootId]);
  const signature = drafts.map((d) => `${d.id}:${d.state}`).join(',');
  useEffect(() => {
    if (!rootId) return;
    void reload();
  }, [rootId, signature, reload]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'hidden' || !missed.current) return;
      missed.current = false;
      void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);


  // A pick or a retry waits TOPIC_ACTION_DEADLINE_MS. Past it the guard is released with no toast, and the answer, if it comes, is still applied (slow is
  // not offline, P1337) by the same `apply` as an on-time one, so a late `started` still starts the draft's run. `late` answers do nothing the person has
  // moved on from: a late `open` scrolls nowhere, a late refusal toasts nothing.
  // The run of a `started` answer is module-level work, so it happens on time or late, in any visit, mounted or not; only the screen effects
  // (scroll, toast) belong to the current visit and an on-time answer. One `effects` function decides both, so the two paths cannot drift.
  const act = useCallback(<R,>(start: () => Promise<R>, label: string, effects: (r: R, screen: boolean) => void) => void guarded(async () => {
    const mine = visit.current;
    const here = () => alive.current && currentRoot.current === rootId && visit.current === mine;
    const call = start(); // inside the guard: a tap the guard refuses makes no request
    let r: R;
    try {
      r = await withDeadline(call, TOPIC_ACTION_DEADLINE_MS, label);
    } catch (e) {
      // Codex r38 #1: one thread read, no model call, so a committed pick whose answer was lost is drawn and its poll starts
      if (rootId) touchClarifyThread(rootId);
      if (!(e instanceof RequestTimeoutError)) {
        if (here()) throw e; // a failure after the owner moved on toasts nothing
        return;
      }
      // a late failure reads once more: the write may have committed after the deadline's read (Gemini r39 #1, Codex r39 #1)
      call.then((late) => effects(late, false), () => { if (rootId) touchClarifyThread(rootId); });
      return;
    }
    effects(r, here());
  }), [guarded, rootId]);

  const pick = useCallback((topicId: string) => act(() => pickClarifyTopic(topicId), 'topic pick', (r, screen) => {
    if (r.status === 'started') {
      void runClarifyDraft(r.draftId);
      if (rootId) touchClarifyThread(rootId);
    } else if (r.status === 'open' && screen) {
      scrollToDraftCard(r.draftId);
    }
  }), [act, rootId]);

  const retry = useCallback((draftId: string) => act(() => retryClarify(draftId), 'topic retry', (r, screen) => {
    if (r.status === 'started') {
      forgetClarifyRun(draftId);
      void runClarifyDraft(draftId);
      if (rootId) touchClarifyThread(rootId);
    } else if (r.status === 'refused' && screen) {
      toast.error(CLARIFY_FAILED_TOAST);
    }
  }), [act, rootId]);

  // the bounded follow-up reads of MORE_SETTLE_READS_MS, both timed from the pair's start, so a slow read cannot hold back the next (Codex r24 #2). token: the pair's own; a pair released (the run ended) or replaced (a newer run's pair)
  // reads nothing more. Every applied read, the pair's own included, goes through `watch`, which ends the pair or starts a newer run's, so the pair
  // only reads; its last read releases it as it is made
  const settleLater = useCallback((id: string, token: object): void => {
    const ours = () => settling.current.get(id)?.token === token;
    const mine = visit.current;
    MORE_SETTLE_READS_MS.forEach((wait, step) => {
      later(wait + Math.random() * MORE_SETTLE_JITTER_MS, () => {
        if (!alive.current || visit.current !== mine || !ours()) return;
        if (step === MORE_SETTLE_READS_MS.length - 1) settling.current.delete(id);
        void reload(true);
      });
    });
  }, [later, reload]);
  // starts a pair for the set, replacing any under way (whose pending read is then not made)
  const startPair = useCallback((id: string, from = 0) => {
    if (!alive.current) return; // a tap whose read timed out after the hook unmounted arms nothing (Codex r25 #2)
    const token = {};
    settling.current.set(id, { token, from });
    settleLater(id, token);
  }, [settleLater]);
  watch.current = (next, seq) => {
    for (const s of next) {
      if (s.moreState === 'running') continue;
      // listed and not running: its run ended (a read that does not list the set says nothing, Codex r21 #1), unless the read was issued before
      // the pair's `from`
      if (seq >= (settling.current.get(s.id)?.from ?? 0)) settling.current.delete(s.id);
      for (const run of [...followed.current]) if (run.startsWith(`${s.id}:`)) followed.current.delete(run);
    }
    const s = newest(next);
    if (s?.moreState !== 'running') return;
    // a read issued before a guessed pair's `from` neither replaces the pair nor marks its run followed: the pair goes on, and a later read
    // showing the run running still hands over (Codex r27 #1)
    if (seq < (settling.current.get(s.id)?.from ?? 0)) return;
    const run = `${s.id}:${s.moreRuns}`;
    if (followed.current.has(run)) return;
    startPair(s.id);
    if (settling.current.has(s.id)) followed.current.add(run); // only once its pair is armed (GLM r26 #3)
  };

  const set = useMemo(() => newest(sets), [sets]);
  const setId = set?.id ?? null;
  // any late answer of a timed-out "Show 5 more", in the visit that tapped, reads once: a `done` or `exhausted` changed the set, a `running` names a
  // run this visit may never have seen, a `cap_reached` says another tab's run spent the set, and a `failed` or `capped` may have stored a charged
  // run (`_clarify_more_fail`; the service reports a provider refusal as `capped` too), so the guessed pair, which may already have ended on a read
  // made before the call reached the server, cannot be trusted to have seen it (Codex r41 #2, r44 #2, r46 #1, r48 #3, r53 #2). A read that shows the
  // run running starts its pair as usual
  const readOnLateMore = useCallback((_late: MoreTopicsResult, mine: number) => {
    if (alive.current && currentRoot.current === rootId && visit.current === mine) void reload(true);
  }, [reload, rootId]);
  // A timed-out call may not have reached the server yet, so no read made so far answers it, the tap's own (whose late answer may still land)
  // included: it gets a fresh pair, replacing any under way, that only a read issued after the pair starts can end (Codex r32 #1, Gemini r32 #2).
  // No guessed pair when that read shows the run running (it already started the run's own pair, as for any tap, Gemini r34 #1), or shows the set
  // can run no more, exhausted or at 3 runs (Gemini r33 #2). "That read" is the newest one applied since the call returned: a draft-change read
  // that answered first discards the tap's own, and what it showed counts the same (Gemini r35 #1, Codex r35 #1)
  const pairAfterTimeout = useCallback((id: string, callDone: number) => {
    const shown = applied.current > callDone ? lastApplied.current.find((s) => s.id === id) : undefined;
    const followedOrEnded = shown && (shown.moreState === 'running' || shown.moreState === 'exhausted' || shown.moreRuns >= 3);
    if (!followedOrEnded) startPair(id, issued.current + 1);
  }, [startPair]);
  const showMore = useCallback(() => void guarded(async () => {
    if (!setId) return;
    const mine = visit.current; // every answer below belongs to this visit only (Codex r18 #3)
    setMoreAnswer(null);
    setMore('loading');
    try {
      // past the deadline the call counts as an answer that said nothing: no toast, no result; the read and the guessed pair below cover it, and the
      // call's own late answer shows nothing itself, apart from the one read of `readOnLateMore`
      let timedOut = false;
      const call = invokeClarifyTopicsMore(setId);
      call.then((late) => { if (timedOut) readOnLateMore(late, mine); }, () => undefined);
      const r = await withDeadline(call, SHOW_MORE_DEADLINE_MS, 'show more').catch((e: unknown) => {
        if (e instanceof RequestTimeoutError) { timedOut = true; return 'timeout' as const; }
        if (!alive.current || currentRoot.current !== rootId || visit.current !== mine) return 'gone' as const; // a failure after the owner moved on toasts nothing
        throw e;
      });
      if (!alive.current || currentRoot.current !== rootId || visit.current !== mine) return; // the owner moved to another thread (or left and came back): no answer, toast or follow-up for this visit
      if (r === 'capped') setMoreAnswer({ setId, result: 'capped', at: Date.now() });
      else if (r === 'failed') { setMoreAnswer({ setId, result: 'failed', at: Date.now() }); toast.error(CLARIFY_FAILED_TOAST); }
      // A capped, cap_reached or exhausted answer started no run that could still be going (our cap refused it before reserving, the provider's cap
      // ended it before answering unless failRun itself failed, a known limitation, or the set had nothing left): it is never followed up, and its
      // read has the usual single retry instead, so a failed read still shows the set's end state (Codex r21 #2, r22 #4, r23 #3)
      const noRun = r === 'capped' || r === 'cap_reached' || r === 'exhausted';
      // synchronous on the server: the new topics are stored once it returns. Any other answer's read has no retry: if it says nothing, a guessed
      // pair below follows the set (GLM r24 #4)
      const callDone = issued.current; // reads numbered above this were issued after the call returned
      await reload(!noRun);
      if (visit.current !== mine) return;
      // An applied read (this one, or a newer one that answered first, Codex r19 #2) has gone through `watch`, which follows a run it shows running.
      // A read skipped or failed says nothing, so a tap whose run may still be going gets a pair on a guess, unless a pair already follows the set;
      // a guessed pair's read that shows the run running hands over to that run's own pair (Codex r22 #3)
      // A read issued before the call that answers meanwhile is no answer to it (Codex r26 #1, Opus r24 F3)
      if (r === 'timeout') pairAfterTimeout(setId, callDone);
      else if (applied.current <= callDone && !noRun && !settling.current.has(setId)) startPair(setId, callDone + 1);
    } finally {
      if (alive.current && currentRoot.current === rootId && visit.current === mine) setMore('idle'); // a thread change already reset it
    }
  }), [guarded, setId, rootId, reload, startPair, readOnLateMore, pairAfterTimeout]);

  const moreResult = moreAnswer && moreAnswer.setId === setId ? moreAnswer.result : null;
  return { set, loaded, pick, retry, showMore, more, moreResult, moreResultAt: moreResult ? moreAnswer?.at : undefined };
}
