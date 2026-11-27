/**
 * @file use-topic-sim.ts
 * @description P1733 step 0 mockups: one frame's click-through simulation. A frame starts in a preset state; tapping a row or
 * "Show 5 more" waits a moment (the mock's model call) and then lands where the fixture says. No network, nothing stored.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { MORE_BATCHES, MORE_CAP, presetById } from './topics-mock-data';
import type { MockTopic, TopicSim, TopicSimActions } from './topics-types';

/** How long the mock's model call takes. */
const CALL_MS = 1200;

function settlePick(s: TopicSim, id: string): TopicSim {
  const t = s.topics.find((x) => x.id === id);
  if (!t || t.status !== 'drafting') return s; // reset or replaced meanwhile
  const status: MockTopic['status'] = t.outcome;
  const topics = s.topics.map((x) => (x.id === id ? { ...x, status } : x));
  const drafts = status === 'drafted' ? [...s.drafts, { id: `draft-${t.id}`, statement: t.statement, topicId: t.id }] : s.drafts;
  return { ...s, topics, drafts };
}

function settleMore(s: TopicSim): TopicSim {
  if (s.more !== 'loading') return s;
  const batch = MORE_BATCHES[s.scope][s.morePresses] ?? [];
  if (batch.length === 0) return { ...s, more: 'none', freshIds: [] };
  const presses = s.morePresses + 1;
  return {
    ...s, topics: [...s.topics, ...batch.map((t) => ({ ...t }))], morePresses: presses,
    more: presses >= MORE_CAP ? 'none' : 'idle', freshIds: batch.map((t) => t.id),
  };
}

/** Deleting a picked topic's draft: the card goes, the row is plain again (picking it drafts it anew). */
function eraseDraft(s: TopicSim, draftId: string): TopicSim {
  const d = s.drafts.find((x) => x.id === draftId);
  if (!d || !s.topics.some((t) => t.id === d.topicId)) return s; // the first draft has no row to return to
  const drafts = s.drafts.filter((x) => x.id !== draftId);
  return {
    ...s,
    drafts,
    // back to the refusal-only view, which always shows its list: keep the toggle state in step with it
    open: drafts.length === 0 ? true : s.open,
    topics: s.topics.map((t) => (t.id === d.topicId ? { ...t, status: 'idle' as const } : t)),
  };
}

export function useTopicSim(presetId: string): { sim: TopicSim; actions: TopicSimActions } {
  const [sim, setSim] = useState<TopicSim>(() => presetById(presetId).build());
  const timers = useRef<number[]>([]);
  const clear = useCallback(() => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; }, []);
  const later = useCallback((fn: () => void) => { timers.current.push(window.setTimeout(fn, CALL_MS)); }, []);
  useEffect(() => clear, [clear]);
  // a different preset (the page's state picker) restarts the frame
  useEffect(() => { clear(); setSim(presetById(presetId).build()); }, [presetId, clear]);

  const toggleOpen = useCallback(() => setSim((s) => ({ ...s, open: !s.open })), []);
  const pick = useCallback((id: string) => {
    setSim((s) => {
      const t = s.topics.find((x) => x.id === id);
      if (!t || (t.status !== 'idle' && t.status !== 'failed')) return s; // drafted opens its card; refused, capped and drafting do nothing
      // a retry of a failed row succeeds, so the mock can show the whole path
      const topics = s.topics.map((x) => (x.id === id ? { ...x, status: 'drafting' as const, outcome: t.status === 'failed' ? 'drafted' as const : x.outcome } : x));
      return { ...s, topics };
    });
    later(() => setSim((s) => settlePick(s, id)));
  }, [later]);
  const showMore = useCallback(() => {
    setSim((s) => (s.more === 'idle' && s.morePresses < MORE_CAP ? { ...s, more: 'loading', freshIds: [] } : s));
    later(() => setSim(settleMore));
  }, [later]);
  const erase = useCallback((draftId: string) => setSim((s) => eraseDraft(s, draftId)), []);
  const reset = useCallback(() => { clear(); setSim(presetById(presetId).build()); }, [presetId, clear]);
  const draftFor = useCallback((id: string) => sim.drafts.find((d) => d.topicId === id) ?? null, [sim.drafts]);
  return { sim, actions: { toggleOpen, pick, showMore, erase, reset, draftFor } };
}
