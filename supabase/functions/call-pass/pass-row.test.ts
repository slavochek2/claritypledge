import { assertEquals, assertThrows } from 'https://deno.land/std@0.224.0/assert/mod.ts';
import { passFrom } from './pass-row.ts';

const ROW = {
  call_id: 'c1', pass_id: 7, ends_at: '2027-01-13T10:45:00.4+00:00', room_cap: 14,
  meeting_latest_end: null, grace_until: null, host_minutes_left: null,
};
const END = Date.UTC(2027, 0, 13, 10, 45) / 1000;

Deno.test('P1892: a plain row: nulls are absent, times are whole unix seconds', () => {
  assertEquals(passFrom(ROW), {
    kind: 'ok', passId: 7, callId: 'c1', endsAt: END, roomCap: 14,
    meetingLatestEnd: undefined, graceUntil: undefined, hostMinutesLeft: undefined, breakout: undefined,
  });
});

Deno.test('P1892: minutes left pass through, 0 included; anything that is not a whole number does not', () => {
  const left = (v: unknown) => { const p = passFrom({ ...ROW, host_minutes_left: v }); return p.kind === 'ok' ? p.hostMinutesLeft : 'refused'; };
  assertEquals([left(0), left(30), left(-1), left('30'), left(1.5)], [0, 30, undefined, undefined, undefined]);
});

Deno.test('a row without a call, a pass id or an end throws PassShapeError', () => {
  for (const bad of [null, {}, { ...ROW, call_id: null }, { ...ROW, pass_id: 'x' }, { ...ROW, ends_at: null }]) {
    assertEquals(assertThrows(() => passFrom(bad), Error).name, 'PassShapeError');
  }
});

Deno.test('P1908: where the pass goes while rooms are open; absent when none are', () => {
  const b = (v: unknown) => { const p = passFrom({ ...ROW, breakout: v }); return p.kind === 'ok' ? p.breakout : 'refused'; };
  assertEquals(b(null), undefined);
  assertEquals(b({ room: 'r1', muted: true, until: ROW.ends_at, session: 's1', seat: 3 }), { room: 'r1', muted: true, until: END, session: 's1', seat: 3 });
  assertEquals(b({ room: null, muted: false, until: null, session: 's1', seat: 1 }), { room: null, muted: false, until: null, session: 's1', seat: 1 });
});
