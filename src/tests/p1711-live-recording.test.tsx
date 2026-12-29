/**
 * P1711 D2 on the live session page (review round 6, Opus M2): the page records by itself, and used to register its
 * event collector even when the recorder refused because a call held the microphone. The start rule now refuses while
 * a call holds it (and the effect re-runs when the call lets go), and a line says why. Controls: the same inputs
 * without a call start recording, and no line shows.
 */
import { act, render, renderHook, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { shouldAutoRecord, startRecordingWithCollector, useAutoRecord, useFlushWhenHidden, useLiveRecording } from '@/app/pages/live/live-recording';
import { resetMicOwnerForTests, setCallHoldsMic } from '@/lib/audio/mic-owner';
import { CallMicNotice } from '@/app/components/calls/call-mic-notice';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';

const open = { isPrivate: false };

describe('P1711 live page auto-record rule', () => {
  it('control: a live, open session with the mic granted and no call starts recording', () => {
    expect(shouldAutoRecord('live', open, false, 'granted', false)).toBe(true);
  });
  it('a call holding the microphone stops it', () => {
    expect(shouldAutoRecord('live', open, false, 'granted', true)).toBe(false);
  });
  it('the earlier rules still hold: private, already recording, no mic, not live, no session', () => {
    expect(shouldAutoRecord('live', { isPrivate: true }, false, 'granted', false)).toBe(false);
    expect(shouldAutoRecord('live', open, true, 'granted', false)).toBe(false);
    expect(shouldAutoRecord('live', open, false, 'denied', false)).toBe(false);
    expect(shouldAutoRecord('lobby', open, false, 'granted', false)).toBe(false);
    expect(shouldAutoRecord('live', null, false, 'granted', false)).toBe(false);
  });
  it('a session with no private flag counts as open (the field is optional)', () => {
    expect(shouldAutoRecord('live', {}, false, 'granted', false)).toBe(true);
  });
});

// Review round 7 (Opus M1): the rule alone was tested; nothing pinned that the page checks again when the call lets go of
// the microphone, so a session that went live during a call could stay unrecorded with every test green.
describe('P1711 useAutoRecord', () => {
  const session = { id: 's1', code: 'ABC', isPrivate: false };
  const mount = (callHolds: boolean, begin: () => Promise<unknown> | undefined) =>
    renderHook(({ holds }) => useAutoRecord('live', session, false, 'granted', holds, begin), { initialProps: { holds: callHolds } });
  it('a call ending starts the recording: nothing while it holds the mic, once after it lets go', () => {
    const begin = vi.fn();
    const view = mount(true, begin);
    expect(begin).not.toHaveBeenCalled();
    view.rerender({ holds: false });
    expect(begin).toHaveBeenCalledTimes(1);
  });
  it('control: while the call keeps the mic, re-renders never start it', () => {
    const begin = vi.fn();
    const view = mount(true, begin);
    view.rerender({ holds: true });
    expect(begin).not.toHaveBeenCalled();
  });
  it('control: with no call, it starts on mount', () => {
    const begin = vi.fn();
    mount(false, begin);
    expect(begin).toHaveBeenCalledTimes(1);
  });
  // Review round 9 (Gemini 2): a call that comes and goes while the first start waits for the microphone must not start a
  // second one (both share the page's event collector; the first one's late refusal unregistered the second one's).
  it('no second start while the first one is still pending; once it settles, a later trigger starts again', async () => {
    let settle: () => void = () => {};
    const begin = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const view = mount(false, begin);
    expect(begin).toHaveBeenCalledTimes(1);
    view.rerender({ holds: true });
    view.rerender({ holds: false });
    expect(begin).toHaveBeenCalledTimes(1);
    await act(async () => { settle(); });
    view.rerender({ holds: true });
    view.rerender({ holds: false });
    expect(begin).toHaveBeenCalledTimes(2);
  });
  // Review round 10 (Codex 7): a call ending while the first start is pending, and that start then refused, must still
  // start once the attempt settles, with no further change. Control: nothing skipped, no second start.
  it('a change skipped during a pending start is checked again when it settles', async () => {
    let settle: () => void = () => {};
    const begin = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    const view = mount(false, begin);
    view.rerender({ holds: true });
    view.rerender({ holds: false });
    expect(begin).toHaveBeenCalledTimes(1);
    await act(async () => { settle(); });
    expect(begin).toHaveBeenCalledTimes(2);
  });
  // Review round 11 (Codex 7, GLM 1/5): a start that REJECTS settles the same way (the skipped change is checked again) and
  // leaves no unhandled rejection. Control for the rejection: the resolving tests above.
  it('a rejected start: the skipped change is checked again, and nothing is left unhandled', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      let fail: (e: Error) => void = () => {};
      const begin = vi.fn(() => new Promise<void>((_, reject) => { fail = reject; }));
      const view = mount(false, begin);
      view.rerender({ holds: true });
      view.rerender({ holds: false });
      await act(async () => { fail(new Error('device lost')); });
      await new Promise((r) => setTimeout(r, 0));
      expect(begin).toHaveBeenCalledTimes(2);
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
    }
  });
  it('control: nothing skipped while pending, so settling starts nothing more', async () => {
    let settle: () => void = () => {};
    const begin = vi.fn(() => new Promise<void>((resolve) => { settle = resolve; }));
    mount(false, begin);
    await act(async () => { settle(); });
    expect(begin).toHaveBeenCalledTimes(1);
  });
});

