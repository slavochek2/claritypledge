/**
 * P1631: every sentence of the Clarify thread. The first group is enumerated by the spec; the second is new and awaits the founder.
 */
import { uiLocale } from '@/i18n/format';
import { follow } from '@/i18n/copy';
import { t } from '@lingui/core/macro';
import { CHAT_VISIBILITY } from '@/app/data/story-visibility-options';
// Enumerated by the spec / design contract.
export let CLARIFY_TITLE = follow(() => t`Your Mirror`, (words) => { CLARIFY_TITLE = words; });
export let CLARIFY_SUBTITLE = follow(() => t`Only you see this`, (words) => { CLARIFY_SUBTITLE = words; });
export let DRAFT_PILL = follow(() => t`Draft`, (words) => { DRAFT_PILL = words; });

// [FOUNDER DECISION: copy] the spec says cited lines are "marked as possibly wrong" but gives no wording: a neutral placeholder, awaiting approval.
export let CITED_LEAD = follow(() => t`From the conversation (possibly wrong):`, (words) => { CITED_LEAD = words; });

// [FOUNDER DECISION: copy] thread redesign (2026-11-11), awaiting approval.
export let UPDATED_LEAD = follow(() => t`Updated:`, (words) => { UPDATED_LEAD = words; });
export let EARLIER_LABEL = follow(() => t`Earlier version`, (words) => { EARLIER_LABEL = words; });
export let PUBLISH_LABEL = follow(() => t`Publish to chat`, (words) => { PUBLISH_LABEL = words; });
/** In the Mirror there is no one to publish to. */
export let PUBLISH_MIRROR_LABEL = follow(() => t`Publish`, (words) => { PUBLISH_MIRROR_LABEL = words; });
export let PUBLISH_NEEDS_POSITION_TOAST = follow(() => t`Set your position first`, (words) => { PUBLISH_NEEDS_POSITION_TOAST = words; });
export let PUBLISH_PUBLISHED_TEXT = follow(() => t`Published`, (words) => { PUBLISH_PUBLISHED_TEXT = words; });
export let PUBLISH_NOT_AVAILABLE_TOAST = follow(() => t`You can no longer post in this chat`, (words) => { PUBLISH_NOT_AVAILABLE_TOAST = words; });
export let ANOTHER_POINT_LABEL = follow(() => t`Another point`, (words) => { ANOTHER_POINT_LABEL = words; });
export let CLARIFY_LABEL = follow(() => t`Clarify`, (words) => { CLARIFY_LABEL = words; });
// [FOUNDER DECISION: copy] settled by the founder (spec Open Question 13): the extra choice on a refusal; also the instruction it sends
// The visible label only: free to reword. What the button SENDS is MAKE_ANYWAY_INSTRUCTION below.
export let MAKE_ANYWAY_LABEL = follow(() => t`Make one anyway`, (words) => { MAKE_ANYWAY_LABEL = words; });
// The instruction sent to the model: it must match the phrase the drafting adapter keys on (supabase/functions/clarify-draft/clarify-adapter.md). Never derive it from the label.
export let MAKE_ANYWAY_INSTRUCTION = follow(() => t`Make one anyway`, (words) => { MAKE_ANYWAY_INSTRUCTION = words; });

