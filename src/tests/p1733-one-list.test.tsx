/** P1733 founder ruling: one suggestion list at a time. While "Topics the Mirror found" shows, a refusal's own suggestion bubbles are hidden; "Make one anyway" stays. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { ClarifyDraftsView } from '@/app/pages/chat/ClarifyDrafts';
import type { ClarifyTopicsControl } from '@/app/pages/chat/use-clarify-topics';

const refused = (id: string, over: Partial<ClarifyDraft> = {}): ClarifyDraft => ({
  id, state: 'refused', point: null, suggestions: ['Should listeners end a round?', 'Second idea'], errorCode: null, cited: [],
  createdAt: '2026-11-10T10:00:00Z', refineTargetId: null, sourceKind: 'dm', published: [], ...over,
});
const topic = (id: string): ClarifyTopic => ({ id, label: `Label ${id}`, quote: null, anchorMinute: null, run: 1, draftId: null, draftState: null });
const topicSet: ClarifyTopicSet = {
  id: 'set1', pressDraftId: 'press', scope: 'chat', createdAt: '2026-11-10T10:00:00Z', partialMinutes: null, partialMessages: null,
  moreRuns: 0, moreState: 'idle', topics: [topic('t1'), topic('t2'), topic('t3')],
};
const control = (s: ClarifyTopicSet | null): ClarifyTopicsControl => ({
  set: s, loaded: true, readState: 'ready', readNow: vi.fn(() => true), pending: null, pick: vi.fn(), retry: vi.fn(), showMore: vi.fn(), more: 'idle', moreResult: null,
});
const actions = { onPick: vi.fn(), onRetry: vi.fn(), onAnother: vi.fn(), onChanged: vi.fn() };
function view(drafts: ClarifyDraft[], topics: ClarifyTopicsControl) {
  render(<ClarifyDraftsView drafts={drafts} all={drafts} loaded failed={false} name="Mirror" userId="user-id-1234" mentionedId={null} onMention={() => undefined} actions={actions} onReload={() => undefined} first last topics={topics} />);
}
afterEach(cleanup);

describe('one list at a time', () => {
  it('refused pick with the topic list shown: no suggestion bubbles, Make one anyway stays', () => {
    view([refused('press'), refused('pick', { createdAt: '2026-11-10T11:00:00Z' })], control(topicSet));
    expect(screen.getByTestId('clarify-topic-list')).toBeInTheDocument();
    expect(screen.queryAllByTestId('clarify-suggestion')).toHaveLength(0);
    expect(screen.getByTestId('clarify-make-anyway')).toBeInTheDocument();
  });

  it('refused with no topic list: the suggestion bubbles show as before', () => {
    view([refused('pick')], control(null));
    expect(screen.queryByTestId('clarify-topic-list')).toBeNull();
    expect(screen.getAllByTestId('clarify-suggestion')).toHaveLength(2);
    expect(screen.getByTestId('clarify-make-anyway')).toBeInTheDocument();
  });
});
