/**
 * @file clarify-story-view.ts
 * @description P1632: what ClarifyDrafts works out about stories before it draws them.
 */
import { useEffect } from 'react';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import { isStory } from './clarify-story-lines';
import { trackOnce } from './clarify-analytics';
import { FILE_CUT_TEXT } from './clarify-copy';

/** P1632 section 7: a card, a question or a tick list came on screen (counted once). */
export function useShown(d: ClarifyDraft) {
  const { id, state, kind, offerKind } = d;
  useEffect(() => {
    if (state === 'done') trackOnce(id, 'clarify_draft_shown', { half: kind === 'story' ? 'story' : 'point' });
    // a question with guesses under it is still the question shown (once per row, however its state moves)
    else if (state === 'ask' || state === 'guesses') trackOnce(id, 'clarify_question_shown', { question: kind === 'story' ? 'reason' : 'takeaway' });
    else if (state === 'ticks') trackOnce(id, 'clarify_ticks_shown', {});
    else if (state === 'capped') trackOnce(id, 'clarify_stopped', { kind: 'limit', code: 'capped' });
  }, [id, state, kind, offerKind]);
}

/**
 * The question an empty thread opens with (Share a Story, a story for a point or a doc) has no draft row of its own, so useShown never sees it:
 * counted here once per thread. Every opening question asks for the story half, so it counts as the reason question.
 */
export function useOpeningShown(rootId: string | undefined, question: string | null) {
  useEffect(() => {
    if (rootId && question) trackOnce(`opening:${rootId}`, 'clarify_question_shown', { question: 'reason' });
  }, [rootId, question]);
}

/** The published story a point card shows as linked: the one it was made from, or the one made from it. */
export const storyOf = (d: ClarifyDraft, all: ClarifyDraft[]): string | null =>
  d.linkStoryId ?? all.find((x) => isStory(x) && !!x.publishedStoryId && !!x.linkPointId && x.linkPointId === d.point?.id)?.publishedStoryId ?? null;

/** A file that was cut: said above the first draft made from it. */
export function cutLine(d: ClarifyDraft, all: ClarifyDraft[]): string | null {
  const s = d.source;
  return s?.cut && s.charsKept !== null && all.find((x) => x.source?.id === s.id) === d ? FILE_CUT_TEXT(s.charsKept, s.charsTotal) : null;
}

/** P1632: a story draft has Publish, edit and delete only. */
export const openStory = (all: ClarifyDraft[]): boolean => {
  const last = all[all.length - 1];
  return !!last && isStory(last) && !last.storyPublished;
};
