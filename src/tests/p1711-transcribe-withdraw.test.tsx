/**
 * P1711 review round 3 (GLM 6, Codex 3): the chat's transcribe action and the call's late-start stop are wired together.
 * - A press of the chat's Transcribe is noted (as the call's start while this chat's call is up) before the start answers.
 * - A start that does not happen (refused microphone, failed request) is withdrawn.
 * The end-notices module is the real one, watched through spies; the capture and the reads are stand-ins.
 *
 * Test changed (merge of P1722 into P1711): P1722 removed the first-time explanation box and the "been here before" lookup
 * that decided whether it opened, so the tests of the box's Confirm, its focus return and the lookup's timing were
 * removed. A tap now starts at once; the tests below are the ones that still describe what the chat's action does.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ChatSummary } from '@/app/data/chat-service';

const h = vi.hoisted(() => ({
  startCapture: vi.fn(),
  note: vi.fn(),
  noteChat: vi.fn(),
  withdraw: vi.fn(),
  live: vi.fn(),
  actualNoteChat: (() => undefined) as (id: string) => void,
  // Where the capture is; a test of a start begun elsewhere sets it (review round 109).
  where: { phase: 'idle', conversationId: null as string | null },
}));
// A test that stands in "this chat's call is up" swaps noteChat's implementation; each test starts from the real one.
const actualNoteChat = (id: string) => h.actualNoteChat(id);
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Ada', email: 'ada@example.com' }, sessionChecked: true }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({
  // Test changed (review round 109): the phase and chat come from `h.where` (default: idle, as before) so a start underway
  // elsewhere can be stood in.
  useRoomCapture: () => ({ ...h.where, eventId: null, roomId: null, startCapture: h.startCapture }),
}));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: (...a: unknown[]) => h.live(...a) }));
vi.mock('@/app/data/room-transcription-state', () => ({ getChatTranscriptionProcessing: async () => [] }));
vi.mock('@/app/contexts/use-call-end-notices', async (importActual) => {
  const actual = await importActual<typeof import('@/app/contexts/use-call-end-notices')>();
  h.note.mockImplementation(actual.noteCallTranscribeStart);
  h.withdraw.mockImplementation(actual.withdrawCallTranscribeStart);
  h.noteChat.mockImplementation(actual.noteChatTranscribeStart);
  h.actualNoteChat = actual.noteChatTranscribeStart;
  return { ...actual, noteCallTranscribeStart: h.note, noteChatTranscribeStart: h.noteChat, withdrawCallTranscribeStart: h.withdraw };
});

import { ChatTranscribe, TranscribeHeaderButton } from '@/app/pages/chat/ChatTranscribe';
import { noteCallTranscribeStart, resetCallEndNotices } from '@/app/contexts/use-call-end-notices';
import { LIVE_SESSION_JOIN, TRANSCRIBE_STARTING } from '@/app/components/session/capture-copy';

const dm = { conversationId: 'c1', kind: 'dm' } as ChatSummary;

function Harness() {
  return (
    <MemoryRouter>
      <ChatTranscribe chat={dm}>{(onTranscribe, busy) => <TranscribeHeaderButton onTranscribe={onTranscribe} busy={busy} />}</ChatTranscribe>
    </MemoryRouter>
  );
}

const press = async () => {
  await act(async () => {
    fireEvent.click(screen.getByTestId('chat-transcribe-item'));
  });
};

beforeEach(() => {
  resetCallEndNotices();
  h.where = { phase: 'idle', conversationId: null };
  h.startCapture.mockReset().mockResolvedValue({ started: true, room: { id: 'r1', code: 'ABC234', eventId: null } });
  h.note.mockClear();
  h.noteChat.mockClear().mockImplementation(actualNoteChat);
  h.withdraw.mockClear();
  h.live.mockReset().mockResolvedValue(null);
});

describe('P1711 the chat\'s Transcribe and the call\'s press (review round 3, GLM 6, Codex 3)', () => {
  // Was 'a press of the chat's own Transcribe is noted before the seen check answers' (review round 7, Codex 3): the
  // lookup is gone, so the press is noted before the start itself answers.
  it('a press of the chat\'s own Transcribe is noted before the start answers', async () => {
    let answer: (v: unknown) => void = () => {};
    h.startCapture.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    render(<Harness />);
    await press();
    expect(h.noteChat).toHaveBeenCalledWith('c1');
    expect(h.startCapture).toHaveBeenCalledTimes(1);
    await act(async () => answer({ started: true }));
  });

  it('during the chat\'s call, a press is noted as the call\'s start and starts once', async () => {
    h.noteChat.mockImplementation((id: string) => h.note(id)); // stand-in: this chat's call is up
    render(<Harness />);
    await press();
    expect(h.note).toHaveBeenCalledWith('c1');
    expect(h.startCapture).toHaveBeenCalledTimes(1);
    expect(h.withdraw).not.toHaveBeenCalled();
  });

  it('control: with no call up, a press is no call\'s start: nothing is noted and nothing is held', async () => {
    render(<Harness />);
    await press();
    expect(h.noteChat).toHaveBeenLastCalledWith('c1');
    expect(h.note).not.toHaveBeenCalled();
    expect(h.withdraw('c1')).toBe(false); // nothing is held for this chat
    expect(h.startCapture).toHaveBeenCalledTimes(1);
  });

  it('a start that does not happen (the microphone refused) is withdrawn', async () => {
    h.startCapture.mockResolvedValue({ started: false, reason: 'microphone' });
    // Changed (review round 19, Codex 3): a call-screen press is made only while this chat's call is up; with no call up, a
    // chat press now withdraws an ended call's press first, so the stand-in says the call is up.
    h.noteChat.mockImplementation((id: string) => h.note(id));
    render(<Harness />);
    noteCallTranscribeStart('c1');
    await press();
    expect(h.withdraw).toHaveBeenCalledWith('c1');
    expect(h.withdraw).toHaveLastReturnedWith(true);
  });

  it('a start whose request fails is withdrawn', async () => {
    h.startCapture.mockRejectedValue(new Error('offline'));
    h.noteChat.mockImplementation((id: string) => h.note(id)); // as above (review round 19, Codex 3)
    render(<Harness />);
    noteCallTranscribeStart('c1');
    await press();
    expect(h.withdraw).toHaveBeenCalledWith('c1');
    expect(h.withdraw).toHaveLastReturnedWith(true);
  });

  it('control: a start that happens is not withdrawn', async () => {
    render(<Harness />);
    noteCallTranscribeStart('c1');
    await press();
    expect(h.startCapture).toHaveBeenCalledTimes(1);
    expect(h.withdraw).not.toHaveBeenCalled();
  });

  // Was review round 8 (Codex 6), the Join line's focus return from the box: the box is gone, so what is left is that the
  // chat's Join line starts the same way, once.
  it('the chat\'s Join line starts at once, noted like the header\'s Transcribe', async () => {
    h.live.mockResolvedValue({ roomId: 'r1', roomCode: 'R1', starterName: 'Alex', recordingCount: 1, iAmRecording: false });
    render(<Harness />);
    const join = await screen.findByRole('button', { name: LIVE_SESSION_JOIN });
    await act(async () => {
      fireEvent.click(join);
    });
    expect(h.noteChat).toHaveBeenCalledWith('c1');
    expect(h.startCapture).toHaveBeenCalledTimes(1);
  });

  // New (review round 109, Gemini merge 1): pressed again mid-start, the capture asked for a second join and said the first
  // had been stopped.
  it('a start in this chat begun elsewhere (the call screen) shows the header busy, and a press starts nothing', async () => {
    h.where = { phase: 'starting', conversationId: 'c1' };
    render(<Harness />);
    const btn = screen.getByTestId('chat-transcribe-item');
    expect(btn.getAttribute('aria-busy')).toBe('true');
    await press();
    expect(h.startCapture).not.toHaveBeenCalled();
  });

  // New (review round 110, Gemini 4): the Join line is the other control the start in this chat makes busy.
  it('a start in this chat begun elsewhere shows the Join line as Starting…, and pressing it starts nothing', async () => {
    h.where = { phase: 'starting', conversationId: 'c1' };
    h.live.mockResolvedValue({ roomId: 'r1', roomCode: 'R1', starterName: 'Alex', recordingCount: 1, iAmRecording: false });
    render(<Harness />);
    const join = await screen.findByRole('button', { name: TRANSCRIBE_STARTING });
    expect(join.getAttribute('aria-busy')).toBe('true');
    await act(async () => {
      fireEvent.click(join);
    });
    expect(h.startCapture).not.toHaveBeenCalled();
  });

  it('control: a start underway in another chat leaves this chat\'s Transcribe free', async () => {
    h.where = { phase: 'starting', conversationId: 'c2' };
    render(<Harness />);
    expect(screen.getByTestId('chat-transcribe-item').getAttribute('aria-busy')).toBeNull();
    await press();
    expect(h.startCapture).toHaveBeenCalledTimes(1);
  });
});
