/**
 * P1711 D2: while a call holds the microphone, the explain-back panel offers no recording; it says why and keeps the
 * write-instead path. A control render (no call) shows the record button, so the assertion is not blind.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  holds: { value: false },
  recorder: {
    startRecording: vi.fn(async () => true),
    stopRecording: vi.fn(async () => new Blob(['voice'], { type: 'audio/webm' })),
    error: null,
  },
  permission: { requestPermission: vi.fn(async () => true), error: null },
}));

vi.mock('@/hooks/use-call-holds-mic', () => ({ useCallHoldsMic: () => h.holds.value }));
vi.mock('@/hooks/use-audio-recorder', () => ({ useAudioRecorder: () => h.recorder }));
vi.mock('@/hooks/useMicrophonePermission', () => ({ useMicrophonePermission: () => h.permission }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ holdPause: () => () => {} }) }));

import { ExplainBackCapture } from '@/app/components/letters/explain-back-capture';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { announceCallStarting, resetMicOwnerForTests } from '@/lib/audio/mic-owner';

function ui() {
  return <ExplainBackCapture storyTitle="A story" authorName="Ann" onSubmit={vi.fn()} onCancel={vi.fn()} />;
}

describe('P1711 explain-back while a call holds the microphone', () => {
  afterEach(() => {
    h.holds.value = false;
    resetMicOwnerForTests();
  });

  it('control: no call, the record button and the text path show', () => {
    render(ui());
    expect(screen.getByRole('button', { name: /Record voice message/ })).toBeTruthy();
    expect(screen.queryByTestId('explain-back-mic-in-use')).toBeNull();
    expect(screen.getByRole('button', { name: 'Explain in text instead' })).toBeTruthy();
  });

  it('a call holds the mic: no record button, the reason shows, the text path stays', () => {
    h.holds.value = true;
    render(ui());
    expect(screen.queryByRole('button', { name: /Record voice message/ })).toBeNull();
    expect(screen.getByTestId('explain-back-mic-in-use').textContent).toBe(ROOM_CALL_COPY.micInUse);
    expect(screen.getByRole('button', { name: 'Explain in text instead' })).toBeTruthy();
  });

  // Review round 11 (Codex 6): the recorder refuses the start (a call took the microphone while the prompt was open).
  // The panel stays on its start step with the write-instead path; it never shows Stop over a recorder that did not run.
  // Control: the preview test below, where the start succeeds and Stop shows.
  it('a refused start stays on the start step: no Stop, the text path stays', async () => {
    h.recorder.startRecording.mockResolvedValueOnce(false);
    render(ui());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Record voice message/ }));
    });
    expect(screen.queryByRole('button', { name: 'Stop recording' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Explain in text instead' })).toBeTruthy();
  });

  // Review round 6 (Gemini 4): the preview step has its own call branch. A clip recorded before the call keeps Send;
  // Re-record is replaced by the reason while the call holds the microphone, and comes back when it lets go.
  it('preview: a call hides Re-record and shows the reason, Send stays; control without a call shows Re-record', async () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:clip');
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const view = render(ui());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Record voice message/ }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    });
    expect(screen.getByRole('button', { name: 'Re-record' })).toBeTruthy();
    expect(screen.queryByTestId('explain-back-mic-in-use')).toBeNull();

    h.holds.value = true;
    view.rerender(ui());
    expect(screen.queryByRole('button', { name: 'Re-record' })).toBeNull();
    expect(screen.getByTestId('explain-back-mic-in-use').textContent).toBe(ROOM_CALL_COPY.micInUse);
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();

    h.holds.value = false;
    view.rerender(ui());
    expect(screen.getByRole('button', { name: 'Re-record' })).toBeTruthy();
    created.mockRestore();
    revoked.mockRestore();
  });

  // Review round 8 (Gemini 4): a call starting while explain-back records stops the recording into the preview, as D2
  // does for dictation and voice notes. Control: no call announced, it keeps recording.
  it('a call starting mid-recording stops it into the preview; control: no call, it keeps recording', async () => {
    const created = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:clip');
    const revoked = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    h.recorder.stopRecording.mockClear();
    render(ui());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /Record voice message/ }));
    });
    expect(screen.getByRole('button', { name: 'Stop recording' })).toBeTruthy();
    expect(h.recorder.stopRecording).not.toHaveBeenCalled();
    await act(async () => {
      announceCallStarting();
    });
    expect(h.recorder.stopRecording).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Send' })).toBeTruthy();
    created.mockRestore();
    revoked.mockRestore();
  });
});
