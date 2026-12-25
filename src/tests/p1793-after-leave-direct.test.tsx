/** P1793: useAfterLeave with a direct call: Leave that keeps the call going, Rejoin by call id, and a lost connection. */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { emitChatResync, type ChatCall } from '@/app/data/chat-calls';
import { useAfterLeave, type AfterLeaveDirect } from '@/app/contexts/use-after-leave';
import type { DirectDeparture, DirectLeave } from '@/app/contexts/use-direct-leave';
import { chatCallRow, fakeCall } from './helpers/p1711-call-fakes';

const getRunningCall = vi.fn();
vi.mock('@/app/data/chat-calls', async (orig) => ({ ...(await orig<object>()), getRunningCall: (...a: unknown[]) => getRunningCall(...a) }));

type Props = { call: ReturnType<typeof fakeCall>; screenOpen: boolean; directCallId: string | null; running: ReadonlyMap<string, ChatCall>; outgoing?: unknown; incoming?: unknown };

/** The flow object as the provider passes it: the whole direct flow, a ring coming in included (the hook must ignore it). */
const directOf = (p: Props, leaveDirect: (departure: DirectDeparture) => DirectLeave, rejoinDirect: (...a: [string, string, boolean]) => void): AfterLeaveDirect => {
  const flow = { directCallId: p.directCallId, leaveDirect, rejoinDirect, outgoing: p.outgoing, incoming: p.incoming };
  return flow;
};

function mount(o: { leave?: DirectLeave; directCallId?: string | null; screenOpen?: boolean; call?: ReturnType<typeof fakeCall> } = {}) {
  const readChat = vi.fn();
  const startRoom = vi.fn().mockResolvedValue(undefined);
  const rejoinDirect = vi.fn();
  const leaveDirect = vi.fn((_departure: DirectDeparture) => o.leave ?? 'none');
  const dismiss = vi.fn();
  const base: Props = {
    call: o.call ?? fakeCall(), screenOpen: o.screenOpen ?? true,
    directCallId: o.directCallId === undefined ? 'X' : o.directCallId,
    running: new Map([['c1', chatCallRow({ id: 'X', conversationId: 'c1' })]]),
  };
  const hook = renderHook((p: Props) => useAfterLeave(p.call, p.running, readChat, startRoom, p.screenOpen, 'u1', 'c1', { current: 0 }, vi.fn(), directOf(p, leaveDirect, rejoinDirect), dismiss), { initialProps: base });
  return { hook, base, readChat, startRoom, rejoinDirect, dismiss, leaveDirect };
}
const inCall = (over = {}) => fakeCall({ status: 'in-call', muted: true, cameraOn: true, leave: vi.fn().mockResolvedValue(undefined), ...over });

