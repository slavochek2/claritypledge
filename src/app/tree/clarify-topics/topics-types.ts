/**
 * @file topics-types.ts
 * @description P1733 step 0 mockups: the shapes one mock Clarify press carries. Mock-only: nothing here is the real
 * Clarify data model, which /dev designs after the founder picks a layout.
 */

/** Where a topic rests: minutes into a recording, or a short verbatim quote from a text. */
export type TopicAnchor = { kind: 'minute'; minute: number } | { kind: 'quote'; text: string };

/** What a topic row is doing. `idle` is also what an erased draft returns a row to. */
export type TopicStatus = 'idle' | 'drafting' | 'drafted' | 'refused' | 'capped' | 'failed';

/** What picking this topic will do in the mock, so every row state can be reached by tapping. */
export type PickOutcome = 'drafted' | 'refused' | 'capped' | 'failed';

export interface MockTopic {
  id: string;
  label: string;
  anchor: TopicAnchor;
  status: TopicStatus;
  /** The point a pick drafts, when it drafts one. */
  statement: string;
  outcome: PickOutcome;
}

/** One draft card in the mock thread. */
export interface MockDraft {
  id: string;
  statement: string;
  /** The topic it was drafted from. */
  topicId: string;
}

/** The "Show 5 more" control: available, waiting for its call, or gone because nothing new was found or the cap was hit. */
export type MoreState = 'idle' | 'loading' | 'none';

export type MockScope = 'recording' | 'text';

export interface TopicSim {
  scope: MockScope;
  /** The press itself is still running (the existing Clarify working state). */
  loading: boolean;
  /** The first call refused to draft; the refusal shows with the list open when two or more topics came back. */
  firstRefused: boolean;
  /** The topic the first draft is about (not counted in N). Null when the first call refused. */
  current: MockTopic | null;
  /** The other topics, in the order they are listed. N = topics.length. */
  topics: MockTopic[];
  /** Cards in the thread, oldest first. The last one carries Publish. */
  drafts: MockDraft[];
  open: boolean;
  more: MoreState;
  /** "Show 5 more" presses used so far (capped). */
  morePresses: number;
  /** The partial-read line, or null when the whole scope was read. */
  partial: string | null;
  /** Ids of the topics the last "Show 5 more" added, so a layout can mark them as new. */
  freshIds: string[];
}

export interface TopicSimActions {
  toggleOpen: () => void;
  /** Tapping a row: drafts it, retries a failed one, or (drafted) opens its card. */
  pick: (topicId: string) => void;
  showMore: () => void;
  reset: () => void;
  /** Delete on a picked topic's draft card: the card goes and its row returns to plain. The first draft has no row, so it stays. */
  erase: (draftId: string) => void;
  /** The draft card a drafted topic opens; layouts scroll it into view. */
  draftFor: (topicId: string) => MockDraft | null;
}

/** What every layout component receives: one frame's simulation. */
export interface LayoutProps {
  sim: TopicSim;
  actions: TopicSimActions;
  /** A short, unique prefix for data-testids and element ids inside this frame. */
  frameId: string;
}
