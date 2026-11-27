/**
 * @file clarify-topics-model.ts
 * @description P1733: pure rules for what the topic list draws (no network, no React).
 */
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';

export type TopicRowStatus = 'idle' | 'drafting' | 'drafted' | 'refused' | 'capped' | 'failed';

/** What a row is doing, from its draft's state. No draft (never picked, or deleted) is idle. */
export function rowStatus(t: ClarifyTopic): TopicRowStatus {
  if (!t.draftId) return 'idle';
  switch (t.draftState) {
    case 'queued': case 'running': return 'drafting';
    case 'done': return 'drafted';
    case 'refused': return 'refused';
    case 'capped': return 'capped';
    case 'failed': return 'failed';
    default: return 'idle';
  }
}

/** Every topic except the one the press itself drafted (the topic whose draft is the press draft). N in "Other topics (N)" is its length. */
export function otherTopics(set: ClarifyTopicSet): ClarifyTopic[] {
  return set.topics.filter((t) => !(set.pressDraftId && t.draftId === set.pressDraftId));
}

/** The anchor line of a row: "12 min" for a recording topic, the quote in curly quotes, else none. */
export function anchorLine(t: ClarifyTopic, scope: ClarifyTopicSet['scope']): { text: string; quote: boolean } | null {
  if (scope === 'recording' && t.anchorMinute !== null) return { text: `${t.anchorMinute} min`, quote: false };
  if (t.quote) return { text: `“${t.quote}”`, quote: true };
  return null;
}

/** A refused press with two or more topics shows the list open under its refusal, with no toggle (spec Solution 8). */
export function listForcedOpen(set: ClarifyTopicSet | null, pressState: string | undefined): boolean {
  return !!set && pressState === 'refused' && set.topics.length >= 2;
}
