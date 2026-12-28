/** P1908: the browser's copy of the breakout rooms, and what a page does about it. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { breakoutOpen, deadlineOf, isNewerBreakout, noteServerTime, readBreakout, resetServerClockForTests, roomToRejoin, secondsLeft, serverNow, type Breakout } from '@/lib/calls/breakout';
import { answerRoomGone, dueMove, placesOf } from '@/app/contexts/use-breakouts';
import { displaySystemBody, sessionRootOf } from '@/app/data/session-thread-title';

const T0 = Date.parse('2026-12-27T10:00:00Z');
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const person = (over = {}) => ({ assigned: null, current: null, prompt: false, present: true, seat: 1, ...over });
const raw = (over = {}) => ({
  session: 's1', rev: 3, open: true, at: iso(0), opened_at: iso(-60), timer_ends_at: null, close_at: null, host_gone_at: null, closed_at: null, host: 'host',
  rooms: [{ id: 'r1', name: 'Breakout 1', root: 'm1' }, { id: 'r2', name: 'Breakout 2', root: 'm2' }],
  people: { me: person() }, ...over,
});
const copy = (over = {}): Breakout => readBreakout(raw(over)) as Breakout;
const at = (room: string | null, seat = 1, session: string | null = 's1') => ({ room, session, seat });

beforeEach(resetServerClockForTests);

describe('P1908 the copy', () => {
  it('reads nothing from what is not a copy, and drops a room without a name', () => {
    for (const bad of [null, 1, [], {}, { session: 's' }]) expect(readBreakout(bad)).toBeNull();
    expect(copy({ rooms: [{ id: 'r1' }, { id: 'r2', name: 'B' }] }).rooms.map((r) => r.id)).toEqual(['r2']);
  });
  it('people may choose their room only when the copy says so', () => {
    expect(copy({ choose: true }).choose).toBe(true);
    for (const not of [{}, { choose: false }, { choose: 'true' }]) expect(copy(not).choose).toBe(false);
  });
  it('closes at the earliest of the timer, a pressed close and the host leaving', () => {
    const b = copy({ timer_ends_at: iso(100), close_at: iso(30), host_gone_at: iso(50) });
    expect(deadlineOf(b)).toBe(T0 + 30_000);
    expect(breakoutOpen(b, T0 + 29_999)).toBe(true);
    expect(breakoutOpen(b, T0 + 30_000)).toBe(false);
    expect(secondsLeft(b, T0 + 29_100)).toBe(1);
    expect(secondsLeft(copy(), T0)).toBeNull();
    expect(breakoutOpen(copy({ open: false }), T0)).toBe(false);
  });
  it('keeps the newer copy: a later revision, or an opening that began later', () => {
    expect(isNewerBreakout(copy({ rev: 4 }), copy())).toBe(true);
    expect(isNewerBreakout(copy({ rev: 3 }), copy())).toBe(false);
    expect(isNewerBreakout(copy({ session: 's2', rev: 1, opened_at: iso(0) }), copy({ rev: 9 }))).toBe(true);
    expect(isNewerBreakout(copy({ session: 's0', rev: 99, opened_at: iso(-600) }), copy())).toBe(false);
  });
  it('takes the nearest reading of the server clock', () => {
    noteServerTime(T0 + 5_000, T0 + 900); // arrived late: 4100 ahead
    noteServerTime(T0 + 5_000, T0); // 5000 ahead
    noteServerTime(T0 + 9_000, T0 + 7_000); // later still: 2000
    expect(serverNow(T0)).toBe(T0 + 5_000);
  });
  it('follows a browser clock that was set right, after a few readings', () => {
    noteServerTime(T0 + 90_000, T0); // the clock was 90 s behind
    for (let i = 0; i < 5; i++) noteServerTime(T0 + 90_000 + i, T0 + 90_000 + i);
    expect(serverNow(T0)).toBe(T0);
  });
  it('comes back after a refresh to the room the server last let them into, while it is open', () => {
    const b = copy({ people: { me: person({ assigned: 'r2', current: 'r1', prompt: true }) }, close_at: iso(30) });
    expect(roomToRejoin(b, 'me', T0)).toBe('r1');
    expect(roomToRejoin(b, 'me', T0 + 30_000)).toBeNull();
    expect(roomToRejoin(b, 'other', T0)).toBeNull();
  });
});

describe('P1908 what the page does about a copy', () => {
  const inRoom = (over = {}) => copy({ people: { me: person({ assigned: 'r1', current: 'r1', seat: 2, ...over }) } });
  it('stays where the copy has it', () => {
    expect(dueMove(inRoom(), 'me', at('r1', 2), T0)).toBe('none');
    expect(dueMove(inRoom({ assigned: 'r2', prompt: true }), 'me', at('r1', 2), T0)).toBe('none'); // asked, not moved
  });
  it('goes back when the rooms close, and not when it is in the main call already', () => {
    const b = copy({ close_at: iso(0) });
    expect(dueMove(b, 'me', at('r1'), T0)).toBe('closed');
    expect(dueMove(b, 'me', at(null), T0)).toBe('none');
  });
  it('the same pass in another place: the host moved this person', () => {
    expect(dueMove(inRoom({ assigned: null, current: null }), 'me', at('r1', 2), T0)).toBe('moved');
  });
  it('a later pass in another place: another device took over', () => {
    expect(dueMove(inRoom({ seat: 3, current: null }), 'me', at('r1', 2), T0)).toBe('taken_over');
    expect(dueMove(inRoom({ seat: 3 }), 'me', at(null, 2), T0)).toBe('taken_over');
  });
  it('an older copy than its own pass moves nobody', () => {
    expect(dueMove(inRoom({ seat: 1, current: null }), 'me', at('r1', 2), T0)).toBe('none');
  });
  it('waits out a copy of an earlier opening, and leaves when its own opening is over', () => {
    const other = copy({ session: 's0', open: false });
    expect(dueMove(other, 'me', at('r1'), T0)).toBe('none');
    expect(dueMove(other, 'me', at('r1'), T0, true)).toBe('closed');
  });
});

describe('P1908 the room a person is invited to', () => {
  const b = copy({ people: { me: person({ assigned: 'r1', current: 'r1', seat: 2 }), other: person() } });
  it('is the one they are given and not in', () => {
    expect(placesOf(copy({ people: { me: person({ assigned: 'r2' }) } }), true, 'me', at(null)).invitedTo?.id).toBe('r2');
    expect(placesOf(b, true, 'me', at('r1', 2)).invitedTo).toBeNull();
    expect(placesOf(b, false, 'me', at(null, 2)).invitedTo).toBeNull();
  });
  it('is none while the copy is older than their own Return', () => {
    expect(placesOf(b, true, 'me', at(null, 3)).invitedTo).toBeNull();
    expect(placesOf(b, true, 'me', at(null, 2)).invitedTo?.id).toBe('r1'); // control: a copy as new as the pass
  });
  it('counts others present, not oneself', () => {
    expect(placesOf(b, true, 'me', at(null)).othersPresent).toBe(true);
    expect(placesOf(copy(), true, 'me', at(null)).othersPresent).toBe(false);
  });
});

describe('P1908 the engine room is gone', () => {
  it('ends the call from the main call, and never from a room', () => {
    expect(answerRoomGone('ended', copy(), 'me', at(null), T0)).toBe('end');
    expect(answerRoomGone('ended', copy({ close_at: iso(0) }), 'me', at('r1'), T0)).toEqual({ quiet: true });
  });
  it('is quiet when the rooms closed, not when the host deleted this one or moved the person', () => {
    const here = { people: { me: person({ assigned: 'r1', current: 'r1' }) } };
    expect(answerRoomGone('ended', copy(here), 'me', at('r1'), T0)).toEqual({ quiet: true });
    expect(answerRoomGone('ended', copy(here), 'me', at('gone'), T0)).toEqual({ quiet: false });
    expect(answerRoomGone('removed', copy(here), 'me', at('r1'), T0)).toEqual({ quiet: false });
  });
  it('is quiet whatever the reason while the page is not on screen', () => {
    const here = { people: { me: person({ current: 'r1', assigned: 'r1', seat: 1 }) } };
    const seen = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    try {
      expect(answerRoomGone('ended', copy(here), 'me', at('gone'), T0)).toEqual({ quiet: true });
      expect(answerRoomGone('removed', copy(here), 'me', at('r1'), T0)).toEqual({ quiet: true });
    } finally { seen.mockRestore(); }
    expect(answerRoomGone('ended', copy(here), 'me', at('gone'), T0)).toEqual({ quiet: false });
  });
  it('yields to another device', () => {
    expect(answerRoomGone('removed', copy({ people: { me: person({ seat: 5 }) } }), 'me', at('r1'), T0)).toBe('taken_over');
  });
});

it('P1908 a room thread is titled with the room and the time it began; other kinds are as they were', () => {
  expect(displaySystemBody("'Breakout 1' · breakout room", 'breakout_room', iso(0))).toMatch(/^Breakout 1 · opened \d{1,2}[:.]\d{2}/);
  expect(sessionRootOf("'It's' ours' · breakout room", 'breakout_room', iso(0))).toMatchObject({ room: "It's' ours", startIso: iso(0) });
  expect(sessionRootOf('Another wording', 'breakout_room', iso(0))?.room).toBe('Another wording');
  expect(displaySystemBody('Round 1', 'round_thread', iso(0))).toBe('Round 1');
  expect(sessionRootOf('Round 1', 'round_thread', iso(0))).toBeNull();
  expect(sessionRootOf(`session|${iso(0)}|2`, 'outside_rounds', iso(5))).toEqual({ startIso: iso(0), partNo: 2, incomplete: false });
});
