/**
 * @file p1892-own-time-over.test.ts
 * @description P1892: a third person taken out of a Free host's call after their 5 minutes reads why; any other removal
 * keeps its own message.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { failureText } from '@/app/components/calls/call-screen-model';
import { noteOwnTime } from '@/app/components/calls/own-time-over';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import type { CallContextValue } from '@/app/contexts/call-context';

const NOW = Date.parse('2026-12-24T10:00:00Z');
const at = (ms: number) => new Date(NOW + ms).toISOString();
const inCall = (until: number | null) => ({ is_host: false, host_limited: until !== null, grace: until === null ? [] : [{ user_id: 'me', name: 'Me', until: at(until) }] });
const text = (over: { endReason?: string; failure?: string; chat?: string } = {}) =>
  failureText({ endReason: over.endReason ?? null } as CallContextValue, (over.failure ?? 'removed') as never, over.chat ?? 'c1', true, NOW);
const WHY = "Your time in this call ended. The host's free plan allows one-on-one calls.";

beforeEach(() => noteOwnTime('c1', 'me', inCall(null)));

describe('taken out of the call', () => {
  it('after the 5 minutes: says so', () => {
    noteOwnTime('c1', 'me', inCall(-20_000));
    expect(text()).toBe(WHY);
  });
  it('an answer from outside the call, read after the removal, does not take the reason away', () => {
    noteOwnTime('c1', 'me', inCall(-20_000));
    noteOwnTime('c1', 'me', {});
    expect(text()).toBe(WHY);
  });
  it.each([
    ['nobody was counting down', () => undefined],
    ['the time was not over yet', () => noteOwnTime('c1', 'me', inCall(180_000))],
    ["it was someone else's time", () => noteOwnTime('c1', 'other', inCall(-20_000))],
    ['the host upgraded meanwhile', () => { noteOwnTime('c1', 'me', inCall(60_000)); noteOwnTime('c1', 'me', inCall(null)); }],
    ['it was in another chat', () => noteOwnTime('c2', 'me', inCall(-20_000))],
  ])('%s: the removal keeps its own message', (_why, before) => {
    before();
    expect(text()).toBe(ROOM_CALL_COPY.ends.removed);
  });
  it("a reason from the server, or another failure, comes first", () => {
    noteOwnTime('c1', 'me', inCall(-20_000));
    expect(text({ endReason: 'hour' })).toBe(ROOM_CALL_COPY.serverEnds.hour);
    expect(text({ failure: 'connection_lost' })).toBe(ROOM_CALL_COPY.ends.connection_lost);
  });
});
