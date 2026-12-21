/**
 * @file clarify-story-lines.ts
 * @description P1632: what the Mirror says above each draft, read from the saved drafts alone, so a reload shows the same words. Pure.
 */
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyStartKind } from '@/app/data/clarify-story-types';
import {
  ALL_PUBLISHED, ASK_AFTER_NO_TICKS, ASK_REASON, ASK_REASON_AGAIN, ASK_TAKEAWAY, ASK_TAKEAWAY_ONLY, DOC_STORY_START_TEXT, FOUND_BOTH, FOUND_POINT, FOUND_STORY, NO_REASON_TEXT, POINT_AFTER_STORY, POINT_DRAFT_LINE, REMOVED_OFFER,
  STORY_AFTER_POINT, STORY_DRAFT_LINE, STORY_QUESTION, STORY_START_TEXT, TICK_LEAD_FOUND, TICK_LEAD_PUBLISHED, TICK_QUESTION, UPDATED_LEAD,
} from './clarify-copy';

export interface ThreadStart { startKind?: ClarifyStartKind | null; newPoint?: boolean }

/** The owner chose this draft from a list: a tapped topic, or the press's own point shown by a tap (P1632 decision 34, founder 2026-12-08). The draft's own fact, never the thread's (review r32). */
export const chosenFromList = (d: ClarifyDraft): boolean => d.topicPick === true || d.pressChosen === true;

export const isStory = (d: ClarifyDraft): boolean => d.kind === 'story';
export const isPublished = (d: ClarifyDraft): boolean => (isStory(d) ? d.storyPublished === true : d.everPublished === true || d.published.length > 0);

/** The published half of this thread that this draft is linked to. */
function publishedPartner(d: ClarifyDraft, all: ClarifyDraft[]): ClarifyDraft | undefined {
  return all.find((x) => x.id !== d.id && isPublished(x)
    && ((!!d.linkPointId && !isStory(x) && x.point?.id === d.linkPointId) || (!!d.linkStoryId && x.publishedStoryId === d.linkStoryId)));
}

/** The question an empty thread opens with, or null (the shipped hint then shows). */
export function openingQuestion(start: ThreadStart): string | null {
  if (start.startKind === 'story') return STORY_START_TEXT;
  if (start.startKind === 'for_doc') return DOC_STORY_START_TEXT;
  if (start.startKind === 'for_point') return STORY_QUESTION;
  return null;
}

/** A refused press that found a story: the refusal is replaced by "I found 1 story." (a tick list speaks for itself, so nothing). Undefined: the shipped refusal. */
export function refusedLine(d: ClarifyDraft): string | null | undefined {
  if (d.state !== 'refused' || isStory(d)) return undefined;
  if (d.storyPlan === 'ready') return FOUND_STORY;
  return d.storyPlan === 'tick' ? null : undefined;
}

function tickLine(d: ClarifyDraft, all: ClarifyDraft[], start: ThreadStart): string {
  const at = all.indexOf(d);
  const before = all[at - 1];
  if (publishedPartner(d, all)) return `${TICK_LEAD_PUBLISHED} ${TICK_QUESTION}`;
  if (before?.state === 'refused' || (!before && start.startKind === 'story')) return `${TICK_LEAD_FOUND} ${TICK_QUESTION}`;
  return TICK_QUESTION;
}

function askLine(d: ClarifyDraft, all: ClarifyDraft[]): string {
  // "Published." only for the story this thread just published; a fixed partner from elsewhere was not
  if (!isStory(d)) return publishedPartner(d, all) ? ASK_TAKEAWAY : ASK_TAKEAWAY_ONLY;
  if (d.source) return ASK_AFTER_NO_TICKS;
  return publishedPartner(d, all) && !d.replyText ? ASK_REASON : ASK_REASON_AGAIN;
}

/** Decision 26: a guess row made at a thread's start (B, C) asks the thread's own opening question; every other one asks as today. */
function questionLine(d: ClarifyDraft, all: ClarifyDraft[], start: ThreadStart): string | null {
  if (d.runKind === 'guess' && (d.guessPlace === 'B' || d.guessPlace === 'C')) return openingQuestion(start) ?? askLine(d, all);
  return askLine(d, all);
}

function storyLine(d: ClarifyDraft, all: ClarifyDraft[], start: ThreadStart): string | null {
  const before = all.slice(0, all.indexOf(d));
  if (before.some((x) => isStory(x) && x.state === 'done' && !isPublished(x))) return UPDATED_LEAD;
  if ((d.tickedLineIds ?? []).length > 0 || d.replyText) return STORY_DRAFT_LINE;
  if (publishedPartner(d, all)) return STORY_AFTER_POINT;
  if (before[before.length - 1]?.state === 'refused') return null; // the refusal's place already said "I found 1 story."
  if (before.length > 0) return STORY_DRAFT_LINE;
  if (start.startKind === 'story') return FOUND_BOTH('story');
  return start.startKind ? STORY_DRAFT_LINE : REMOVED_OFFER('story');
}

function pointLine(d: ClarifyDraft, all: ClarifyDraft[], start: ThreadStart): string | null {
  const firstDone = all.find((x) => x.state === 'done') === d;
  if (d.linkStoryId && !d.refineTargetId) {
    const partner = publishedPartner(d, all);
    return partner && d.offerKind === 'point' ? POINT_AFTER_STORY : partner || firstDone ? POINT_DRAFT_LINE : null;
  }
  if (d.refineTargetId) return null;
  if (d.offerKind === 'point' && !d.linkStoryId) return REMOVED_OFFER('point');
  if (!firstDone || start.newPoint) return null;
  if (chosenFromList(d)) return d.storyPlan === 'ask' ? NO_REASON_TEXT : null; // a point picked from several: no "I found 1 point"
  if (d.storyPlan === 'ready' || d.storyPlan === 'tick') return FOUND_BOTH('point');
  return d.storyPlan === 'ask' ? FOUND_POINT : null;
}

/** The line above a draft, or null. */
export function mirrorLine(d: ClarifyDraft, all: ClarifyDraft[], start: ThreadStart): string | null {
  if (!d.kind) return null;
  if (d.state === 'ticks') return tickLine(d, all, start);
  if (d.state === 'ask' || d.state === 'guesses') return questionLine(d, all, start);
  if (d.state !== 'done') return null;
  return isStory(d) ? storyLine(d, all, start) : pointLine(d, all, start);
}

/** Both halves of a pair are published and nothing follows. */
export function endLine(all: ClarifyDraft[]): string | null {
  const last = all[all.length - 1];
  return last?.kind && last.state === 'done' && isPublished(last) && publishedPartner(last, all) ? ALL_PUBLISHED : null;
}

/** P1857 round 7, D98: what "Open meeting chat" opens on after a publish in a call: the newest card this thread published in Meeting chat, a
 *  point's or a story's (someone may have written since, so it is not simply the chat's newest message), with the thread it went into. Both
 *  are read from the server with the drafts (review r6: where a story's card goes is the server's choice, and a refused post leaves none).
 *  Undefined: nothing of this thread is in Meeting chat. */
export type MeetingChatTarget = { messageId: string; threadRootId: string | null };

export function meetingChatCard(all: readonly ClarifyDraft[], meetingChatId: string | undefined): MeetingChatTarget | undefined {
  if (!meetingChatId) return undefined;
  for (const d of [...all].reverse()) {
    const cards = isStory(d) ? d.storyCards ?? [] : d.published;
    const card = [...cards].reverse().find((p) => p.conversationId === meetingChatId);
    if (card) return { messageId: card.messageId, threadRootId: card.threadRootId ?? null };
  }
  return undefined;
}
