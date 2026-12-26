/**
 * P1711 D8, review round 7 (Opus H1): the call bar draws exactly once, in the right place. Drawn above the layout it sat
 * under the fixed sidebar and nav and pushed the full-height screens taller than the screen; it now draws in the layout's
 * slot, in a full-height page's own slot (which takes it from the layout), or, only with no slot, at the root.
 * The real provider counts the slots; the bar itself is a marker. Controls: with no slot the fallback draws it, and
 * removing the page slot hands it back to the layout.
 */
import { render, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.mock('@/app/components/calls/CallBar', () => ({ CallBar: () => <span data-testid="bar-marker" /> }));
vi.mock('@/app/contexts/offline-status-context', () => ({ useOfflineStripShown: () => false, useConnectivity: () => ({ offline: false, reconnectTick: 0 }) }));
// Review round 15 (Opus L1): the provider reads the session's person, so the signed-in mock carries a matching session.
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1' } } }) }));
vi.mock('@/lib/calls/use-call', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/calls/use-call')>()),
  useCall: () => ({ status: 'idle', failure: null, place: { room: null, session: null, seat: 0 }, moving: null, join: vi.fn(), leave: vi.fn(), tiles: [] }),
}));
vi.mock('@/lib/audio/mic-owner', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/audio/mic-owner')>()),
  announceCallStarting: vi.fn(),
  setCallHoldsMic: vi.fn(),
}));
// The real module with the poll stubbed, so the provider's other import (whenVisible) is the real one (review round 11, Gemini 3).
vi.mock('@/lib/visible-poll', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/visible-poll')>()),
  startVisiblePoll: () => () => {},
}));
// Round 21 (Opus 7): the room capture state the fallback reads; the real module otherwise.
const capture = vi.hoisted(() => ({ barSlotCount: 0, barVisible: false, registerBarSlot: vi.fn(() => () => {}) }));
vi.mock('@/app/components/session/room-capture-bar', () => ({ RoomCaptureBar: () => <span data-testid="capture-marker" /> }));
vi.mock('@/app/contexts/room-capture-context', async (importActual) => {
  const real = await importActual<typeof import('@/app/contexts/room-capture-context')>();
  return { ...real, useRoomCapture: () => ({ ...real.useRoomCapture(), ...capture }) };
});
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: vi.fn().mockResolvedValue(null) }));
// P1917: the bars come in the call screen's file; only the real bars are loaded here, not the whole call screen.
vi.mock('@/app/contexts/call-layer-overlays', async () => ({ CallBars: (await import('@/app/components/calls/call-bars')).default }));

import { CallProvider } from '@/app/contexts/call-provider';
import { CallBarFallback, CallBarPageSlot, CallBarSlot } from '@/app/components/calls/call-bar-slot';
import { callBarsPart } from '@/app/components/calls/call-bars-part';
import { captureBarPart } from '@/app/components/session/capture-bar-part';

const markers = () => screen.queryAllByTestId('bar-marker');
// P1917: the bars load after opening; here they have.
beforeAll(async () => { await Promise.all([callBarsPart.load(), captureBarPart.load()]); });

const slotOf = (el: HTMLElement | undefined) => el?.closest('[data-testid="call-bar-slot"]') ?? null;

describe('P1711 where the call bar draws', () => {
  it('control: no slot on the route, the fallback at the root draws it', () => {
    render(<CallProvider><CallBarFallback /></CallProvider>);
    expect(markers()).toHaveLength(1);
    expect(slotOf(markers()[0])).toBeNull();
  });
  // Review round 22 (Gemini 3; replaces the round-21 test, which pinned the in-flow bar that scrolled away): the two
  // fallback bars stick together in one container, and the call fallback holds the capture bar's slot.
  it('the fallback claims the capture slot and sticks both bars together; a page slot keeps the capture bar', () => {
    const box = () => screen.getByTestId('call-bar-fallback');
    const captured = () => box().querySelector('[data-testid="capture-marker"]');
    capture.registerBarSlot.mockClear();
    const view = render(<CallProvider><CallBarFallback /></CallProvider>);
    expect(capture.registerBarSlot).toHaveBeenCalledTimes(1);
    expect(box().className).toContain('sticky top-0');
    expect(captured()).toBeNull(); // no recording: the call bar alone
    Object.assign(capture, { barSlotCount: 1, barVisible: true }); // only this registration counts
    try {
      view.rerender(<CallProvider><CallBarFallback /></CallProvider>);
      expect(captured()).not.toBeNull();
      expect(box().querySelector('[data-testid="bar-marker"]')).not.toBeNull();
      Object.assign(capture, { barSlotCount: 2, barVisible: true }); // a page's own slot draws the capture bar
      view.rerender(<CallProvider><CallBarFallback /></CallProvider>);
      expect(captured()).toBeNull();
    } finally {
      Object.assign(capture, { barSlotCount: 0, barVisible: false });
    }
  });
  it('a layout slot draws it, and the fallback then draws nothing', () => {
    render(<CallProvider><CallBarFallback /><CallBarSlot /></CallProvider>);
    expect(markers()).toHaveLength(1);
    expect(slotOf(markers()[0])).not.toBeNull();
  });
  it("a full-height page's own slot takes it from the layout: drawn once, in the page's column", () => {
    render(
      <CallProvider>
        <CallBarFallback />
        <CallBarSlot />
        <div data-testid="page-column"><CallBarPageSlot /></div>
      </CallProvider>,
    );
    expect(markers()).toHaveLength(1);
    expect(markers()[0]?.closest('[data-testid="page-column"]')).not.toBeNull();
  });
  it('control: the page slot leaving hands it back to the layout', () => {
    const view = render(<CallProvider><CallBarFallback /><CallBarSlot /><div data-testid="page-column"><CallBarPageSlot /></div></CallProvider>);
    view.rerender(<CallProvider><CallBarFallback /><CallBarSlot /><div data-testid="page-column" /></CallProvider>);
    expect(markers()).toHaveLength(1);
    expect(markers()[0]?.closest('[data-testid="page-column"]')).toBeNull();
  });
  it('the layout slot sticks below the fixed nav and keeps its height in a full-height column', () => {
    render(<CallProvider><CallBarSlot /></CallProvider>);
    const cls = slotOf(markers()[0])?.className ?? '';
    expect(cls).toContain('sticky');
    expect(cls).toContain('shrink-0');
    expect(cls).toContain('top-[calc(4rem+env(safe-area-inset-top))]');
  });
});
