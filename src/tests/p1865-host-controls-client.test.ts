/**
 * P1865: the client API of the host's controls (one request per press, no retry), the pass refusal 'removed', and the
 * removed person's screen: the sentence about the host shows only when the server confirmed it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

const invoke = vi.fn();
const rpc = vi.fn();
const getSession = vi.fn();
vi.mock('@/lib/supabase', () => ({
  supabase: {
    auth: { getSession: (...a: unknown[]) => getSession(...a) },
    functions: { invoke: (...a: unknown[]) => invoke(...a) },
    rpc: (...a: unknown[]) => rpc(...a),
  },
}));

import { hostAct, readHostView, readRemovedMe } from '@/lib/calls/host-controls';
import { PASS_REFUSALS, refusalOf } from '@/lib/calls/call-pass';
import { ROOM_CALL_COPY, endMessage } from '@/app/pages/chat/call/call-room-copy';
import { useConfirmRemoval } from '@/app/contexts/use-removed-by-host';

const answered = (status: number, body: unknown) => ({ data: null, error: { context: new Response(JSON.stringify(body), { status }) } });

beforeEach(() => {
  invoke.mockReset();
  rpc.mockReset();
  getSession.mockReset();
  getSession.mockResolvedValue({ data: { session: { access_token: 'jwt' } } });
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
});
afterEach(() => vi.restoreAllMocks());

describe('hostAct', () => {
  it('posts the contract body once, with the person\'s own token, and never a chat id', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    expect(await hostAct({ action: 'mute', callId: 'c1', target: 'u1' })).toEqual({ outcome: 'ok', guest: false });
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(invoke).toHaveBeenCalledWith('call-pass', { body: { action: 'mute', callId: 'c1', target: 'u1' }, headers: { Authorization: 'Bearer jwt' } });
    expect(JSON.stringify(invoke.mock.calls[0])).not.toContain('conversationId');
  });

  it('mute all carries no target', async () => {
    invoke.mockResolvedValue({ data: { ok: true }, error: null });
    await hostAct({ action: 'mute_all', callId: 'c1', target: 'ignored' });
    expect(invoke.mock.calls[0]![1].body).toEqual({ action: 'mute_all', callId: 'c1' });
  });

  it('a removed guest is reported as a guest', async () => {
    invoke.mockResolvedValue({ data: { ok: true, guest: true }, error: null });
    expect(await hostAct({ action: 'remove', callId: 'c1', target: 'g1' })).toEqual({ outcome: 'ok', guest: true });
  });

  it('403 not_host, 502 partial and every other failure are told apart; none is retried', async () => {
    invoke.mockResolvedValueOnce(answered(403, { error: 'refused', reason: 'not_host' }));
    expect((await hostAct({ action: 'mute', callId: 'c', target: 't' })).outcome).toBe('not_host');
    invoke.mockResolvedValueOnce(answered(502, { error: 'partial' }));
    expect((await hostAct({ action: 'mute_all', callId: 'c' })).outcome).toBe('partial');
    invoke.mockResolvedValueOnce(answered(500, { error: 'failed' }));
    expect((await hostAct({ action: 'remove', callId: 'c', target: 't' })).outcome).toBe('failed');
    invoke.mockResolvedValueOnce(answered(403, { error: 'refused', reason: 'something else' }));
    expect((await hostAct({ action: 'remove', callId: 'c', target: 't' })).outcome).toBe('failed');
    invoke.mockRejectedValueOnce(new Error('network'));
    expect((await hostAct({ action: 'mute', callId: 'c', target: 't' })).outcome).toBe('failed');
    expect(invoke).toHaveBeenCalledTimes(5);
  });

  it('signed out sends nothing', async () => {
    getSession.mockResolvedValue({ data: { session: null } });
    expect((await hostAct({ action: 'mute', callId: 'c', target: 't' })).outcome).toBe('failed');
    expect(invoke).not.toHaveBeenCalled();
  });
});

describe('readHostView and readRemovedMe', () => {
  it('reads the host view and the removed names', async () => {
    rpc.mockResolvedValue({ data: { is_host: true, removed: [{ id: 'r1', name: 'Rae' }] }, error: null });
    expect(await readHostView('c1')).toEqual({ isHost: true, removed: [{ id: 'r1', name: 'Rae' }] });
    expect(rpc).toHaveBeenCalledWith('chat_call_host_view', { p_call: 'c1' });
  });

  it('an error, or a person who is not the host, reads as not the host', async () => {
    rpc.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await readHostView('c1')).toEqual({ isHost: false, removed: [] });
    rpc.mockResolvedValueOnce({ data: { is_host: false, removed: [{ id: 'r1', name: 'Rae' }] }, error: null });
    expect(await readHostView('c1')).toEqual({ isHost: false, removed: [] });
    rpc.mockRejectedValueOnce(new Error('network'));
    expect((await readHostView('c1')).isHost).toBe(false);
  });

  it('removed-me is true only on a true answer', async () => {
    rpc.mockResolvedValueOnce({ data: true, error: null });
    expect(await readRemovedMe('c1')).toBe(true);
    expect(rpc).toHaveBeenCalledWith('chat_call_removed_me', { p_call: 'c1' });
    rpc.mockResolvedValueOnce({ data: false, error: null });
    expect(await readRemovedMe('c1')).toBe(false);
    rpc.mockResolvedValueOnce({ data: true, error: { message: 'x' } });
    expect(await readRemovedMe('c1')).toBe(false);
    rpc.mockRejectedValueOnce(new Error('network'));
    expect(await readRemovedMe('c1')).toBe(false);
  });
});

describe('the pass refusal removed', () => {
  it('is a known refusal, read from a 403 body', async () => {
    expect(PASS_REFUSALS).toContain('removed');
    expect(await refusalOf({ context: new Response(JSON.stringify({ error: 'refused', reason: 'removed' }), { status: 403 }) })).toBe('removed');
  });
});

describe('the removed person\'s screen', () => {
  it('says the host removed them only when the server confirmed it', () => {
    expect(endMessage('removed', null, false, true)).toBe(ROOM_CALL_COPY.removedByHost);
    expect(ROOM_CALL_COPY.removedByHost).toBe('You were removed from the call. Only the host can let you back in.');
  });

  it('a removal that was not confirmed keeps today\'s message, whatever else is known', () => {
    expect(endMessage('removed', null)).toBe('You were removed from the call.');
    expect(endMessage('removed', null, false, false)).not.toContain('Only the host');
    expect(endMessage('removed', 'hour', false, false)).not.toContain('Only the host');
    expect(endMessage('connection_lost', null, false, true)).not.toContain('Only the host');
    // P1892: a host removal near this person's own end arrives as own_time_over; the server's word still wins.
    expect(endMessage('own_time_over', null, false, true)).toBe(ROOM_CALL_COPY.removedByHost);
    expect(endMessage('own_time_over', null, false, false)).toBe(ROOM_CALL_COPY.ends.own_time_over);
  });

  it('after an end with failure removed: one read for the call; true is told, false and an error are not', async () => {
    const set = vi.fn();
    const ref = { current: 'call-1' as string | null };
    rpc.mockResolvedValueOnce({ data: true, error: null });
    renderHook(() => useConfirmRemoval('failed', 'removed', ref, set));
    await waitFor(() => expect(set).toHaveBeenCalledWith(true));
    expect(rpc).toHaveBeenCalledTimes(1);

    const none = vi.fn();
    rpc.mockResolvedValueOnce({ data: false, error: null });
    renderHook(() => useConfirmRemoval('failed', 'removed', ref, none));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(2));
    rpc.mockRejectedValueOnce(new Error('network'));
    renderHook(() => useConfirmRemoval('failed', 'removed', ref, none));
    await waitFor(() => expect(rpc).toHaveBeenCalledTimes(3));
    await Promise.resolve();
    expect(none, 'a removal the server did not confirm never reaches the screen').not.toHaveBeenCalled();
  });

  it('P1892: a removal read as own_time_over is checked too, and the server\'s yes is told', async () => {
    const set = vi.fn();
    rpc.mockResolvedValueOnce({ data: true, error: null });
    renderHook(() => useConfirmRemoval('failed', 'own_time_over', { current: 'call-1' }, set));
    await waitFor(() => expect(set).toHaveBeenCalledWith(true));
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('reads nothing for any other end, with no call id, or while the page is hidden', async () => {
    const set = vi.fn();
    const ref = { current: 'call-1' as string | null };
    renderHook(() => useConfirmRemoval('failed', 'connection_lost', ref, set));
    renderHook(() => useConfirmRemoval('failed', 'ended', ref, set));
    renderHook(() => useConfirmRemoval('in-call', null, ref, set));
    renderHook(() => useConfirmRemoval('failed', 'removed', { current: null }, set));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    renderHook(() => useConfirmRemoval('failed', 'removed', ref, set));
    await Promise.resolve();
    expect(rpc).not.toHaveBeenCalled();
    expect(set).not.toHaveBeenCalled();
  });

  it('an answer for a call that is no longer the call is dropped', async () => {
    const set = vi.fn();
    const ref = { current: 'call-1' as string | null };
    let answer!: (v: unknown) => void;
    rpc.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    renderHook(() => useConfirmRemoval('failed', 'removed', ref, set));
    ref.current = 'call-2';
    answer({ data: true, error: null });
    await new Promise((r) => setTimeout(r, 0));
    expect(set).not.toHaveBeenCalled();
  });
});
