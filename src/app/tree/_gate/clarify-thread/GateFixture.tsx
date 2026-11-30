/**
 * P955 gate fixture (P1631): the Clarify thread's drafts in each state the server can put them in. PERMANENT RENDER SUBSTRATE, never pruned.
 * Obviously fake data only. Renders the real ClarifyDraftsView (no network).
 * ?phase=loading | thinking | draft | draft-cited | refused | failed | capped | load-failed | two-drafts | refined
 *   | topics | topics-long | topics-drafted | topics-partial | topics-working | topics-no-more | topics-capped | topics-cap-reached | topics-rows
 *   | topics-refused-press | topics-refused-pick | topics-loading | topics-starting
 * The topics-* phases are a finished press whose "Another point" opens the topic list; the list starts closed, tap Another point to open it.
 * topics-refused-press is the exception: a refused press with 2+ topics shows its list open, with no toggle.
 * topics-refused-pick is that refused press after a pick: a later draft is queued, so the list stays open with no toggle.
 */
import { useSearchParams } from 'react-router-dom';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';
import { ClarifyDraftsView } from '@/app/pages/chat/ClarifyDrafts';
import type { ClarifyTopicsControl } from '@/app/pages/chat/use-clarify-topics';

const POINT = { id: 'point-id-1234', statement: 'Example bet: owners of two cafes will pay for monthly books (fake data).', ownerPosition: null };
const base = (id: string, over: Partial<ClarifyDraft>): ClarifyDraft => ({ id, state: 'done', point: null, suggestions: [], errorCode: null, cited: [], createdAt: '2026-01-01T00:00:00Z', refineTargetId: null, sourceKind: 'dm', published: [], ...over });
const DONE = base('draft-id-1', { point: POINT });
const CITED = base('draft-id-2', { point: POINT, cited: [{ id: 'row-id-1', text: 'Example line one (fake data).', at: null }, { id: 'row-id-2', text: 'Example line two (fake data).', at: null }] });

const noop = () => undefined;

// P1733: topic sets (obviously fake). The press draft is DONE ('draft-id-1'); a topic's draftId must differ from it to count as "other".
const topic = (n: number, over: Partial<ClarifyTopic> = {}): ClarifyTopic => ({ id: `topic-id-${n}`, label: `Example topic ${n}: budget timing (fake data)`, quote: null, anchorMinute: null, run: 0, draftId: null, draftState: null, ...over });
const topicSet = (over: Partial<ClarifyTopicSet> = {}): ClarifyTopicSet => ({
  id: 'set-id-1', pressDraftId: 'draft-id-1', scope: 'chat', createdAt: '2026-01-01T00:00:00Z', partialMinutes: null, partialMessages: null, moreRuns: 0, moreState: 'idle',
  topics: [topic(1), topic(2), topic(3)], ...over,
});
const control = (set: ClarifyTopicSet | null, over: Partial<ClarifyTopicsControl> = {}): ClarifyTopicsControl => ({
  set, loaded: true, readState: 'ready', readNow: () => true, pending: null, pick: noop, retry: noop, showMore: noop, more: 'idle', moreResult: null, ...over,
});
const LONG_LABEL = `${'Example long topic label (fake data) '.concat('word '.repeat(20)).slice(0, 79)}.`; // exactly 80 characters
const LONG_QUOTE = `Example quote (fake data) ${'lorem ipsum '.repeat(30)}`.slice(0, 299).concat('.'); // 300 characters

