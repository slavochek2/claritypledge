/**
 * P1711 review round 5s (Codex 1): Call and Cancel pressed again before the ring requests reply. The server keeps one
 * call per chat, so several stale ring replies can name the same call, and each one takes that call back. Before this
 * round each sent its own cancel (sendEnding replaced the record and stopped only the earlier retries); now a call whose
 * cancel or expiry is already out is not sent another.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  respondCall: vi.fn(),
  respondCallOnUnload: vi.fn(),
}));

vi.mock('@/app/data/chat-calls', () => ({
  respondCall: (...a: unknown[]) => h.respondCall(...a),
  respondCallOnUnload: (...a: unknown[]) => h.respondCallOnUnload(...a),
}));

import { endOnUnload, sendEnding, withdraw, type Ending, type Outgoing } from '@/app/contexts/direct-call-shared';
import { endMineOnUnload } from '@/app/contexts/use-call-unload';

const ringing = { ok: true, status: 'ended', state: { call: { id: 'call1' } } };
const sent = (action: string) => h.respondCall.mock.calls.filter(([id, a]) => id === 'call1' && a === action);
const unloads = (action: string) => h.respondCallOnUnload.mock.calls.filter(([id, a]) => id === 'call1' && a === action);

describe('P1711 round 5s: a call taken back twice while its cancel is out', () => {
  let release: (v: unknown) => void;
  beforeEach(() => {
    vi.useFakeTimers();
    h.respondCall.mockReset().mockImplementation(() => new Promise((r) => (release = r)));
    h.respondCallOnUnload.mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => vi.useRealTimers());

  it('sends one cancel for two stale ring replies naming the same call', async () => {
    const ending: Ending = new Map();
    const first = withdraw('call1', ending);
    const second = withdraw('call1', ending);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent('cancel')).toHaveLength(1);
    release(ringing);
    await Promise.all([first, second]);
    expect(sent('cancel')).toHaveLength(1);
    expect(ending.size).toBe(0);
  });

  it('a page close with that cancel still out sends it once more and one hang-up, not once per stale reply', async () => {
    const ending: Ending = new Map();
    void withdraw('call1', ending);
    void withdraw('call1', ending);
    void withdraw('call1', ending);
    await vi.advanceTimersByTimeAsync(0);
    await endOnUnload('token', ending);
    expect(sent('cancel')).toHaveLength(1);
    expect(unloads('cancel')).toHaveLength(1);
    expect(unloads('hang_up')).toHaveLength(1);
  });

  // Review round 5t (Gemini 1): an expiry sent a little early (the client's clock ahead of the server's) is a no-op on the
  // server, which answers "ringing"; a Cancel pressed while it is out must still send the cancel, or the call rings on.
  it('a Cancel while the expiry of that call is out still sends the cancel', async () => {
    const ending: Ending = new Map();
    void sendEnding(ending, 'call1', 'expire');
    await vi.advanceTimersByTimeAsync(0);
    expect(sent('expire')).toHaveLength(1);
    void withdraw('call1', ending);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent('cancel')).toHaveLength(1);
  });

  // Review round 5t (Codex 2): in a hidden tab a call handed on to a newer ring stays recorded until the tab is shown, and
  // the newer ring's reply can name that same call (one call per chat), so the ring and the handed-on record name one call.
  it('a page close sends one cancel for a call that both the ring and the handed-on record name', async () => {
    const out: Outgoing = { conversationId: 'conv1', video: false, callId: 'call1', phase: 'ringing', refusal: null };
    await endMineOnUnload('token', new Map(), out, { id: 'call1', conversationId: 'conv1', unanswered: true, startedAt: '2026-01-01T00:00:00Z' });
    expect(unloads('cancel')).toHaveLength(1);
    expect(unloads('hang_up')).toHaveLength(0);
  });

  it('and still cancels the handed-on call when the ring is not one it sends a cancel for', async () => {
    const out: Outgoing = { conversationId: 'conv1', video: false, callId: 'call1', phase: 'no_answer', refusal: null };
    await endMineOnUnload('token', new Map(), out, { id: 'call1', conversationId: 'conv1', unanswered: true, startedAt: '2026-01-01T00:00:00Z' });
    expect(unloads('cancel')).toHaveLength(1);
    // Review round 5u (Gemini 3, Codex 3): the cancel also ends a late answer to it (it means hang up then), so no hang-up.
    expect(unloads('hang_up')).toHaveLength(0);
  });

  // Review round 5u (Codex 2): after an early expiry, Call pressed again can return that same call, still ringing, while
  // the expiry is out. An expiry sent early changes nothing, so the ring on screen is cancelled too.
  it('a page close cancels a ring whose expiry is still out', async () => {
    const ending: Ending = new Map();
    void sendEnding(ending, 'call1', 'expire');
    await vi.advanceTimersByTimeAsync(0);
    const out: Outgoing = { conversationId: 'conv1', video: false, callId: 'call1', phase: 'ringing', refusal: null };
    await endMineOnUnload('token', ending, out, null);
    expect(unloads('cancel')).toHaveLength(1);
    // Review round 5w (Codex 2), assertions added: the cancel alone ends it, so the expiry is not sent again nor hung up.
    expect(unloads('expire')).toHaveLength(0);
    expect(unloads('hang_up')).toHaveLength(0);
  });

  // Review round 5v (Gemini 4): the same holds for a call handed on that may still ring, with no ring on screen.
  it('a page close cancels a handed-on call whose expiry is still out', async () => {
    const ending: Ending = new Map();
    void sendEnding(ending, 'call1', 'expire');
    await vi.advanceTimersByTimeAsync(0);
    await endMineOnUnload('token', ending, null, { id: 'call1', conversationId: 'conv1', unanswered: true, startedAt: '2026-01-01T00:00:00Z' });
    expect(unloads('cancel')).toHaveLength(1);
    // Review round 5w (Codex 2), assertions added: as for the ring, one request for that call.
    expect(unloads('expire')).toHaveLength(0);
    expect(unloads('hang_up')).toHaveLength(0);
  });

  // Review round 5x (Gemini 1): No answer still on screen once its expiry has replied (or the call ended as missed) has
  // nothing to end: a page close sends no hang-up, which the server would refuse for a call never answered.
  it('a page close on No answer whose expiry has replied sends nothing for that call', async () => {
    const out: Outgoing = { conversationId: 'conv1', video: false, callId: 'call1', phase: 'no_answer', refusal: null };
    await endMineOnUnload('token', new Map(), out, null);
    expect(h.respondCallOnUnload).not.toHaveBeenCalled();
  });
  it('control: with its expiry still out, the call is ended with the page (the expiry again, and a hang-up)', async () => {
    const ending: Ending = new Map();
    void sendEnding(ending, 'call1', 'expire');
    await vi.advanceTimersByTimeAsync(0);
    const out: Outgoing = { conversationId: 'conv1', video: false, callId: 'call1', phase: 'no_answer', refusal: null };
    await endMineOnUnload('token', ending, out, null);
    expect(unloads('expire')).toHaveLength(1);
    expect(unloads('hang_up')).toHaveLength(1);
  });

  // Review round 5x (Codex 1): the newer ring joined the handed-on call (connectTo marks it this tab's at once) and the
  // page closes before the effect that lets go of the record runs: that call is hung up once, not also cancelled.
  it('a page close sends one hang-up for a handed-on call this tab has just joined', async () => {
    await endMineOnUnload('token', new Map(), null, { id: 'call1', conversationId: 'conv1', unanswered: true, startedAt: '2026-01-01T00:00:00Z' }, 'call1');
    expect(unloads('cancel')).toHaveLength(0);
    expect(unloads('hang_up')).toHaveLength(1);
  });

  it('a later withdraw, once the first cancel has its reply, is sent (a record is not kept past its reply)', async () => {
    const ending: Ending = new Map();
    const first = withdraw('call1', ending);
    await vi.advanceTimersByTimeAsync(0);
    release(ringing);
    await first;
    void withdraw('call1', ending);
    await vi.advanceTimersByTimeAsync(0);
    expect(sent('cancel')).toHaveLength(2);
  });
});
