/**
 * @file topics-mock-data.ts
 * @description P1733 step 0 mockups: example topics and the preset states each mockup frame starts in. Invented example content
 * (a two-founder bookkeeping startup), no real people or chats.
 */
import type { MockDraft, MockTopic, PickOutcome, TopicAnchor, TopicSim } from './topics-types';
import { partialRecordingText, partialTextText } from './topics-copy';

const topic = (id: string, label: string, anchor: TopicAnchor, statement: string, outcome: PickOutcome = 'drafted'): MockTopic => ({
  id, label, anchor, statement, outcome, status: 'idle',
});
const min = (minute: number): TopicAnchor => ({ kind: 'minute', minute });
const quote = (text: string): TopicAnchor => ({ kind: 'quote', text });

/** A 70-minute recording; the read window kept the last ~40 minutes. The first draft is about the newest disagreement. */
const REC_CURRENT = topic('rec-0', 'Charge cafes from the first month', min(63), 'Cafe owners will pay for monthly books from the first month, without a free trial.');
const REC_FIRST: MockTopic[] = [
  topic('rec-1', 'Hire a bookkeeper now or after ten clients', min(34), 'We should hire a bookkeeper before we reach ten clients.'),
  topic('rec-2', 'Who owns the customer calls', min(41), 'One founder should own every customer call, not both of us.', 'refused'),
  topic('rec-3', 'Price per cafe or per location', min(48), 'A cafe with three locations should pay three times, not once.'),
  topic('rec-4', 'Launch in Tallinn before Riga', min(55), 'We should launch in Tallinn and wait six months before Riga.', 'failed'),
];
const REC_MORE: MockTopic[] = [
  topic('rec-5', 'Whether the free trial needs a card', min(31), 'A free trial that asks for a card first will lose half the sign-ups.'),
  topic('rec-6', 'How often owners get a report', min(38), 'Owners want one report a month, not a weekly one.'),
  topic('rec-7', 'An app or plain email', min(45), 'Cafe owners will read an email but never open an app.', 'capped'),
  topic('rec-8', 'Who decides on discounts', min(52), 'Only one founder should be allowed to give a discount.'),
  // near the proposed 80-character label cap, so the layouts are judged on a long label too
  topic('rec-9', 'When to stop doing the books by hand and pay for software that does it for us', min(59), 'We should automate the books before the twentieth client, not after.'),
];

/** One long pasted message in a group chat: one row, several topics, each anchored by a verbatim quote. */
const TEXT_CURRENT = topic('txt-0', 'Keep the free plan forever', quote('the free plan stays forever'), 'A free plan that never ends will bring more paying cafes than a trial.');
const TEXT_FIRST: MockTopic[] = [
  topic('txt-1', 'Move support to one shared inbox', quote('one inbox for every question'), 'One shared support inbox will answer owners faster than personal email.'),
  topic('txt-2', 'Raise the price in January', quote('raise it in January'), 'Raising the price in January will lose fewer cafes than raising it in summer.'),
  topic('txt-3', 'Stop the weekly newsletter', quote('nobody opens the newsletter'), 'Ending the weekly newsletter will not change how many owners renew.'),
];

/** What each "Show 5 more" press returns, in order. An empty batch ends the list. */
export const MORE_BATCHES: Record<'recording' | 'text', MockTopic[][]> = {
  recording: [REC_MORE, []],
  text: [[]],
};
/** Presses per topic set (spec proposal: 3, so at most 20 topics). */
export const MORE_CAP = 3;

const firstDraft = (t: MockTopic): MockDraft => ({ id: `draft-${t.id}`, statement: t.statement, topicId: t.id });
const fresh = (list: MockTopic[]): MockTopic[] => list.map((t) => ({ ...t }));

