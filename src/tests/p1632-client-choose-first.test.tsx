/**
 * P1632 decision 34 (founder, 2026-12-07): a press that finds several points asks "Which one do you mean?" first and drafts only the one tapped.
 * The press's own draft is kept, hidden until its topic is tapped (no model call); one point found is drafted at once as before.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, fireEvent } from '@testing-library/react';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { mapTopicSet } from '@/app/data/clarify-topics-service';
import { chooseState, otherTopics } from '@/app/pages/chat/clarify-topics-model';
import { storyThreadView } from '@/app/pages/chat/clarify-thread-view';
import type { ChatMessage } from '@/app/data/chat-service';
import { ClarifyDraftsView } from '@/app/pages/chat/ClarifyDrafts';
import type { ClarifyTopicsControl } from '@/app/pages/chat/use-clarify-topics';
import { InlineVisibilityIcon } from '@/app/components/shared/visibility-badge';
import { ClarifyButton } from '@/app/pages/chat/MessageParts';
import { CHAT_VISIBILITY } from '@/app/data/story-visibility-options';

const raw = (pressHidden: boolean) => ({
  id: 'set1', press_draft_id: 'press', scope: 'message', created_at: '2026-12-07T10:00:00Z', more_runs: 0, more_state: 'idle', press_hidden: pressHidden,
  topics: [{ id: 't1', label: 'Pickup on Fridays', draft_id: 'press', draft_state: 'done', run: 0 }, { id: 't2', label: 'Who lives closer', draft_id: null, draft_state: null, run: 0 }],
});
const topic = (id: string, over: Partial<ClarifyTopic> = {}): ClarifyTopic => ({ id, label: `Label ${id}`, quote: null, anchorMinute: null, run: 0, draftId: null, draftState: null, ...over });
const draft = (id: string, over: Partial<ClarifyDraft> = {}): ClarifyDraft => ({
  id, state: 'done', point: { title: `Point ${id}`, body: null, tags: [] } as unknown as ClarifyDraft['point'], suggestions: [], errorCode: null, cited: [],
  createdAt: '2026-12-07T10:00:00Z', refineTargetId: null, sourceKind: 'dm', published: [], ...over,
});
const control = (s: ClarifyTopicSet | null): ClarifyTopicsControl => ({
  set: s, loaded: true, readState: 'ready', readNow: vi.fn(() => true), pending: null, pick: vi.fn(), retry: vi.fn(), showMore: vi.fn(), more: 'idle', moreResult: null,
});
const actions = { onPick: vi.fn(), onRetry: vi.fn(), onAnother: vi.fn(), onChanged: vi.fn() };

afterEach(cleanup);

describe('reading a set: the hidden press draft is one of the choices', () => {
  it('press_hidden: the press topic reads as not drafted, so it is a choice', () => {
    const s = mapTopicSet(raw(true));
    expect(s?.pressHidden).toBe(true);
    expect(s?.topics[0]).toMatchObject({ id: 't1', draftId: null, draftState: null });
    expect(s && otherTopics(s).map((t) => t.id)).toEqual(['t1', 't2']);
  });
  it('CONTROL: not hidden, the press topic keeps its draft and is left out of the choices as before', () => {
    const s = mapTopicSet(raw(false));
    expect(s?.pressHidden).toBe(false);
    expect(s?.topics[0]).toMatchObject({ draftId: 'press', draftState: 'done' });
    expect(s && otherTopics(s).map((t) => t.id)).toEqual(['t2']);
  });
});

describe('chooseState', () => {
  const set = (pressHidden: boolean): ClarifyTopicSet => ({ id: 'set1', pressDraftId: 'press', scope: 'message', createdAt: '', partialMinutes: null, partialMessages: null, moreRuns: 0, moreState: 'idle', topics: [], pressHidden });
  it('hidden and nothing done after it: the press draft is hidden and the choices are open', () => {
    expect(chooseState(set(true), [draft('old'), draft('press')])).toEqual({ hiddenIds: ['press'], hiddenId: 'press', nextId: null, active: true, ready: true });
  });
  it('a draft after it is done (another topic was tapped): still hidden, the choices close', () => {
    expect(chooseState(set(true), [draft('press'), draft('pick')])).toMatchObject({ hiddenIds: ['press'], hiddenId: 'press', active: false });
  });
  it('a draft after it still thinking keeps the choices open, drawn just before that draft', () => {
    expect(chooseState(set(true), [draft('press'), draft('pick', { state: 'running' })])).toEqual({ hiddenIds: ['press'], hiddenId: 'press', nextId: 'pick', active: true, ready: true });
  });
  it('CONTROL: not hidden (one point found) shows the draft at once', () => {
    expect(chooseState(set(false), [draft('press')])).toEqual({ hiddenIds: [], hiddenId: null, nextId: null, active: false, ready: false });
  });
  it('r1 Opus #2: the drafts read says it waits while the topic read has not landed (no set yet): hidden, with no flash', () => {
    expect(chooseState(null, [draft('press', { pressHidden: true })], 'loading')).toMatchObject({ hiddenIds: ['press'], hiddenId: 'press', active: true, ready: false });
  });
  it('r2 Gemini #4: the topic read failed: the waiting draft shows, as before decision 34, rather than leaving nothing', () => {
    expect(chooseState(null, [draft('press', { pressHidden: true })], 'failed')).toMatchObject({ hiddenIds: [], active: false });
  });
  it('r3 Gemini #1 + r4 Gemini #1: the topic read has answered with no set for it (a newer press replaced its set): no endless loading line, and it stays hidden', () => {
    expect(chooseState(null, [draft('press', { pressHidden: true }), draft('newer', { state: 'failed' })], 'ready')).toMatchObject({ hiddenIds: ['press'], active: false });
  });
  it('r4 Gemini #2: a topic read still showing as ready from before the press does not flash the waiting draft', () => {
    const old = { ...set(false), pressDraftId: 'older' };
    expect(chooseState(old, [draft('older'), draft('press', { pressHidden: true })], 'ready').hiddenIds).toEqual(['press']);
  });
  it('r1 Opus #2: a stale topic set of an older press does not show a waiting draft of a newer one', () => {
    const old = { ...set(false), pressDraftId: 'older' };
    expect(chooseState(old, [draft('older'), draft('press', { pressHidden: true })], 'loading').hiddenIds).toEqual(['press']);
  });
  it('CONTROL: once its topic is tapped, the topic read shows it even while the drafts read still says it waits', () => {
    expect(chooseState(set(false), [draft('press', { pressHidden: true })]).hiddenIds).toEqual([]);
  });
});

describe('the thread while choosing', () => {
  const s: ClarifyTopicSet = { id: 'set1', pressDraftId: 'press', scope: 'message', createdAt: '', partialMinutes: null, partialMessages: null, moreRuns: 0, moreState: 'idle', pressHidden: true, topics: [topic('t1'), topic('t2')] };
  it('draws "Which one do you mean?" with every point as a choice, and no draft card or Publish', () => {
    render(<ClarifyDraftsView drafts={[]} all={[]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined} actions={actions} onReload={() => undefined} first last topics={control(s)} chooseActive choosing />);
    expect(screen.getByText('Which one do you mean?')).toBeInTheDocument();
    expect(screen.getByTestId('clarify-topic-t1')).toBeInTheDocument();
    expect(screen.getByTestId('clarify-topic-t2')).toBeInTheDocument();
    expect(screen.queryByTestId('clarify-draft-press')).toBeNull();
    expect(screen.queryByTestId('clarify-another')).toBeNull();
  });
  it('CONTROL: without choosing, the choices are not drawn and Another point is', () => {
    render(<ClarifyDraftsView drafts={[]} all={[]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined} actions={actions} onReload={() => undefined} first last topics={control(s)} />);
    expect(screen.queryByText('Which one do you mean?')).toBeNull();
    expect(screen.getByTestId('clarify-another')).toBeInTheDocument();
  });
  it('r1 Opus #3: the choices are drawn after older drafts at the same place and before the first draft after the waiting one', () => {
    const older = draft('older', { point: { id: 'p-older', statement: 'An older point', tags: [] } as unknown as ClarifyDraft['point'] });
    const next = draft('next', { createdAt: '2026-12-07T10:05:00Z', point: { id: 'p-next', statement: 'A later point', tags: [] } as unknown as ClarifyDraft['point'] }); // a running one draws a thinking line with no card id
    render(<ClarifyDraftsView drafts={[older, next]} all={[older, next]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined} actions={actions} onReload={() => undefined} first last topics={control(s)} chooseActive choosing chooseBefore="next" />);
    const list = screen.getByText('Which one do you mean?');
    expect(screen.getByTestId('clarify-draft-older').compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(list.compareDocumentPosition(screen.getByTestId('clarify-draft-next')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('CONTROL: with no later draft at this place, the choices come after its drafts', () => {
    const older = draft('older', { point: { id: 'p-older', statement: 'An older point', tags: [] } as unknown as ClarifyDraft['point'] });
    render(<ClarifyDraftsView drafts={[older]} all={[older]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined} actions={actions} onReload={() => undefined} first last topics={control(s)} chooseActive choosing chooseBefore={null} />);
    expect(screen.getByTestId('clarify-draft-older').compareDocumentPosition(screen.getByText('Which one do you mean?')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('r1 Opus #7: a private story drawn in a chat reads "This chat"', () => {
  it('in a chat, the lock says who can read it there', () => {
    render(<InlineVisibilityIcon visibility="private" chat />);
    expect(screen.getByRole('img', { name: CHAT_VISIBILITY.description })).toBeInTheDocument();
  });
  it('CONTROL: elsewhere it stays Private', () => {
    render(<InlineVisibilityIcon visibility="private" />);
    expect(screen.queryByRole('img', { name: CHAT_VISIBILITY.description })).toBeNull();
  });
});

describe('r2 Gemini #3: before the choices\' read lands', () => {
  it('a loading line holds their place and Another point is not offered', () => {
    render(<ClarifyDraftsView drafts={[]} all={[]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined} actions={actions} onReload={() => undefined} first last topics={control(null)} chooseActive choosing chooseReady={false} />);
    expect(screen.getByTestId('clarify-drafts-loading')).toBeInTheDocument();
    expect(screen.queryByText('Which one do you mean?')).toBeNull();
    expect(screen.queryByTestId('clarify-another')).toBeNull();
  });
  it('CONTROL: not choosing, an empty thread offers Another point and no loading line', () => {
    render(<ClarifyDraftsView drafts={[]} all={[]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined} actions={actions} onReload={() => undefined} first last topics={control(null)} />);
    expect(screen.queryByTestId('clarify-drafts-loading')).toBeNull();
    expect(screen.getByTestId('clarify-another')).toBeInTheDocument();
  });
});

describe('decision 36: the hover Clarify button is the blue-bordered secondary pill (founder picked prototype 1)', () => {
  it('draws Clarify as the outline (blue-bordered) button: 40 px, 36 px from lg like the "..." beside it, and a click reaches the handler', () => {
    const onClick = vi.fn();
    render(<ClarifyButton mirror="Mirror" onClick={onClick} />);
    const b = screen.getByTestId('clarify-button');
    const cls = b.className.split(/\s+/);
    expect(cls).toEqual(expect.arrayContaining(['border-blue-600', 'h-10', 'lg:h-9']));
    expect(cls).not.toContain('h-9'); // the Button default size is replaced, not stacked
    expect(cls).not.toContain('py-2');
    expect(b).toHaveAccessibleName('Clarify with Mirror');
    fireEvent.click(b);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('keeps the mirror glyph at its own share of the disc: the Button rule that makes every svg 16 px is overridden (control: without the override the class list keeps size-4)', () => {
    render(<ClarifyButton mirror="Mirror" onClick={() => undefined} />);
    const cls = screen.getByTestId('clarify-button').className.split(/\s+/);
    expect(cls).toContain('[&_svg]:size-[62%]');
    expect(cls).not.toContain('[&_svg]:size-4');
  });
});

// round 46 review (Gemini): a file pressed into a thread whose last shown draft failed hides its own draft and opens the choices. The Mirror is offering
// what to draft, so "Write it myself" (decision 27: only where the Mirror cannot help) waits, in the failure line and under the box alike.
describe('"Write it myself" while the choices are open', () => {
  const root = { id: 'r', forwardSnapshot: { startKind: 'story' } } as unknown as ChatMessage;
  const thread = { mode: null, start: { kind: 'story' as const, pointId: null, storyId: null, docId: null } };
  const failed = [draft('d1', { state: 'failed' })];
  it('choosing: no link, though the last draft on screen failed', () => {
    expect(storyThreadView(root, thread, failed, [], 'me', true).self).toBeNull();
  });
  it('CONTROL: not choosing, the same failure offers the link', () => {
    expect(storyThreadView(root, thread, failed, [], 'me', false).self).toBe('/create');
  });
});
