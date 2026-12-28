/** P1908: the rooms' part of the call's top bar, the cover between two rooms, and what is asked over any page. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BreakoutJoining } from '@/app/components/calls/breakout/BreakoutJoining';
import { BreakoutLayer } from '@/app/components/calls/breakout/BreakoutLayer';
import { RoomsPill } from '@/app/components/calls/breakout/RoomsPill';
import { clearCallNotices, sayInCall, useCallNotices } from '@/app/components/calls/room/call-notices';
import { useRoomsEndingNotice } from '@/app/components/calls/room/use-call-notice-sources';
import type { RoomSheet, RoomSheets } from '@/app/components/calls/room/use-room-sheets';
import { readBreakout, resetServerClockForTests, type Breakout } from '@/lib/calls/breakout';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { fakeBreakouts } from './helpers/p1711-call-fakes';

const T0 = Date.parse('2026-12-27T10:00:00Z');
const copyOf = (endsIn: number | null) => readBreakout({
  session: 's1', rev: 1, open: true, at: new Date(T0).toISOString(), opened_at: new Date(T0).toISOString(), host: 'host', choose: true,
  timer_ends_at: endsIn === null ? null : new Date(T0 + endsIn * 1000).toISOString(), close_at: null, host_gone_at: null,
  rooms: [{ id: 'r1', name: 'Red', root: 'm1' }, { id: 'r2', name: 'Blue', root: 'm2' }],
  people: { me: { assigned: 'r1', current: null, present: true, prompt: true, seat: 1 } },
}) as Breakout;
const state = (copy: Breakout, over: Partial<Breakouts> = {}) => fakeBreakouts({ copy, open: true, ...over });
const inRed = (copy: Breakout, over: Partial<Breakouts> = {}) => state(copy, { room: copy.rooms[0] ?? null, ...over });

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); resetServerClockForTests(); clearCallNotices(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('P1908 the top bar', () => {
  const pill = (b: Breakouts, over: { reconnecting?: string; open?: RoomSheet } = {}) => {
    cleanup();
    const sheets: RoomSheets = { open: over.open ?? null, show: vi.fn(), close: vi.fn(), hide: vi.fn() };
    render(<RoomsPill b={b} sheets={sheets} reconnecting={over.reconnecting ?? null} isDesktop={false} className="" />);
    return { el: screen.getByTestId('call-rooms'), sheets };
  };
  it('names the room and the time left, and in the main room the rooms', () => {
    expect(pill(inRed(copyOf(18 * 60))).el).toHaveTextContent('Red· 18 min');
    expect(pill(inRed(copyOf(null))).el).toHaveTextContent(/^Red$/);
    expect(pill(state(copyOf(61))).el).toHaveTextContent('Breakout rooms· 2 min');
  });
  it('a lost connection keeps its icon where a narrow phone has no space for the word', () => {
    const icon = (el: HTMLElement) => el.querySelector('svg')?.getAttribute('class') ?? '';
    const lost = pill(inRed(copyOf(18 * 60)), { reconnecting: 'Reconnecting' }).el;
    expect(icon(lost)).toContain('wifi-off');
    expect(icon(lost)).not.toMatch(/\bhidden\b/);
    expect(icon(pill(inRed(copyOf(18 * 60))).el)).toMatch(/\bhidden\b/); // control: the plain icon gives way
  });
  it('opens the list of rooms, and closes it', () => {
    const shut = pill(inRed(copyOf(null)));
    expect(shut.el).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(shut.el);
    expect(shut.sheets.show).toHaveBeenCalledExactlyOnceWith('breakouts');
    const open = pill(inRed(copyOf(null)), { open: 'breakouts' });
    fireEvent.click(open.el);
    expect(open.sheets.close).toHaveBeenCalledOnce();
    expect(open.sheets.show).not.toHaveBeenCalled();
  });
  it('turns red for the last 30 seconds in a room, and never in the main room', () => {
    const { el } = pill(inRed(copyOf(31)));
    expect(el.dataset.tone).toBe('plain');
    act(() => { vi.advanceTimersByTime(1000); });
    expect(el.dataset.tone).toBe('red');
    expect(el).toHaveTextContent('Red· 30 s');
    expect(pill(state(copyOf(20))).el.dataset.tone).toBe('plain');
  });
  it('a lost connection stands where the name does; the time stays', () => {
    expect(pill(inRed(copyOf(120)), { reconnecting: 'Reconnecting…' }).el).toHaveTextContent('Reconnecting…· 2 min');
  });
});

describe('P1908 the last seconds are said once', () => {
  function Said({ b }: { b: Breakouts }) {
    useRoomsEndingNotice(b);
    return <>{useCallNotices().map((n) => <p key={n.id}>{n.text}</p>)}</>;
  }
  it('to someone in a room, as they begin; not again when the call is opened again, and gone with the room', () => {
    const copy = copyOf(40);
    const view = render(<Said b={inRed(copy)} />);
    expect(screen.queryByText(/your mic and camera will be turned off/)).toBeNull();
    act(() => { vi.advanceTimersByTime(10_100); });
    expect(screen.getByText(/your mic and camera will be turned off/)).toBeInTheDocument();
    view.unmount();
    act(() => clearCallNotices());
    const again = render(<Said b={inRed(copy)} />);
    expect(screen.queryByText(/your mic and camera/)).toBeNull();
    again.unmount();
    vi.setSystemTime(T0);
    const other = render(<Said b={inRed(copyOf(25))} />);
    expect(screen.getByText(/your mic and camera/)).toBeInTheDocument();
    other.rerender(<Said b={state(copyOf(25))} />);
    expect(screen.queryByText(/your mic and camera/)).toBeNull();
  });
  it('not in the main room', () => {
    render(<Said b={state(copyOf(12))} />);
    expect(screen.queryByText(/your mic and camera/)).toBeNull();
  });
});

describe('P1908 over any page', () => {
  it('between two rooms the call is covered', () => {
    render(<BreakoutJoining b={state(copyOf(null), { joining: { name: 'Red' } })} />);
    expect(screen.getByTestId('breakout-joining')).toHaveTextContent("Joining 'Red'");
    cleanup();
    render(<BreakoutJoining b={state(copyOf(null))} />);
    expect(screen.queryByTestId('breakout-joining')).toBeNull();
  });
  it.each([['a room', 'Red', "Joining 'Red'"], ['the main room', null, 'Returning to the main room']])('a slow move to %s says so after 8 seconds, once, until the person is there', (_to, name, title) => {
    const copy = copyOf(null);
    const view = render(<BreakoutJoining b={state(copy, { joining: { name } })} />);
    act(() => { vi.advanceTimersByTime(7_900); });
    view.rerender(<BreakoutJoining b={state(copy, { joining: { name } })} />); // a new copy meanwhile does not start the clock again
    expect(screen.queryByTestId('breakout-slow')).toBeNull();
    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByRole('status')).toHaveTextContent(`${title}Your connection is slow. Still trying…`);
    view.rerender(<BreakoutJoining b={state(copy)} />);
    expect(screen.queryByTestId('breakout-slow')).toBeNull();
    view.rerender(<BreakoutJoining b={state(copy, { joining: { name } })} />); // the next move begins without it
    expect(screen.getByTestId('breakout-joining')).toBeInTheDocument();
    expect(screen.queryByTestId('breakout-slow')).toBeNull();
  });
  it('the invitation: Join, Not now, and Escape is Not now', () => {
    const copy = copyOf(null);
    const b = state(copy, { asked: true, invitedTo: copy.rooms[0] ?? null });
    render(<BreakoutLayer b={b} onMessage={null} />);
    fireEvent.click(screen.getByTestId('breakout-invite-join'));
    expect(b.join).toHaveBeenCalledWith('r1');
    fireEvent.click(screen.getByTestId('breakout-not-now'));
    fireEvent.keyDown(screen.getByTestId('breakout-invite'), { key: 'Escape' });
    expect(b.notNow).toHaveBeenCalledTimes(2);
  });
  it('back in the main room: said once, after an invitation that waits', () => {
    const copy = copyOf(null);
    const b = state(copy, { broughtBack: true });
    const view = render(<BreakoutLayer b={b} onMessage={null} />);
    expect(screen.getByTestId('breakout-back')).toHaveTextContent('Your microphone and camera are turned off');
    fireEvent.click(screen.getByTestId('breakout-got-it'));
    expect(b.gotIt).toHaveBeenCalledOnce();
    view.rerender(<BreakoutLayer b={state(copy, { broughtBack: true, asked: true, invitedTo: copy.rooms[0] ?? null })} onMessage={null} />);
    expect(screen.queryByTestId('breakout-back')).toBeNull();
  });
  it('a Join that did not get in: refused by the switch, a room that is gone, and one not reached', () => {
    const copy = copyOf(null);
    const card = (over: Partial<Breakouts>) => {
      cleanup();
      render(<BreakoutLayer b={state(copy, over)} onMessage={null} />);
      return screen.getByTestId('breakout-join-failed');
    };
    expect(card({ failedJoin: { roomId: 'r2', name: 'Blue', refused: true } })).toHaveTextContent('The host has turned off choosing a room.');
    expect(card({ failedJoin: { roomId: 'gone', name: 'Green', refused: true }, room: copy.rooms[0] ?? null })).toHaveTextContent("Could not join 'Green'. You are in 'Red'.");
    expect(card({ failedJoin: { roomId: 'r2', name: 'Blue', refused: false } })).toHaveTextContent("Could not join 'Blue'. You are in the main room.");
  });
  it("a room's message over the page of a minimised call, for the host; pressing it opens that thread", () => {
    const b = state(copyOf(null), { isHost: true });
    sayInCall({ id: 'm', kind: 'room-message', thread: 'm1', text: 'Red · Ann: are we done?' });
    sayInCall({ id: 'p', kind: 'people', text: 'Ben joined' });
    const open = vi.fn();
    render(<BreakoutLayer b={b} onMessage={open} />);
    expect(screen.queryByTestId('call-people-notice')).toBeNull();
    fireEvent.click(screen.getByTestId('call-room-message'));
    expect(open).toHaveBeenCalledExactlyOnceWith('m1');
    expect(screen.queryByTestId('call-room-message')).toBeNull();
    cleanup();
    act(() => sayInCall({ id: 'm2', kind: 'room-message', thread: 'm1', text: 'Red · Ann: hello?' }));
    render(<BreakoutLayer b={b} onMessage={null} />); // the call's own screen shows it instead
    expect(screen.queryByTestId('call-room-message')).toBeNull();
  });
});
