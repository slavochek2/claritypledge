/** P1793 (review round 10): the floating call window shows the call screen's line for the person who stays. The host
 *  reads it from the screen model and passes it to the window. */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeCall } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({ ctx: null as unknown, message: null as string | null, direct: false }));

vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => h.ctx }));
vi.mock('@/app/components/calls/floating-window-store', async (orig) => ({
  ...(await orig<object>()),
  floatingWindowSupported: () => true,
  currentScreenEnd: () => null,
}));
vi.mock('@/app/components/calls/call-screen-model', async (orig) => ({
  ...(await orig<object>()),
  screenModel: () => ({ message: h.message, direct: h.direct }),
}));
vi.mock('@/app/components/calls/CallFloatingWindow', () => ({
  default: ({ notice, direct }: { notice?: string | null; direct?: boolean }) => (
    <p data-testid="window-notice" data-direct={String(direct)}>{notice ?? 'none'}</p>
  ),
}));

import { CallFloatingWindowHost } from '@/app/components/calls/CallFloatingWindowHost';

afterEach(cleanup);

describe('P1793 CallFloatingWindowHost', () => {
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
});