describe('P1793 useAfterLeave: Leave in a one-on-one', () => {
  beforeEach(() => getRunningCall.mockReset().mockResolvedValue(chatCallRow({ id: 'X', conversationId: 'c1' })));

  // New (P1920): every red-button leave is a 'hang-up': a one-on-one ends for both, so no leave screen follows.
  it("P1920: leave({ afterLeave: true }) leaves the direct call by 'hang-up'; when that ended it there is no leave screen", async () => {
    const m = mount({ leave: 'ended' });
    m.hook.rerender({ ...m.base, call: inCall() });
    await act(async () => { await m.hook.result.current.leave({ afterLeave: true }); });
    expect(m.leaveDirect).toHaveBeenCalledTimes(1);
    expect(m.leaveDirect).toHaveBeenCalledWith('hang-up');
    expect(m.hook.result.current.left).toBeNull();
  });

  // Test context changed (P1920): 'left' now arises only for a join into a call answered on another device (D8), where the
  // press drops that join; the leave screen with Rejoin that follows is unchanged.
  it('left (the call goes on): the leave screen holds the call id', async () => {
    const m = mount({ leave: 'left' });
    m.hook.rerender({ ...m.base, call: inCall() });
    await act(async () => { await m.hook.result.current.leave({ afterLeave: true }); });
    expect(m.hook.result.current.left).toEqual({ conversationId: 'c1', muted: true, cameraOn: true, ended: false, directCallId: 'X', lost: false });
  });

  it('ended (nobody else there): no leave screen', async () => {
    const m = mount({ leave: 'ended' });
    m.hook.rerender({ ...m.base, call: inCall() });
    await act(async () => { await m.hook.result.current.leave({ afterLeave: true }); });
    expect(m.hook.result.current.left).toBeNull();
  });

  // P1793 (E2E, offline then Leave): an end missed while the chat channel was down is read again when it comes back.
  it('the chat channel coming back reads the left chat again; with no leave screen it reads nothing (control)', async () => {
    const m = mount({ leave: 'left' });
    act(() => emitChatResync());
    expect(m.readChat).not.toHaveBeenCalled();
    m.hook.rerender({ ...m.base, call: inCall() });
    await act(async () => { await m.hook.result.current.leave({ afterLeave: true }); });
    m.readChat.mockClear();
    act(() => emitChatResync());
    expect(m.readChat).toHaveBeenCalledWith('c1');
  });

  async function leftThen(running: unknown) {
    const m = mount({ leave: 'left' });
    m.hook.rerender({ ...m.base, call: inCall() });
    await act(async () => { await m.hook.result.current.leave({ afterLeave: true }); });
    getRunningCall.mockResolvedValue(running);
    await act(async () => { await m.hook.result.current.rejoin(); });
    return m;
  }

  it('Rejoin: the same call is running, so that call is rejoined, no new one started', async () => {
    const m = await leftThen(chatCallRow({ id: 'X', conversationId: 'c1' }));
    expect(m.rejoinDirect).toHaveBeenCalledWith('X', 'c1', true);
    expect(m.startRoom).not.toHaveBeenCalled();
  });
  it('Rejoin: a different call is running now, so this one has ended', async () => {
    const m = await leftThen(chatCallRow({ id: 'Y', conversationId: 'c1' }));
    expect(m.hook.result.current.left?.ended).toBe(true);
    expect(m.rejoinDirect).not.toHaveBeenCalled();
    expect(m.startRoom).not.toHaveBeenCalled();
  });
  it('Rejoin: no call is running, so it has ended', async () => {
    const m = await leftThen(null);
    expect(m.hook.result.current.left?.ended).toBe(true);
    expect(m.rejoinDirect).not.toHaveBeenCalled();
    expect(m.startRoom).not.toHaveBeenCalled();
  });

  it('ended follows running: a different call in the chat is ended, the same call is not', async () => {
    const m = mount({ leave: 'left' });
    m.hook.rerender({ ...m.base, call: inCall() });
    await act(async () => { await m.hook.result.current.leave({ afterLeave: true }); });
    m.hook.rerender({ ...m.base, running: new Map([['c1', chatCallRow({ id: 'Y', conversationId: 'c1' })]]) });
    expect(m.hook.result.current.left?.ended).toBe(true);
    m.hook.rerender({ ...m.base, running: new Map([['c1', chatCallRow({ id: 'X', conversationId: 'c1' })]]) });
    expect(m.hook.result.current.left?.ended).toBe(false);
  });
});

