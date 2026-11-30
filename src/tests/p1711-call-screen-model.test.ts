/**
 * P1711 D22, D24: screenModel, the pure step from the call context to what the call screen shows. One case per mode, built
 * from the smallest context that reaches it, plus the timer text for a direct call (counts from the answer) and a group call
 * (counts from the start).
 */
import { describe, expect, it } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { KnownCall } from '@/app/contexts/use-direct-calls';
import type { Outgoing } from '@/app/contexts/use-direct-call-flow';
import { screenModel } from '@/app/components/calls/call-screen-model';
import { refusalMessage } from '@/app/components/calls/call-ui-kit';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { endMessage, ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { chatCallRow, fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';
import type { UseCall } from '@/lib/calls/use-call';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' } } as unknown as ChatSummary;
const group = { conversationId: 'g1', kind: 'group', org: { name: 'Book club' } } as unknown as ChatSummary;
const NOW = Date.parse('2026-11-25T10:10:00.000Z');
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const local = { ...remote, identity: 'u1', isLocal: true };
const out = (phase: Outgoing['phase'], refusal: Outgoing['refusal'] = null): Outgoing => ({ conversationId: 'c1', video: false, callId: 'call1', phase, refusal });
const inCall = (over: Partial<UseCall> = {}) => fakeCall({ status: 'in-call', tiles: [local, remote] as never, ...over });

describe('P1711 screenModel', () => {
  it('nothing: idle with no outgoing call', () => {
    expect(screenModel(fakeCtx(), [dm], NOW)).toBeNull();
  });

  it('ringing: Calling... before the other phone rings, Ringing... after', () => {
    const calling = screenModel(fakeCtx({ direct: fakeDirect({ outgoing: out('calling') }) }), [dm], NOW);
    expect(calling).toMatchObject({ mode: 'ringing', name: 'Alex', direct: true, status: CALL_SCREEN_COPY.calling });
    const ringing = screenModel(fakeCtx({ direct: fakeDirect({ outgoing: out('ringing') }) }), [dm], NOW);
    expect(ringing).toMatchObject({ mode: 'ringing', status: CALL_SCREEN_COPY.ringing });
    // 'starting' (the microphone is being taken) reads as Calling... too.
    expect(screenModel(fakeCtx({ direct: fakeDirect({ outgoing: out('starting') }) }), [dm], NOW)?.status).toBe(CALL_SCREEN_COPY.calling);
  });

  it('outcome: declined, busy and no answer each have their own line', () => {
    const text = { declined: CALL_SCREEN_COPY.declined, busy: CALL_SCREEN_COPY.busy, no_answer: CALL_SCREEN_COPY.noAnswer } as const;
    for (const phase of ['declined', 'busy', 'no_answer'] as const) {
      expect(screenModel(fakeCtx({ direct: fakeDirect({ outgoing: out(phase) }) }), [dm], NOW)).toMatchObject({ mode: 'outcome', status: text[phase] });
    }
  });

  it('refused: the message of the refusal, the microphone included', () => {
    for (const refusal of ['mic_refused', 'not_offered'] as const) {
      const m = screenModel(fakeCtx({ direct: fakeDirect({ outgoing: out('refused', refusal) }) }), [dm], NOW);
      expect(m).toMatchObject({ mode: 'refused', message: refusalMessage(refusal) });
    }
  });

  it('connecting: joining, and a direct call with nobody else in it yet', () => {
    const joining = screenModel(fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'joining' }) }), [dm], NOW);
    expect(joining).toMatchObject({ mode: 'connecting', status: CALL_SCREEN_COPY.connecting });
    const alone = screenModel(fakeCtx({ conversationId: 'c1', call: inCall({ tiles: [local] as never }) }), [dm], NOW);
    expect(alone?.mode).toBe('connecting');
    // Control: a group with nobody else yet is already "in the call".
    expect(screenModel(fakeCtx({ conversationId: 'g1', call: inCall({ tiles: [local] as never }) }), [group], NOW)?.mode).toBe('group');
  });

  // Changed in review round 1 (Codex 14): the spec's D18 says the timer starts when the other person's media appears, not
  // at the answer, so a slow connect does not open at 00:12. The old test asserted the answer's time.
  it('direct: the timer counts from the other person arriving, not from the answer, and a reconnect keeps it', () => {
    const answered = Date.parse('2026-11-25T10:08:55.000Z'); // 65 s before NOW on the server's clock
    const known: KnownCall = { call: chatCallRow({ id: 'call1', answeredAt: new Date(answered).toISOString() }), clockOffsetMs: 5000, callerName: null, callerAvatarUrl: null };
    const ctx = fakeCtx({ conversationId: 'c1', call: inCall(), direct: fakeDirect({ directCallId: 'call1', calls: new Map([['call1', known]]) }) });
    // The other person is first seen at NOW: 00:00 although the answer was 70 s earlier on this tab's clock.
    expect(screenModel(ctx, [dm], NOW)).toMatchObject({ mode: 'direct', direct: true, status: '00:00' });
    expect(screenModel(ctx, [dm], NOW + 70_000)?.status).toBe('01:10');
    const back = fakeCtx({ ...ctx, call: inCall({ status: 'reconnecting' }) });
    expect(screenModel(back, [dm], NOW + 80_000)?.status).toBe(CALL_SCREEN_COPY.reconnecting);
    expect(screenModel(ctx, [dm], NOW + 90_000)?.status).toBe('01:30');
  });

  it('group: the timer counts from the call start, and Leave (not End call) is the group wording', () => {
    const running = new Map([['g1', chatCallRow({ id: 'r1', conversationId: 'g1', startedAt: '2026-11-25T09:00:00.000Z' })]]);
    const m = screenModel(fakeCtx({ conversationId: 'g1', call: inCall(), running }), [group], NOW);
    expect(m).toMatchObject({ mode: 'group', direct: false, name: 'Book club', status: '1:10:00' });
  });

  it('reconnecting replaces the timer', () => {
    const m = screenModel(fakeCtx({ conversationId: 'c1', call: inCall({ status: 'reconnecting' }) }), [dm], NOW);
    expect(m).toMatchObject({ mode: 'direct', status: CALL_SCREEN_COPY.reconnecting });
  });

  it('ended: an abnormal end waits for OK with its message; a dismissed one shows nothing', () => {
    const failed = { call: fakeCall({ status: 'failed', failure: 'removed' as never }), lastConversationId: 'c1' };
    expect(screenModel(fakeCtx(failed), [dm], NOW)).toMatchObject({ mode: 'ended', message: endMessage('removed', null) });
    expect(screenModel(fakeCtx({ ...failed, dismissed: true }), [dm], NOW)).toBeNull();
  });
  // New (review round 75, Codex 4): a removal whose row gave a server reason (how the server ends a group or event call)
  // shows that reason. Control: the test above, no reason, shows the removal.
  it('ended: a removal with a server reason shows that reason', () => {
    const failed = { call: fakeCall({ status: 'failed', failure: 'removed' as never }), lastConversationId: 'c1', endReason: 'hour' as const };
    expect(screenModel(fakeCtx(failed), [dm], NOW)).toMatchObject({ mode: 'ended', message: ROOM_CALL_COPY.serverEnds.hour });
  });
});
