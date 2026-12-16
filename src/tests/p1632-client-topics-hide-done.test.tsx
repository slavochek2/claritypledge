/** P1632 (founder, 2026-12-05): "Another point" never suggests a topic that is already drafted or published; the rows left are the ones still to do. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { TopicList } from '@/app/pages/chat/ClarifyTopics';
import { listHasMore, otherTopics, showsList } from '@/app/pages/chat/clarify-topics-model';
import type { ClarifyTopicsControl } from '@/app/pages/chat/use-clarify-topics';

const topic = (id: string, over: Partial<ClarifyTopic> = {}): ClarifyTopic => ({ id, label: `Label ${id}`, quote: null, anchorMinute: null, run: 1, draftId: null, draftState: null, ...over });
const set = (topics: ClarifyTopic[], over: Partial<ClarifyTopicSet> = {}): ClarifyTopicSet => ({
  id: 'set1', pressDraftId: 'press', scope: 'chat', createdAt: '2026-11-10T10:00:00Z', partialMinutes: null, partialMessages: 9, moreRuns: 0, moreState: 'idle', topics, ...over,
});
const control = (s: ClarifyTopicSet): ClarifyTopicsControl => ({ set: s, loaded: true, readState: 'ready', readNow: vi.fn(() => true), pending: null, pick: vi.fn(), retry: vi.fn(), showMore: vi.fn(), more: 'idle', moreResult: null });

afterEach(cleanup);

describe('the topic list leaves out what is already done', () => {
  const s = set([topic('t1'), topic('t2', { draftId: 'd2', draftState: 'done' }), topic('t3', { draftId: 'd3', draftState: 'failed' }), topic('t4', { draftId: 'd4', draftState: 'running' })]);
  it('a drafted topic is not drawn; idle, failed and drafting rows are', () => {
    render(<TopicList set={s} control={control(s)} name="Mirror" />);
    expect(screen.queryByTestId('clarify-topic-t2')).toBeNull();
    expect(screen.queryByText('Drafted')).toBeNull();
    for (const id of ['t1', 't3', 't4']) expect(screen.getByTestId(`clarify-topic-${id}`)).toBeTruthy();
  });
  it('CONTROL: the same row with no draft yet is drawn', () => {
    const open = set([topic('t2')]);
    render(<TopicList set={open} control={control(open)} name="Mirror" />);
    expect(screen.getByTestId('clarify-topic-t2')).toBeTruthy();
  });
  it('the list rows are the remaining ones, so a set of only drafted topics shows no list', () => {
    expect(otherTopics(s).map((t) => t.id)).toEqual(['t1', 't3', 't4']);
    const done = set([topic('a', { draftId: 'da', draftState: 'done' })]);
    expect(showsList(done)).toBe(false);
    expect(listHasMore(done)).toBe(true); // "Show 5 more" is still allowed
  });
});
