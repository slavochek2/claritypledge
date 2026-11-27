/**
 * @file use-clarify-topics.ts
 * @description P1733: the topic list of one Clarify thread. Read when the thread's drafts change (their ids and states, so a pick's draft
 * finishing refreshes the rows) and after "Show 5 more" returns; no polling, only the two bounded follow-up reads of a run seen running
 * (MORE_SETTLE_READS_MS). One action at a time.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { retryClarify, type ClarifyDraft } from '@/app/data/clarify-service';
import { getClarifyTopics, invokeClarifyTopicsMore, pickClarifyTopic, type ClarifyTopicSet } from '@/app/data/clarify-topics-service';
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


  const pick = useCallback((topicId: string) => void guarded(async () => {
    const r = await pickClarifyTopic(topicId);
    if (r.status === 'started') {
      void runClarifyDraft(r.draftId);
      if (rootId) touchClarifyThread(rootId);
    } else if (r.status === 'open') {
      scrollToDraftCard(r.draftId);
    }
  }), [guarded, rootId]);

  const retry = useCallback((draftId: string) => void guarded(async () => {
    const r = await retryClarify(draftId);
    if (r.status === 'started') {
      forgetClarifyRun(draftId);
      void runClarifyDraft(draftId);
      if (rootId) touchClarifyThread(rootId);
    } else if (r.status === 'refused') {
      toast.error(CLARIFY_FAILED_TOAST);
    }
  }), [guarded, rootId]);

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
  const showMore = useCallback(() => void guarded(async () => {
    if (!setId) return;
    const mine = visit.current; // every answer below belongs to this visit only (Codex r18 #3)
    setMoreAnswer(null);
    setMore('loading');
    try {
      const r = await invokeClarifyTopicsMore(setId);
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
      const known = applied.current > callDone;
      if (!known && !noRun && !settling.current.has(setId)) startPair(setId, callDone + 1);
    } finally {
      if (alive.current && currentRoot.current === rootId && visit.current === mine) setMore('idle'); // a thread change already reset it
    }
  }), [guarded, setId, rootId, reload, startPair]);

  const moreResult = moreAnswer && moreAnswer.setId === setId ? moreAnswer.result : null;
  return { set, loaded, pick, retry, showMore, more, moreResult, moreResultAt: moreResult ? moreAnswer?.at : undefined };
}
