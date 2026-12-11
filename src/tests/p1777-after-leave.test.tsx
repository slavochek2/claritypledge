/**
 * P1777 D3: the screen after pressing Leave. Words, Rejoin (until the call has ended), the way back; it stays until the
 * person acts (no timer), and belongs to the call screen, not to the call's idle state.
 */
import { act, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { ChatCall } from '@/app/data/chat-calls';
import { useAfterLeave } from '@/app/contexts/use-after-leave';
import { AfterLeaveActions } from '@/app/components/calls/AfterLeaveActions';
import { AFTER_LEAVE_COPY, screenModel } from '@/app/components/calls/call-screen-model';
import { chatCallRow, fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const getRunningCall = vi.fn();
vi.mock('@/app/data/chat-calls', async (orig) => ({ ...(await orig<object>()), getRunningCall: (...a: unknown[]) => getRunningCall(...a) }));

const eventChat = { conversationId: 'c1', kind: 'event', event: { title: 'Sunday hike', slug: 'sunday hike/1' } } as unknown as ChatSummary;
const groupChat = { conversationId: 'c1', kind: 'group', org: { name: 'Book club' } } as unknown as ChatSummary;
const left = (over: Record<string, unknown> = {}) => ({ conversationId: 'c1', muted: false, cameraOn: false, ended: false, directCallId: null, lost: false, ...over });

describe('P1777 screenModel: mode left', () => {
  it('an event chat: "You left the meeting"', () => {
    const m = screenModel(fakeCtx({ left: left() }), [eventChat], 0)!;
    expect(m.mode).toBe('left');
    expect(m.message).toBe('You left the meeting');
    expect(m.conversationId).toBe('c1');
  });

  it('any other chat: "You left the call"', () => {
    expect(screenModel(fakeCtx({ left: left() }), [groupChat], 0)!.message).toBe('You left the call');
    expect(screenModel(fakeCtx({ left: left() }), [], 0)!.message).toBe('You left the call');
  });

  it('left.ended: the existing end messages', () => {
    expect(screenModel(fakeCtx({ left: left({ ended: true }) }), [eventChat], 0)!.message).toBe('This meeting has ended.');
    expect(screenModel(fakeCtx({ left: left({ ended: true }) }), [groupChat], 0)!.message).toBe('This call has ended.');
    expect(AFTER_LEAVE_COPY.meetingEnded).toBe('This meeting has ended.');
  });

  it('a call that is busy again (Rejoin pressed) is not the left screen', () => {
    const ctx = fakeCtx({ left: left(), call: fakeCall({ status: 'joining' }), conversationId: 'c1' });
    expect(screenModel(ctx, [groupChat], 0)!.mode).not.toBe('left');
  });

  it('control: idle with no left and no failure shows nothing', () => {
    expect(screenModel(fakeCtx(), [groupChat], 0)).toBeNull();
  });

  it('every other ending keeps its own screen (failed, with no left set)', () => {
    const ctx = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'failed', failure: 'connection_lost' }) });
    expect(screenModel(ctx, [groupChat], 0)!.mode).toBe('ended');
  });
});

