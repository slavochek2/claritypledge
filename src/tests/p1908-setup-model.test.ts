/** P1908: the host's plan of the breakout rooms. */
import { describe, expect, it } from 'vitest';
import { readBreakout, type Breakout } from '@/lib/calls/breakout';
import { cleared, editPlan, placeIn, placed, renamed, spread, startPlan, toSend, validCount, validTimer, withCount, withTimer, withoutRoom } from '@/app/components/calls/breakout/setup-model';

const people = ['host', 'a', 'b', 'c', 'd'];
const copyOf = (open: boolean): Breakout => readBreakout({
  session: 's1', rev: 1, open, at: '2026-12-27T10:00:00Z', opened_at: '2026-12-27T10:00:00Z', timer_ends_at: null, close_at: null, host_gone_at: null, host: 'host',
  rooms: [{ id: 'r1', name: 'Red', root: 'm1' }, { id: 'r2', name: 'Breakout 2', root: 'm2' }, { id: 'r3', name: 'Blue', root: 'm3' }],
  people: { a: { assigned: 'r1', current: 'r1', present: true, prompt: false, seat: 1 }, b: { assigned: 'r3', current: null, present: true, prompt: true, seat: 1 } },
}) as Breakout;

describe('P1908 first setup', () => {
  const p = startPlan(null, people, 'host');
  it('has two rooms, no timer, and everyone but the host spread evenly', () => {
    expect(p.rooms.map((r) => r.name)).toEqual(['Breakout 1', 'Breakout 2']);
    expect(p.timer).toBeNull();
    expect(placeIn(p, 'host', null)).toBeNull();
    expect(p.rooms.map((r) => people.filter((id) => placeIn(p, id, null) === r.key).length)).toEqual([2, 2]);
  });
  it('puts one person in the first room, and the host alone nowhere', () => {
    const one = startPlan(null, ['host', 'a'], 'host');
    expect(placeIn(one, 'a', null)).toBe(one.rooms[0]?.key);
    expect(toSend(startPlan(null, ['host'], 'host'), ['host'], null).people).toEqual({ host: null });
  });
  it('leaves someone who arrives later in the main room', () => expect(placeIn(p, 'late', null)).toBeNull());
});

describe('P1908 changing the plan', () => {
  const p = startPlan(null, people, 'host');
  it('adds rooms at the end and takes the last away, whose people return to the main room', () => {
    const four = withCount(p, 4);
    expect(four.rooms.map((r) => r.name)).toEqual(['Breakout 1', 'Breakout 2', 'Breakout 3', 'Breakout 4']);
    const put = placed(four, 'a', four.rooms[3]?.key ?? '');
    expect(placeIn(withCount(put, 3), 'a', null)).toBeNull();
  });
  it('never gives a new room the key of a deleted one', () => {
    const four = withCount(p, 4);
    const last = four.rooms[3]?.key ?? '';
    const again = withCount(withoutRoom(placed(four, 'a', last), last), 4);
    expect(new Set(again.rooms.map((r) => r.key)).size).toBe(4);
    expect(placeIn(again, 'a', null)).toBeNull();
  });
  it('keeps two rooms at least, and refuses counts and timers out of range', () => {
    expect(withoutRoom(p, p.rooms[0]?.key ?? '').rooms).toHaveLength(2);
    expect([1, 2, 15, 16, 2.5, NaN].map(validCount)).toEqual([false, true, true, false, false, false]);
    expect([59, 60, 10_800, 10_801, NaN].map(validTimer)).toEqual([false, true, true, false, false]);
    expect(withCount(p, 16)).toBe(p);
  });
  it('Clear and Shuffle', () => {
    const none = cleared(p, people);
    expect(people.every((id) => placeIn(none, id, null) === null)).toBe(true);
    const mixed = spread(placed(none, 'host', none.rooms[0]?.key ?? ''), people, 'host', () => 0);
    expect(placeIn(mixed, 'host', null)).toBe(none.rooms[0]?.key);
    expect(['a', 'b', 'c', 'd'].every((id) => placeIn(mixed, id, null) !== null)).toBe(true);
  });
  it('sends an emptied name as the default one, and people by the index of their room', () => {
    const second = p.rooms[1]?.key ?? '';
    const sent = toSend(renamed(placed(cleared(p, people), 'a', second), second, '  '), people, null);
    expect(sent.rooms).toEqual([{ id: null, name: 'Breakout 1' }, { id: null, name: 'Breakout 2' }]);
    expect(sent.people).toEqual({ host: null, a: 1, b: null, c: null, d: null });
    expect(sent.timer).toBeUndefined();
  });
});

describe('P1908 setup again, and Edit rooms', () => {
  it('after a close: names and places kept, new rooms, no timer, no shuffle', () => {
    const p = startPlan(copyOf(false), people, 'host');
    expect(p.rooms.map((r) => [r.id, r.name])).toEqual([[null, 'Red'], [null, 'Breakout 2'], [null, 'Blue']]);
    expect(toSend(p, people, null).people).toEqual({ host: null, a: 0, b: 2, c: null, d: null });
    expect(p.timer).toBeNull();
  });
  it('edits send only the people the host moved, and the timer only when it was touched', () => {
    const copy = copyOf(true);
    const p = editPlan(copy);
    expect(toSend(p, people, copy)).toEqual({ rooms: copy.rooms.map((r) => ({ id: r.id, name: r.name })), people: {}, timer: undefined });
    expect(toSend(placed(p, 'a', 'r2'), people, copy).people).toEqual({ a: 1 });
    expect(toSend(placed(p, 'a', 'r1'), people, copy).people).toEqual({}); // put back where they are
    expect(toSend(withTimer(p, null), people, copy).timer).toBeNull();
  });
  it('deleting an occupied room leaves its people to the server, which puts them in the main room', () => {
    const copy = copyOf(true);
    const p = withoutRoom(editPlan(copy), 'r1');
    expect(placeIn(p, 'a', copy)).toBeNull();
    expect(toSend(p, people, copy).rooms.map((r) => r.id)).toEqual(['r2', 'r3']);
  });
});
