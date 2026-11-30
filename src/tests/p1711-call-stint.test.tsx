/**
 * P1711 review round 118 (Opus 1): the call ending ends its stint, so a person whose call ended (End pressed by mistake, a
 * lost connection) rejoins the transcript in their next call. CallAutoTranscribe watches the call, not the part it mounts,
 * so a part mounted again mid-call never forgets a Stop pressed in that call.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

const call = vi.hoisted(() => ({ value: null as null | Record<string, unknown> }));
const forget = vi.hoisted(() => vi.fn());
vi.mock('@/app/contexts/call-context', () => ({
  useRoomCall: () => call.value,
  // The real check, so the statuses below mean what they mean in the app (round 119, Opus 6: this was `status !== 'idle'`).
  callBusy: (status: string) => ['joining', 'in-call', 'reconnecting', 'leaving'].includes(status),
}));
// Test change (round 126, Opus M1): the part now also tells the module whose call it is, from the signed-in account; both
// are stubbed here, since this file pins only the call's end (claimCallState is pinned in p1711-call-auto-transcribe).
vi.mock('@/app/contexts/call-auto-transcribe', () => ({ forgetCallStint: forget, claimCallState: vi.fn() }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'me' } }) }));

import { CallAutoTranscribe } from '@/app/components/calls/CallAutoTranscribe';

const inCall = (status: string, conversationId = 'chat-1') => ({ conversationId, call: { status } });

beforeEach(() => {
  forget.mockClear();
  call.value = null;
});

describe('P1711 a call ending forgets its rooms', () => {
  it('forgets once the call ends, not while it is up', () => {
    call.value = inCall('in-call');   // round 119, Opus 6: was 'connected', a status the call never has
    const { rerender } = render(<CallAutoTranscribe />);
    rerender(<CallAutoTranscribe />);
    call.value = inCall('reconnecting');
    rerender(<CallAutoTranscribe />);
    expect(forget).not.toHaveBeenCalled();
    call.value = inCall('idle');
    rerender(<CallAutoTranscribe />);
    expect(forget).toHaveBeenCalledTimes(1);
  });

  // Added (round 119, Opus 6): the two ends the first case does not reach.
  it('forgets when the call fails, and when it moves straight to another chat', () => {
    call.value = inCall('in-call');
    const { rerender } = render(<CallAutoTranscribe />);
    call.value = inCall('failed');
    rerender(<CallAutoTranscribe />);
    expect(forget).toHaveBeenCalledTimes(1);
    call.value = inCall('in-call');
    rerender(<CallAutoTranscribe />);
    call.value = inCall('in-call', 'chat-2');
    rerender(<CallAutoTranscribe />);
    expect(forget).toHaveBeenCalledTimes(2);
  });

  it('forgets nothing when no call was up', () => {
    const { rerender } = render(<CallAutoTranscribe />);
    rerender(<CallAutoTranscribe />);
    expect(forget).not.toHaveBeenCalled();
  });
});