// [FOUNDER DECISION: copy] new in P1631, not in the spec.
export let RETRY_LABEL = follow(() => t`Try again`, (words) => { RETRY_LABEL = words; });
export let EMPTY_DRAFT_TEXT = follow(() => t`A point needs some words.`, (words) => { EMPTY_DRAFT_TEXT = words; });
export let SAVE_FAILED_TEXT = follow(() => t`Could not save this point. Try again.`, (words) => { SAVE_FAILED_TEXT = words; });
export let DELETE_TITLE = follow(() => t`Delete this draft?`, (words) => { DELETE_TITLE = words; });
export let DELETE_DESCRIPTION = follow(() => t`It is removed from your Mirror.`, (words) => { DELETE_DESCRIPTION = words; });
export let NO_SPLIT_TEXT = follow(() => t`I don't see another disagreement in this message. Want one of these instead?`, (words) => { NO_SPLIT_TEXT = words; });
export let FAILED_TEXT = follow(() => t`Couldn't make a point`, (words) => { FAILED_TEXT = words; });
export let CAPPED_TEXT = follow(() => t`Out of drafts for today. Try again tomorrow.`, (words) => { CAPPED_TEXT = words; });
export let CLARIFY_FAILED_TOAST = follow(() => t`Could not start Clarify. Try again.`, (words) => { CLARIFY_FAILED_TOAST = words; });
export let LOAD_FAILED_TEXT = follow(() => t`Could not load your drafts.`, (words) => { LOAD_FAILED_TEXT = words; });
export let DELETE_FAILED_TEXT = follow(() => t`Could not delete this draft. Try again.`, (words) => { DELETE_FAILED_TEXT = words; });
export let CLARIFY_COMPOSER_HINT = follow(() => t`Tell the Mirror what to change`, (words) => { CLARIFY_COMPOSER_HINT = words; });
export let CLARIFY_WAITING_TEXT = follow(() => t`Drafting…`, (words) => { CLARIFY_WAITING_TEXT = words; });
export let TOPICS_LOADING_LABEL = follow(() => t`Loading…`, (words) => { TOPICS_LOADING_LABEL = words; });
export let TOPICS_LOAD_FAILED_TOAST = follow(() => t`Could not load the topics. Try again.`, (words) => { TOPICS_LOAD_FAILED_TOAST = words; });
export let TOPIC_STARTING_TEXT = follow(() => t`Starting…`, (words) => { TOPIC_STARTING_TEXT = words; });
/** A voice instruction with no words in it (the chat's silent voice message says the same). */
export let CLARIFY_NO_SPEECH_TOAST = follow(() => t`No speech in this recording`, (words) => { CLARIFY_NO_SPEECH_TOAST = words; });
// [FOUNDER DECISION: copy] shown when a message is refused because a draft is already being made
export let CLARIFY_BUSY_TOAST = follow(() => t`A draft is already being made. Try again when it is done.`, (words) => { CLARIFY_BUSY_TOAST = words; });
// [FOUNDER DECISION: copy] the way into a Clarify thread that has no drafts and no replies (all deleted, or the count could not be read); the product's own thread wording
export let CLARIFY_EMPTY_THREAD_LABEL = follow(() => t`Reply in thread`, (words) => { CLARIFY_EMPTY_THREAD_LABEL = words; });
// [FOUNDER DECISION: copy] Clarify on a chat row / New point (agent-proposed)
export let CLARIFY_NOTHING_YET_TOAST = follow(() => t`Nothing to clarify yet`, (words) => { CLARIFY_NOTHING_YET_TOAST = words; });
export let NEW_POINT_LABEL = follow(() => t`New point`, (words) => { NEW_POINT_LABEL = words; });
export let CLARIFY_NO_DRAFT_HINT = follow(() => t`Say what the point is about`, (words) => { CLARIFY_NO_DRAFT_HINT = words; });
export const chatScopeLine = (kind: string | null, title: string | null): string =>
  kind === 'dm' ? (title ? t`Chat with ${title}` : t`Chat`) : title ?? t`Chat`;
