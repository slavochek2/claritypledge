/**
 * P1733: the topic list of a Clarify press. The real ClarifyDraftsView with a topics control built by hand (no network), and the mapping of the
 * get_clarify_topics answer with the rpc mocked.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { toast } from 'sonner';
import { ClarifyDraftsView } from '@/app/pages/chat/ClarifyDrafts';
import { getClarifyTopics } from '@/app/data/clarify-topics-service';
import { TopicList } from '@/app/pages/chat/ClarifyTopics';
import { listHasMore } from '@/app/pages/chat/clarify-topics-model';
import type { ClarifyTopicsControl } from '@/app/pages/chat/use-clarify-topics';
import { CAPPED_TEXT, FAILED_TEXT, NO_MORE_TOPICS_TEXT, TOPIC_REFUSED_TEXT } from '@/app/pages/chat/clarify-copy';

const draft = (over: Partial<ClarifyDraft> = {}): ClarifyDraft => ({
  id: 'press', state: 'done', point: { id: 'p1', statement: 'A point', ownerPosition: null }, suggestions: [], errorCode: null, cited: [],
  createdAt: '2026-11-10T10:00:00Z', refineTargetId: null, sourceKind: 'dm', published: [], ...over,
});
const topic = (id: string, over: Partial<ClarifyTopic> = {}): ClarifyTopic => ({
  id, label: `Label ${id}`, quote: null, anchorMinute: null, run: 1, draftId: null, draftState: null, ...over,
});
const set = (topics: ClarifyTopic[], over: Partial<ClarifyTopicSet> = {}): ClarifyTopicSet => ({
  id: 'set1', pressDraftId: 'press', scope: 'chat', createdAt: '2026-11-10T10:00:00Z', partialMinutes: null, partialMessages: null,
  moreRuns: 0, moreState: 'idle', topics, ...over,
});
const control = (s: ClarifyTopicSet | null, over: Partial<ClarifyTopicsControl> = {}): ClarifyTopicsControl => ({
  set: s, loaded: true, readState: 'ready', readNow: vi.fn(() => true), pending: null, pick: vi.fn(), retry: vi.fn(), showMore: vi.fn(), more: 'idle', moreResult: null, ...over,
});
const actions = { onPick: vi.fn(), onRetry: vi.fn(), onAnother: vi.fn(), onChanged: vi.fn() };

function view(topics: ClarifyTopicsControl, drafts: ClarifyDraft[] = [draft()]) {
  render(
    <ClarifyDraftsView
      drafts={drafts} all={drafts} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
      actions={actions} onReload={() => undefined} first last topics={topics}
    />,
  );
}
// "Another point" is the one way in: it is a list toggle only while it carries aria-expanded (otherwise it makes a Mirror call)
const toggle = () => { const b = screen.queryByTestId('clarify-another'); return b?.hasAttribute('aria-expanded') ? b : null; };
const open = () => fireEvent.click(screen.getByTestId('clarify-another'));
const drafted = topic('t0', { draftId: 'press', draftState: 'done' });

afterEach(cleanup);

describe('Another point opens the topic list', () => {
  it('N excludes the topic the press drafted, and the list is closed by default', () => {
    view(control(set([drafted, topic('t1'), topic('t2')])));
    expect(toggle()).toHaveTextContent('Another point');
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    open();
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(screen.queryByTestId('clarify-topic-t0')).toBeNull();
    expect(screen.getByTestId('clarify-topic-t1')).toBeInTheDocument();
  });

  it('the toggle controls its own set\'s list: the element id carries the set id', () => {
    const s = set([drafted, topic('t1'), topic('t2')]);
    view(control(s));
    open();
    const list = screen.getByTestId('clarify-topic-list');
    expect(list.id).toBe(`clarify-topic-list-${s.id}`);
    expect(screen.getByTestId('clarify-another').getAttribute('aria-controls')).toBe(list.id);
  });

  it('there is no "Other topics" link anywhere: Another point opens and closes the list and makes no Mirror call', () => {
    actions.onAnother.mockClear();
    view(control(set([drafted, topic('t1'), topic('t2')])));
    expect(document.querySelector('[data-testid^="clarify-topics-toggle"]')).toBeNull();
    expect(screen.queryByText(/other topics/i), 'no "Other topics" control under any test id (Codex r44 #4)').toBeNull();
    const another = screen.getByTestId('clarify-another');
    expect(another.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(another);
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(another.getAttribute('aria-expanded')).toBe('true');
    expect(actions.onAnother).not.toHaveBeenCalled();
    fireEvent.click(another);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    expect(another.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('[data-testid^="clarify-topics-toggle"]')).toBeNull();
  });

  it('the standalone Another point (the done card drawn at an earlier place, nothing after it here) opens the list too, with no Mirror call (Codex r36 #4)', () => {
    actions.onAnother.mockClear();
    render(
      <ClarifyDraftsView
        drafts={[]} all={[draft()]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={control(set([drafted, topic('t1')]))}
      />,
    );
    expect(screen.queryByTestId('clarify-publish-press'), 'control: no Publish row here, so Another point stands alone').toBeNull();
    expect(screen.getAllByTestId('clarify-another')).toHaveLength(1);
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false');
    open();
    expect(screen.getByTestId('clarify-topic-t1')).toBeInTheDocument();
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('with every topic drafted and the set exhausted, Another point calls onAnother and opens no list', () => {
    actions.onAnother.mockClear();
    const all = [drafted, topic('t1', { draftId: 'd1', draftState: 'done' })];
    view(control(set(all, { moreState: 'exhausted', moreRuns: 1 })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(actions.onAnother).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
  });

  it('with every topic drafted but Show 5 more still allowed (fewer than 3 runs, idle), Another point opens the list', () => {
    actions.onAnother.mockClear();
    view(control(set([drafted, topic('t1', { draftId: 'd1', draftState: 'done' })], { moreRuns: 1, moreState: 'idle' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('an open list is closed by the next tap even once nothing is left to offer; the tap after that is the Mirror call', () => {
    actions.onAnother.mockClear();
    const idleRows = set([drafted, topic('t1'), topic('t2')], { moreRuns: 1, moreState: 'idle' });
    const drive = (s: ClarifyTopicSet) => (
      <ClarifyDraftsView
        drafts={[draft()]} all={[draft()]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={control(s)}
      />
    );
    const { rerender } = render(drive(idleRows));
    open();
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    const spent = set([drafted, topic('t1', { draftId: 'd1', draftState: 'done' }), topic('t2', { draftId: 'd2', draftState: 'done' })], { moreRuns: 2, moreState: 'exhausted' });
    rerender(drive(spent));
    expect(screen.getByTestId('clarify-topic-list'), 'the list is still drawn').toBeInTheDocument();
    expect(screen.getByTestId('clarify-another').getAttribute('aria-expanded')).toBe('true');
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.queryByTestId('clarify-topic-list'), 'a tap closes it').toBeNull();
    expect(actions.onAnother).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(actions.onAnother).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
  });

  it('with 3 runs and every topic drafted, Another point calls onAnother', () => {
    actions.onAnother.mockClear();
    view(control(set([drafted, topic('t1', { draftId: 'd1', draftState: 'done' })], { moreRuns: 3, moreState: 'idle' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(actions.onAnother).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
  });

  it('a row with Publish but no Another point (newest draft thinking) draws no toggle, and an open list stays drawn', () => {
    const s = set([drafted, topic('t1'), topic('t2')]);
    const { rerender } = render(
      <ClarifyDraftsView
        drafts={[draft()]} all={[draft()]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={control(s)}
      />,
    );
    open();
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    const thinking = draft({ id: 'later', state: 'running', point: null, createdAt: '2026-11-10T11:00:00Z' });
    const both = [draft(), thinking];
    rerender(
      <ClarifyDraftsView
        drafts={both} all={both} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={control(s)}
      />,
    );
    expect(screen.queryByTestId('clarify-another')).toBeNull();
    expect(screen.getByTestId('clarify-latest-row')).toBeInTheDocument();
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
  });

  it('Another point and Publish share one row', () => {
    view(control(set([drafted, topic('t1'), topic('t2')])));
    const row = screen.getByTestId('clarify-latest-row');
    expect(row).toContainElement(screen.getByTestId('clarify-another'));
    expect(row.querySelectorAll('button')).toHaveLength(2);
    expect(screen.getAllByTestId('clarify-latest-row')).toHaveLength(1);
  });

  it('the control hides at N = 0, and without topics at all', () => {
    view(control(set([drafted])));
    expect(toggle()).toBeNull();
    cleanup();
    view(control(null));
    expect(toggle()).toBeNull();
  });

  it.each([
    ['a set with no other topics', () => set([drafted])],
    ['no set at all', () => null],
  ] as const)('with %s, Another point calls onAnother and opens no list (GLM r43 #3)', (_name, make) => {
    actions.onAnother.mockClear();
    view(control(make()));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(actions.onAnother).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
  });

  it('row states follow the draft state', () => {
    const rows = [
      topic('idle'), topic('q', { draftId: 'a', draftState: 'queued' }), topic('r', { draftId: 'b', draftState: 'running' }),
      topic('done', { draftId: 'c', draftState: 'done' }), topic('ref', { draftId: 'd', draftState: 'refused' }),
      topic('cap', { draftId: 'e', draftState: 'capped' }), topic('fail', { draftId: 'f', draftState: 'failed' }),
    ];
    const c = control(set([drafted, ...rows]));
    view(c);
    open();
    const status = (id: string) => screen.getByTestId(`clarify-topic-${id}`).getAttribute('data-status');
    expect([status('idle'), status('q'), status('r'), status('done'), status('ref'), status('cap'), status('fail')])
      .toEqual(['idle', 'drafting', 'drafting', 'drafted', 'refused', 'capped', 'failed']);
    expect(screen.getByTestId('clarify-topic-q')).toHaveTextContent('Drafting…');
    expect(screen.getByTestId('clarify-topic-done')).toHaveTextContent('Drafted');
    expect(screen.getByTestId('clarify-topic-ref')).toHaveTextContent(TOPIC_REFUSED_TEXT);
    expect(screen.getByTestId('clarify-topic-cap')).toHaveTextContent(CAPPED_TEXT);
    expect(screen.getByTestId('clarify-topic-fail')).toHaveTextContent(FAILED_TEXT);
    fireEvent.click(screen.getByTestId('clarify-topic-idle'));
    expect(c.pick).toHaveBeenCalledWith('idle');
    fireEvent.click(screen.getByTestId('clarify-topic-retry'));
    expect(c.retry).toHaveBeenCalledWith('f');
  });

  it('tapping a drafted row scrolls to its draft card and picks nothing', () => {
    const c = control(set([drafted, topic('done', { draftId: 'draft-c', draftState: 'done' }), topic('t2')]));
    const card = document.createElement('div');
    card.setAttribute('data-testid', 'clarify-draft-draft-c');
    card.scrollIntoView = vi.fn();
    document.body.appendChild(card);
    try {
      view(c);
      open();
      fireEvent.click(screen.getByTestId('clarify-topic-done'));
      expect(card.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
      expect(c.pick).not.toHaveBeenCalled();
      // control: an idle row picks
      fireEvent.click(screen.getByTestId('clarify-topic-t2'));
      expect(c.pick).toHaveBeenCalledWith('t2');
    } finally {
      card.remove();
    }
  });

  it('a recording topic shows its minute; a topic with a quote shows it in curly quotes; else no anchor line', () => {
    view(control(set([drafted, topic('m', { anchorMinute: 12 }), topic('q', { quote: 'we ship Friday' }), topic('n')], { scope: 'recording' })));
    open();
    expect(screen.getByTestId('clarify-topic-m')).toHaveTextContent('12 min');
    const quote = screen.getByText('“we ship Friday”');
    expect(quote.className).toContain('italic');
    expect(quote.className).toContain('line-clamp-2');
    // `block` overrides line-clamp's own display and the clamp silently stops working (measured: a 300-char quote ran 10 lines). jsdom computes no
    // cascade, so the guard is that the two classes never meet on one element.
    expect(quote.classList.contains('block')).toBe(false);
    expect(screen.getByTestId('clarify-topic-n').querySelectorAll('span.text-xs')).toHaveLength(0);
  });
});

describe('listHasMore', () => {
  const done = (id: string) => topic(id, { draftId: `d-${id}`, draftState: 'done' });
  it('true while a row is not yet picked, even with the set exhausted and at 3 runs', () => {
    expect(listHasMore(set([drafted, topic('t1')], { moreState: 'exhausted', moreRuns: 3 }))).toBe(true);
  });
  it('the press-drafted topic is not an "other" row: only it unpicked does not count', () => {
    expect(listHasMore(set([topic('t0', { draftId: null }), done('t1')], { pressDraftId: null, moreState: 'exhausted' }))).toBe(true);
    expect(listHasMore(set([drafted, done('t1')], { moreState: 'exhausted' }))).toBe(false);
  });
  it.each(['idle', 'failed', 'capped', 'running'] as const)('all drafted, fewer than 3 runs, more state %s: true', (moreState) => {
    expect(listHasMore(set([drafted, done('t1')], { moreRuns: 2, moreState }))).toBe(true);
  });
  it('all drafted, exhausted: false', () => {
    expect(listHasMore(set([drafted, done('t1')], { moreRuns: 1, moreState: 'exhausted' }))).toBe(false);
  });
  it('all drafted, 3 runs: false for every more state', () => {
    for (const moreState of ['idle', 'failed', 'capped', 'running'] as const) expect(listHasMore(set([drafted, done('t1')], { moreRuns: 3, moreState }))).toBe(false);
  });
  it('a failed row (it has a Retry) still counts; a refused or capped row does not', () => {
    expect(listHasMore(set([drafted, topic('t1', { draftId: 'x', draftState: 'failed' })], { moreRuns: 3 }))).toBe(true);
    expect(listHasMore(set([drafted, topic('t1', { draftId: 'x', draftState: 'refused' })], { moreRuns: 3 }))).toBe(false);
    expect(listHasMore(set([drafted, topic('t1', { draftId: 'x', draftState: 'capped' })], { moreRuns: 3 }))).toBe(false);
  });
});

describe('footer', () => {
  it('says there are no more topics when exhausted, with no Show 5 more', () => {
    view(control(set([drafted, topic('t1')], { moreState: 'exhausted', moreRuns: 1 })));
    open();
    expect(screen.getByTestId('clarify-topics-no-more')).toHaveTextContent(NO_MORE_TOPICS_TEXT);
    expect(screen.queryByTestId('clarify-topics-more')).toBeNull();
  });

  it('while "Show 5 more" is loading the button is not offered and the working indicator shows', () => {
    view(control(set([drafted, topic('t1')]), { more: 'loading' }));
    open();
    expect(screen.queryByTestId('clarify-topics-more')).toBeNull();
    expect(screen.getByTestId('clarify-topics-working')).toBeInTheDocument();
  });

  it('a set whose more run is still running shows the working indicator, not the button (CONTROL: idle shows the button)', () => {
    view(control(set([drafted, topic('t1')], { moreState: 'running' })));
    open();
    expect(screen.queryByTestId('clarify-topics-more')).toBeNull();
    expect(screen.getByTestId('clarify-topics-working')).toBeInTheDocument();
    cleanup();
    view(control(set([drafted, topic('t1')])));
    open();
    expect(screen.getByTestId('clarify-topics-more')).toBeInTheDocument();
    expect(screen.queryByTestId('clarify-topics-working')).toBeNull();
  });

  it('Show 5 more is offered while idle and gone after 3 runs', () => {
    const c = control(set([drafted, topic('t1')], { moreRuns: 2 }));
    view(c);
    open();
    fireEvent.click(screen.getByTestId('clarify-topics-more'));
    expect(c.showMore).toHaveBeenCalled();
    cleanup();
    view(control(set([drafted, topic('t1')], { moreRuns: 3 })));
    open();
    expect(screen.queryByTestId('clarify-topics-more')).toBeNull();
    expect(screen.queryByTestId('clarify-topics-no-more')).toBeNull();
  });

  it('a capped press shows the cap line; the partial line reads minutes for a recording and messages otherwise', () => {
    view(control(set([drafted, topic('t1')], { scope: 'recording', partialMinutes: 45, partialMessages: 9 }), { moreResult: 'capped' }));
    open();
    expect(screen.getByTestId('clarify-topics-capped')).toHaveTextContent(CAPPED_TEXT);
    expect(screen.getByTestId('clarify-topics-partial')).toHaveTextContent('Read the last ~45 minutes.');
    cleanup();
    view(control(set([drafted, topic('t1')], { partialMessages: 9 })));
    open();
    expect(screen.getByTestId('clarify-topics-partial')).toHaveTextContent('Read the latest 9 messages.');
  });
});

describe('refused press', () => {
  const refused = draft({ state: 'refused', point: null });
  it('with 2 or more topics shows the list open under the refusal, with no toggle', () => {
    view(control(set([topic('t1'), topic('t2')])), [refused]);
    expect(screen.getByTestId('clarify-refused-press')).toBeInTheDocument();
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(toggle()).toBeNull();
  });

  it('with fewer than 2 topics nothing changes', () => {
    view(control(set([topic('t1')])), [refused]);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
  });

  it('with exactly 1 topic shows no toggle and no forced list', () => {
    view(control(set([topic('t1')])), [refused]);
    expect(toggle()).toBeNull();
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
  });

  it('with exactly 1 topic still shows no toggle once a later draft exists (spec Solution 8: today\'s refusal)', () => {
    const later = draft({ id: 'later', createdAt: '2026-11-10T11:00:00Z' });
    view(control(set([topic('t1')])), [refused, later]);
    expect(toggle()).toBeNull();
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
  });

  it('with exactly 1 topic and a newer press: "Another point" waits while a read is still to come, and acts once the read is current (r68 Codex #2)', () => {
    actions.onAnother.mockClear();
    const later = draft({ id: 'later', createdAt: '2026-11-10T11:00:00Z' });
    const drafts = [refused, later];
    const at = (c: ClarifyTopicsControl) => (
      <ClarifyDraftsView drafts={drafts} all={drafts} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={c} />
    );
    const { rerender } = render(at(control(set([topic('t1')]), { readState: 'loading' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(actions.onAnother, 'no guess while the newer press\'s read is out').not.toHaveBeenCalled();
    expect(screen.getByTestId('clarify-another')).toHaveTextContent('Loading…');
    rerender(at(control(set([topic('t1')]))));
    expect(actions.onAnother, 'the read is current and offers no list: the tap does what it did before the list').toHaveBeenCalledTimes(1);
  });

  it('with exactly 1 topic and a newer press: a failed refresh never opens the refused press\'s one topic; the wait ends in the toast (r69 Codex #1)', () => {
    actions.onAnother.mockClear();
    vi.mocked(toast.error).mockClear();
    const later = draft({ id: 'later', createdAt: '2026-11-10T11:00:00Z' });
    const drafts = [refused, later];
    const at = (c: ClarifyTopicsControl) => (
      <ClarifyDraftsView drafts={drafts} all={drafts} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={c} />
    );
    const { rerender } = render(at(control(set([topic('t1')]), { readState: 'loading' })));
    expect(screen.getByTestId('clarify-another').getAttribute('aria-expanded'), 'the slot only waits: no list to expand').toBeNull();
    fireEvent.click(screen.getByTestId('clarify-another'));
    rerender(at(control(set([topic('t1')]), { readState: 'failed' })));
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('is open with no toggle while it is the newest draft', () => {
    view(control(set([topic('t1'), topic('t2')])), [refused]);
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(toggle()).toBeNull();
  });

  it('once a later draft exists the list is not forced and the toggle shows on the last place', () => {
    const later = draft({ id: 'later', createdAt: '2026-11-10T11:00:00Z' });
    view(control(set([topic('t1'), topic('t2')])), [refused, later]);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    expect(toggle()).toHaveTextContent('Another point');
  });
});

describe('cap line vs the time the list was opened', () => {
  const capped = (at: number) => control(set([drafted, topic('t1')]), { moreResult: 'capped', moreResultAt: at });
  it('a list opened after the answer offers Show 5 more again and shows no cap line', () => {
    view(capped(Date.now() - 60_000));
    open();
    expect(screen.getByTestId('clarify-topics-more')).toBeInTheDocument();
    expect(screen.queryByTestId('clarify-topics-capped')).toBeNull();
  });

  it('an answer that came after the list was opened shows the cap line and hides the button', () => {
    view(capped(Date.now() + 1_000));
    open();
    expect(screen.getByTestId('clarify-topics-capped')).toHaveTextContent(CAPPED_TEXT);
    expect(screen.queryByTestId('clarify-topics-more')).toBeNull();
  });
});

describe('forced list and a fresh capped answer', () => {
  const freshCapped = () => control(set([topic('t1'), topic('t2')], { pressDraftId: 'press' }), { moreResult: 'capped', moreResultAt: Date.now() + 1_000 });

  it('TopicList forced: shows BOTH the cap line and Show 5 more', () => {
    render(<TopicList set={freshCapped().set as ClarifyTopicSet} control={freshCapped()} name="Mirror" forced />);
    expect(screen.getByTestId('clarify-topics-capped')).toHaveTextContent(CAPPED_TEXT);
    expect(screen.getByTestId('clarify-topics-more')).toBeInTheDocument();
  });

  it('CONTROL: TopicList not forced: cap line shown, Show 5 more absent', () => {
    render(<TopicList set={freshCapped().set as ClarifyTopicSet} control={freshCapped()} name="Mirror" />);
    expect(screen.getByTestId('clarify-topics-capped')).toHaveTextContent(CAPPED_TEXT);
    expect(screen.queryByTestId('clarify-topics-more')).toBeNull();
  });

  it('through ClarifyDraftsView: a refused press with 2 topics and a fresh capped answer shows both', () => {
    view(freshCapped(), [draft({ state: 'refused', point: null })]);
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(screen.getByTestId('clarify-topics-capped')).toBeInTheDocument();
    expect(screen.getByTestId('clarify-topics-more')).toBeInTheDocument();
  });
});

describe('refused press: forced list until a later draft is done', () => {
  const refused = draft({ state: 'refused', point: null, suggestions: ['One'] });
  const topics = () => control(set([topic('t1'), topic('t2')], { pressDraftId: 'press' }));
  const later = (state: ClarifyDraft['state']) => draft({ id: 'later', state, point: state === 'done' ? { id: 'p2', statement: 'Later point', ownerPosition: null } : null, createdAt: '2026-11-10T11:00:00Z' });

  for (const state of ['queued', 'running', 'refused', 'failed'] as const) {
    it(`stays open with no toggle while the later draft is ${state}`, () => {
      view(topics(), [refused, later(state)]);
      expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
      expect(toggle()).toBeNull();
    });
  }

  it('CONTROL: a later draft that is done moves the list to the toggle', () => {
    view(topics(), [refused, later('done')]);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    expect(toggle()).toBeInTheDocument();
  });
});

describe('Another point waits for the topics (never guesses)', () => {
  const drafts = [draft()];
  const ui = (topics: ClarifyTopicsControl) => (
    <ClarifyDraftsView
      drafts={drafts} all={drafts} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
      actions={actions} onReload={() => undefined} first last topics={topics}
    />
  );
  const withTopics = set([drafted, topic('t1'), topic('t2')]);

  it('while loading: a tap makes no Mirror call and shows Loading…; ready with topics left opens the list', () => {
    actions.onAnother.mockClear();
    const { rerender } = render(ui(control(null, { readState: 'loading', loaded: false })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    const b = screen.getByTestId('clarify-another');
    expect(actions.onAnother).not.toHaveBeenCalled();
    expect(b).toHaveTextContent('Loading…');
    expect(b.getAttribute('aria-busy')).toBe('true');
    expect(b).not.toBeDisabled();
    rerender(ui(control(withTopics)));
    expect(screen.getByTestId('clarify-another').getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('while loading: ready with nothing to offer calls onAnother once', () => {
    actions.onAnother.mockClear();
    const { rerender } = render(ui(control(null, { readState: 'loading' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    rerender(ui(control(null)));
    expect(actions.onAnother).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('clarify-another')).toHaveTextContent('Another point');
  });

  it('loading then failed: toasts, the button is back, no Mirror call', () => {
    actions.onAnother.mockClear();
    vi.mocked(toast.error).mockClear();
    const { rerender } = render(ui(control(null, { readState: 'loading' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    rerender(ui(control(null, { readState: 'failed' })));
    expect(toast.error).toHaveBeenCalledWith('Could not load the topics. Try again.');
    expect(screen.getByTestId('clarify-another')).toHaveTextContent('Another point');
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('a tap while already failed asks for one read, with no toast yet and no Mirror call', () => {
    actions.onAnother.mockClear();
    vi.mocked(toast.error).mockClear();
    const c = control(null, { readState: 'failed' });
    render(ui(c));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(c.readNow).toHaveBeenCalledTimes(1);
    expect(toast.error).not.toHaveBeenCalled();
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('a pending pick marks only its row as starting', () => {
    const c = control(set([drafted, topic('t1'), topic('t2')]), { pending: { topicId: 't1' } });
    render(ui(c));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topic-t1')).toHaveTextContent('Starting…');
    expect(screen.getByTestId('clarify-topic-t1').getAttribute('aria-busy')).toBe('true');
    expect(screen.getByTestId('clarify-topic-t2')).not.toHaveTextContent('Starting…');
    expect(screen.getByTestId('clarify-topic-t2').getAttribute('aria-busy')).toBeNull();
  });

  it('a pending retry shows Starting… inside the same Retry button, and the failure line stays (r62: Codex #4, Gemini #6)', () => {
    const c = control(set([drafted, topic('f', { draftId: 'df', draftState: 'failed' }), topic('t2')]), { pending: { draftId: 'df' } });
    render(ui(c));
    fireEvent.click(screen.getByTestId('clarify-another'));
    const retry = screen.getByTestId('clarify-topic-retry');
    expect(retry).toHaveTextContent('Starting…');
    expect(retry.getAttribute('aria-busy')).toBe('true');
    expect(screen.getByTestId('clarify-topic-f')).toHaveTextContent(FAILED_TEXT);
    expect(screen.getByTestId('clarify-topic-f').getAttribute('aria-busy')).toBe('true');
  });

  it('control: with no pending retry, the Retry button reads Try again and is not busy', () => {
    render(ui(control(set([drafted, topic('f', { draftId: 'df', draftState: 'failed' }), topic('t2')]))));
    fireEvent.click(screen.getByTestId('clarify-another'));
    const retry = screen.getByTestId('clarify-topic-retry');
    expect(retry).not.toHaveTextContent('Starting…');
    expect(retry.getAttribute('aria-busy')).toBeNull();
  });

  it('a second tap while waiting asks for nothing more (r62 GLM #7)', () => {
    const c = control(null, { readState: 'failed' });
    render(ui(c));
    fireEvent.click(screen.getByTestId('clarify-another'));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(c.readNow).toHaveBeenCalledTimes(1);
  });

  it('a tap while failed whose read cannot be made (hidden tab) is answered at once with the toast, not left waiting', () => {
    vi.mocked(toast.error).mockClear();
    render(ui(control(null, { readState: 'failed', readNow: vi.fn(() => false) })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(toast.error).toHaveBeenCalledWith('Could not load the topics. Try again.');
    expect(screen.getByTestId('clarify-another')).toHaveTextContent('Another point');
  });

  it('a tab hidden since the tap: a ready read with nothing to offer starts no Mirror call, and the button is back (r62 Codex #1)', () => {
    actions.onAnother.mockClear();
    const { rerender } = render(ui(control(null, { readState: 'loading' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      rerender(ui(control(null)));
      expect(actions.onAnother).not.toHaveBeenCalled();
      expect(screen.getByTestId('clarify-another')).toHaveTextContent('Another point');
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    }
  });

  it('a read that fails while the tab is hidden is told once, when the tab is shown again (r63 Gemini #1)', () => {
    vi.mocked(toast.error).mockClear();
    let vis: 'visible' | 'hidden' = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    try {
      const { rerender } = render(ui(control(null, { readState: 'loading' })));
      fireEvent.click(screen.getByTestId('clarify-another'));
      vis = 'hidden';
      rerender(ui(control(null, { readState: 'failed' })));
      expect(toast.error, 'not while hidden').not.toHaveBeenCalled();
      expect(screen.getByTestId('clarify-another')).toHaveTextContent('Another point');
      document.dispatchEvent(new Event('visibilitychange'));
      expect(toast.error, 'still hidden').not.toHaveBeenCalled();
      vis = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      document.dispatchEvent(new Event('visibilitychange'));
      expect(toast.error).toHaveBeenCalledTimes(1);
      expect(toast.error).toHaveBeenCalledWith('Could not load the topics. Try again.');
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    }
  });

  it('a held toast is dropped when the topics load before the tab is shown, or when the button unmounts (r64 Gemini #1 and #3)', () => {
    vi.mocked(toast.error).mockClear();
    let vis: 'visible' | 'hidden' = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    try {
      const first = render(ui(control(null, { readState: 'loading' })));
      fireEvent.click(screen.getByTestId('clarify-another'));
      vis = 'hidden';
      first.rerender(ui(control(null, { readState: 'failed' })));
      first.rerender(ui(control(null, { readState: 'ready' }))); // a later read answered while hidden
      vis = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(toast.error, 'loaded: no stale failure').not.toHaveBeenCalled();
      first.unmount();
      vis = 'visible';
      const second = render(ui(control(null, { readState: 'loading' })));
      fireEvent.click(screen.getByTestId('clarify-another'));
      vis = 'hidden';
      second.rerender(ui(control(null, { readState: 'failed' })));
      second.unmount();
      vis = 'visible';
      document.dispatchEvent(new Event('visibilitychange'));
      expect(toast.error, 'unmounted: its held toast went with it').not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    }
  });

  it('a tab hidden since the tap: a ready read with a list to open opens it, with no Mirror call (r64 GLM #4)', () => {
    actions.onAnother.mockClear();
    const rows = [drafted, topic('t2'), topic('t3')];
    const { rerender } = render(ui(control(null, { readState: 'loading' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      expect(screen.queryByTestId('clarify-topic-list'), 'control: no list before the read answers').toBeNull();
      rerender(ui(control(set(rows))));
      expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
      expect(actions.onAnother).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    }
  });

  it('a pending pick whose row already shows its draft done: the row shows Drafted, not Starting… (r66 Gemini #3)', () => {
    const rows = [drafted, topic('t2', { draftId: 'd2', draftState: 'done' }), topic('t3')];
    render(ui(control(set(rows), { pending: { topicId: 't2' } })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topic-t2')).not.toHaveTextContent('Starting…');
    expect(screen.getByTestId('clarify-topic-t2').getAttribute('data-status')).toBe('drafted');
    expect(screen.getByTestId('clarify-topic-t2').getAttribute('aria-busy')).toBeNull();
    expect(screen.getByTestId('clarify-topics-status')).toHaveTextContent(/^$/);
  });

  it('a pending pick whose row already shows its draft drafting: the row shows that, and the status line says nothing (r65 Codex #2)', () => {
    const rows = [drafted, topic('t2', { draftId: 'd2', draftState: 'running' }), topic('t3')];
    render(ui(control(set(rows), { pending: { topicId: 't2' } })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topic-t2')).not.toHaveTextContent('Starting…');
    expect(screen.getByTestId('clarify-topics-status')).toHaveTextContent(/^$/);
  });

  it('the list\'s status line stays empty for a pick that names a row this list does not draw (r64 Codex #2)', () => {
    const rows = [drafted, topic('t2'), topic('t3')];
    render(ui(control(set(rows), { pending: { topicId: 'from-another-set' } })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topics-status')).toHaveTextContent(/^$/);
  });

  it('an open list closes at once on a tap even while a later read is out, and keeps its expanded state meanwhile (r66 Codex #1)', () => {
    const { rerender } = render(ui(control(withTopics)));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    rerender(ui(control(withTopics, { readState: 'loading' })));
    expect(screen.getByTestId('clarify-another')).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    expect(screen.getByTestId('clarify-another')).not.toHaveTextContent('Loading…');
  });

  it('failed with a list shown: a tap asks for one read and waits; if it fails, the list the shown answer offers opens, with no Mirror call (r68 Codex #3, r69 Gemini #2)', () => {
    actions.onAnother.mockClear();
    vi.mocked(toast.error).mockClear();
    const c = control(withTopics, { readState: 'failed' });
    const { rerender } = render(ui(c));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(c.readNow, 'the shown answer may predate the newest press: one more read first').toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    rerender(ui(control(withTopics, { readState: 'loading', readNow: c.readNow })));
    rerender(ui(control(withTopics, { readState: 'failed', readNow: c.readNow })));
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('failed with a list shown and no read possible (hidden tab): a tap opens the list at once, with no toast (r69 Gemini #2)', () => {
    actions.onAnother.mockClear();
    vi.mocked(toast.error).mockClear();
    render(ui(control(withTopics, { readState: 'failed', readNow: vi.fn(() => false) })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('the standalone Another point waits while a read is out too, then opens the list (r69 Codex #4)', () => {
    actions.onAnother.mockClear();
    const at = (c: ClarifyTopicsControl) => (
      <ClarifyDraftsView drafts={[]} all={[draft()]} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={c} />
    );
    const { rerender } = render(at(control(set([drafted, topic('t1')]), { readState: 'loading' })));
    expect(screen.queryByTestId('clarify-publish-press'), 'control: the standalone row').toBeNull();
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-another')).toHaveTextContent('Loading…');
    expect(actions.onAnother).not.toHaveBeenCalled();
    rerender(at(control(set([drafted, topic('t1')]))));
    expect(screen.getByTestId('clarify-topic-t1')).toBeInTheDocument();
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('a waiting tap whose read fails opens the list the shown answer offers, with no toast (r68 Codex #3)', () => {
    actions.onAnother.mockClear();
    vi.mocked(toast.error).mockClear();
    const { rerender } = render(ui(control(withTopics, { readState: 'loading' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    rerender(ui(control(withTopics, { readState: 'failed' })));
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
    expect(actions.onAnother).not.toHaveBeenCalled();
  });

  it('a closed list keeps aria-expanded="false" while a tap waits for a refresh, with aria-busy marking the wait (r67 Gemini #2)', () => {
    const { rerender } = render(ui(control(withTopics)));
    fireEvent.click(screen.getByTestId('clarify-another'));
    fireEvent.click(screen.getByTestId('clarify-another')); // closed again
    rerender(ui(control(withTopics, { readState: 'loading' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    const b = screen.getByTestId('clarify-another');
    expect(b).toHaveTextContent('Loading…');
    expect(b).toHaveAttribute('aria-expanded', 'false');
    expect(b).toHaveAttribute('aria-busy', 'true');
  });

  it('a tap while a later read is out waits for it, and opens the list that read brings rather than starting a Mirror run (r66 Codex #1)', () => {
    actions.onAnother.mockClear();
    const { rerender } = render(ui(control(null, { readState: 'loading' }))); // an empty answer is out of date: a refresh is out
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(actions.onAnother).not.toHaveBeenCalled();
    rerender(ui(control(withTopics)));
    expect(actions.onAnother).not.toHaveBeenCalled();
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
  });

  it('a new tap drops a held toast: the failure it would report is no longer the latest word (r65 Gemini #3)', () => {
    vi.mocked(toast.error).mockClear();
    let vis: 'visible' | 'hidden' = 'visible';
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
    try {
      const { rerender } = render(ui(control(null, { readState: 'loading' })));
      fireEvent.click(screen.getByTestId('clarify-another'));
      vis = 'hidden';
      rerender(ui(control(null, { readState: 'failed' })));
      vis = 'visible';
      fireEvent.click(screen.getByTestId('clarify-another')); // a tap while failed: readNow, then waits
      document.dispatchEvent(new Event('visibilitychange'));
      expect(toast.error).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    }
  });

  it('the wait is announced to screen readers, and nothing is announced before the tap (r63 GLM #2)', () => {
    render(ui(control(null, { readState: 'loading' })));
    const status = screen.getByTestId('clarify-another-status');
    expect(status.getAttribute('role')).toBe('status');
    expect(status).toHaveTextContent(/^$/);
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(status).toHaveTextContent('Loading…');
  });

  it('a starting row is announced by the list\'s status line; with nothing pending it is empty (r63 GLM #2)', () => {
    const rows = [drafted, topic('t2'), topic('t3')];
    const { rerender } = render(ui(control(set(rows))));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-topics-status')).toHaveTextContent(/^$/);
    rerender(ui(control(set(rows), { pending: { topicId: 't2' } })));
    expect(screen.getByTestId('clarify-topics-status')).toHaveTextContent('Starting…');
  });

  it('the list\'s slot going away while waiting does not leave the button waiting (r62: GLM #1, Gemini #5)', () => {
    actions.onAnother.mockClear();
    // the newest draft is done, but the set belongs to an earlier refused press with one topic: such a set draws no list, so no slot is passed
    const refused = draft({ id: 'r', state: 'refused', point: null, createdAt: '2026-11-10T09:00:00Z' });
    const later = draft({ id: 'press2' });
    const all = [refused, later];
    const at = (topics: ClarifyTopicsControl) => (
      <ClarifyDraftsView
        drafts={all} all={all} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={topics}
      />
    );
    const { rerender } = render(at(control(null, { readState: 'loading' })));
    fireEvent.click(screen.getByTestId('clarify-another'));
    expect(screen.getByTestId('clarify-another')).toHaveTextContent('Loading…');
    rerender(at(control(set([topic('only')], { pressDraftId: 'r' }))));
    expect(screen.getByTestId('clarify-another')).toHaveTextContent('Another point');
    expect(screen.getByTestId('clarify-another').getAttribute('aria-busy')).toBeNull();
    expect(actions.onAnother).toHaveBeenCalledTimes(1);
  });
});

describe('capped set and open state', () => {
  it('a set stored as capped with fewer than 3 runs still offers Show 5 more; the cap line appears only for the press that met the cap', () => {
    view(control(set([drafted, topic('t1')], { moreState: 'capped', moreRuns: 1 })));
    open();
    expect(screen.getByTestId('clarify-topics-more')).toBeInTheDocument();
    expect(screen.queryByTestId('clarify-topics-capped')).toBeNull();
    cleanup();
    view(control(set([drafted, topic('t1')], { moreState: 'capped', moreRuns: 1 }), { moreResult: 'capped' }));
    open();
    expect(screen.getByTestId('clarify-topics-capped')).toHaveTextContent(CAPPED_TEXT);
    expect(screen.queryByTestId('clarify-topics-more')).toBeNull();
  });

  it('the open state belongs to the set: a set with another id renders closed', () => {
    const drafts = [draft()];
    const props = (s: ClarifyTopicSet) => (
      <ClarifyDraftsView
        drafts={drafts} all={drafts} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined}
        actions={actions} onReload={() => undefined} first last topics={control(s)}
      />
    );
    const { rerender } = render(props(set([drafted, topic('t1')], { id: 'setA' })));
    open();
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    rerender(props(set([drafted, topic('t1')], { id: 'setB' })));
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
  });
});

describe('model text', () => {
  it('a label with markup is drawn literally', () => {
    view(control(set([drafted, topic('t1', { label: 'Is <b>x</b> true?' })])));
    open();
    expect(screen.getByTestId('clarify-topic-t1')).toHaveTextContent('Is <b>x</b> true?');
    expect(screen.getByTestId('clarify-topic-t1').querySelector('b')).toBeNull();
  });
});

describe('getClarifyTopics', () => {
  it('maps the snake_case answer and drops malformed entries', async () => {
    rpc.mockResolvedValueOnce({
      data: [
        {
          id: 's1', press_draft_id: 'press', scope: 'recording', created_at: '2026-11-10T10:00:00Z', partial_minutes: 45, partial_messages: null, more_runs: 1, more_state: 'failed',
          topics: [{ id: 't1', label: 'L', quote: null, anchor_minute: 7, run: 1, draft_id: 'd1', draft_state: 'done' }, { id: 't2' }],
        },
        { id: 's2', scope: 'nonsense' },
      ],
      error: null,
    });
    const sets = await getClarifyTopics('root-1');
    expect(rpc).toHaveBeenCalledWith('get_clarify_topics', { p_thread_root: 'root-1' });
    expect(sets).toHaveLength(1);
    expect(sets[0]).toMatchObject({ id: 's1', pressDraftId: 'press', partialMinutes: 45, moreRuns: 1, moreState: 'failed' });
    expect(sets[0]?.topics).toEqual([{ id: 't1', label: 'L', quote: null, anchorMinute: 7, run: 1, draftId: 'd1', draftState: 'done' }]);
  });
});