const PHASES: Record<string, { drafts: ClarifyDraft[]; loaded?: boolean; failed?: boolean; topics?: ClarifyTopicsControl }> = {
  loading: { drafts: [], loaded: false },
  thinking: { drafts: [base('draft-id-3', { state: 'running' })] },
  draft: { drafts: [DONE] },
  'draft-cited': { drafts: [CITED] },
  refused: { drafts: [base('draft-id-4', { state: 'refused', suggestions: ['Example suggestion one', 'Example suggestion two', 'Example suggestion three'] })] },
  failed: { drafts: [base('draft-id-5', { state: 'failed', errorCode: 'bad_output' })] },
  capped: { drafts: [base('draft-id-6', { state: 'capped', errorCode: 'cap' })] },
  'load-failed': { drafts: [], failed: true },
  'two-drafts': { drafts: [DONE, base('draft-id-7', { point: { ...POINT, id: 'point-id-5678' } })] },
  // a refine: the second card replaced the first, which stays as an earlier version
  refined: { drafts: [DONE, base('draft-id-8', { point: { ...POINT, id: 'point-id-9012' }, refineTargetId: 'draft-id-1' })] },
  // P1733 topic list: "Another point" under the press opens the list
  topics: { drafts: [DONE], topics: control(topicSet()) },
  'topics-long': {
    drafts: [DONE],
    topics: control(topicSet({
      topics: [
        topic(1, { label: LONG_LABEL, quote: LONG_QUOTE }), topic(2, { label: LONG_LABEL }), topic(3, { quote: LONG_QUOTE }),
        topic(4), topic(5), topic(6),
      ],
    })),
  },
  'topics-drafted': {
    // draft-id-9 is mounted as a done card, so the drafted row's Open has a card to scroll to
    drafts: [DONE, base('draft-id-9', { point: { ...POINT, id: 'point-id-3456' } })],
    topics: control(topicSet({
      topics: [topic(1, { draftId: 'draft-id-9', draftState: 'done' }), topic(2, { draftId: 'draft-id-10', draftState: 'refused' }), topic(3)],
    })),
  },
  'topics-partial': {
    drafts: [DONE],
    topics: control(topicSet({ scope: 'recording', partialMinutes: 45, topics: [topic(1, { anchorMinute: 12 }), topic(2, { anchorMinute: 31 }), topic(3, { anchorMinute: 44 })] })),
  },
  // the topic read has not answered: tapping Another point shows "Loading…"
  'topics-loading': { drafts: [DONE], topics: control(null, { loaded: false, readState: 'loading' }) },
  // a tapped row says it is starting (the list starts closed; tap Another point to open it)
  'topics-starting': { drafts: [DONE], topics: control(topicSet(), { pending: { topicId: 'topic-id-1' } }) },
  'topics-working': { drafts: [DONE], topics: control(topicSet(), { more: 'loading' }) },
  'topics-no-more': { drafts: [DONE], topics: control(topicSet({ moreState: 'exhausted' })) },
  'topics-capped': { drafts: [DONE], topics: control(topicSet(), { moreResult: 'capped' }) },
  'topics-cap-reached': { drafts: [DONE], topics: control(topicSet({ moreRuns: 3 })) },
  // the in-flight and failed row states: drafting (queued, running), capped, failed (with its Retry); drafted and refused rows are in topics-drafted
  'topics-rows': {
    drafts: [DONE],
    topics: control(topicSet({
      topics: [
        topic(1, { draftId: 'draft-id-11', draftState: 'queued' }), topic(2, { draftId: 'draft-id-12', draftState: 'running' }),
        topic(3, { draftId: 'draft-id-13', draftState: 'capped' }), topic(4, { draftId: 'draft-id-14', draftState: 'failed' }), topic(5),
      ],
    })),
  },
  // the press itself was refused and found at least 2 topics: the list shows open under the refusal, with no toggle
  'topics-refused-press': {
    drafts: [base('draft-id-1', { state: 'refused', suggestions: ['Example suggestion one', 'Example suggestion two', 'Example suggestion three'] })],
    topics: control(topicSet()),
  },
  // the refused press's pick is drafting (a later draft is queued): the list stays open, so the picked row's state is visible
  'topics-refused-pick': {
    drafts: [
      base('draft-id-1', { state: 'refused', suggestions: ['Example suggestion one', 'Example suggestion two', 'Example suggestion three'] }),
      base('draft-id-15', { state: 'queued', createdAt: '2026-01-01T01:00:00Z' }),
    ],
    topics: control(topicSet({ topics: [topic(1), topic(2, { draftId: 'draft-id-15', draftState: 'queued' }), topic(3)] })),
  },
};

const ACTIONS = { onPick: noop, onRetry: noop, onAnother: noop, onChanged: noop };

export function GateFixture() {
  const [params] = useSearchParams();
  const requested = params.get('phase') ?? 'draft';
  const phase = requested in PHASES ? requested : 'draft';
  const { drafts, loaded = true, failed = false, topics } = PHASES[phase] ?? { drafts: [] };
  return (
    <div className="flex flex-col px-4 pb-24 pt-3">
      <nav style={{ display: 'flex', gap: '0.5rem', padding: '0.5rem', flexWrap: 'wrap' }}>
        {Object.keys(PHASES).map((p) => (
          <a key={p} href={`/tree/_gate/clarify-thread?phase=${p}`}>{p}</a>
        ))}
      </nav>
      <ClarifyDraftsView
        drafts={drafts} all={drafts} loaded={loaded} failed={failed} name="Test Owner" userId="user-id-1234"
        mentionedId={null} onMention={noop} actions={ACTIONS} onReload={noop} first last topics={topics}
      />
    </div>
  );
}

export default GateFixture;