describe('P1711 CallMicNotice', () => {
  it('shows the D2 line when asked', () => {
    render(<CallMicNotice show />);
    expect(screen.getByTestId('call-mic-notice').textContent).toBe(ROOM_CALL_COPY.micInUse);
  });
  it('control: shows nothing otherwise', () => {
    render(<CallMicNotice show={false} />);
    expect(screen.queryByTestId('call-mic-notice')).toBeNull();
  });
});

describe('useFlushWhenHidden (moved out of the live page unchanged)', () => {
  function hide(hidden: boolean) {
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    document.dispatchEvent(new Event('visibilitychange'));
  }
  it('flushes when the tab hides while recording, not when visible or not recording', () => {
    const flush = vi.fn();
    const view = renderHook(({ rec }) => useFlushWhenHidden(rec, flush), { initialProps: { rec: true } });
    hide(false);
    expect(flush).not.toHaveBeenCalled();
    hide(true);
    expect(flush).toHaveBeenCalledTimes(1);
    view.rerender({ rec: false });
    hide(true);
    expect(flush).toHaveBeenCalledTimes(1);
    view.unmount();
    hide(false);
  });
});

// Moved out of the live page for its size limit (review round 16 ratchet fix). Review rounds 7-8 (Opus L2, Gemini 2): a
// refused or failed start unregisters the event collector the page registered before starting; a started one keeps it.
describe('startRecordingWithCollector', () => {
  it('a refused start (a call took the microphone) unregisters the collector', async () => {
    const unregister = vi.fn();
    await startRecordingWithCollector(() => Promise.resolve(false), unregister);
    expect(unregister).toHaveBeenCalledTimes(1);
  });
  it('a failed start unregisters it too, logs, and settles without rejecting', async () => {
    const unregister = vi.fn();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(startRecordingWithCollector(() => Promise.reject(new Error('no device')), unregister)).resolves.toBeUndefined();
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it('control: a started recording keeps the collector', async () => {
    const unregister = vi.fn();
    await startRecordingWithCollector(() => Promise.resolve(true), unregister);
    expect(unregister).not.toHaveBeenCalled();
  });
});

// The page now makes one call for its recording rules: the call's hold on the microphone is read here and returned for the
// notice, and it gates the start.
describe('useLiveRecording', () => {
  const session = { id: 's1', code: 'ABC', isPrivate: false };
  it('a call holding the microphone: returns true and does not start; when it lets go, returns false and starts', () => {
    setCallHoldsMic(true);
    const begin = vi.fn();
    try {
      const view = renderHook(() => useLiveRecording('live', session, false, 'granted', () => {}, begin, []));
      expect(view.result.current).toBe(true);
      expect(begin).not.toHaveBeenCalled();
      act(() => { setCallHoldsMic(false); });
      expect(view.result.current).toBe(false);
      expect(begin).toHaveBeenCalledTimes(1);
      view.unmount();
    } finally {
      resetMicOwnerForTests();
    }
  });
  it('control: no call, it returns false and starts on mount', () => {
    const begin = vi.fn();
    const view = renderHook(() => useLiveRecording('live', session, false, 'granted', () => {}, begin, []));
    expect(view.result.current).toBe(false);
    expect(begin).toHaveBeenCalledTimes(1);
    view.unmount();
  });
  // P1976: the page stops the recorder when the session is over; the start rule must not begin a new recording right after.
  it('over (partner left, session ended or leaving): a stopped recording is not started again; a new session is', () => {
    const begin = vi.fn();
    const view = renderHook(({ rec, over, id }) => useLiveRecording('live', { ...session, id }, rec, 'granted', () => {}, begin, over),
      { initialProps: { rec: false, over: [false, false, false], id: 's1' } });
    expect(begin).toHaveBeenCalledTimes(1);
    view.rerender({ rec: true, over: [false, false, false], id: 's1' });
    for (const over of [[true, false, false], [false, true, false], [false, false, true]]) {
      view.rerender({ rec: true, over, id: 's1' });
      view.rerender({ rec: false, over, id: 's1' }); // the page's stop
      expect(begin).toHaveBeenCalledTimes(1);
      view.rerender({ rec: true, over, id: 's1' });
    }
    view.rerender({ rec: false, over: [false, false, false], id: 's2' });
    expect(begin).toHaveBeenCalledTimes(2);
    view.unmount();
  });
});
