/**
 * P1733: the client calls for the topic list: "Show 5 more" answers (values, never throws) and picking a topic. supabase and the list-return cache
 * are mocked.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({ rpc: vi.fn(), invoke: vi.fn(), clear: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: m.rpc, functions: { invoke: m.invoke } } }));
vi.mock('@/lib/list-return-cache', () => ({ clearListReturnCache: m.clear }));

import { invokeClarifyTopicsMore, pickClarifyTopic } from '@/app/data/clarify-topics-service';

beforeEach(() => { m.rpc.mockReset(); m.invoke.mockReset(); m.clear.mockReset(); });

describe('invokeClarifyTopicsMore', () => {
  it.each(['done', 'exhausted', 'cap_reached', 'running', 'capped'])('answers %s when the function says so', async (state) => {
    m.invoke.mockResolvedValue({ data: { state }, error: null });
    expect(await invokeClarifyTopicsMore('set1')).toBe(state);
    expect(m.invoke).toHaveBeenCalledWith('clarify-draft', { body: { topic_set_id: 'set1' } });
  });

  it('a 429 answer is capped', async () => {
    m.invoke.mockResolvedValue({ data: null, error: { context: { status: 429 } } });
    expect(await invokeClarifyTopicsMore('set1')).toBe('capped');
  });

  it.each([502, 503])('a %i answer is failed', async (status) => {
    m.invoke.mockResolvedValue({ data: null, error: { context: { status } } });
    expect(await invokeClarifyTopicsMore('set1')).toBe('failed');
  });

  it('a call that throws is failed, not thrown', async () => {
    m.invoke.mockRejectedValue(new Error('network'));
    expect(await invokeClarifyTopicsMore('set1')).toBe('failed');
  });

  it('an unknown state is failed', async () => {
    m.invoke.mockResolvedValue({ data: { state: 'weird' }, error: null });
    expect(await invokeClarifyTopicsMore('set1')).toBe('failed');
  });

  it('clears the list-return cache after the call', async () => {
    m.invoke.mockResolvedValue({ data: { state: 'done' }, error: null });
    await invokeClarifyTopicsMore('set1');
    expect(m.clear).toHaveBeenCalledTimes(1);
  });
});

describe('pickClarifyTopic', () => {
  it('maps started, open and busy', async () => {
    m.rpc.mockResolvedValueOnce({ data: { status: 'started', draft_id: 'd1' }, error: null });
    expect(await pickClarifyTopic('t1')).toEqual({ status: 'started', draftId: 'd1' });
    expect(m.rpc).toHaveBeenCalledWith('clarify_topic_pick', { p_topic: 't1' });
    m.rpc.mockResolvedValueOnce({ data: { status: 'open', draft_id: 'd2' }, error: null });
    expect(await pickClarifyTopic('t1')).toEqual({ status: 'open', draftId: 'd2' });
    m.rpc.mockResolvedValueOnce({ data: { status: 'busy' }, error: null });
    expect(await pickClarifyTopic('t1')).toEqual({ status: 'busy' });
  });

  it('throws on an rpc error', async () => {
    m.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(pickClarifyTopic('t1')).rejects.toThrow('clarify_topic_pick failed: boom');
  });

  it('throws on an unexpected answer (started without a draft id)', async () => {
    m.rpc.mockResolvedValue({ data: { status: 'started' }, error: null });
    await expect(pickClarifyTopic('t1')).rejects.toThrow('unexpected answer');
  });

  it('clears the list-return cache, also when the rpc failed', async () => {
    m.rpc.mockResolvedValueOnce({ data: { status: 'busy' }, error: null });
    await pickClarifyTopic('t1');
    expect(m.clear).toHaveBeenCalledTimes(1);
    m.rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    await expect(pickClarifyTopic('t1')).rejects.toThrow();
    expect(m.clear).toHaveBeenCalledTimes(2);
  });
});
