/** P1908: the Breakout rooms panel, the host's and everyone's, what it sends, and whether More offers it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, createEvent, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readBreakout, resetServerClockForTests, type Breakout } from '@/lib/calls/breakout';
import { useTellLeft, type Breakouts } from '@/app/contexts/use-breakouts';
import type { CallTile } from '@/lib/calls/use-call';
import { fakeBreakouts } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({ rpc: vi.fn(), host: vi.fn(), error: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc } }));
vi.mock('@/lib/calls/host-controls', () => ({ readHostView: h.host }));
vi.mock('sonner', () => ({ toast: { error: h.error } }));
vi.mock('@/app/data/chat-ui-helpers', async (ia) => ({ ...(await ia<object>()), getChatAuthors: vi.fn(async (ids: string[]) => ids.map((id) => ({ id, name: `Person ${id}`, avatarUrl: null, avatarColor: null, hasPledged: false }))) }));

import { BreakoutPanel } from '@/app/components/calls/breakout/BreakoutPanel';
import { useRoomThread } from '@/app/components/calls/breakout/use-room-thread';
import { useBreakoutGate } from '@/app/components/calls/breakout/use-breakout-gate';
import { closeBreakouts, dismissBreakoutPrompt, editBreakouts, openBreakouts, tellServerLeft } from '@/app/data/call-breakouts';

const iso = (s = 0) => new Date(Date.now() + s * 1000).toISOString();
const raw = (over = {}) => ({
  session: 's1', rev: 1, open: true, at: iso(), opened_at: iso(), host: 'host', timer_ends_at: null, close_at: null, host_gone_at: null,
  rooms: [{ id: 'r1', name: 'Red', root: 'm1' }, { id: 'r2', name: 'Blue', root: 'm2' }],
  people: {
    host: { assigned: null, current: null, present: true, prompt: false, seat: 1 }, a: { assigned: 'r2', current: null, present: true, prompt: true, seat: 1 },
    c: { assigned: 'r1', current: 'r1', present: true, prompt: false, seat: 2 }, gone: { assigned: 'r1', current: 'r1', present: false, prompt: false, seat: 1 },
  },
  ...over,
});
const tile = (identity: string, name: string) => ({ identity, name, isLocal: identity === 'host' }) as CallTile;
const TILES = [tile('host', 'Host'), tile('a', 'Ann'), tile('b', 'Ben')];

function panel(b: Breakouts, over: { upgrade?: boolean; isDesktop?: boolean; host?: boolean; me?: string } = {}) {
  const onClose = vi.fn();
  const view = render(<MemoryRouter><BreakoutPanel b={b} callId="call1" me="host" tiles={TILES} upgrade={false} host isDesktop onClose={onClose} {...over} /></MemoryRouter>);
  return { onClose, ...view };
}
const press = async (id: string) => { await act(async () => { fireEvent.click(screen.getByTestId(id)); }); };
const names = (el: HTMLElement) => within(el).queryAllByTestId('breakout-chip').map((c) => c.dataset.person);
const room = (i: number) => screen.getAllByTestId('breakout-plan-room')[i] as HTMLElement;

beforeEach(() => { resetServerClockForTests(); h.rpc.mockReset().mockResolvedValue({ data: raw(), error: null }); h.host.mockReset(); h.error.mockReset(); });
afterEach(cleanup);

describe('P1908 the plan', () => {
  it('opens with one button, then two rooms with the others spread, and sends exactly that', async () => {
    const b = fakeBreakouts({ isHost: true });
    panel(b);
    expect(screen.getByTestId('breakout-before')).toHaveTextContent('Main room (3)');
    await press('breakout-set-up');
    expect(names(screen.getByTestId('breakout-plan-main'))).toEqual(['host']);
    expect(names(room(0)).length + names(room(1)).length).toBe(2);
    await press('breakout-clear');
    fireEvent.change(within(room(1)).getByTestId('breakout-add'), { target: { value: 'be' } });
    fireEvent.keyDown(within(room(1)).getByTestId('breakout-add'), { key: 'Enter' });
    expect(names(room(1))).toEqual(['b']);
    fireEvent.change(within(room(0)).getByTestId('breakout-room-name'), { target: { value: 'Red' } });
    await press('breakout-save');
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('chat_call_breakout_open', { p_call: 'call1', p_rooms: [{ name: 'Red' }, { name: 'Breakout 2' }].map((r) => expect.objectContaining(r)), p_people: { host: null, a: null, b: 1 }, p_seconds: null, p_choose: true });
    expect(b.put).toHaveBeenCalledWith(expect.objectContaining({ session: 's1' }));
  });
  it('people may choose their room unless the host turns it off, and the next setup starts from that', async () => {
    const view = panel(fakeBreakouts({ isHost: true }));
    await press('breakout-set-up');
    expect(screen.getByRole('switch', { name: 'Let people choose their room' })).toBeChecked();
    await press('breakout-choose');
    expect(screen.getByTestId('breakout-choose')).not.toBeChecked();
    await press('breakout-save');
    expect(h.rpc.mock.calls[0]?.[1]).toMatchObject({ p_choose: false });
    view.unmount();
    for (const choose of [false, true]) {
      cleanup();
      panel(fakeBreakouts({ isHost: true, copy: readBreakout(raw({ open: false, choose })) }));
      await press('breakout-set-up');
      expect(screen.getByTestId('breakout-choose').getAttribute('aria-checked')).toBe(String(choose));
    }
  });
  it('moves a person from the menu, by dragging, and back with the cross', async () => {
    panel(fakeBreakouts({ isHost: true }));
    await press('breakout-set-up');
    await press('breakout-clear');
    fireEvent.click(screen.getByRole('button', { name: 'Ann, in Main room. Move to another room' }));
    const menu = await screen.findAllByTestId('breakout-move-to');
    expect(menu.map((m) => m.textContent)).toEqual(['Breakout 1', 'Breakout 2']);
    fireEvent.click(menu[0] as HTMLElement);
    expect(names(room(0))).toEqual(['a']);
    const data = new Map<string, string>();
    const dataTransfer = { setData: (k: string, v: string) => data.set(k, v), getData: (k: string) => data.get(k) ?? '', get types() { return [...data.keys()]; } };
    const chip = within(screen.getByTestId('breakout-plan-main')).getAllByTestId('breakout-chip').find((c) => c.dataset.person === 'b') as HTMLElement;
    for (const [type, el] of [['dragStart', chip], ['dragOver', room(1)], ['drop', room(1)]] as const) fireEvent(el, createEvent[type](el, { dataTransfer }));
    expect(names(room(1))).toEqual(['b']);
    fireEvent.click(within(room(1)).getByTestId('breakout-chip-remove'));
    expect(names(screen.getByTestId('breakout-plan-main'))).toContain('b');
  });
  it('a wrong count says so and changes nothing; a wrong timer is not sent', async () => {
    panel(fakeBreakouts({ isHost: true }));
    await press('breakout-set-up');
    fireEvent.change(screen.getByTestId('breakout-count'), { target: { value: '16' } });
    expect(screen.getByRole('alert')).toHaveTextContent('Must be between 2 and 15');
    expect(screen.getAllByTestId('breakout-plan-room')).toHaveLength(2);
    fireEvent.change(screen.getByTestId('breakout-count'), { target: { value: '3' } });
    expect(screen.getAllByTestId('breakout-plan-room')).toHaveLength(3);
    fireEvent.blur(screen.getByTestId('breakout-count'));
    await press('breakout-add-timer');
    fireEvent.change(screen.getByTestId('breakout-minutes'), { target: { value: '0' } });
    await press('breakout-save');
    expect(screen.getByRole('alert')).toHaveTextContent('between 1 and 180');
    expect(h.rpc).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('breakout-minutes'), { target: { value: '5' } });
    await press('breakout-save');
    expect(h.rpc.mock.calls[0]?.[1]).toMatchObject({ p_seconds: 300 });
  });
  it('the minutes can be emptied and typed again: nothing is wrong, and nothing changes, until a number is there', async () => {
    panel(fakeBreakouts({ isHost: true }));
    await press('breakout-set-up');
    await press('breakout-add-timer');
    const minutes = screen.getByTestId('breakout-minutes');
    fireEvent.change(minutes, { target: { value: '' } });
    expect(minutes).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
    fireEvent.change(minutes, { target: { value: '15' } });
    expect(minutes).toHaveValue('15');
    fireEvent.change(minutes, { target: { value: '' } });
    fireEvent.blur(minutes);
    expect(minutes).toHaveValue('15');
  });
  it("Back stays on the call's chat in this room; coming back to the room later opens its thread", () => {
    const chat = {} as Parameters<typeof useRoomThread>[0];
    const { result, rerender } = renderHook(({ root, closed = false }: { root: string | null; closed?: boolean }) => useRoomThread(chat, root, true, closed), { initialProps: { root: 'm1' as string | null } as { root: string | null; closed?: boolean } });
    act(() => result.current!.onBack());
    rerender({ root: 'm1' });
    expect(result.current).toBeNull();
    rerender({ root: 'm2' });
    expect(result.current?.rootId).toBe('m2');
    rerender({ root: 'm1' });
    expect(result.current?.rootId).toBe('m1');
    act(() => result.current!.onBack());
    expect(result.current).toBeNull();
    rerender({ root: 'm1', closed: true }); // the panel closed, and opened again in the same room
    rerender({ root: 'm1' });
    expect(result.current?.rootId).toBe('m1');
  });
  it('a refusal keeps the plan and says why; the plan refusal shows the upgrade line', async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { code: 'CC041' } });
    panel(fakeBreakouts({ isHost: true }));
    await press('breakout-set-up');
    await press('breakout-save');
    expect(h.error).toHaveBeenCalledWith('Breakout rooms are already open.');
    expect(screen.getByTestId('breakout-setup')).toBeInTheDocument();
    h.rpc.mockResolvedValueOnce({ data: null, error: { code: 'CC030' } });
    await press('breakout-save');
    expect(screen.getByTestId('breakout-upgrade')).toBeInTheDocument();
  });
});

describe('P1908 the open rooms', () => {
  const open = (over = {}, more: Partial<Breakouts> = {}) => fakeBreakouts({ copy: readBreakout(raw(over)) as Breakout, open: true, isHost: true, ...more });
  it('lists each person where they are, who has not gone yet, and nobody who left', async () => {
    panel(open());
    const state = (id: string) => document.querySelector<HTMLElement>(`[data-testid="breakout-person"][data-person="${id}"]`);
    expect(screen.getByTestId('breakout-main')).toContainElement(state('a'));
    expect(state('a')?.dataset.state).toBe('assigned');
    expect(state('a')).toHaveTextContent('→ Blue');
    expect(state('c')?.dataset.state).toBe('here');
    await waitFor(() => expect(state('c')).toHaveTextContent('Person c'));
    expect(state('gone')).toBeNull();
  });
  it('the switch: sent at once, and drawn as the server says; the plan of open rooms has no second one', async () => {
    panel(open({ choose: true }));
    expect(screen.getByTestId('breakout-choose')).toBeChecked();
    await press('breakout-choose');
    expect(h.rpc).toHaveBeenCalledExactlyOnceWith('chat_call_breakout_choose', { p_call: 'call1', p_on: false });
    expect(screen.getByTestId('breakout-choose')).toBeChecked(); // until the new copy is there
    await press('breakout-edit');
    expect(screen.queryByTestId('breakout-choose')).toBeNull();
  });
  it('anyone else sees every room and who is in it, and nothing of the host', () => {
    panel(open({ choose: true }, { isHost: false }), { host: false, me: 'a' });
    expect(screen.getAllByTestId('breakout-room').map((r) => r.dataset.room)).toEqual(['r1', 'r2']);
    expect(document.querySelector('[data-testid="breakout-person"][data-person="c"]')).toBeInTheDocument();
    for (const id of ['breakout-close', 'breakout-edit', 'breakout-set-up', 'breakout-choose']) expect(screen.queryByTestId(id)).toBeNull();
  });
  it('Join stands on every room while choosing is on, and otherwise only on the one they were given', () => {
    const joins = (choose: boolean, more: Partial<Breakouts>) => {
      cleanup();
      panel(open({ choose }, { isHost: false, ...more }), { host: false, me: 'a' });
      return screen.queryAllByTestId('breakout-room-join').map((el) => el.getAttribute('aria-label'));
    };
    const [red, blue] = (readBreakout(raw()) as Breakout).rooms;
    expect(joins(true, {})).toEqual(["Join 'Red'", "Join 'Blue'"]);
    expect(joins(false, {})).toEqual([]);
    expect(joins(false, { invitedTo: blue })).toEqual(["Join 'Blue'"]);
    expect(joins(true, { room: red })).toEqual(["Join 'Blue'"]);
    expect(joins(false, { isHost: true })).toHaveLength(2);
  });
  it('the place you are in is marked, and Return stands on the main room only while you are in a room', () => {
    const b = open({ choose: true }, { isHost: false, room: (readBreakout(raw()) as Breakout).rooms[0] ?? null });
    const phone = panel(b, { host: false, me: 'c', isDesktop: false });
    expect(screen.getByTestId('breakout-here').closest('section')).toHaveAccessibleName('Red');
    const back = within(screen.getByTestId('breakout-main')).getByTestId('breakout-return');
    expect(back).toHaveTextContent('Return to main room');
    fireEvent.click(back);
    expect(b.returnToMain).toHaveBeenCalledOnce();
    expect(phone.onClose).toHaveBeenCalledOnce();
    cleanup();
    panel(open({ choose: true }, { isHost: false }), { host: false, me: 'a' });
    expect(screen.queryByTestId('breakout-return')).toBeNull();
    expect(screen.getByTestId('breakout-here').closest('section')).toHaveAccessibleName('Main room');
  });
  it("a participant's sheet closes when the rooms close; the host's stays for the next setup", () => {
    const shut = open({ open: false }, { open: false, isHost: false });
    expect(panel(shut, { host: false }).onClose).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('call-sheet-breakouts')).toBeNull();
    cleanup();
    expect(panel(open({ open: false }, { open: false })).onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('breakout-set-up')).toBeInTheDocument();
  });
  it('Join: on a phone the panel gives way to the room; on a desktop it stays', () => {
    const b = open();
    const phone = panel(b, { isDesktop: false });
    fireEvent.click(screen.getByRole('button', { name: "Join 'Blue'" }));
    expect(b.join).toHaveBeenCalledWith('r2');
    expect(phone.onClose).toHaveBeenCalledOnce();
    cleanup();
    const desktop = panel(b);
    fireEvent.click(screen.getByRole('button', { name: "Join 'Blue'" }));
    expect(desktop.onClose).not.toHaveBeenCalled();
  });
  it('closing asks first and gives 30 seconds; pressed again it closes now', async () => {
    const view = panel(open());
    await press('breakout-close');
    expect(screen.getByTestId('breakout-close-question')).toHaveTextContent('returned to the main room in 30 seconds');
    expect(h.rpc).not.toHaveBeenCalled();
    await press('breakout-close-all');
    expect(h.rpc).toHaveBeenLastCalledWith('chat_call_breakout_close', { p_call: 'call1', p_now: false });
    view.unmount();
    panel(open({ close_at: iso(20) }));
    expect(screen.getByTestId('breakout-close')).toHaveTextContent('Close rooms now');
    expect(screen.queryByTestId('breakout-edit')).toBeNull(); // a longer timer would change nothing now
    await press('breakout-close');
    expect(h.rpc).toHaveBeenLastCalledWith('chat_call_breakout_close', { p_call: 'call1', p_now: true });
  });
  it('control: in the last seconds of a timer the host can still give more time', () => {
    panel(open({ timer_ends_at: iso(20) }));
    expect(screen.getByTestId('breakout-close')).toHaveTextContent('Close rooms now');
    expect(screen.getByTestId('breakout-edit')).toBeInTheDocument();
  });
  it('Edit rooms sends only who was moved, and leaves the running timer alone', async () => {
    panel(open({ timer_ends_at: iso(300) }));
    await press('breakout-edit');
    expect(screen.getByTestId('breakout-edit-time')).toBeInTheDocument();
    fireEvent.click(within(room(0)).getByTestId('breakout-chip-remove'));
    await press('breakout-save');
    expect(h.rpc).toHaveBeenCalledWith('chat_call_breakout_edit', { p_call: 'call1', p_rooms: [{ id: 'r1', name: 'Red' }, { id: 'r2', name: 'Blue' }], p_people: { c: null }, p_timer: false, p_seconds: null });
  });
  it('a plan for rooms that closed meanwhile is dropped', async () => {
    const view = panel(open());
    await press('breakout-edit');
    view.rerender(<MemoryRouter><BreakoutPanel b={open({ open: false }, { open: false })} callId="call1" me="host" tiles={TILES} upgrade={false} host isDesktop onClose={vi.fn()} /></MemoryRouter>);
    expect(screen.queryByTestId('breakout-setup')).toBeNull();
    expect(screen.getByTestId('breakout-set-up')).toBeInTheDocument();
  });
  it('a Free plan sees the upgrade line, and rooms already open stay in reach (control)', () => {
    panel(fakeBreakouts({ isHost: true }), { upgrade: true });
    expect(screen.getByTestId('breakout-upgrade')).toBeInTheDocument();
    cleanup();
    panel(open(), { upgrade: true });
    expect(screen.getByTestId('breakout-close')).toBeInTheDocument();
  });
});

describe('P1908 whether More offers it', () => {
  const gate = (kind: string | undefined, asking = true, held = false) => renderHook(() => useBreakoutGate('call1', kind, held, asking));
  it('the host of a group call; not a guest, a one-on-one, a held account, or before More opens', async () => {
    h.host.mockResolvedValue({ isHost: true, breakout: 'ok' });
    for (const kind of ['circle', 'event', 'group']) {
      const { result } = gate(kind);
      await waitFor(() => expect(result.current).toBe('ok'));
    }
    h.host.mockClear();
    for (const args of [['dm'], [undefined], ['group', false], ['group', true, true]] as [string | undefined, boolean?, boolean?][]) expect(gate(...args).result.current).toBeNull();
    expect(h.host).not.toHaveBeenCalled();
    h.host.mockResolvedValue({ isHost: false, breakout: 'ok' });
    const { result } = gate('group');
    await waitFor(() => expect(h.host).toHaveBeenCalledOnce());
    expect(result.current).toBeNull();
  });
  it('the upgrade answer, and nothing from a server that does not say', async () => {
    h.host.mockResolvedValue({ isHost: true, breakout: 'upgrade' });
    const a = gate('group');
    await waitFor(() => expect(a.result.current).toBe('upgrade'));
    h.host.mockClear().mockResolvedValue({ isHost: true });
    const b = gate('group');
    await waitFor(() => expect(h.host).toHaveBeenCalled());
    expect(b.result.current).toBeNull();
  });
});

describe('P1908 the requests', () => {
  it('names the refusals, and an unknown or broken answer is "failed"', async () => {
    for (const [code, reason] of [['42501', 'not_host'], ['CC030', 'upgrade'], ['CC041', 'already_open'], ['CC040', 'closed'], ['22023', 'failed'], [undefined, 'failed']] as const) {
      h.rpc.mockResolvedValueOnce({ data: null, error: { code } });
      expect(await openBreakouts('call1', [], {}, null, true)).toEqual({ ok: false, reason });
    }
    h.rpc.mockRejectedValueOnce(new Error('offline'));
    expect(await closeBreakouts('call1', false)).toEqual({ ok: false, reason: 'failed' });
  });
  it('a timer taken away, set, and left alone are three different requests', async () => {
    for (const [timer, sent] of [[null, { p_timer: true, p_seconds: null }], [90, { p_timer: true, p_seconds: 90 }], [undefined, { p_timer: false, p_seconds: null }]] as const) {
      await editBreakouts('call1', [], {}, timer);
      expect(h.rpc).toHaveBeenLastCalledWith('chat_call_breakout_edit', expect.objectContaining(sent));
    }
  });
  it('Leave tells the server only while rooms are open, and names the pass it was pressed on', async () => {
    h.rpc.mockResolvedValue({ data: null, error: null });
    const leave = vi.fn(async () => undefined);
    const callId = { current: 'call1' };
    const { result, rerender } = renderHook((b: { open: boolean; seat: number | null }) => useTellLeft(leave, callId, b), { initialProps: { open: false, seat: null as number | null } });
    await result.current();
    expect(h.rpc).not.toHaveBeenCalled();
    rerender({ open: true, seat: 4 });
    await result.current();
    expect(h.rpc.mock.calls).toEqual([['chat_call_leave', { p_call: 'call1', p_seat: 4 }]]);
    expect(leave).toHaveBeenCalledTimes(2);
    // From a hidden tab (the floating window's Leave) too: the press sends its one request, also when that request fails.
    h.rpc.mockClear();
    h.rpc.mockRejectedValueOnce(new Error('offline'));
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await result.current();
    seen.mockRestore();
    expect(h.rpc.mock.calls).toEqual([['chat_call_leave', { p_call: 'call1', p_seat: 4 }]]);
    expect(leave).toHaveBeenCalledTimes(3);
  });
  it("a person's own presses answer whether they landed", async () => {
    h.rpc.mockResolvedValue({ data: null, error: null });
    expect([await dismissBreakoutPrompt('call1'), await tellServerLeft('call1', 3)]).toEqual([true, true]);
    expect(h.rpc.mock.calls.map((c) => c[0])).toEqual(['chat_call_breakout_prompt', 'chat_call_leave']);
    h.rpc.mockRejectedValueOnce(new Error('offline'));
    expect(await tellServerLeft('call1', null)).toBe(false);
  });
});
