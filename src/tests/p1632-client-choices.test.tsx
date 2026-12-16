/** P1632 decision 28: guesses and P1733 topics look and work the same: one Mirror question, blue-bordered choice buttons, then the box. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ClarifyDraft } from '@/app/data/clarify-service';
import type { ClarifyTopic, ClarifyTopicSet } from '@/app/data/clarify-topics-service';

vi.mock('@/lib/supabase', () => ({ supabase: { rpc: vi.fn(), functions: { invoke: vi.fn() } } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));

import { ClarifyGuesses } from '@/app/pages/chat/ClarifyGuesses';
import { TopicList } from '@/app/pages/chat/ClarifyTopics';
import type { ClarifyTopicsControl } from '@/app/pages/chat/use-clarify-topics';
import * as copy from '@/app/pages/chat/clarify-copy';

const topic = (id: string, over: Partial<ClarifyTopic> = {}): ClarifyTopic => ({
  id, label: `Label ${id}`, quote: null, anchorMinute: null, run: 1, draftId: null, draftState: null, ...over,
});
const set = (topics: ClarifyTopic[], over: Partial<ClarifyTopicSet> = {}): ClarifyTopicSet => ({
  id: 'set1', pressDraftId: 'press', scope: 'chat', createdAt: '2026-11-10T10:00:00Z', partialMinutes: null, partialMessages: 9,
  moreRuns: 0, moreState: 'idle', topics, ...over,
});
const control = (s: ClarifyTopicSet, over: Partial<ClarifyTopicsControl> = {}): ClarifyTopicsControl => ({
  set: s, loaded: true, readState: 'ready', readNow: vi.fn(() => true), pending: null, pick: vi.fn(), retry: vi.fn(), showMore: vi.fn(), more: 'idle', moreResult: null, ...over,
});
const BLUE_CHOICE = ['border-blue-600', 'min-h-11', 'whitespace-normal'];

afterEach(cleanup);

describe('guesses', () => {
  it('have no label of their own: the Mirror\'s question is the only question', () => {
    const d = { id: 'g', state: 'guesses', guesses: ['One', 'Two'] } as unknown as ClarifyDraft;
    render(<ClarifyGuesses draft={d} rootId="r" />);
    expect(screen.queryByText('Is it one of these?')).toBeNull();
    expect(screen.getAllByTestId('clarify-guess')).toHaveLength(2);
  });
});

describe('topics, shown as choices', () => {
  const s = set([topic('t1', { quote: 'we ship Friday' }), topic('t2', { anchorMinute: 12 })], { scope: 'recording', partialMinutes: 45 });

  it('the Mirror asks "Which one do you mean?" and each topic is a blue-bordered choice button', () => {
    const c = control(s);
    render(<TopicList set={s} control={c} name="Mirror" />);
    expect(screen.getByText(copy.TOPICS_QUESTION)).toBeTruthy();
    expect(copy.TOPICS_QUESTION).toBe('Which one do you mean?');
    const row = screen.getByTestId('clarify-topic-t1');
    expect(row.tagName).toBe('BUTTON');
    for (const cls of BLUE_CHOICE) expect(row.className).toContain(cls);
    fireEvent.click(row);
    expect(c.pick).toHaveBeenCalledWith('t1');
  });

  it('shows no box heading, no quotes, no minutes, no arrows and no "Read the latest" line', () => {
    render(<TopicList set={s} control={control(s)} name="Mirror" />);
    expect(screen.queryByText('Topics the Mirror found')).toBeNull();
    expect(screen.queryByText(/we ship Friday/)).toBeNull();
    expect(screen.queryByText('12 min')).toBeNull();
    expect(screen.queryByTestId('clarify-topics-partial')).toBeNull();
    expect(screen.getByTestId('clarify-topic-list').querySelector('.lucide-chevron-right')).toBeNull();
    expect(screen.getByTestId('clarify-topic-list').className).not.toContain('border');
  });

  it('exhausted by the first press: no "Show 5 more" and no "no more topics" line', () => {
    const first = set([topic('t1')], { moreState: 'exhausted', moreRuns: 0 });
    render(<TopicList set={first} control={control(first)} name="Mirror" />);
    expect(screen.queryByTestId('clarify-topics-more')).toBeNull();
    expect(screen.queryByTestId('clarify-topics-no-more')).toBeNull();
  });

  it('not exhausted, under the run cap: "Show 5 more" shows', () => {
    const open = set([topic('t1')], { moreState: 'idle', moreRuns: 0 });
    render(<TopicList set={open} control={control(open)} name="Mirror" />);
    expect(screen.getByTestId('clarify-topics-more')).toBeTruthy();
  });
});
