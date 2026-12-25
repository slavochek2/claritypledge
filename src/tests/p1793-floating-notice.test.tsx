/** P1793 (review round 10): the floating call window shows the call screen's line for the person who stays. The host
 *  reads it from the screen model and passes it to the window. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeCall } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({ ctx: null as unknown, message: null as string | null, direct: false, from: null as number | null, held: false, lastNow: 0 }));

vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => h.ctx }));
vi.mock('@/app/components/calls/floating-window-store', async (orig) => ({
  ...(await orig<object>()),
  floatingWindowSupported: () => true,
  currentScreenEnd: () => null,
}));
vi.mock('@/app/components/calls/call-screen-model', async (orig) => ({
  ...(await orig<object>()),
  // `from`: the line shows only once the model is asked at that time or later (P1920: a held left line).
  screenModel: (_ctx: unknown, _chats: unknown, now: number) => {
    h.lastNow = now;
    const shows = h.from === null || now >= h.from;
    return { message: shows ? h.message : null, direct: h.direct, held: h.held && !shows };
  },
}));
vi.mock('@/app/components/calls/CallFloatingWindow', () => ({
  default: ({ notice, direct }: { notice?: string | null; direct?: boolean }) => (
    <p data-testid="window-notice" data-direct={String(direct)}>{notice ?? 'none'}</p>
  ),
}));

import { CallFloatingWindowHost } from '@/app/components/calls/CallFloatingWindowHost';

afterEach(cleanup);

describe('P1793 CallFloatingWindowHost', () => {
  // New (P1920, review round 5, Codex 1): the model is given the time now, never a clock stopped when the host mounted;
  // the call timer keeps the first time it is given, so a stale one would backdate it.
  it('P1920: with no departure held, the model gets the current time, not the time the host mounted', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(1_000_000);
      h.ctx = { call: fakeCall({ status: 'in-call' }), conversationId: 'c1', leave: vi.fn() };
      h.message = null;
      const { rerender } = render(<CallFloatingWindowHost />);
      vi.setSystemTime(1_000_000 + 20 * 60_000);
      h.ctx = { call: fakeCall({ status: 'in-call' }), conversationId: 'c1', leave: vi.fn() };
      rerender(<CallFloatingWindowHost />);
      expect(h.lastNow).toBe(1_000_000 + 20 * 60_000);
    } finally {
      vi.useRealTimers();
    }
  });

  it("passes the screen model's line to the window; none when the model has none (control)", async () => {
    h.ctx = { call: fakeCall({ status: 'in-call' }), conversationId: 'c1', leave: vi.fn() };
    h.message = "Ada left the call. You're the only one here.";
    render(<CallFloatingWindowHost />);
    expect((await screen.findByTestId('window-notice')).textContent).toBe("Ada left the call. You're the only one here.");
    cleanup();
    h.message = null;
    render(<CallFloatingWindowHost />);
    expect((await screen.findByTestId('window-notice')).textContent).toBe('none');
  });
  // New (P1920 D1): the host tells the window whether the call is a one-on-one, so its end button reads End call.
  it('P1920: passes direct from the screen model to the window', async () => {
    h.ctx = { call: fakeCall({ status: 'in-call' }), conversationId: 'c1', leave: vi.fn() };
    h.message = null;
    h.direct = true;
    render(<CallFloatingWindowHost />);
    expect((await screen.findByTestId('window-notice')).getAttribute('data-direct')).toBe('true');
    cleanup();
    h.direct = false;
    render(<CallFloatingWindowHost />);
    expect((await screen.findByTestId('window-notice')).getAttribute('data-direct')).toBe('false');
  });
  // New (P1920): a held "left the call" line reaches the window once its wait is over, with nothing else re-rendering
  // the host: the host keeps its own clock while the call is live (before, it read the time only when re-rendered).
  // Changed in review round 4 (Gemini 1, 2; Codex 2): while held the window gets an empty notice (no waiting line), and the
  // clock runs only while a departure the person made themselves is there.
  it('P1920: the window says nothing while a line is held, and shows it once the clock passes its wait', async () => {
    h.ctx = { call: fakeCall({ status: 'in-call', remoteGone: { identity: 'u2', dropped: false, at: Date.now() } }), conversationId: 'c1', leave: vi.fn() };
    h.direct = true;
    h.held = true;
    h.message = "Ada left the call. You're the only one here.";
    h.from = Date.now() + 300;
    render(<CallFloatingWindowHost />);
    expect((await screen.findByTestId('window-notice')).textContent).toBe('');
    expect(await screen.findByText(h.message, {}, { timeout: 2500 })).toBeTruthy();
    h.from = null;
    h.held = false;
  });
});
