/** P1793: what the person who stays sees when the other left or dropped, the lost-connection screen, and the copy. */
import { describe, expect, it } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import { LEFT_HOLD_MS, screenModel } from '@/app/components/calls/call-screen-model';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { chatCallRow, fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm' } as unknown as ChatSummary;
const group = { conversationId: 'c1', kind: 'group', org: { name: 'Book club' } } as unknown as ChatSummary;
const remote = { isLocal: false } as never;
const local = { isLocal: true } as never;
let n = 0;

/** A direct call answered, with a fresh id (the model remembers when each id's other person was seen). */
type Gone = { identity: string; dropped: boolean; at: number };
function direct(tiles: never[], remoteGone: Gone | null) {
  const id = `p1793-call-${++n}`;
  const calls = new Map([[id, { call: chatCallRow({ id, answeredAt: '2026-12-01T10:00:00.000Z' }) }]]) as never;
  return fakeCtx({ conversationId: 'c1', direct: fakeDirect({ directCallId: id, calls }), call: fakeCall({ status: 'in-call', tiles, remoteGone }) });
}
const seenThen = (gone: Gone | null) => {
  const ctx = direct([local, remote], null);
  screenModel(ctx, [dm], 1000);
  return { ...ctx, call: fakeCall({ status: 'in-call', tiles: [local], remoteGone: gone }) };
};

describe('P1793 the one who stays', () => {
  // Test changed (review round 1, Opus 3): a null remoteGone is no departure seen by this join (a join back into a call
  // nobody is in), not "no reason known" (remoteGoneOf maps a missing reason to dropped). It says nothing of why.
  it('the other gone with no departure seen by this join: connecting, with no line', () => {
    const m = screenModel(seenThen(null), [dm], 5000)!;
    expect(m.mode).toBe('connecting');
    expect(m.message).toBeNull();
  });
  it('this tab reconnecting (the engine unwound the other person): no line (review round 1, Opus 1)', () => {
    const ctx = seenThen({ identity: 'u2', dropped: true, at: 4000 });
    const m = screenModel({ ...ctx, call: fakeCall({ status: 'reconnecting', tiles: [local], remoteGone: { identity: 'u2', dropped: true, at: 4000 } }) }, [dm], 5000)!;
    expect(m.message).toBeNull();
  });
  // Test changed (P1920): the dropped line shows at once, the moment the other person drops (not held).
  it('the other dropped (remoteGone dropped): the dropped line at once', () => {
    const m = screenModel(seenThen({ identity: 'u2', dropped: true, at: 5000 }), [dm], 5000)!;
    expect(m.message).toBe(CALL_SCREEN_COPY.otherDropped(m.name));
  });
  // Test changed (P1920): the left line waits LEFT_HOLD_MS for the call's end, which the other person's End call sends.
  it('the other left, and the call has not ended by the end of the wait: the left line', () => {
    const m = screenModel(seenThen({ identity: 'u2', dropped: false, at: 1000 }), [dm], 1000 + LEFT_HOLD_MS)!;
    expect(m.mode).toBe('direct');
    expect(m.message).toBe(CALL_SCREEN_COPY.otherLeft(m.name));
    expect(m.held).toBeUndefined();
  });
  // New (P1920): inside the wait, the call stays as it was: the call view and its timer, no line, not "Connecting".
  it('the other left a moment ago: no line yet, and the call view stays (not connecting)', () => {
    const m = screenModel(seenThen({ identity: 'u2', dropped: false, at: 1000 }), [dm], 1000 + LEFT_HOLD_MS - 1)!;
    expect(m.mode).toBe('direct');
    expect(m.message).toBeNull();
    expect(m.held).toBe(true); // review round 4: the floating window reads it to show no waiting line
    expect(m.status).not.toBe(CALL_SCREEN_COPY.connecting);
  });
  it('control: the other never seen is still connecting, with no message', () => {
    const m = screenModel(direct([local], null), [dm], 5000)!;
    expect(m.mode).toBe('connecting');
    expect(m.message).toBeNull();
  });
  it('control: the other is here, no message', () => {
    expect(screenModel(direct([local, remote], null), [dm], 5000)!.message).toBeNull();
  });
  it('a group call with no others shows no line', () => {
    const ctx = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'in-call', tiles: [local] }) });
    expect(screenModel(ctx, [group], 5000)!.message).toBeNull();
  });
});

describe('P1793 leftModel after a lost connection', () => {
  const left = (over: Record<string, unknown>) => ({ conversationId: 'c1', muted: false, cameraOn: false, ended: false, directCallId: 'X', lost: true, ...over });
  it('lost and the call still on: says the connection was lost', () => {
    expect(screenModel(fakeCtx({ left: left({}) }), [dm], 0)!.message).toBe('The call connection was lost.');
  });
  it('lost and the call ended: says it ended', () => {
    expect(screenModel(fakeCtx({ left: left({ ended: true }) }), [dm], 0)!.message).toBe('This call has ended.');
  });
});

describe('P1793 copy', () => {
  it('says exactly', () => {
    expect(CALL_SCREEN_COPY.otherLeft('Ana')).toBe("Ana left the call. You're the only one here.");
    expect(CALL_SCREEN_COPY.otherDropped('Ana')).toBe("Ana's connection dropped. Waiting for them to reconnect…");
  });
});