// P1722: approved by the founder (spec UI Contract).
export let VISIBILITY_PRIVATE_LABEL = follow(() => t`Private`, (words) => { VISIBILITY_PRIVATE_LABEL = words; });
export let VISIBILITY_PUBLIC_LABEL = follow(() => t`Public`, (words) => { VISIBILITY_PUBLIC_LABEL = words; });
/** P1632 decision 33: "Private" for a story that goes to (or sits under) a chat card. */
export let VISIBILITY_CHAT_LABEL = follow(() => CHAT_VISIBILITY.label, (words) => { VISIBILITY_CHAT_LABEL = words; });
export let PUBLIC_WARNING_TITLE = follow(() => t`Make this point public?`, (words) => { PUBLIC_WARNING_TITLE = words; });
export let PUBLIC_WARNING_CONFIRM = follow(() => t`Make public`, (words) => { PUBLIC_WARNING_CONFIRM = words; });
export let PUBLIC_WARNING_KEEP = follow(() => t`Keep private`, (words) => { PUBLIC_WARNING_KEEP = words; });
export let RECORDING_SOURCE_NAME = follow(() => t`a recording`, (words) => { RECORDING_SOURCE_NAME = words; });
export const publicWarningBody = (source: string): string =>
  t`It came from ${source}. Anyone will be able to read it and take a position, and it can't be made private again. Check it doesn't share anything said in confidence.`;
/** Where the draft's words came from, for the warning: the source chat's own title, or "a recording" (the Mirror's case). */
export const warningSourceName = (sourceKind: string | null, chatTitle: string | null): string =>
  sourceKind === 'mirror' ? RECORDING_SOURCE_NAME : chatTitle?.trim() || t`this chat`;
export let VISIBILITY_FAILED_TOAST = follow(() => t`Could not change this. Try again.`, (words) => { VISIBILITY_FAILED_TOAST = words; });
export const DRAFT_MAX = 300;
export const CLARIFY_MESSAGE_MAX = 500;
// P1722: plain-language answers to the new refusals of Publish and visibility.
export let PUBLISH_ANSWERED_TOAST = follow(() => t`Someone already answered this point, so it can no longer change.`, (words) => { PUBLISH_ANSWERED_TOAST = words; });
export let PUBLISH_VISIBILITY_CHANGED_TOAST = follow(() => t`The visibility changed. Check it and publish again.`, (words) => { PUBLISH_VISIBILITY_CHANGED_TOAST = words; });
export let PUBLISH_NEEDS_WARNING_TOAST = follow(() => t`Confirm that this point becomes public, then publish again.`, (words) => { PUBLISH_NEEDS_WARNING_TOAST = words; });
// A draft carries at most this many #tags (the server refuses more).
export const MAX_DRAFT_TAGS = 20;
export let TOO_MANY_TAGS_TEXT = follow(() => t`Up to 20 tags. Remove a few #tags and save again.`, (words) => { TOO_MANY_TAGS_TEXT = words; });
// A draft that only holds #tags has no point to save.
export let TAGS_ONLY_TEXT = follow(() => t`A point needs some words besides the #tags.`, (words) => { TAGS_ONLY_TEXT = words; });
// The words behind this draft belong to a person who has since been erased: there is nothing to retry.
export let ERASED_TEXT = follow(() => t`This draft can no longer be made: the person whose words it used was erased.`, (words) => { ERASED_TEXT = words; });
// The point's words changed after the owner saw them: Publish stopped.
export let PUBLISH_CHANGED_TOAST = follow(() => t`This point changed. Check it and publish again.`, (words) => { PUBLISH_CHANGED_TOAST = words; });
// P1733: the topic list.
/** Decision 28 (founder-approved wording): the Mirror's one question above the topics it found. */
export let TOPICS_QUESTION = follow(() => t`Which one do you mean?`, (words) => { TOPICS_QUESTION = words; });
export let SHOW_MORE_LABEL = follow(() => t`Show 5 more`, (words) => { SHOW_MORE_LABEL = words; });
export let NO_MORE_TOPICS_TEXT = follow(() => t`No more topics found.`, (words) => { NO_MORE_TOPICS_TEXT = words; });
export let TOPIC_DRAFTED_TEXT = follow(() => t`Drafted`, (words) => { TOPIC_DRAFTED_TEXT = words; });
export let TOPIC_OPEN_LABEL = follow(() => t`Open`, (words) => { TOPIC_OPEN_LABEL = words; });
export let TOPIC_REFUSED_TEXT = follow(() => t`No clear disagreement here.`, (words) => { TOPIC_REFUSED_TEXT = words; });