describe('P1777 AfterLeaveActions', () => {
  const view = (ctx: ReturnType<typeof fakeCtx>, chats: ChatSummary[], goToChat = vi.fn()) => {
    const model = screenModel(ctx, chats, 0)!;
    return { goToChat, ...render(<MemoryRouter><AfterLeaveActions ctx={ctx} model={model} goToChat={goToChat} /></MemoryRouter>) };
  };

  it('Rejoin is there while the call runs, and pressing it calls ctx.rejoin', () => {
    const ctx = fakeCtx({ left: left() });
    view(ctx, [groupChat]);
    fireEvent.click(screen.getByRole('button', { name: 'Rejoin' }));
    expect(ctx.rejoin).toHaveBeenCalledTimes(1);
  });

  it('no Rejoin once the call has ended', () => {
    view(fakeCtx({ left: left({ ended: true }) }), [groupChat]);
    expect(screen.queryByRole('button', { name: 'Rejoin' })).toBeNull();
    expect(screen.getByTestId('call-left-back')).toBeTruthy();
  });

  it('an event chat shows "Back to event" linking to /events/<slug>', () => {
    const ctx = fakeCtx({ left: left() });
    view(ctx, [eventChat]);
    const link = screen.getByRole('link', { name: 'Back to event' });
    expect(link.getAttribute('href')).toBe(`/events/${encodeURIComponent('sunday hike/1')}`);
    fireEvent.click(link);
    expect(ctx.closeLeft).toHaveBeenCalled();
  });

  it('another chat goes back to the chat and closes the screen', () => {
    const ctx = fakeCtx({ left: left() });
    const { goToChat } = view(ctx, [groupChat]);
    expect(screen.queryByRole('link', { name: 'Back to event' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Back to chat' }));
    expect(ctx.closeLeft).toHaveBeenCalled();
    expect(goToChat).toHaveBeenCalledTimes(1);
    expect(String(goToChat.mock.calls[0]![0])).toContain('c1');
  });

  it('renders nothing outside the left mode', () => {
    const ctx = fakeCtx();
    const { container } = render(
      <MemoryRouter><AfterLeaveActions ctx={ctx} model={{ mode: 'group', conversationId: 'c1', chat: groupChat, name: 'x', direct: false, status: '', message: null }} goToChat={vi.fn()} /></MemoryRouter>,
    );
    expect(container.innerHTML).toBe('');
  });
});

describe('P1777 useAfterLeave', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getRunningCall.mockReset().mockResolvedValue(chatCallRow({ conversationId: 'c1' }));
  });
  afterEach(() => vi.useRealTimers());

  type Props = { screenOpen: boolean; account: string | null; running: ReadonlyMap<string, ChatCall>; call: ReturnType<typeof fakeCall> };
  function mount(over: Partial<Props> = {}) {
    const readChat = vi.fn();
    const startRoom = vi.fn().mockResolvedValue(undefined);
    const toggleCamera = vi.fn().mockResolvedValue(undefined);
    const base: Props = {
      screenOpen: true, account: 'u1', running: new Map([['c1', chatCallRow({ conversationId: 'c1' })]]),
      call: fakeCall({ toggleCamera }), ...over,
    };
    const attempt = { current: 0 };
    // Test changed (P1793): useAfterLeave takes the direct flow's part; a group call has no direct call.
    const noDirect = { directCallId: null, leaveDirect: vi.fn(() => 'none' as const), rejoinDirect: vi.fn() };
    const hook = renderHook((p: Props) => useAfterLeave(p.call, p.running, readChat, startRoom, p.screenOpen, p.account, 'c1', attempt, vi.fn(), noDirect, vi.fn()), { initialProps: base });
    return { hook, readChat, startRoom, toggleCamera, base };
  }

  /** The person presses Leave on the call screen while in the call, muted and camera as given; then the call is as before. */
  async function leaveWith(m: ReturnType<typeof mount>, muted: boolean, cameraOn: boolean, afterLeave = true) {
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'in-call', muted, cameraOn, leave: vi.fn().mockResolvedValue(undefined) }) });
    await act(async () => { await m.hook.result.current.leave({ afterLeave }); });
    m.hook.rerender(m.base);
  }

  it('Leave on the call screen shows the screen, reads the chat once, and Rejoin starts the same call with the mute as it was', async () => {
    const m = mount();
    const { hook, readChat, startRoom } = m;
    await leaveWith(m, true, false);
    expect(hook.result.current.left).toEqual({ conversationId: 'c1', muted: true, cameraOn: false, ended: false, directCallId: null, lost: false });
    expect(readChat).toHaveBeenCalledWith('c1');
    await act(async () => { await hook.result.current.rejoin(); });
    expect(startRoom).toHaveBeenCalledWith('c1', { muted: true });
    expect(hook.result.current.left).toBeNull();
  });

  it('cameraOn was true: toggleCamera is called once, only when the status becomes in-call', async () => {
    const toggleCamera = vi.fn().mockResolvedValue(undefined);
    const idle = fakeCall({ status: 'idle', toggleCamera });
    const m = mount({ call: idle });
    const { hook, base } = m;
    await leaveWith(m, false, true);
    await act(async () => { await hook.result.current.rejoin(); });
    expect(toggleCamera).not.toHaveBeenCalled();
    hook.rerender({ ...base, call: fakeCall({ status: 'joining', toggleCamera }) });
    expect(toggleCamera).not.toHaveBeenCalled();
    hook.rerender({ ...base, call: fakeCall({ status: 'in-call', toggleCamera }) });
    expect(toggleCamera).toHaveBeenCalledTimes(1);
    hook.rerender({ ...base, call: fakeCall({ status: 'in-call', cameraOn: true, toggleCamera }) });
    hook.rerender({ ...base, call: fakeCall({ status: 'reconnecting', toggleCamera }) });
    hook.rerender({ ...base, call: fakeCall({ status: 'in-call', toggleCamera }) });
    expect(toggleCamera).toHaveBeenCalledTimes(1);
  });

  it('cameraOn was false: the camera is never turned on by Rejoin', async () => {
    const toggleCamera = vi.fn().mockResolvedValue(undefined);
    const m = mount({ call: fakeCall({ status: 'idle', toggleCamera }) });
    const { hook, base } = m;
    await leaveWith(m, false, false);
    await act(async () => { await hook.result.current.rejoin(); });
    hook.rerender({ ...base, call: fakeCall({ status: 'in-call', toggleCamera }) });
    expect(toggleCamera).not.toHaveBeenCalled();
  });

  it('a rejoin that fails forgets the camera wish', async () => {
    const toggleCamera = vi.fn().mockResolvedValue(undefined);
    const m = mount({ call: fakeCall({ status: 'idle', toggleCamera }) });
    const { hook, base } = m;
    await leaveWith(m, false, true);
    await act(async () => { await hook.result.current.rejoin(); });
    hook.rerender({ ...base, call: fakeCall({ status: 'failed', toggleCamera }) });
    hook.rerender({ ...base, call: fakeCall({ status: 'in-call', toggleCamera }) });
    expect(toggleCamera).not.toHaveBeenCalled();
  });

  // P1799 review r4 (Codex 4): Rejoin answered Leave in the recording notice starts nothing, and the next call made later
  // must not turn the camera on by itself.
  it('a rejoin answered Leave in the recording notice forgets the camera wish', async () => {
    const toggleCamera = vi.fn().mockResolvedValue(undefined);
    const m = mount({ call: fakeCall({ status: 'idle', toggleCamera }) });
    const { hook, base, startRoom } = m;
    startRoom.mockResolvedValueOnce(false);
    await leaveWith(m, false, true);
    await act(async () => { await hook.result.current.rejoin(); });
    hook.rerender({ ...base, call: fakeCall({ status: 'joining', toggleCamera }) });
    hook.rerender({ ...base, call: fakeCall({ status: 'in-call', toggleCamera }) });
    expect(toggleCamera).not.toHaveBeenCalled();
  });

  it('left.ended follows the chat\'s live call state: ended once the call is not running', async () => {
    const m = mount();
    const { hook, base } = m;
    await leaveWith(m, false, false);
    expect(hook.result.current.left!.ended).toBe(false);
    hook.rerender({ ...base, running: new Map() });
    expect(hook.result.current.left!.ended).toBe(true);
  });

  it('closing the call screen (screenOpen=false) clears left', async () => {
    const m = mount();
    const { hook, base } = m;
    await leaveWith(m, false, false);
    hook.rerender({ ...base, screenOpen: false });
    expect(hook.result.current.left).toBeNull();
  });

  it('an account change clears left', async () => {
    const m = mount();
    const { hook, base } = m;
    await leaveWith(m, false, false);
    hook.rerender({ ...base, account: 'u2' });
    expect(hook.result.current.left).toBeNull();
  });

  it('no timer ever clears it: still set after 2 minutes', async () => {
    const m = mount();
    const { hook } = m;
    await leaveWith(m, false, false);
    act(() => { vi.advanceTimersByTime(2 * 60 * 1000); });
    expect(hook.result.current.left).not.toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a Leave that does not ask for the screen (the call bar) shows nothing', async () => {
    const m = mount();
    await leaveWith(m, false, false, false);
    expect(m.hook.result.current.left).toBeNull();
  });

  it('a double press on Rejoin starts one join', async () => {
    const m = mount();
    await leaveWith(m, false, false);
    const rejoin = m.hook.result.current.rejoin;
    await act(async () => { await Promise.all([rejoin(), rejoin()]); });
    expect(m.startRoom).toHaveBeenCalledTimes(1);
  });

  it('Rejoin after the call ended (no running call): shows the end, starts no new call, and a later press still works', async () => {
    const m = mount();
    await leaveWith(m, false, false);
    getRunningCall.mockResolvedValueOnce(null);
    await act(async () => { await m.hook.result.current.rejoin(); });
    expect(m.startRoom).not.toHaveBeenCalled();
    expect(m.hook.result.current.left?.ended).toBe(true);
    await act(async () => { await m.hook.result.current.rejoin(); });
    expect(m.startRoom).toHaveBeenCalledTimes(1);
  });

  it('a failed read before Rejoin joins as before', async () => {
    const m = mount();
    await leaveWith(m, false, false);
    getRunningCall.mockResolvedValueOnce(undefined);
    await act(async () => { await m.hook.result.current.rejoin(); });
    expect(m.startRoom).toHaveBeenCalledTimes(1);
  });

  it('a rejoin that goes back to idle without the call forgets the camera wish (a later call keeps it off)', async () => {
    const toggleCamera = vi.fn().mockResolvedValue(undefined);
    const m = mount({ call: fakeCall({ status: 'idle', toggleCamera }) });
    await leaveWith(m, false, true);
    await act(async () => { await m.hook.result.current.rejoin(); });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'joining', toggleCamera }) });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'idle', toggleCamera }) });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'joining', toggleCamera }) });
    m.hook.rerender({ ...m.base, call: fakeCall({ status: 'in-call', toggleCamera }) });
    expect(toggleCamera).not.toHaveBeenCalled();
  });

  it('Back pressed while Rejoin is still checking: no join', async () => {
    const m = mount();
    await leaveWith(m, false, false);
    let answer: (v: unknown) => void = () => undefined;
    getRunningCall.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    let pending: Promise<void> = Promise.resolve();
    act(() => { pending = m.hook.result.current.rejoin(); });
    act(() => m.hook.result.current.closeLeft());
    await act(async () => { answer(chatCallRow({ conversationId: 'c1' })); await pending; });
    expect(m.startRoom).not.toHaveBeenCalled();
  });

  it('closeLeft clears it', async () => {
    const m = mount();
    const { hook } = m;
    await leaveWith(m, false, false);
    act(() => hook.result.current.closeLeft());
    expect(hook.result.current.left).toBeNull();
  });
});
