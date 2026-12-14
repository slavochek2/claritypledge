/**
 * @file round-topics.ts
 * @description P1767: the Speaker's points and stories, read once the call is joined (and opted in) and kept, so the
 * draft's list is there when it opens. Opening a draft reads them again without taking the list away meanwhile.
 */
import { useEffect, useState } from 'react';
import { listEligibleRoundTopics, type EligibleRoundTopic } from '@/app/data/call-listening-game';

const MAX_KEPT = 10;
const kept = new Map<string, EligibleRoundTopic[]>();
const running = new Map<string, Promise<EligibleRoundTopic[]>>();
const keyOf = (conversationId: string, userId: string) => `${conversationId}|${userId}`;
const tabHidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';

function readTopics(conversationId: string, userId: string): Promise<EligibleRoundTopic[]> {
  const key = keyOf(conversationId, userId);
  const already = running.get(key);
  if (already) return already;
  const hidden = tabHidden();
  const read = listEligibleRoundTopics(conversationId, userId)
    .then((list) => {
      // A hidden tab reads nothing and answers with an empty list: not an answer to keep.
      if (hidden || (list.length === 0 && tabHidden())) return kept.get(key) ?? list;
      kept.delete(key);
      kept.set(key, list);
      for (const old of [...kept.keys()].slice(0, Math.max(0, kept.size - MAX_KEPT))) kept.delete(old);
      return list;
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

export function useRoundTopics(conversationId: string, userId: string) {
  const key = keyOf(conversationId, userId);
  const [state, setState] = useState<{ key: string; topics: EligibleRoundTopic[] | null }>(() => ({ key, topics: kept.get(key) ?? null }));
  useEffect(() => {
    let alive = true;
    const settle = (topics: EligibleRoundTopic[]) => { if (alive) setState({ key, topics }); };
    readTopics(conversationId, userId).then(settle, () => settle(kept.get(key) ?? []));
    return () => { alive = false; };
  }, [key, conversationId, userId]);
  const topics = state.key === key ? state.topics : kept.get(key) ?? null;
  return { topics: topics ?? [], loading: topics === null };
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

/** P1843: on a box around the topic: while it is opened from its line, the box stops shrinking and scrolling on its own.
 *  Only where the line shows (a phone or a short window): on a window grown since, the card scrolls in its own area again. */
export const TOPIC_OPEN_FULL =
  'max-sm:has-[[data-topic-open]]:flex-none max-sm:has-[[data-topic-open]]:overflow-visible [@media(max-height:700px)]:has-[[data-topic-open]]:flex-none [@media(max-height:700px)]:has-[[data-topic-open]]:overflow-visible';
