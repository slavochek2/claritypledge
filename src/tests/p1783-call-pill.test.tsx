/**
 * P1783 (founder chose "pill with warnings, now"): the call's transcription pill says what the blue bar said — who
 * started it, and any warning — so a one-on-one call loses nothing by trading the bar for the pill.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

const h = vi.hoisted(() => ({ starter: null as string | null, capture: {} as Record<string, unknown> }));
vi.mock('@/app/contexts/call-auto-transcribe', () => ({ useAutoJoinedBy: () => h.starter }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => h.capture }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => false }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));
vi.mock('@/app/components/session/capture-level-meter', () => ({ CaptureLevelMeter: () => null }));
// The pill's Stop: who else is there cannot be read here, so it asks (the safe side).
vi.mock('@/app/data/transcribe-capture-status', () => ({ countOthersInTranscript: () => Promise.resolve(null) }));

import { CallTranscribePill } from '@/app/components/calls/CallTranscribePill';

const base = {
  phase: 'capturing', roomId: 'room-1', memberId: 'member-1', conversationId: 'c1', stopping: false, manualPaused: false,
  inputSilent: false, micLost: false, micSwitched: false, tapDown: false, audioStuck: false, open: vi.fn(), reconnectMic: vi.fn(),
};

describe('the call pill says what the blue bar said', () => {
  beforeEach(() => { h.starter = null; h.capture = { ...base }; });

  // Changed by P1857 round 2, D33 (approved 2026-12-17): what happens to everyone first, then who started it.
  // Was: "Anna is transcribing".
  it('names who started it, on every screen', () => {
    h.starter = 'Anna';
    render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} />);
    const status = screen.getByTestId('call-transcribe-pill-status');
    expect(status.textContent).toBe('Transcribing everyone · started by Anna');
    expect(status.className).not.toMatch(/\bhidden\b/);
  });

  // P1853 (founder 2026-12-16): one person's start transcribes everyone, so the list's row does not repeat who it was.
  // Tooltip changed by P1857 round 2, D33 (approved 2026-12-17), in the label's own words. Was: "Anna is transcribing".
  it('as a row of the Call activity list it says "Transcribing", the starter only in its tooltip; a warning still wins', () => {
    h.starter = 'Anna';
    const view = render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} named />);
    const status = screen.getByTestId('call-transcribe-pill-status');
    expect(status.textContent).toBe('Transcribing');
    expect(status).toHaveAttribute('title', 'Transcribing everyone · started by Anna');
    h.capture = { ...base, inputSilent: true };
    view.rerender(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} named />);
    expect(screen.getByTestId('call-transcribe-pill-status').textContent).toBe('No sound');
  });

  it('running and unnamed, says Transcribing on a phone only as a row of the Call activity list', () => {
    const view = render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} />);
    expect(screen.getByTestId('call-transcribe-pill-status').className).toMatch(/(^|\s)hidden(\s|$)/);
    view.rerender(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} named />);
    expect(screen.getByTestId('call-transcribe-pill-status').className).not.toMatch(/\bhidden\b/);
  });

  it('a warning wins over the name, and "No sound" shows in red', () => {
    h.starter = 'Anna';
    h.capture = { ...base, inputSilent: true };
    render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} />);
    const status = screen.getByTestId('call-transcribe-pill-status');
    expect(status.textContent).toBe('No sound');
    expect(status.getAttribute('data-warn')).toBe('true');
    expect(screen.queryByTestId('call-transcribe-reconnect')).toBeNull();
  });

  // Changed by P1857 round 2, D33: the starter's own label says "you". Was: "Transcribing".
  it('started here: "Transcribing everyone · started by you", shown on wide screens only', () => {
    render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} />);
    const status = screen.getByTestId('call-transcribe-pill-status');
    expect(status.textContent).toBe('Transcribing everyone · started by you');
    expect(status.className).toMatch(/\bhidden\b.*\bsm:flex\b/);
  });

  // Review round 2 (Gemini): every state but the all-is-well one shows on a phone too.
  it('"Paused" shows on every screen, not in red', () => {
    h.capture = { ...base, phase: 'paused', manualPaused: true };
    render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} />);
    const status = screen.getByTestId('call-transcribe-pill-status');
    expect(status.textContent).toBe('Paused');
    expect(status.getAttribute('data-warn')).toBe('false');
    expect(status.className).not.toMatch(/\bhidden\b/);
  });

  it('not recording: "Not recording" in red and an icon-only Reconnect mic on a phone, named for screen readers', () => {
    const reconnectMic = vi.fn(() => Promise.resolve());
    h.capture = { ...base, tapDown: true, reconnectMic };
    render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} />);
    expect(screen.getByTestId('call-transcribe-pill-status').textContent).toBe('Not recording');
    const btn = screen.getByRole('button', { name: 'Reconnect mic' });
    expect(btn.className).toMatch(/max-sm:w-10/);
    btn.click();
    expect(reconnectMic).toHaveBeenCalledTimes(1);
  });

  it("the pill's Stop asks first when someone else may be in it", async () => {
    const stop = vi.fn();
    render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={stop} />);
    screen.getByTestId('call-transcribe-stop').click();
    expect(await screen.findByTestId('stop-confirm-dialog')).toBeTruthy();
    expect(stop).not.toHaveBeenCalled();
  });
});
