/**
 * @file use-topic-read-state.ts
 * @description P1733: whether the topic answer shown is current, so "Another point" acts on it, waits for a read, or reports a failure. Reads are
 * numbered by the caller (`issued`, `applied`); this hook only keeps which numbers are still to come and which read made the answer out of date.
 */
import { useCallback, useRef, useState, type MutableRefObject } from 'react';

export type TopicReadState = 'loading' | 'ready' | 'failed';

export function useTopicReadState(issued: MutableRefObject<number>, applied: MutableRefObject<number>) {
  const [state, setState] = useState<TopicReadState>('loading');
  const outSeqs = useRef(new Set<number>()); // the numbers of this visit's reads not yet settled
  const retrySeqs = useRef(new Set<number>()); // the numbers of this visit's reads whose automatic retry is scheduled and not yet fired
  const answered = useRef(false); // a read of this visit has applied (an empty answer counts)
  // the newest read made for a change (the visit's first read, a change of the drafts, the tab shown after a miss, the read after any "Show 5 more"
  // answer): an answer is current only from a read issued at or after it. A retry (automatic, a tap's, a run's follow-up) asks again; it does not
  // change what is current, and its answer, issued later, is current too (r68: Codex #1 #3, Gemini #1 #3)
  const needSeq = useRef(0);
  // the set a "Show 5 more" read's change was for, and the change it replaced: an answer showing another set undoes that change (r73 Codex #1)
  const moreFor = useRef<{ set: string; before: number } | null>(null);
  const pending = useRef(false); // a read was missed while the tab was hidden: it is made when the tab is shown (r74 Codex #2)
  // a further change for the same set keeps the record, so `before` stays the change it first replaced (r74 Gemini #1)
  const scope = (change: boolean | string) =>
    typeof change !== 'string' ? null : moreFor.current?.set === change ? moreFor.current : { set: change, before: needSeq.current };

  // from the counts alone, so every place a read is issued or settles (or a retry is dropped) agrees: 'ready' when the shown answer is current,
  // 'loading' while a read or retry that could make it current is still to come, else 'failed'
  const settle = useCallback(() => {
    const current = answered.current && applied.current >= needSeq.current;
    // a read issued before the latest change, or its retry, cannot make the answer current and does not hold a tap (r69 Codex #2, r70 Gemini #1);
    // a change read missed while hidden (needSeq above every number issued) is still to come: it is made when the tab is shown (r71: Codex #2, Gemini #2)
    const due = pending.current || needSeq.current > issued.current || [...outSeqs.current, ...retrySeqs.current].some((n) => n >= needSeq.current);
    setState(current ? 'ready' : due ? 'loading' : 'failed');
  }, [issued, applied]);

  // a read issued: one for a change makes the shown answer out of date, so a tap waits for it, never acting on an answer it may replace (r66 Codex #1).
  // `change` is a set id for the read after a "Show 5 more" answer: only that set can have changed
  const issue = useCallback((seq: number, change: boolean | string) => {
    pending.current = false;
    if (change) { moreFor.current = scope(change); needSeq.current = seq; }
    outSeqs.current.add(seq);
    settle();
  }, [settle]);

  // a read could not be made (hidden tab): it is still to come. One for a change leaves the answer shown out of date until it is made, keeping the
  // set a "Show 5 more" change was for (r74: Codex #1, Gemini #2). A change already owed is that record's `before`, so undoing it keeps it owed
  // A tap's read is not counted: the tap acts on its failure itself
  const owe = useCallback((change: boolean | string, tap = false) => {
    pending.current ||= !tap;
    if (change) { moreFor.current = scope(change); needSeq.current = issued.current + 1; }
    settle();
  }, [issued, settle]);
  // the change the read made when the tab is shown is for: what was owed while hidden, if anything (r73 Gemini #2, Codex #2)
  const owed = useCallback(() => (needSeq.current > issued.current ? (moreFor.current?.set ?? true) : false), [issued]);

  // an answer applied: once it shows a newer set than the one a "Show 5 more" was for, that answer cannot change what is shown, and a read issued
  // before it (a newer press's, say) can make the answer current again (r73 Codex #1)
  const shown = useCallback((newestId: string | undefined) => {
    const m = moreFor.current;
    if (m && newestId !== m.set) { needSeq.current = m.before; moreFor.current = null; }
  }, []);

  const reset = useCallback(() => {
    moreFor.current = null;
    pending.current = false;
    outSeqs.current.clear();
    retrySeqs.current.clear();
    answered.current = false;
    needSeq.current = 0;
    setState('loading');
  }, []);

  return { state, outSeqs, retrySeqs, answered, needSeq, settle, issue, owe, owed, shown, reset };
}
