/**
 * @file p1711-chat-call-end-resync.test.ts
 * @description P1711 review round 1 (Codex 16): a group or event call that ended with nobody connected takes its start
 * line back with a DELETE the chat channel does not deliver, so the end of a group call re-reads the list and the open
 * chat. Controls: a direct call's end (it has a ring deadline; its call line arrives as an INSERT), a group call's start,
 * and a group call ending while the tab is hidden (it re-reads when shown) do not re-read.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (payload: { eventType: string; new: Record<string, unknown> }) => void;
const h = vi.hoisted(() => ({ handlers: new Map<string, Handler>(), status: null as ((s: string) => void) | null }));

vi.mock('@/lib/supabase', () => {
  const channel = {
    on: (_kind: string, filter: { table: string; event: string }, fn: Handler) => {
      h.handlers.set(`${filter.table}:${filter.event}`, fn);
      return channel;
    },
    // Review round 2 (Gemini 7, GLM 4): the status callback is kept so a test can drive SUBSCRIBED and CHANNEL_ERROR.
    subscribe: (cb?: (s: string) => void) => { h.status = cb ?? null; return channel; },
  };
  return { supabase: { channel: () => channel, removeChannel: vi.fn() } };
});

import { subscribeToChat } from '@/app/data/chat-service';
import { onChatResync } from '@/app/data/chat-calls';

const callRow = (over: Record<string, unknown> = {}) => ({
  id: 'call-1', conversation_id: 'g1', started_at: '2026-11-25T10:00:00Z', ends_at: '2026-11-25T11:00:00Z',
  ended_at: null, end_reason: null, ring_until: null, ...over,
});
const deliver = (eventType: string, row: Record<string, unknown>) => h.handlers.get('chat_calls:*')?.({ eventType, new: row });

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
}

let resync: ReturnType<typeof vi.fn<() => void>>;
beforeEach(() => {
  h.handlers.clear();
  resync = vi.fn();
  subscribeToChat(() => {}, () => {}, resync);
});
afterEach(() => setVisibility('visible'));

describe('P1711 chat channel: a group call end re-reads the chat', () => {
  it('a group call that ends re-reads the list and the open chat once', () => {
    deliver('UPDATE', callRow({ ended_at: '2026-11-25T10:01:00Z', end_reason: 'empty' }));
    expect(resync).toHaveBeenCalledTimes(1);
  });

  it('control: a direct call that ends (it has a ring deadline) does not re-read', () => {
    deliver('UPDATE', callRow({ ring_until: '2026-11-25T10:00:45Z', ended_at: '2026-11-25T10:01:00Z', end_reason: 'missed' }));
    expect(resync).not.toHaveBeenCalled();
  });

  it('control: a group call starting does not re-read', () => {
    deliver('INSERT', callRow());
    expect(resync).not.toHaveBeenCalled();
  });

  it('control: a group call that ends while the tab is hidden does not re-read (the tab re-reads when shown)', () => {
    setVisibility('hidden');
    deliver('UPDATE', callRow({ ended_at: '2026-11-25T10:01:00Z', end_reason: 'empty' }));
    expect(resync).not.toHaveBeenCalled();
  });
});

describe('P1711 chat channel: review round 2', () => {
  // Gemini 6: a later UPDATE of a call already ended (or the same end delivered again) does not re-read a second time.
  it('the same group call ending twice re-reads once', () => {
    const ended = callRow({ ended_at: '2026-11-25T10:01:00Z', end_reason: 'empty' });
    deliver('UPDATE', ended);
    deliver('UPDATE', { ...ended, people: 0 });
    expect(resync).toHaveBeenCalledTimes(1);
  });

  it('control: two different group calls ending re-read once each', () => {
    deliver('UPDATE', callRow({ ended_at: '2026-11-25T10:01:00Z', end_reason: 'empty' }));
    deliver('UPDATE', callRow({ id: 'call-2', ended_at: '2026-11-25T10:02:00Z', end_reason: 'empty' }));
    expect(resync).toHaveBeenCalledTimes(2);
  });

  // Gemini 7, GLM 4: every (re)subscribe re-reads the chat and the person's calls (D20); another status does neither.
  it('SUBSCRIBED re-reads the chat and announces a calls resync', () => {
    const heard = vi.fn();
    const off = onChatResync(heard);
    h.status?.('SUBSCRIBED');
    off();
    expect(resync).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it('control: CHANNEL_ERROR and TIMED_OUT re-read nothing', () => {
    const heard = vi.fn();
    const off = onChatResync(heard);
    h.status?.('CHANNEL_ERROR');
    h.status?.('TIMED_OUT');
    off();
    expect(resync).not.toHaveBeenCalled();
    expect(heard).not.toHaveBeenCalled();
  });
});
