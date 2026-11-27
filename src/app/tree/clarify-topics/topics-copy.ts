/**
 * @file topics-copy.ts
 * @description P1733 step 0 mockups: every new sentence the topic list shows. All of it is placeholder copy awaiting the founder,
 * except where a line says it reuses the shipped Clarify copy (src/app/pages/chat/clarify-copy.ts).
 */
import type { TopicAnchor } from './topics-types';

// [FOUNDER DECISION: copy] the control that opens the list; N excludes the drafted topic (spec Solution 8).
export const otherTopicsLabel = (n: number): string => `Other topics (${n})`;
// Spec wording.
export const SHOW_MORE_LABEL = 'Show 5 more';
// [FOUNDER DECISION: copy] spec proposal.
export const NO_MORE_TEXT = 'No more issues found.';
// [FOUNDER DECISION: copy] spec proposals for the partial-read line (Solution 6).
export const partialRecordingText = (minutes: number): string => `Read the last ~${minutes} minutes.`;
export const partialTextText = (messages: number): string => `Read the latest ${messages} messages.`;
// [FOUNDER DECISION: copy] a row that already has a draft; tapping it opens that draft.
export const DRAFTED_ROW_TEXT = 'Drafted';
export const OPEN_DRAFT_LABEL = 'Open';
// [FOUNDER DECISION: copy] the spec says a refused row shows "the existing refusal copy", but the shipped sentence
// ("I don't see another disagreement in this message. Want one of these instead?") speaks of one message and offers
// suggestions, neither of which fits a row. A short placeholder, flagged for the founder.
export const ROW_REFUSED_TEXT = 'No clear disagreement here.';
// [FOUNDER DECISION: copy] the list's heading when it is open (layouts that show one).
export const LIST_HEADING = 'Topics the Mirror found';
/** "Hide" on the open control (layouts that toggle). */
export const HIDE_TOPICS_LABEL = 'Hide topics';

/** The anchor as a row shows it: "12 min" for a recording, the quote in curly quotes for a text. */
export function anchorText(anchor: TopicAnchor): string {
  return anchor.kind === 'minute' ? `${anchor.minute} min` : `“${anchor.text}”`;
}
