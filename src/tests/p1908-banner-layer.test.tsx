/** P1908: the banner across the call, and what is asked over any page. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { BreakoutBanner, BreakoutJoining } from '@/app/components/calls/breakout/BreakoutBanner';
import { BreakoutLayer } from '@/app/components/calls/breakout/BreakoutLayer';
import { readBreakout, resetServerClockForTests, type Breakout } from '@/lib/calls/breakout';
import type { Breakouts } from '@/app/contexts/use-breakouts';
import { fakeBreakouts } from './helpers/p1711-call-fakes';

vi.mock('@/app/components/calls/breakout/use-breakout-people', () => ({ useBreakoutPeople: () => [{ id: 'a', name: 'Asker' }] }));

const T0 = Date.parse('2026-12-27T10:00:00Z');
const copyOf = (endsIn: number | null, help: string | null = null, hostIn: string | null = null) => readBreakout({
  session: 's1', rev: 1, open: true, at: new Date(T0).toISOString(), opened_at: new Date(T0).toISOString(), host: 'host',
  timer_ends_at: endsIn === null ? null : new Date(T0 + endsIn * 1000).toISOString(), close_at: null, host_gone_at: null,
  rooms: [{ id: 'r1', name: 'Red', root: 'm1', help_by: help, help_at: help && new Date(T0).toISOString() }, { id: 'r2', name: 'Blue', root: 'm2' }],
  people: { me: { assigned: 'r1', current: null, present: true, prompt: true, seat: 1 }, host: { assigned: null, current: hostIn, present: true, prompt: false, seat: 1 } },
}) as Breakout;
const state = (copy: Breakout, over: Partial<Breakouts> = {}) => fakeBreakouts({ copy, open: true, ...over });
const banner = (b: Breakouts) => {
  cleanup();
  render(<BreakoutBanner b={b} me="me" topPad="pt-2" />);
  return screen.queryByTestId('breakout-banner');
};

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(T0); resetServerClockForTests(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('P1908 the banner', () => {
  it('says where the person is and offers the way back', () => {
    const copy = copyOf(120);
    const b = state(copy, { room: copy.rooms[0] ?? null });
    const el = banner(b);
    expect(el?.dataset.tone).toBe('blue');
    expect(el).toHaveTextContent("In 'Red' · Ending in 2 minutes");
    fireEvent.click(screen.getByTestId('breakout-return'));
    expect(b.returnToMain).toHaveBeenCalledOnce();
  });
  it('turns red for the last 30 seconds and counts them', () => {
    const copy = copyOf(31);
    render(<BreakoutBanner b={state(copy, { room: copy.rooms[0] ?? null })} me="me" topPad="" />);
    expect(screen.getByTestId('breakout-banner').dataset.tone).toBe('blue');
    vi.useRealTimers();
    cleanup();
    vi.useFakeTimers();
    vi.setSystemTime(T0 + 1000);
    const el = banner(state(copy, { room: copy.rooms[0] ?? null }));
    expect(el?.dataset.tone).toBe('red');
    expect(el).toHaveTextContent('30');
    expect(el).toHaveTextContent('your mic and camera will be turned off');
  });
  it('invites the person given a room, and tells the others the rooms are in session', () => {
    const copy = copyOf(null);
    const b = state(copy, { invitedTo: copy.rooms[0] ?? null });
    expect(banner(b)).toHaveTextContent("You're invited to 'Red'");
    fireEvent.click(screen.getByTestId('breakout-banner-join'));
    expect(b.join).toHaveBeenCalledWith('r1');
    expect(banner(state(copy))).toHaveTextContent('Breakout rooms are in session');
  });
  it('the help button: ask, take back only my own, and the host here', () => {
    const inRed = (copy: Breakout, over = {}) => state(copy, { room: copy.rooms[0] ?? null, ...over });
    const b = inRed(copyOf(null));
    banner(b);
    fireEvent.click(screen.getByTestId('breakout-ask-help'));
    expect(b.help).toHaveBeenCalledWith(true);
    const mine = inRed(copyOf(null, 'me'));
    banner(mine);
    fireEvent.click(screen.getByTestId('breakout-cancel-help'));
    expect(mine.help).toHaveBeenCalledWith(false);
    expect(banner(inRed(copyOf(null, 'a')))).toHaveTextContent('Asked for help');
    expect(screen.queryByTestId('breakout-cancel-help')).toBeNull();
    banner(inRed(copyOf(null, 'me', 'r1')));
    expect(screen.getByTestId('breakout-host-here')).toBeInTheDocument();
    banner(inRed(copyOf(null), { isHost: true }));
    expect(screen.queryByTestId('breakout-ask-help')).toBeNull();
  });
  it('is not drawn when the rooms are closed or during a move', () => {
    const copy = copyOf(null);
    expect(banner(state(copy, { open: false }))).toBeNull();
    expect(banner(state(copy, { joining: { name: 'Red' } }))).toBeNull();
    render(<BreakoutJoining b={state(copy, { joining: { name: 'Red' } })} />);
    expect(screen.getByTestId('breakout-joining')).toHaveTextContent("Joining 'Red'");
  });
});

describe('P1908 over any page', () => {
  it('the invitation: Join, Not now, and Escape is Not now', () => {
    const copy = copyOf(null);
    const b = state(copy, { asked: true, invitedTo: copy.rooms[0] ?? null });
    render(<BreakoutLayer b={b} tiles={[]} />);
    fireEvent.click(screen.getByTestId('breakout-invite-join'));
    expect(b.join).toHaveBeenCalledWith('r1');
    fireEvent.click(screen.getByTestId('breakout-not-now'));
    fireEvent.keyDown(screen.getByTestId('breakout-invite'), { key: 'Escape' });
    expect(b.notNow).toHaveBeenCalledTimes(2);
  });
  it('back in the main room: said once, after an invitation that waits', () => {
    const copy = copyOf(null);
    const b = state(copy, { broughtBack: true });
    const view = render(<BreakoutLayer b={b} tiles={[]} />);
    expect(screen.getByTestId('breakout-back')).toHaveTextContent('Your microphone and camera are turned off');
    fireEvent.click(screen.getByTestId('breakout-got-it'));
    expect(b.gotIt).toHaveBeenCalledOnce();
    view.rerender(<BreakoutLayer b={state(copy, { broughtBack: true, asked: true, invitedTo: copy.rooms[0] ?? null })} tiles={[]} />);
    expect(screen.queryByTestId('breakout-back')).toBeNull();
  });
  it('a room asks for the host: who asked, Later, and Join', () => {
    const copy = copyOf(null, 'a');
    const b = state(copy, { isHost: true, helpWanted: copy.rooms.slice(0, 1) });
    render(<BreakoutLayer b={b} tiles={[]} />);
    expect(screen.getByTestId('breakout-help-toast')).toHaveTextContent("'Red' asked for helpRequested by Asker");
    fireEvent.click(screen.getByText('Later'));
    expect(b.join).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Join'));
    expect(b.join).toHaveBeenCalledWith('r1');
    expect(b.later).toHaveBeenCalledTimes(2);
  });
});