// P1632: the words of the approved prototype, except where a line says otherwise.
export let STORY_QUESTION = follow(() => t`How did you come to see it that way?`, (words) => { STORY_QUESTION = words; });
export let STORY_START_TEXT = follow(() => t`What happened? Tell me in your own words, or upload a file.`, (words) => { STORY_START_TEXT = words; });
// [FOUNDER DECISION: copy] the same question without the upload, for a story with a fixed doc (a file would start a thread without it)
export let DOC_STORY_START_TEXT = follow(() => t`What happened? Tell me in your own words.`, (words) => { DOC_STORY_START_TEXT = words; });
export const FOUND_BOTH = (first: 'point' | 'story'): string => (first === 'point' ? t`I found 1 point and 1 story. Let’s start with the point.` : t`I found 1 point and 1 story. Let’s start with the story.`);
export let NO_REASON_TEXT = follow(() => t`I could not find your own reason for it.`, (words) => { NO_REASON_TEXT = words; });
export let FOUND_POINT = follow(() => t`I found 1 point. ${NO_REASON_TEXT}`, (words) => { FOUND_POINT = words; });
export let FOUND_STORY = follow(() => t`I found 1 story.`, (words) => { FOUND_STORY = words; });
export let ASK_REASON = follow(() => t`Published. How did you come to see it that way? Answer in your own words and I will draft your story. Or stop here.`, (words) => { ASK_REASON = words; });
export let ASK_REASON_AGAIN = follow(() => t`How did you come to see it that way? Answer in your own words, or stop here.`, (words) => { ASK_REASON_AGAIN = words; });
/** The takeaway question; "Published." leads it only when this thread just published the story (ASK_TAKEAWAY). */
export let ASK_TAKEAWAY_ONLY = follow(() => t`I found no claim in it that someone could disagree with. What did you take from it? I will draft a point from your answer. Or stop here.`, (words) => { ASK_TAKEAWAY_ONLY = words; });
export let ASK_TAKEAWAY = follow(() => t`Published. ${ASK_TAKEAWAY_ONLY}`, (words) => { ASK_TAKEAWAY = words; });
export let ASK_AFTER_NO_TICKS = follow(() => t`Then I use none of them. How did you come to see it that way? Answer in your own words, or stop here.`, (words) => { ASK_AFTER_NO_TICKS = words; });
export let TICK_QUESTION = follow(() => t`Which of these did you say? I use only the lines you tick.`, (words) => { TICK_QUESTION = words; });
export let TICK_LEAD_FOUND = follow(() => t`I may have found a story of yours.`, (words) => { TICK_LEAD_FOUND = words; });
export let TICK_LEAD_PUBLISHED = follow(() => t`Published. I may have found your reason too.`, (words) => { TICK_LEAD_PUBLISHED = words; });
export let STORY_DRAFT_LINE = follow(() => t`Here is a draft of your story.`, (words) => { STORY_DRAFT_LINE = words; });
export let POINT_DRAFT_LINE = follow(() => t`Here is a draft of your point.`, (words) => { POINT_DRAFT_LINE = words; });
export let STORY_AFTER_POINT = follow(() => t`Published. You also gave your reason. Here is a draft of your story.`, (words) => { STORY_AFTER_POINT = words; });
export let POINT_AFTER_STORY = follow(() => t`Published. Your story supports a claim. Here is a draft of that point.`, (words) => { POINT_AFTER_STORY = words; });
export const REMOVED_OFFER = (half: 'point' | 'story'): string => (half === 'point' ? t`Removed. I also found 1 point. Here is a draft, on its own.` : t`Removed. I also found 1 story. Here is a draft, on its own.`);
export let ALL_PUBLISHED = follow(() => t`Published. That is everything I found.`, (words) => { ALL_PUBLISHED = words; });
/** P1857 round 7, D98: in a call, after a publish, the filled button beside "Another point". */
export let OPEN_MEETING_CHAT = follow(() => t`Open meeting chat`, (words) => { OPEN_MEETING_CHAT = words; });
export let NONE_OF_THESE_LABEL = follow(() => t`None of these`, (words) => { NONE_OF_THESE_LABEL = words; });
export let DRAFT_MY_STORY_LABEL = follow(() => t`Draft my story`, (words) => { DRAFT_MY_STORY_LABEL = words; });
export let WRITE_MYSELF_LABEL = follow(() => t`Write it myself`, (words) => { WRITE_MYSELF_LABEL = words; });
export let ANSWER_HINT = follow(() => t`Your own words`, (words) => { ANSWER_HINT = words; });
export let STORY_WARNING_TITLE = follow(() => t`Publish this story for everyone?`, (words) => { STORY_WARNING_TITLE = words; });
export let STORY_WARNING_BODY = follow(() => t`Anyone can read it.`, (words) => { STORY_WARNING_BODY = words; });
export let GO_BACK_LABEL = follow(() => t`Go back`, (words) => { GO_BACK_LABEL = words; });
export let FILE_EXPIRED_TEXT = follow(() => t`File expired`, (words) => { FILE_EXPIRED_TEXT = words; });
// [FOUNDER DECISION: copy] no words were given for these
export let TWO_LABELS_TEXT = follow(() => t`You ticked lines of two different speakers.`, (words) => { TWO_LABELS_TEXT = words; });
export let PARTNER_GONE_TEXT = follow(() => t`What this was linked to is gone.`, (words) => { PARTNER_GONE_TEXT = words; });
/** Publish to chat refused `card_gone`: the card left the chat, the story stays on its point and publishes private. [FOUNDER DECISION: wording, to confirm] */
export let CARD_GONE_TEXT = follow(() => t`The chat card is gone, so this story will be private.`, (words) => { CARD_GONE_TEXT = words; });
export let STORY_DELETED_TEXT = follow(() => t`This story was deleted.`, (words) => { STORY_DELETED_TEXT = words; });
export let EXISTING_STORY_TEXT = follow(() => t`You already have a story on this point.`, (words) => { EXISTING_STORY_TEXT = words; });
export const FILE_CUT_TEXT = (kept: number, total: number | null): string => {
  const read = kept.toLocaleString(uiLocale());
  if (!total) return t`Read the first ${read} characters.`;
  const all = total.toLocaleString(uiLocale());
  return t`Read the first ${read} of ${all} characters.`;
};
// [FOUNDER DECISION: copy] the shipped point sentences with "story" in place of "point"
export let STORY_FAILED_TEXT = follow(() => t`Couldn't make a story`, (words) => { STORY_FAILED_TEXT = words; });
export let EMPTY_STORY_TEXT = follow(() => t`A story needs some words.`, (words) => { EMPTY_STORY_TEXT = words; });
export let STORY_TAGS_ONLY_TEXT = follow(() => t`A story needs some words besides the #tags.`, (words) => { STORY_TAGS_ONLY_TEXT = words; });
export let STORY_SAVE_FAILED_TEXT = follow(() => t`Could not save this story. Try again.`, (words) => { STORY_SAVE_FAILED_TEXT = words; });
export let STORY_CHANGED_TOAST = follow(() => t`This story changed. Check it and publish again.`, (words) => { STORY_CHANGED_TOAST = words; });
export const STORY_TEXT_MAX = 10000;
export const tooLongToast = (max: number): string => {
  const limit = max.toLocaleString(uiLocale());
  return t`Keep it under ${limit} characters.`;
};