function base(scope: 'recording' | 'text'): TopicSim {
  const current = scope === 'recording' ? REC_CURRENT : TEXT_CURRENT;
  return {
    scope, loading: false, firstRefused: false, current: { ...current, status: 'drafted' },
    topics: fresh(scope === 'recording' ? REC_FIRST : TEXT_FIRST), drafts: [firstDraft(current)],
    open: false, more: 'idle', morePresses: 0, partial: scope === 'recording' ? partialRecordingText(40) : null, freshIds: [],
  };
}

const withStatus = (s: TopicSim, id: string, status: MockTopic['status']): TopicSim => ({ ...s, topics: s.topics.map((t) => (t.id === id ? { ...t, status } : t)) });

export interface Preset { id: string; title: string; note: string; build: () => TopicSim }

/** Every state the spec asks the mockups to show (Solution step 0 and UX Notes), in reading order. */
export const PRESETS: Preset[] = [
  { id: 'loading', title: 'Working', note: 'The press is running: the existing Clarify working state, unchanged.', build: () => ({ ...base('recording'), loading: true, drafts: [], current: null }) },
  { id: 'fresh', title: 'Fresh draft', note: 'The best point is drafted; 4 other topics are one tap away.', build: () => base('recording') },
  { id: 'open', title: 'List open', note: 'Label and minute anchor per row. The read window dropped older lines, so the list says so.', build: () => ({ ...base('recording'), open: true }) },
  { id: 'drafting', title: 'Drafting a topic', note: 'A picked row shows the working state; the rest of the list stays usable. This frame holds that row on it; pick a row in any other state to see one finish.', build: () => withStatus({ ...base('recording'), open: true }, 'rec-1', 'drafting') },
  {
    id: 'drafted', title: 'Topic already drafted', note: 'The picked topic now has its own card at the end of the thread; its row says so and opens it. Delete that card and the row returns to plain.',
    build: () => {
      const s = withStatus({ ...base('recording'), open: true }, 'rec-3', 'drafted');
      const t = s.topics.find((x) => x.id === 'rec-3');
      return t ? { ...s, drafts: [...s.drafts, firstDraft(t)] } : s;
    },
  },
  { id: 'refused', title: 'Topic refused', note: 'The model found no point to draft for this topic. The rest of the list stays usable.', build: () => withStatus({ ...base('recording'), open: true }, 'rec-2', 'refused') },
  {
    id: 'row-errors', title: 'Capped and failed rows', note: 'A 429 shows the existing capped copy (no retry); a failure shows the existing Try again.',
    build: () => withStatus(withStatus({ ...base('recording'), open: true }, 'rec-3', 'capped'), 'rec-4', 'failed'),
  },
  {
    id: 'more', title: 'After "Show 5 more"', note: 'Five new topics join the list. The new ones are marked so the owner sees what changed.',
    build: () => ({ ...base('recording'), open: true, topics: [...fresh(REC_FIRST), ...fresh(REC_MORE)], morePresses: 1, freshIds: REC_MORE.map((t) => t.id) }),
  },
  {
    id: 'no-more', title: 'No more topics', note: 'The last "Show 5 more" found nothing new: the line says so and the control is gone.',
    build: () => ({ ...base('recording'), open: true, topics: [...fresh(REC_FIRST), ...fresh(REC_MORE)], morePresses: 2, more: 'none' }),
  },
  { id: 'single', title: 'Only one topic', note: 'A short message yields one topic: no list control at all.', build: () => ({ ...base('text'), topics: [], partial: null, more: 'none' }) },
  {
    id: 'first-refused', title: 'First draft refused, topics found', note: 'No point for the best topic, but two or more topics came back: the refusal shows with the list open.',
    build: () => ({ ...base('recording'), firstRefused: true, current: null, drafts: [], open: true }),
  },
  { id: 'text', title: 'Long pasted text', note: 'One long message in a group chat: one row, several topics, each anchored by a verbatim quote. The input trim dropped older lines, so the list says so.', build: () => ({ ...base('text'), open: true, partial: partialTextText(60) }) },
];

export const presetById = (id: string): Preset => PRESETS.find((p) => p.id === id) ?? (PRESETS[1] as Preset);
