/**
 * @file round-topics.ts
 * @description P1767: the Speaker's points and stories, read once the call is joined (and opted in) and kept, so the
 * draft's list is there when it opens. Opening a draft reads them again without taking the list away meanwhile.
 * D64: only a complete list is kept; a failed read shows what it found, says so (`failed`) and can be read again (`retry`).
 */
import { useEffect, useState } from 'react';
import { listEligibleRoundTopics, type EligibleRoundTopic } from '@/app/data/call-listening-game';

const MAX_KEPT = 10;
const kept = new Map<string, EligibleRoundTopic[]>();
/** D64: what a read found, and whether any of its reads failed. */
export interface TopicsRead { topics: EligibleRoundTopic[]; failed: boolean }
const running = new Map<string, Promise<TopicsRead>>();
const keyOf = (conversationId: string, userId: string) => `${conversationId}|${userId}`;
const tabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function readTopics(conversationId: string, userId: string): Promise<TopicsRead> {
  const key = keyOf(conversationId, userId);
  const already = running.get(key);
  if (already) return already;
  const hidden = tabHidden();
  const read = listEligibleRoundTopics(conversationId, userId)
    .then((res): TopicsRead => {
      // A hidden tab reads nothing and answers with an empty list: not an answer to keep.
      if (hidden || (res.topics.length === 0 && !res.failed && tabHidden())) {
        const old = kept.get(key);
        return old ? { topics: old, failed: false } : res;
      }
      // D64: only a complete list is kept. A failed read says so either way; what it did find stands before an older complete
      // list, which stays usable meanwhile.
      if (res.failed) {
        const found = new Set(res.topics.map((t) => `${t.kind}:${t.id}`));
        return { topics: [...res.topics, ...(kept.get(key) ?? []).filter((t) => !found.has(`${t.kind}:${t.id}`))], failed: true };
      }
      kept.delete(key);
      kept.set(key, res.topics);
      for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - MAX_KEPT))) kept.delete(old);
      return res;
    })
    .finally(() => running.delete(key));
  running.set(key, read);
  return read;
}

/** Reads the list ahead of the first draft. */
export function usePreloadRoundTopics(conversationId: string | null, userId: string, on: boolean): void {
  useEffect(() => {
    if (!on || !conversationId || !userId || tabHidden() || kept.has(keyOf(conversationId, userId))) return;
    void readTopics(conversationId, userId).catch(() => undefined);
  }, [conversationId, userId, on]);
}

export function useRoundTopics(conversationId: string, userId: string, shown = true) {
  const key = keyOf(conversationId, userId);
  const [state, setState] = useState<{ key: string; topics: EligibleRoundTopic[] | null; failed: boolean; busy: boolean }>(() => ({ key, topics: kept.get(key) ?? null, failed: false, busy: false }));
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!shown) return;
    let alive = true;
    const settle = (topics: EligibleRoundTopic[], failed: boolean) => { if (alive) setState({ key, topics, failed, busy: false }); };
    // A read that throws is a failed one (D64): what is kept, else nothing.
    readTopics(conversationId, userId).then((r) => settle(r.topics, r.failed), () => settle(kept.get(key) ?? [], true));
    return () => { alive = false; };
  }, [key, conversationId, userId, attempt, shown]);
  const here = state.key === key ? state : null;
  const topics = here ? here.topics : kept.get(key) ?? null;
  // D64: Try again reads the list again; what was found stays on screen meanwhile.
  const retry = () => { setState((s) => ({ ...s, failed: false, busy: true })); setAttempt((n) => n + 1); };
  return { topics: topics ?? [], loading: topics === null || Boolean(here?.busy), failed: Boolean(here?.failed), retry };
}

/** The words of a point or story already in a kept list, for a round that is about it. */
export function keptTopicText(viewerId: string, kind: 'point' | 'story', id: string): string | null {
  for (const [key, list] of kept) {
    if (!key.endsWith(`|${viewerId}`)) continue;
    const hit = list.find((t) => t.kind === kind && t.id === id);
    if (hit) return hit.label;
  }
  return null;
}

export function forgetRoundTopics(): void {
  kept.clear();
  running.clear();
}

/** P1843: on a box around the topic: while it is opened from its line, the box stops shrinking and scrolling on its own;
 *  it still takes spare room, so what to do stays at the bottom (P1857 D67).
 *  Only where the line shows (a phone or a short window): on a window grown since, the card scrolls in its own area again. */
export const TOPIC_OPEN_FULL =
  'max-sm:has-[[data-topic-open]]:flex-[1_0_auto] max-sm:has-[[data-topic-open]]:overflow-visible [@media(max-height:700px)]:has-[[data-topic-open]]:flex-[1_0_auto] [@media(max-height:700px)]:has-[[data-topic-open]]:overflow-visible';
