/** P1846: which thread a press opens while a draft is being made, read from the owner's own rows. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ answer: { data: null as unknown, error: null as unknown }, calls: [] as unknown[][] }));
vi.mock('@/lib/supabase', () => {
  const q: Record<string, unknown> = {};
  for (const name of ['select', 'in', 'limit']) q[name] = (...a: unknown[]) => { h.calls.push([name, ...a]); return q; };
  q.maybeSingle = async () => h.answer;
  return { supabase: { from: (t: string) => { h.calls.push(['from', t]); return q; } } };
});
import { getActiveClarifyThread } from '@/app/data/clarify-service';

beforeEach(() => { h.calls.length = 0; });

describe('P1846: the thread of the draft being made', () => {
  it('asks only for a queued or running draft, and answers its thread', async () => {
    h.answer = { data: { thread_root_id: 'root-9' }, error: null };
    expect(await getActiveClarifyThread()).toBe('root-9');
    expect(h.calls).toContainEqual(['from', 'clarify_drafts']);
    expect(h.calls).toContainEqual(['in', 'state', ['queued', 'running']]);
  });
  it('answers null when none is being made, and throws when the read fails', async () => {
    h.answer = { data: null, error: null };
    expect(await getActiveClarifyThread()).toBeNull();
    h.answer = { data: null, error: { message: 'denied' } };
    await expect(getActiveClarifyThread()).rejects.toThrow('denied');
  });
});
