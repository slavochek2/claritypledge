/**
 * P1711 D2: while a room call holds the tab's microphone, the shared recorder (dictation, voice note, explain-back and
 * the live session page's automatic recording) does not start and never asks for the microphone. The control run (no
 * call) asks for it, so the assertion is not blind.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { resetMicOwnerForTests, setCallHoldsMic } from '@/lib/audio/mic-owner';
import { useAudioRecorder } from '@/hooks/use-audio-recorder';

const getUserMedia = vi.fn();

beforeEach(() => {
  getUserMedia.mockReset().mockRejectedValue(new Error('no device in tests'));
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
});
afterEach(() => resetMicOwnerForTests());

describe('P1711 recorder while a call holds the microphone', () => {
  it('control: no call, starting asks for the microphone', async () => {
    const { result } = renderHook(() => useAudioRecorder());
    await act(async () => { await result.current.startRecording(); });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
  });
  it('a call holds the mic: start returns false and never asks', async () => {
    setCallHoldsMic(true);
    const { result } = renderHook(() => useAudioRecorder());
    let started: boolean | undefined;
    await act(async () => { started = await result.current.startRecording(); });
    expect(started).toBe(false);
    expect(getUserMedia).not.toHaveBeenCalled();
  });
  // Review round 10 (Codex 6): the call presses Call while the microphone prompt is open. The granted stream is stopped
  // and the start refused, so the recorder never holds the microphone beside the call. Control: the test above, no call.
  it('a call starting while the prompt is open: the stream is released and start returns false', async () => {
    const stop = vi.fn();
    getUserMedia.mockImplementation(async () => {
      setCallHoldsMic(true);
      return { getTracks: () => [{ stop }] };
    });
    const { result } = renderHook(() => useAudioRecorder());
    let started: boolean | undefined;
    await act(async () => { started = await result.current.startRecording(); });
    expect(started).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
    expect(result.current.stream ?? null).toBeNull();
  });
  // Review round 11 (Codex 7): the page that asked is gone before the prompt is answered (navigated away). The late stream
  // is released and nothing starts. Control: the test above, where a call (not an unmount) refuses the late stream.
  it('a stream granted after the page has gone is released and start returns false', async () => {
    const stop = vi.fn();
    let grant: (v: unknown) => void = () => {};
    getUserMedia.mockImplementation(() => new Promise((r) => { grant = r; }));
    const { result, unmount } = renderHook(() => useAudioRecorder());
    let pending: Promise<boolean> | undefined;
    act(() => { pending = result.current.startRecording(); });
    unmount();
    grant({ getTracks: () => [{ stop }] });
    expect(await pending).toBe(false);
    expect(stop).toHaveBeenCalledTimes(1);
  });
  // Review round 6 (Opus L3): the refusal used to return before the error reset, so an earlier failure stayed on screen.
  it('an earlier error is cleared when a call then refuses the start', async () => {
    const { result } = renderHook(() => useAudioRecorder());
    await act(async () => { await result.current.startRecording(); });
    expect(result.current.error).toBeTruthy();
    setCallHoldsMic(true);
    await act(async () => { await result.current.startRecording(); });
    expect(result.current.error).toBeNull();
  });
});
