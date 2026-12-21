/**
 * @file p1857-round7-shared-by.test.ts
 * @description P1857 round 7, D94 (found by the walk): the choice's "In this chat" holds what others shared here. What only
 * you shared in the chat is yours, under "Your stories" and "Your points"; something both you and another person shared is
 * "In this chat".
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@/lib/supabase', () => {
  const chain = (table: string) => {
    let read = table;
    const q: Record<string, unknown> = {};
    for (const m of ['in', 'order', 'limit', 'select', 'is']) q[m] = () => q;
    q.eq = (col: string) => {
      if (table === 'stories' && col === 'author_id') read = 'own_stories';
      if (table === 'point_positions' && col === 'points.visibility') read = 'own_points';
      return q;
    };
    q.then = (res: (v: unknown) => unknown) => {
      if (table === 'stories' && read === 'stories') read = 'chat_stories';
      const rows: Record<string, unknown[]> = {
        chat_messages: [
          { attachment_kind: 'point', attachment_id: 'p-mine', author_id: 'u1' },
          { attachment_kind: 'story', attachment_id: 's-mine', author_id: 'u1' },
          { attachment_kind: 'story', attachment_id: 's-theirs', author_id: 'u2' },
          { attachment_kind: 'story', attachment_id: 's-both', author_id: 'u1' },
          { attachment_kind: 'story', attachment_id: 's-both', author_id: 'u2' },
        ],
        point_positions: [{ point_id: 'p-mine' }],
        points: [{ id: 'p-mine', statement: 'A point I shared', visibility: 'public', tags: [], system_tags: [] }],
        chat_stories: ['s-mine', 's-theirs', 's-both'].map((id) => ({ id, content: `Story ${id}`, tags: [], system_tags: [] })),
        own_stories: [{ id: 's-mine', content: 'Story s-mine', tags: [], system_tags: [] }],
        own_points: [],
      };
      return Promise.resolve({ data: rows[read] ?? [], error: null }).then(res);
    };
    return q;
  };
  return { supabase: { from: chain, rpc: vi.fn() } };
});

import { listEligibleRoundTopics } from '@/app/data/call-listening-topics';

describe('D94: who shared it decides its heading', () => {
  it('yours when only you shared it, "In this chat" when someone else did', async () => {
    const { topics, failed } = await listEligibleRoundTopics('conv', 'u1');
    expect(failed).toBe(false);
    const from = Object.fromEntries(topics.map((t) => [t.id, t.from]));
    expect(from).toEqual({ 'p-mine': 'own', 's-mine': 'own', 's-theirs': 'chat', 's-both': 'chat' });
    expect(topics.filter((t) => t.id === 's-mine')).toHaveLength(1); // in the chat and among your stories: listed once
  });
});
