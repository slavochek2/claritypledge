/**
 * P1805 S3, S4: a refused ring says when calling again works, and the screen then offers Call again.
 * - the ring's CC007 detail (whole seconds) is read into the refusal, and anything else is ignored;
 * - the refused screen counts down to that deadline, then shows Call again next to Close;
 * - a refusal without a time stays today's: the message and Close only.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { Outgoing } from '@/app/contexts/use-direct-call-flow';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a) } }));

import { ringCall, retrySecondsFrom } from '@/app/data/chat-calls';
import { screenModel } from '@/app/components/calls/call-screen-model';
import { refusalMessage } from '@/app/components/calls/call-ui-kit';
import { CallControls } from '@/app/components/calls/CallControls';
import { CallStage } from '@/app/components/calls/CallStage';
import { CALL_SCREEN_COPY, formatWaitLeft } from '@/app/pages/chat/call/call-screen-copy';
import { fakeCall } from './helpers/p1711-call-fakes';
import { fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' } } as unknown as ChatSummary;
const NOW = Date.parse('2026-12-09T08:00:00.000Z');
const refused = (retryAt?: number): Outgoing => ({ conversationId: 'c1', video: true, callId: null, phase: 'refused', refusal: 'too_many', retryAt });

afterEach(cleanup);

describe('P1805 retrySecondsFrom: the CC007 detail', () => {
  it('reads a positive whole number of seconds, up to an hour', () => {
    expect(retrySecondsFrom('61')).toBe(61);
    expect(retrySecondsFrom('1')).toBe(1);
    expect(retrySecondsFrom('3600')).toBe(3600);
    expect(retrySecondsFrom('3601')).toBeUndefined();
  });
  it('ignores anything else', () => {
    for (const bad of [undefined, null, '', '0', '-5', '1.5', 'abc', '61 seconds', 61, '9999999']) {
      expect(retrySecondsFrom(bad)).toBeUndefined();
    }
  });
});

describe('P1805 ringCall: a too_many refusal carries its wait', () => {
  beforeEach(() => rpc.mockReset());
  it('CC007 with a detail: too_many and the seconds', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'CC007', details: '361', message: 'calls: too many' } });
    expect(await ringCall('c1', false)).toEqual({ ok: false, reason: 'too_many', retryAfterS: 361 });
  });
  it('CC007 from an older server (no detail): too_many and no time', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'CC007', details: null, message: 'calls: too many' } });
    expect(await ringCall('c1', false)).toEqual({ ok: false, reason: 'too_many' });
  });
  it('another refusal never carries a time, even with a numeric detail', async () => {
    rpc.mockResolvedValue({ data: null, error: { code: 'CC002', details: '30', message: 'calls: month used' } });
    expect(await ringCall('c1', false)).toEqual({ ok: false, reason: 'month_used' });
  });
});

describe('P1805 formatWaitLeft', () => {
  it('m:ss, rounded up to the whole second, never negative', () => {
    expect(formatWaitLeft(125_400)).toBe('2:06');
    expect(formatWaitLeft(1)).toBe('0:01');
    expect(formatWaitLeft(60_000)).toBe('1:00');
    expect(formatWaitLeft(901_000)).toBe('15:01');
    expect(formatWaitLeft(0)).toBe('0:00');
    expect(formatWaitLeft(-5_000)).toBe('0:00');
  });
});

describe('P1805 screenModel: the countdown, then Call again', () => {
  const model = (out: Outgoing, now: number) => screenModel(fakeCtx({ direct: fakeDirect({ outgoing: out }) }), [dm], now);

  it('before the deadline: the reason, then the wait in m:ss (rounded up) as a timer, and no Call again', () => {
    const m = model(refused(NOW + 125_400), NOW);
    expect(m).toMatchObject({ mode: 'refused', message: CALL_SCREEN_COPY.tooManyLead, messageTimer: CALL_SCREEN_COPY.tooManyWait('2:06'), canCallAgain: false });
    expect(model(refused(NOW + 9_000), NOW)?.messageTimer).toBe(CALL_SCREEN_COPY.tooManyWait('0:09'));
  });
  it('at and after the deadline: ready, with Call again, and no timer', () => {
    expect(model(refused(NOW), NOW)).toMatchObject({ mode: 'refused', message: CALL_SCREEN_COPY.tooManyReady, canCallAgain: true });
    expect(model(refused(NOW), NOW)?.messageTimer).toBeUndefined();
    expect(model(refused(NOW - 5_000), NOW)?.canCallAgain).toBe(true);
  });
  it('no time (an older server): today\'s message, no countdown, no Call again', () => {
    expect(model(refused(undefined), NOW)).toMatchObject({ mode: 'refused', message: refusalMessage('too_many'), canCallAgain: false });
    expect(model(refused(undefined), NOW)?.messageTimer).toBeUndefined();
  });
  it('another refusal never counts down, even carrying a deadline', () => {
    const other: Outgoing = { ...refused(NOW - 1), refusal: 'month_used' };
    expect(model(other, NOW)).toMatchObject({ mode: 'refused', message: refusalMessage('month_used'), canCallAgain: false });
  });
});

describe('P1805 CallControls on the refused screen', () => {
  const show = (out: Outgoing, now: number) => {
    const ctx = fakeCtx({ screenOpen: true, direct: fakeDirect({ outgoing: out }) });
    const m = screenModel(ctx, [dm], now)!;
    render(<CallControls model={m} ctx={ctx} chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()} transcribe={null} />);
    return ctx;
  };
  it('while waiting: Close only', () => {
    show(refused(NOW + 60_000), NOW);
    expect(screen.queryByTestId('call-again')).toBeNull();
    expect(screen.getByTestId('call-close')).toBeTruthy();
  });
  it('once ready: Call again rings once, with the same video choice, next to Close', () => {
    const ctx = show(refused(NOW - 1), NOW);
    expect(screen.getByTestId('call-close')).toBeTruthy();
    fireEvent.click(screen.getByTestId('call-again'));
    expect(ctx.ring).toHaveBeenCalledTimes(1);
    expect(ctx.ring).toHaveBeenCalledWith('c1', true);
  });
  it('a refusal without a time: Close only', () => {
    show(refused(undefined), NOW);
    expect(screen.queryByTestId('call-again')).toBeNull();
    expect(screen.getByTestId('call-close')).toBeTruthy();
  });
});

describe('P1805 the refused screen\'s message: announced once, the countdown beside it is not', () => {
  const stage = (out: Outgoing, now: number) => {
    const ctx = fakeCtx({ screenOpen: true, direct: fakeDirect({ outgoing: out }) });
    const m = screenModel(ctx, [dm], now)!;
    render(<CallStage model={m} call={fakeCall()} preview={null} onOk={vi.fn()} />);
  };
  it('waiting: the reason in the alert, the time in a timer, read together as one sentence', () => {
    stage(refused(NOW + 42_000), NOW);
    expect(screen.getByRole('alert').textContent).toBe(CALL_SCREEN_COPY.tooManyLead);
    expect(screen.getByRole('timer').textContent).toBe(CALL_SCREEN_COPY.tooManyWait('0:42'));
    expect(screen.getByTestId('call-screen-message').textContent).toBe('Too many calls in a few minutes. You can call again in 0:42.');
  });
  it('ready: the alert says so, and there is no timer', () => {
    stage(refused(NOW - 1), NOW);
    expect(screen.getByRole('alert').textContent).toBe(CALL_SCREEN_COPY.tooManyReady);
    expect(screen.queryByRole('timer')).toBeNull();
  });
});
