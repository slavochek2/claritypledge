/**
 * @file clarify-story-chat.ts
 * @description P1632: whether a private story draft goes to a chat card when published ("Publish to chat", and "This chat" in place of "Private", decision 33).
 * Either its thread was started from a chat card (decision 31: the server's `toChat`), or the point it is for was published from this thread to a chat.
 */
import type { ClarifyDraft } from '@/app/data/clarify-service';

export function storyToChat(draft: ClarifyDraft, all: ClarifyDraft[]): boolean {
  if ((draft.visibility ?? 'private') !== 'private') return false;
  if (draft.toChat === true) return true;
  const partner = draft.linkPointId ? all.find((d) => d.kind !== 'story' && d.point?.id === draft.linkPointId) : undefined;
  return !!partner && partner.published.length > 0 && partner.sourceKind !== null && partner.sourceKind !== 'mirror';
}

/** Story first: a published story learns of its point only when that point, drafted later with link_story_id, is published. The point's draft
 *  then holds the published point (its point_id moves at Publish), so the story card can show "1 point" like a story drafted for a point. */
export function laterPartnerPointId(story: ClarifyDraft, all: ClarifyDraft[]): string | undefined {
  if (story.linkPointId || !story.publishedStoryId) return undefined;
  return all.find((d) => d.kind !== 'story' && d.linkStoryId === story.publishedStoryId && d.everPublished === true && d.point)?.point?.id;
}
