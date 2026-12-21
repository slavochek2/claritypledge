/**
 * @file clarify-story-types.ts
 * @description P1632: what a Clarify draft carries for stories. Every field is absent on an old answer, which is a plain point draft.
 */
export interface ClarifyLine { id: string; text: string }
/** The other half the server just offered. A run starts only when `state` is 'queued'. */
export interface ClarifyOffer { kind: string; draftId: string; state: string }
export interface ClarifySource { id: string; kind: string; name: string | null; cut: boolean; charsKept: number | null; charsTotal: number | null }
export type ClarifyStartKind = 'story' | 'for_point' | 'for_story' | 'for_doc';
/** What the thread was started for (a point, a story or a doc), as the server holds it. `existingStoryId`: the owner's own story on that point now. */
export interface ClarifyThreadStart { kind?: ClarifyStartKind; pointId: string | null; storyId: string | null; docId: string | null; existingStoryId?: string | null }
export type ClarifyThreadMode = 'point' | 'story' | 'ask_reason' | 'ask_takeaway' | 'ticks' | 'story_new' | 'story_first' | 'point_new' | 'existing_story';

/** P1632 decision 34: how a draft relates to a press that found several points (the owner chooses first). */
export interface ClarifyChoiceFields {
  /** P1632 decision 34: a press draft that waits, out of sight, for the owner to choose among its points. Absent is false. */
  pressHidden?: boolean;
  /** P1632 d34 r2: the owner picked this press draft from several; it shows now, and the opening line does not count points */
  pressChosen?: boolean;
  /** P1632 d34 r3: drafted from a tapped topic (clarify_drafts.topic_pick) */
  topicPick?: boolean;
}

/** A card a publish posted in a chat, and the thread it went into (null: the chat itself). P1857 round 7, D98: the thread is read with it. */
export interface ChatCard { conversationId: string; messageId: string; threadRootId?: string | null }

export interface ClarifyStoryFields {
  kind?: 'point' | 'story';
  storyText?: string | null;
  storyTags?: string[];
  /** The owner's typed answer this draft was made from. */
  replyText?: string | null;
  linkPointId?: string | null;
  linkStoryId?: string | null;
  docId?: string | null;
  publishedStoryId?: string | null;
  storyPublished?: boolean;
  /** P1857 round 7, D98: the published story's own live cards in chats, posted by its publish (none: no card, or it was deleted). */
  storyCards?: ChatCard[];
  partnerGone?: boolean;
  /** Decision 31: the thread was started from a chat point card, so Publish puts the story under that card in the chat. */
  toChat?: boolean;
  visibilityLocked?: boolean;
  storyPlan?: 'none' | 'ready' | 'tick' | 'ask';
  offerState?: string | null;
  offerKind?: string | null;
  /** State 'ticks': the lines to choose from. */
  tickLines?: ClarifyLine[];
  tickedLineIds?: string[];
  twoLabels?: boolean;
  source?: ClarifySource | null;
  /** Decision 26: 'guess' for a row that makes guesses instead of asking. */
  runKind?: 'guess' | null;
  /** State 'guesses': up to 3 possible answers the owner can tap. */
  guesses?: string[];
  /** The number of the guess this draft was made from, or null. */
  guessPicked?: number | null;
  /** A guess run's own progress: 'queued' (nothing has started it yet) or 'running'; null once it ended. The row's state stays the question's ('ask'). */
  guessState?: 'queued' | 'running' | null;
  /** Where the guess run was made: 'A' to 'E' (fix15 contract). B and C are a thread's own opening question. */
  guessPlace?: string | null;
  /** A guess run the daily limit or a failure stopped: shown as its question, with "Write it myself". */
  guessStopped?: boolean;
}
