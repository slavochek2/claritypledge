/**
 * @file use-clarify-topics.ts
 * @description P1733: the topic list of one Clarify thread. Read when the thread's drafts change (their ids and states, so a pick's draft
 * finishing refreshes the rows) and after "Show 5 more" returns; there is no polling of its own. One action at a time.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { retryClarify, type ClarifyDraft } from '@/app/data/clarify-service';
import { getClarifyTopics, invokeClarifyTopicsMore, pickClarifyTopic, type ClarifyTopicSet } from '@/app/data/clarify-topics-service';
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
}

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
  const [moreAnswer, setMoreAnswer] = useState<{ setId: string; result: 'capped' | 'failed' } | null>(null);
  const alive = useRef(true);
  const currentRoot = useRef(rootId);
  currentRoot.current = rootId;
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // numbered reads: an answer older than one already applied is dropped
  const issued = useRef(0);
  const applied = useRef(0);
  // metered-services rule 3: a hidden tab makes no request; a read asked for while hidden is made once when the tab is shown again
  const missed = useRef(false);
  const reload = useCallback(async () => {
    if (!rootId) return;
    if (document.visibilityState === 'hidden') { missed.current = true; return; }
    const seq = ++issued.current;
    try {
      const next = await getClarifyTopics(rootId);
      if (!alive.current || currentRoot.current !== rootId || seq < applied.current) return;
      applied.current = seq;
      setSets(next);
    } catch {
      // a failed read keeps what is shown; it is asked again at the next change of the drafts or when the tab is next shown (no polling)
      missed.current = true;
    } finally {
      if (alive.current && currentRoot.current === rootId) setLoaded(true);
    }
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
  useEffect(() => { setSets([]); setLoaded(false); setMoreAnswer(null); }, [rootId]);

  // a ref, not state: a second tap in the same tick must see the first
  const pending = useRef(false);
  const guarded = useCallback(async (work: () => Promise<void>) => {
    if (pending.current) return;
    pending.current = true;
    try {
      await work();
    } catch {
      toast.error(CLARIFY_FAILED_TOAST);
    } finally {
      pending.current = false;
    }
  }, []);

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

  const set = useMemo(() => newest(sets), [sets]);
  const setId = set?.id ?? null;
  const showMore = useCallback(() => void guarded(async () => {
    if (!setId) return;
    setMoreAnswer(null);
    setMore('loading');
    try {
      const r = await invokeClarifyTopicsMore(setId);
      if (!alive.current) return;
      if (r === 'capped') setMoreAnswer({ setId, result: 'capped' });
      else if (r === 'failed') { setMoreAnswer({ setId, result: 'failed' }); toast.error(CLARIFY_FAILED_TOAST); }
      await reload(); // synchronous on the server: the new topics are stored once it returns
    } finally {
      if (alive.current) setMore('idle');
    }
  }), [guarded, setId, reload]);

  const moreResult = moreAnswer && moreAnswer.setId === setId ? moreAnswer.result : null;
  return { set, loaded, pick, retry, showMore, more, moreResult };
}
