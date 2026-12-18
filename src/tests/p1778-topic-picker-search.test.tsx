/**
 * Founder UAT (P1778 badge test): searching "st1" in a call's topic picker found nothing.
 * Two causes: only the 10 newest own stories were listed, and search read the text only.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const db = vi.hoisted(() => ({ calls: [] as { table: string; limit?: number; select?: string }[] }));

vi.mock('@/lib/supabase', () => {
  const chain = (table: string) => {
    const call: { table: string; limit?: number; select?: string } = { table };
    db.calls.push(call);
    const rows: Record<string, unknown[]> = {
      chat_messages: [],
      stories: [
        { id: 's-new', content: 'A recent story', tags: [], system_tags: [] },
        { id: 's-st1', content: 'I had a conflict with someone I know well', tags: ['conflict'], system_tags: ['st1', 'v3'] },
      ],
    };
    const q: Record<string, unknown> = {};
    for (const m of ['eq', 'in', 'is', 'order']) q[m] = () => q;
    q.select = (s: string) => { call.select = s; return q; };
    q.limit = (n: number) => { call.limit = n; return q; };
    q.then = (res: (v: unknown) => unknown) => Promise.resolve({ data: rows[table] ?? [], error: null }).then(res);
    return q;
  };
  return { supabase: { from: chain, rpc: vi.fn() } };
});

import { listEligibleRoundTopics } from '@/app/data/call-listening-topics';
import { ListeningTopicPicker } from '@/app/pages/chat/call/ListeningTopicPicker';
import type { EligibleRoundTopic } from '@/app/data/call-listening-types';

beforeEach(() => { db.calls.length = 0; });

describe('P1778 UAT: the call topic picker finds every story of yours, by text or tag', () => {
  it('lists all your public stories, not only the 10 newest, with their tags', async () => {
    const { topics } = await listEligibleRoundTopics('conv-1', 'user-1');
    const own = db.calls.find((c) => c.table === 'stories');
    expect(own?.limit).toBeGreaterThan(10);
    expect(own?.select).toContain('system_tags');
    expect(topics.find((t) => t.id === 's-st1')?.tags).toEqual(['conflict', 'st1', 'v3']);
  });

  it('search "st1" or "#st1" finds the station; text search still works; a part-tag does not', () => {
    const topics: EligibleRoundTopic[] = [
      { kind: 'story', id: 's-new', label: 'A recent story', tags: [] },
      { kind: 'story', id: 's-st1', label: 'I had a conflict with someone I know well', tags: ['st1', 'v3'] },
      { kind: 'story', id: 's-st10', label: 'Another story', tags: ['st10'] },
    ];
    render(<ListeningTopicPicker topics={topics} loading={false} selected={null} viewerId="u1" partnerId="u2" onSelect={() => {}} />);
    // P1857 D55: the list is always open, with no button to open it.
    expect(screen.queryByRole('button', { name: /Add a point or story/ })).toBeNull();
    const search = screen.getByTestId('listening-topic-search');
    for (const q of ['st1', '#ST1']) {
      fireEvent.change(search, { target: { value: q } });
      expect(screen.getByTestId('listening-topic-story-s-st1')).toBeTruthy();
      expect(screen.queryByTestId('listening-topic-story-s-new')).toBeNull();
      expect(screen.queryByTestId('listening-topic-story-s-st10')).toBeNull();
    }
    fireEvent.change(search, { target: { value: 'conflict' } });
    expect(screen.getByTestId('listening-topic-story-s-st1')).toBeTruthy();
  });
});