describe('P1793 useAfterLeave: a lost connection', () => {
  const lose = (m: ReturnType<typeof mount>, failure: 'connection_lost' | 'ended' = 'connection_lost') =>
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'failed', failure, muted: true, cameraOn: false }) });

  it('in the call, then connection_lost: the leave screen says lost, with the call id, and the end message is dismissed', () => {
    const m = mount({ call: fakeCall({ status: 'in-call', muted: true }) });
    lose(m);
    expect(m.hook.result.current.left).toMatchObject({ conversationId: 'c1', directCallId: 'X', lost: true, ended: false });
    expect(m.dismiss).toHaveBeenCalledTimes(1);
  });
  it('another failure shows no leave screen', () => {
    const m = mount({ call: fakeCall({ status: 'in-call' }) });
    lose(m, 'ended');
    expect(m.hook.result.current.left).toBeNull();
  });
  // Test changed (review round 1, Opus 4, Gemini 2): minimised, the lost call is kept for the call bar's Rejoin, and the
  // bar keeps its end message (no dismiss). It used to show nothing, which left no Rejoin anywhere.
  it('the screen closed: kept for the call bar, the end message stays', () => {
    const m = mount({ call: fakeCall({ status: 'in-call' }), screenOpen: false });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'failed', failure: 'connection_lost' }) });
    expect(m.hook.result.current.left).toMatchObject({ directCallId: 'X', lost: true });
    expect(m.dismiss).not.toHaveBeenCalled();
  });
  it('a new call starting forgets the leave screen (review round 1, Opus 6)', () => {
    const m = mount({ call: fakeCall({ status: 'in-call' }) });
    lose(m);
    expect(m.hook.result.current.left).not.toBeNull();
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'joining' }) });
    expect(m.hook.result.current.left).toBeNull();
  });
  it('a ring going out forgets a lost call kept while minimised (review round 2, Gemini 2)', () => {
    const m = mount({ call: fakeCall({ status: 'in-call' }), screenOpen: false });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'failed', failure: 'connection_lost' }) });
    expect(m.hook.result.current.left).not.toBeNull();
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'failed', failure: 'connection_lost' }), outgoing: { conversationId: 'c2' } });
    expect(m.hook.result.current.left).toBeNull();
  });
  // Test changed (review round 4, Gemini): round 3 asserted that an incoming ring forgets the kept lost call. That was
  // wrong: an incoming ring opens no screen, so forgetting it only took Rejoin off the bar beside a message still shown.
  it("a ring coming in keeps the lost call and the bar's Rejoin (review round 4)", () => {
    const m = mount({ call: fakeCall({ status: 'in-call' }), screenOpen: false });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'failed', failure: 'connection_lost' }) });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'failed', failure: 'connection_lost' }), incoming: { conversationId: 'c3' } });
    expect(m.hook.result.current.left).toMatchObject({ directCallId: 'X', lost: true });
  });
  it('Leave while a ring comes in still shows the leave screen (review round 4)', async () => {
    const m = mount({ leave: 'left' });
    const ring = { conversationId: 'c3' };
    m.hook.rerender({ ...m.base, call: inCall(), incoming: ring });
    await act(async () => { await m.hook.result.current.leave({ afterLeave: true }); });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'idle' }), incoming: ring });
    expect(m.hook.result.current.left).toMatchObject({ directCallId: 'X', lost: false });
  });
  it("Leave while this tab's own ring is out still shows the leave screen: only the ring starting forgets it", async () => {
    const m = mount({ leave: 'left' });
    const ring = { conversationId: 'c2' };
    m.hook.rerender({ ...m.base, call: inCall(), outgoing: ring });
    await act(async () => { await m.hook.result.current.leave({ afterLeave: true }); });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'idle' }), outgoing: ring });
    expect(m.hook.result.current.left).not.toBeNull();
  });
  it('a group call after a one-on-one: its lost connection offers no Rejoin to the one-on-one (review round 6)', () => {
    const m = mount({ call: fakeCall({ status: 'in-call' }) });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'in-call' }), directCallId: null });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'failed', failure: 'connection_lost' }), directCallId: null });
    expect(m.hook.result.current.left).toBeNull();
  });
  it('a group call (no direct call id): nothing shows', () => {
    const m = mount({ call: fakeCall({ status: 'in-call' }), directCallId: null });
    lose(m);
    expect(m.hook.result.current.left).toBeNull();
  });
});
