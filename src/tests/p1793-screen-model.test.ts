/** P1793: what the person who stays sees when the other left or dropped, the lost-connection screen, and the copy. */
import { describe, expect, it } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import { screenModel } from '@/app/components/calls/call-screen-model';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { chatCallRow, fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm' } as unknown as ChatSummary;
const group = { conversationId: 'c1', kind: 'group', org: { name: 'Book club' } } as unknown as ChatSummary;
const remote = { isLocal: false } as never;
const local = { isLocal: true } as never;
let n = 0;

/** A direct call answered, with a fresh id (the model remembers when each id's other person was seen). */
function direct(tiles: never[], remoteGone: { identity: string; dropped: boolean } | null) {
  const id = `p1793-call-${++n}`;
  const calls = new Map([[id, { call: chatCallRow({ id, answeredAt: '2026-12-01T10:00:00.000Z' }) }]]) as never;
  return fakeCtx({ conversationId: 'c1', direct: fakeDirect({ directCallId: id, calls }), call: fakeCall({ status: 'in-call', tiles, remoteGone }) });
}
const seenThen = (gone: { identity: string; dropped: boolean } | null) => {
  const ctx = direct([local, remote], null);
  screenModel(ctx, [dm], 1000);
  return { ...ctx, call: fakeCall({ status: 'in-call', tiles: [local], remoteGone: gone }) };
};

describe('P1793 the one who stays', () => {
  it('the other dropped (no reason known): direct mode with the dropped line', () => {
    const m = screenModel(seenThen(null), [dm], 5000)!;
    expect(m.mode).toBe('direct');
    expect(m.message).toBe(CALL_SCREEN_COPY.otherDropped(m.name));
  });
  it('the other dropped (remoteGone dropped): the dropped line', () => {
    const m = screenModel(seenThen({ identity: 'u2', dropped: true }), [dm], 5000)!;
    expect(m.message).toBe(CALL_SCREEN_COPY.otherDropped(m.name));
  });
  it('the other left: the left line', () => {
    const m = screenModel(seenThen({ identity: 'u2', dropped: false }), [dm], 5000)!;
    expect(m.mode).toBe('direct');
    expect(m.message).toBe(CALL_SCREEN_COPY.otherLeft(m.name));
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
