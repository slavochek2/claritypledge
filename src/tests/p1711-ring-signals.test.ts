/**
 * @file p1711-ring-signals.test.ts
 * @description P1711 review round 2 (Codex 11): the caller's name often arrives after the call starts ringing. The
 * notification must survive that: it is shown once while the tab is hidden and closed only when ringing ends (or a
 * different call rings), never because the name changed. Controls: ringing ending closes it; a new call closes the old one.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';

const n = vi.hoisted(() => ({ show: vi.fn(async () => {}), close: vi.fn(async () => {}) }));
vi.mock('@/lib/calls/call-notify', () => ({ showCallNotice: n.show, closeCallNotice: n.close }));
vi.mock('@/lib/calls/call-sounds', () => ({ startTone: () => () => {} }));

import { useRingSignals } from '@/app/contexts/use-ring-signals';
import type { Incoming } from '@/app/contexts/use-direct-call-flow';

const ring = (over: Partial<Incoming> = {}): Incoming => ({
  callId: 'call-1', conversationId: 'dm-1', video: false, callerName: null, callerAvatarUrl: null,
  noticeOnly: false, answering: false, micBlocked: false, ...over,
});

function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
}

beforeEach(() => {
  n.show.mockClear();
  n.close.mockClear();
  setVisibility('hidden');
});
afterEach(() => setVisibility('visible'));

describe('P1711 ring signals: the notification', () => {
  it('the caller name arriving later does not close the notification or show a second one', () => {
    const { rerender } = renderHook(({ inc }) => useRingSignals(inc, null), { initialProps: { inc: ring() as Incoming | null } });
    expect(n.show).toHaveBeenCalledTimes(1);
    rerender({ inc: ring({ callerName: 'Caller' }) });
    expect(n.close).not.toHaveBeenCalled();
    expect(n.show).toHaveBeenCalledTimes(1);
  });

  it('control: ringing ending closes the notification for that call', () => {
    const { rerender } = renderHook(({ inc }) => useRingSignals(inc, null), { initialProps: { inc: ring() as Incoming | null } });
    rerender({ inc: null });
    expect(n.close).toHaveBeenCalledWith('call-1');
  });

  it('control: a different call ringing closes the old notification and shows the new one', () => {
    const { rerender } = renderHook(({ inc }) => useRingSignals(inc, null), { initialProps: { inc: ring() as Incoming | null } });
    rerender({ inc: ring({ callId: 'call-2' }) });
    expect(n.close).toHaveBeenCalledWith('call-1');
    expect(n.show).toHaveBeenCalledTimes(2);
  });

  it('the tab title uses the name once it arrives', () => {
    vi.useFakeTimers();
    try {
      const { rerender } = renderHook(({ inc }) => useRingSignals(inc, null), { initialProps: { inc: ring() as Incoming | null } });
      rerender({ inc: ring({ callerName: 'Caller' }) });
      const seen = new Set<string>();
      for (let i = 0; i < 3; i++) {
        vi.advanceTimersByTime(1000);
        seen.add(document.title);
      }
      expect([...seen].some((t) => t.includes('Caller'))).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  // New (P1711 review round 14, Gemini 4): the privacy policy says an iPhone or iPad gets a notice only, with no title
  // change or notification; a hidden tab with a notice-only call keeps its title and shows nothing. The test above is the control.
  it('a notice-only call (iPhone, iPad) leaves a hidden tab title alone and shows no notification', () => {
    vi.useFakeTimers();
    try {
      document.title = 'Clarity';
      renderHook(() => useRingSignals(ring({ callerName: 'Caller', noticeOnly: true }), null));
      for (let i = 0; i < 3; i++) {
        vi.advanceTimersByTime(1000);
        expect(document.title).toBe('Clarity');
      }
      expect(n.show).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
