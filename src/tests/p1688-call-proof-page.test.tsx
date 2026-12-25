/**
 * P1688: the call proof page, one assertion per rendered branch. The call hook, auth and room capture are mocked
 * (stable objects created once in vi.hoisted); no engine, no devices, no network.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => {
  const call = {
    status: 'idle', failure: null as string | null, muted: false, cameraOn: false, cameraPending: false, cameraError: false, cameraSendFailed: false,
    micLost: false, audioBlocked: false, tiles: [] as unknown[],
    join: vi.fn(), leave: vi.fn(), toggleMute: vi.fn(), toggleCamera: vi.fn(), reacquireMic: vi.fn(), startAudio: vi.fn(),
  };
  const capture = { phase: 'idle', startCapture: vi.fn() };
  const auth = { user: { name: 'Pat', email: 'pat@example.com' } as { name: string; email: string } | null };
  return { call, capture, auth };
});

vi.mock('@/lib/calls/use-call', () => ({ useCall: () => h.call }));
vi.mock('@/auth', () => ({ useAuth: () => h.auth }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => h.capture }));
vi.mock('@/app/components/session/room-capture-bar-slot', () => ({ RoomCaptureBarSlot: () => null }));

import { CallProofPage } from '@/app/tree/calls/CallProofPage';
import { CALL_COPY } from '@/app/tree/calls/call-copy';

const tile = (over: Record<string, unknown> = {}) => ({
  identity: 'u1', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null, ...over,
});

function reset() {
  Object.assign(h.call, {
    status: 'idle', failure: null, muted: false, cameraOn: false, cameraPending: false, cameraError: false, cameraSendFailed: false,
    micLost: false, audioBlocked: false, tiles: [],
  });
  for (const k of ['join', 'leave', 'toggleMute', 'toggleCamera', 'reacquireMic', 'startAudio'] as const) h.call[k].mockReset();
  h.capture.phase = 'idle';
  h.capture.startCapture.mockReset();
  h.auth.user = { name: 'Pat', email: 'pat@example.com' };
}

const typeId = (v = 'chat-1') => fireEvent.change(screen.getByTestId('call-chat-id'), { target: { value: v } });

beforeEach(reset);

describe('P1688 call proof page', () => {
  it('signed out: asks to sign in and shows nothing else', () => {
    h.auth.user = null;
    render(<CallProofPage />);
    expect(screen.getByText(CALL_COPY.signedOut)).toBeTruthy();
    expect(screen.queryByTestId('call-join')).toBeNull();
  });

  it('idle: an enabled Join, a chat id field, no transcript button, no failure', () => {
    render(<CallProofPage />);
    expect((screen.getByTestId('call-join') as HTMLButtonElement).disabled).toBe(false);
    expect(screen.getByTestId('call-chat-id')).toBeTruthy();
    expect(screen.queryByTestId('call-start-transcript')).toBeNull();
    expect(screen.queryByTestId('call-failure')).toBeNull();
    expect(screen.getByTestId('call-status').getAttribute('data-status')).toBe('idle');
  });

  it('Join with an empty chat id shows the inline message, focuses the field and does not join', () => {
    render(<CallProofPage />);
    fireEvent.click(screen.getByTestId('call-join'));
    expect(screen.getByTestId('call-chat-id-missing').textContent).toBe(CALL_COPY.chatIdRequired);
    expect(document.activeElement).toBe(screen.getByTestId('call-chat-id'));
    expect(h.call.join).not.toHaveBeenCalled();
  });

  it('typing clears the message and Join passes the id', () => {
    render(<CallProofPage />);
    fireEvent.click(screen.getByTestId('call-join'));
    typeId('abc');
    expect(screen.queryByTestId('call-chat-id-missing')).toBeNull();
    fireEvent.click(screen.getByTestId('call-join'));
    expect(h.call.join).toHaveBeenCalledWith('abc');
  });

  it('joining: Join reads Joining and is disabled, Cancel is offered and leaves, the id field is locked', () => {
    h.call.status = 'joining';
    render(<CallProofPage />);
    expect(screen.getByTestId('call-join').textContent).toBe(CALL_COPY.joining);
    expect((screen.getByTestId('call-join') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByTestId('call-chat-id') as HTMLInputElement).disabled).toBe(true);
    fireEvent.click(screen.getByTestId('call-cancel'));
    expect(h.call.leave).toHaveBeenCalledTimes(1);
  });

  it('in call: tiles, the three controls, no Join; Leave is the only filled button', () => {
    h.call.status = 'in-call';
    h.call.tiles = [tile({ isLocal: true, identity: 'me', name: 'Me' }), tile()];
    render(<CallProofPage />);
    expect(screen.getAllByTestId('call-tile')).toHaveLength(2);
    expect(screen.queryByTestId('call-join')).toBeNull();
    fireEvent.click(screen.getByTestId('call-mute'));
    fireEvent.click(screen.getByTestId('call-camera'));
    fireEvent.click(screen.getByTestId('call-leave'));
    expect(h.call.toggleMute).toHaveBeenCalled();
    expect(h.call.toggleCamera).toHaveBeenCalled();
    expect(h.call.leave).toHaveBeenCalled();
    expect(screen.getByTestId('call-leave').className).toContain('bg-blue-600');
    expect(screen.getByTestId('call-mute').className).not.toContain('bg-blue-600');
  });

  it('a speaking tile is marked and a muted tile says muted', () => {
    h.call.status = 'in-call';
    h.call.tiles = [tile({ isSpeaking: true }), tile({ identity: 'u2', micMuted: true })];
    render(<CallProofPage />);
    const tiles = screen.getAllByTestId('call-tile');
    expect(tiles[0].getAttribute('data-speaking')).toBe('true');
    expect(screen.getByText(CALL_COPY.speaking)).toBeTruthy();
    expect(tiles[1].getAttribute('data-muted')).toBe('true');
    expect(screen.getByRole('img', { name: CALL_COPY.mutedMark })).toBe(screen.getByTestId('call-tile-muted'));
  });

  it('the mute and camera buttons read their current state', () => {
    h.call.status = 'in-call';
    h.call.muted = true;
    h.call.cameraOn = true;
    render(<CallProofPage />);
    expect(screen.getByTestId('call-mute').textContent).toBe(CALL_COPY.micOff);
    expect(screen.getByTestId('call-camera').textContent).toBe(CALL_COPY.camOn);
  });

  it('reconnecting: shows the reconnecting message and still shows the controls', () => {
    h.call.status = 'reconnecting';
    render(<CallProofPage />);
    expect(screen.getByText(CALL_COPY.reconnecting)).toBeTruthy();
    expect(screen.getByTestId('call-leave')).toBeTruthy();
  });

  it.each(Object.entries(CALL_COPY.failures))('failed (%s) shows its own message', (reason, text) => {
    h.call.status = 'failed';
    h.call.failure = reason;
    render(<CallProofPage />);
    expect(screen.getByTestId('call-failure').textContent).toBe(text);
    expect(screen.getByTestId('call-join')).toBeTruthy();
  });

  it('microphone lost: the message shows and the mute button is replaced by the ask-again control', () => {
    h.call.status = 'in-call';
    h.call.micLost = true;
    render(<CallProofPage />);
    expect(screen.getByTestId('call-mic-lost').textContent).toBe(CALL_COPY.micLost);
    expect(screen.queryByTestId('call-mute')).toBeNull();
    fireEvent.click(screen.getByTestId('call-mic-again'));
    expect(h.call.reacquireMic).toHaveBeenCalledTimes(1);
  });

  it('camera error shows its message', () => {
    h.call.status = 'in-call';
    h.call.cameraError = true;
    render(<CallProofPage />);
    expect(screen.getByTestId('call-camera-error').textContent).toBe(CALL_COPY.cameraError);
    expect(screen.queryByTestId('call-camera-send-failed')).toBeNull();
  });

  it('a camera that opened but could not be sent says so, not that the camera could not be opened', () => {
    h.call.status = 'in-call';
    h.call.cameraError = true;
    h.call.cameraSendFailed = true;
    render(<CallProofPage />);
    expect(screen.getByText(CALL_COPY.cameraSendFailed).getAttribute('role')).toBe('alert');
    expect(screen.queryByText(CALL_COPY.cameraError)).toBeNull();
    expect(screen.getByTestId('call-camera-send-failed').textContent).toBe(CALL_COPY.cameraSendFailed);
    expect(screen.queryByTestId('call-camera-error')).toBeNull();
  });

  it('a camera message left from a call that has ended is not shown beside the ending', () => {
    h.call.status = 'failed';
    h.call.failure = 'connection_lost';
    h.call.cameraError = true;
    h.call.cameraSendFailed = true;
    render(<CallProofPage />);
    expect(screen.queryByTestId('call-camera-send-failed')).toBeNull();
    expect(screen.queryByTestId('call-camera-error')).toBeNull();
  });

  it('camera pending disables the camera button', () => {
    h.call.status = 'in-call';
    h.call.cameraPending = true;
    render(<CallProofPage />);
    expect((screen.getByTestId('call-camera') as HTMLButtonElement).disabled).toBe(true);
  });

  it('blocked sound: the message and the turn-on button show and the press starts audio', () => {
    h.call.status = 'in-call';
    h.call.audioBlocked = true;
    render(<CallProofPage />);
    expect(screen.getByTestId('call-sound-blocked').textContent).toBe(CALL_COPY.soundBlocked);
    fireEvent.click(screen.getByTestId('call-start-audio'));
    expect(h.call.startAudio).toHaveBeenCalledTimes(1);
  });

  it('sound not blocked: no sound control', () => {
    h.call.status = 'in-call';
    render(<CallProofPage />);
    expect(screen.queryByTestId('call-start-audio')).toBeNull();
  });

  it('Start transcript appears once a chat id is typed and starts capture for that chat', async () => {
    h.capture.startCapture.mockResolvedValue({ started: true });
    render(<CallProofPage />);
    typeId('chat-9');
    fireEvent.click(screen.getByTestId('call-start-transcript'));
    await waitFor(() => expect(h.capture.startCapture).toHaveBeenCalledWith({ eventId: null, conversationId: 'chat-9', displayName: 'Pat' }));
    expect(screen.queryByTestId('call-start-error')).toBeNull();
  });

  it('transcript starting: the button reads Starting and is disabled, a second tap does nothing', async () => {
    let finish!: (v: { started: boolean }) => void;
    h.capture.startCapture.mockReturnValue(new Promise((res) => { finish = res; }));
    render(<CallProofPage />);
    typeId();
    fireEvent.click(screen.getByTestId('call-start-transcript'));
    const btn = await screen.findByText(CALL_COPY.starting);
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(btn);
    expect(h.capture.startCapture).toHaveBeenCalledTimes(1);
    finish({ started: true });
    await waitFor(() => expect(screen.getByTestId('call-start-transcript').textContent).toBe(CALL_COPY.startTranscript));
  });

  it('transcript failed for the microphone reason shows the microphone message', async () => {
    h.capture.startCapture.mockResolvedValue({ started: false, reason: 'microphone' });
    render(<CallProofPage />);
    typeId();
    fireEvent.click(screen.getByTestId('call-start-transcript'));
    expect((await screen.findByTestId('call-start-error')).textContent).toBe(CALL_COPY.startMicFailed);
  });

  it('transcript not started for another reason shows the generic message', async () => {
    h.capture.startCapture.mockResolvedValue({ started: false, reason: 'join' });
    render(<CallProofPage />);
    typeId();
    fireEvent.click(screen.getByTestId('call-start-transcript'));
    expect((await screen.findByTestId('call-start-error')).textContent).toBe(CALL_COPY.startFailed);
  });

  it('transcript that throws shows the generic message', async () => {
    h.capture.startCapture.mockRejectedValue(new Error('boom'));
    render(<CallProofPage />);
    typeId();
    fireEvent.click(screen.getByTestId('call-start-transcript'));
    expect((await screen.findByTestId('call-start-error')).textContent).toBe(CALL_COPY.startFailed);
  });

  it('transcript running: Start is hidden, the chat id is locked and Join steps back to the secondary look', () => {
    h.capture.phase = 'capturing';
    render(<CallProofPage />);
    typeId('chat-1');
    expect(screen.queryByTestId('call-start-transcript')).toBeNull();
    expect((screen.getByTestId('call-chat-id') as HTMLInputElement).disabled).toBe(true);
    const join = screen.getByTestId('call-join');
    expect(join.className).not.toContain('bg-blue-600');
    expect(join.className).toContain('border-blue-600');
  });

  it('transcript idle: Join keeps the primary look', () => {
    render(<CallProofPage />);
    expect(screen.getByTestId('call-join').className).toContain('bg-blue-600');
  });

  it('a different signed-in person does not inherit the chat id or the transcript error', async () => {
    h.capture.startCapture.mockResolvedValue({ started: false, reason: 'join' });
    h.auth.user = { id: 'u1', name: 'Pat', email: 'pat@example.com' } as never;
    const view = render(<CallProofPage />);
    typeId('chat-7');
    fireEvent.click(screen.getByTestId('call-start-transcript'));
    await screen.findByTestId('call-start-error');
    h.auth.user = { id: 'u2', name: 'Sam', email: 'sam@example.com' } as never;
    view.rerender(<CallProofPage />);
    expect((screen.getByTestId('call-chat-id') as HTMLInputElement).value).toBe('');
    expect(screen.queryByTestId('call-start-error')).toBeNull();
  });

  it('the relay box is a checkbox that can be ticked', () => {
    render(<CallProofPage />);
    const box = screen.getByTestId('call-relay');
    expect(box.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(box);
    expect(box.getAttribute('aria-checked')).toBe('true');
  });
});
