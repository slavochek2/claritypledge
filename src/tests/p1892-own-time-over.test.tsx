/**
 * @file p1892-own-time-over.test.tsx
 * @description P1892: a third person taken out of a Free host's call when their 5 minutes are over reads why; any other removal
 * keeps its own message. The call itself carries it: p1688-use-call.test.ts. Also: the countdown is a timer, not announced
 * every second.
 */
import { describe, expect, it } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { DisconnectReason } from 'livekit-client';
import { endFromDisconnect } from '@/lib/calls/call-join';
import { CallPlanLines } from '@/app/components/calls/CallPlanLines';
import { ROOM_CALL_COPY, endMessage } from '@/app/pages/chat/call/call-room-copy';

const ENDS = Date.parse('2026-12-24T10:05:00Z');
const removedAt = (seconds: number, ends: number | null = ENDS) => endFromDisconnect(DisconnectReason.PARTICIPANT_REMOVED, ends, ENDS + seconds * 1000);

describe('taken out of the call', () => {
  it.each([[0, 'on time'], [59, "at the server's next look"], [170, 'a slow look'], [-50, "this device's clock is behind"]])('%i s after their time (%s): their time is over', (s) => {
    expect(removedAt(s)).toBe('own_time_over');
  });
  it.each([[-120, 'with time left'], [200, 'let stay, and removed later'], [40 * 60, 'much later']])('%i s after their time (%s): removed', (s) => {
    expect(removedAt(s)).toBe('removed');
  });
  it('nobody was timing them: removed', () => expect(removedAt(0, null)).toBe('removed'));
  it('only a removal has this reason', () => {
    expect(endFromDisconnect(DisconnectReason.ROOM_DELETED, ENDS, ENDS)).toBe('ended');
    expect(endFromDisconnect(undefined, ENDS, ENDS)).toBe('connection_lost');
  });
  it('says so, unless the whole call reached its limit at the same time', () => {
    const why = "Your time in this call ended. The host's free plan allows one-on-one calls.";
    expect(endMessage('own_time_over', null)).toBe(why);
    expect(endMessage('own_time_over', 'hour')).toBe(ROOM_CALL_COPY.serverEnds.hour);
    expect(endMessage('own_time_over', 'alone')).toBe(why); // the others went on, and ended later
    expect(endMessage('removed', null)).toBe(ROOM_CALL_COPY.ends.removed);
  });
});

it('the countdown: one sentence to read, its clock a timer that is not announced each second', () => {
  const show = (message: string) => render(<MemoryRouter><CallPlanLines lines={[{ key: 'k', message, showUpgrade: false }]} /></MemoryRouter>);
  const view = show('The call will end for Bob 1:30 in 10:49.');
  expect(screen.getByRole('status').textContent?.trim()).toBe('The call will end for Bob 1:30 in 10:49.');
  expect(screen.getByRole('timer').textContent).toBe('10:49');
  expect(screen.getByRole('timer').getAttribute('aria-live')).toBe('off');
  view.unmount();
  show('No clock here.');
  expect(screen.getByRole('status').textContent?.trim()).toBe('No clock here.');
});
