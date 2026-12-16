/**
 * P1725 live UAT round 3 (founder, 2026-12-02): call chrome.
 * - the transcribe pill: quiet grey waveform, order Stop, Open room, hover hints (P1799: Clarify moved to the bottom bar)
 * - the bottom bar's Transcribe is filled blue while nobody transcribes
 * - the principle overlay's strip is the call bar's own (timer, Mute, Leave)
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown }, meterProps: [] as Array<{ quiet?: boolean }> }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/contexts/room-capture-context', () => ({
  useRoomCapture: () => ({ open: vi.fn(), stopping: false, phase: 'capturing', roomId: 'r1', conversationId: 'c1' }),
}));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => true }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));
vi.mock('@/app/components/session/capture-level-meter', () => ({
  CaptureLevelMeter: (p: { quiet?: boolean }) => { h.meterProps.push(p); return <span data-testid="meter" />; },
}));
vi.mock('@/app/data/event-room-service', () => ({ tryRoomRoster: vi.fn().mockResolvedValue([]) }));

import { CallTranscribePill } from '@/app/components/calls/CallTranscribePill';
import { CallControls } from '@/app/components/calls/CallControls';
import { EventRoomPrincipleOverlay } from '@/app/components/calls/EventRoomPrincipleOverlay';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

afterEach(() => { cleanup(); h.meterProps.length = 0; h.ctx.value = null; });

describe('transcribe pill', () => {
  // P1799 (founder 2026-12-10): Clarify moved from the pill to the bottom bar (it stays visible when the labels shrink).
  it('quiet waveform, order Stop then Open room, each with a hover hint, and no Clarify in the pill', () => {
    render(<CallTranscribePill onOpenRoom={vi.fn()} onStop={vi.fn()} />);
    expect(h.meterProps.every((p) => p.quiet === true)).toBe(true);
    const ids = ['call-transcribe-stop', 'call-transcribe-open-room'];
    const els = ids.map((id) => screen.getByTestId(id));
    els.forEach((el) => expect(el.getAttribute('title')).toBeTruthy());
    els.forEach((el) => expect(el.getAttribute('aria-label')).toBeTruthy());
    els.forEach((el) => expect(el.className).toMatch(/min-h-10|h-10/));
    expect(els[0]!.compareDocumentPosition(els[1]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(els[0]!.className).not.toContain('bg-blue');
    expect(screen.queryByRole('button', { name: 'Clarify' })).toBeNull();
  });
});

describe('bottom bar Transcribe', () => {
  const bar = (on: boolean) => {
    const ctx = fakeCtx({ call: fakeCall({ status: 'in-call' }) });
    render(
      <CallControls
        model={{ mode: 'connected', direct: false } as never}
        ctx={ctx}
        chatOpen={false}
        chatDot={false}
        onChat={vi.fn()}
        onEnd={vi.fn()}
        transcribe={{ on, starting: false, start: vi.fn(), stop: vi.fn() }}
      />,
    );
    return screen.getByTestId('call-transcribe');
  };
  it('is filled blue while nobody transcribes', () => {
    expect(bar(false).className).toContain('bg-blue-600');
  });
  it('is never a white or grey outlined action', () => {
    const cls = bar(false).className;
    expect(cls).not.toContain('bg-white');
  });
});

describe('P1777 UAT: device arrows as in Google Meet', () => {
  it('the arrow sits first in one pill with its microphone or camera button', () => {
    const ctx = fakeCtx({ call: fakeCall({ status: 'in-call' }) });
    render(<CallControls model={{ mode: 'connected', direct: false } as never} ctx={ctx} chatOpen={false} chatDot={false} onChat={vi.fn()} onEnd={vi.fn()} transcribe={null} />);
    for (const [section, button] of [['mic', 'chat-call-mute'], ['cam', 'chat-call-camera']] as const) {
      const pill = screen.getByTestId(`device-pill-${section}`);
      const arrow = screen.getByTestId(`device-menu-${section}`);
      const target = screen.getByTestId(button);
      expect(pill.contains(arrow) && pill.contains(target)).toBe(true);
      expect(arrow.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(arrow.className.split(' ').filter((c) => c.startsWith('bg-'))).toEqual([]); // no fill of its own: the pill is the fill
    }
  });
});

describe('principle overlay strip', () => {
  it('carries the timer, Mute and Leave of the call bar, and tapping the name closes the overlay', () => {
    const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' } } as unknown as ChatSummary;
    const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
    h.ctx.value = fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [remote] as never }) });
    const onClose = vi.fn();
    render(
      <ChatContext.Provider value={{ chats: [dm], goToChat: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter>
          <EventRoomPrincipleOverlay open eventId="e1" selfOptedIn={false} onClose={onClose} onSelectChoice={vi.fn()} />
        </MemoryRouter>
      </ChatContext.Provider>,
    );
    expect(screen.getByTestId('call-bar-label').textContent).toContain('Alex');
    expect(screen.getByTestId('call-bar-mute')).toBeTruthy();
    expect(screen.getByTestId('call-bar-end')).toBeTruthy();
    fireEvent.click(screen.getByTestId('call-bar-return'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // P1863: once the call has ended under the principle screen, its own bar looks the same and is still the way back.
  it.each([['Alex', 'Return to callAlex', 'Return to call: Alex'], [undefined, 'Return to call', 'Return to call']])(
    'with no call left, the fallback bar for name %s says %s', (callName, text, label) => {
      h.ctx.value = null;
      const onClose = vi.fn();
      render(
        <MemoryRouter>
          <EventRoomPrincipleOverlay open eventId="e1" callName={callName} selfOptedIn={false} onClose={onClose} onSelectChoice={vi.fn()} />
        </MemoryRouter>,
      );
      const back = screen.getByTestId('principle-back-to-call');
      expect(back.textContent).toBe(text);
      expect(back.getAttribute('aria-label')).toBe(label);
      expect(back.parentElement?.className).toContain('bg-blue-700');
      fireEvent.click(back);
      expect(onClose).toHaveBeenCalledTimes(1);
    });
});
