/**
 * P1711 review round 121 (Codex 5): the call's automatic join tells only a microphone that would not open, at the caller.
 * The helper (reportStartFailure) is tested on its own in p1711-call-auto-transcribe.test.tsx; these drive the real
 * `start` that CallAutoTranscribePart hands the hook, through both of its failure paths (a start that resolves not
 * started, and one that throws), so a caller passing the wrong "automatic" flag fails here. The hook is a stand-in that
 * keeps the `start` it is given; reportStartFailure is the real one.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ChatSummary } from '@/app/data/chat-service';

const h = vi.hoisted(() => ({
  startCapture: vi.fn(),
  start: null as null | ((auto?: { roomId: string; roomCode: string; createdAt: string | null }) => Promise<boolean>),
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Ada', email: 'ada@example.com' }, sessionChecked: true }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({
  useRoomCapture: () => ({ phase: 'idle', conversationId: null, eventId: null, roomId: null, startCapture: h.startCapture, endMyCapture: vi.fn() }),
}));
vi.mock('@/app/contexts/call-context', () => ({ useRoomCall: () => null }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: async () => null }));
vi.mock('@/app/data/room-transcription-state', () => ({ getChatTranscriptionProcessing: async () => [] }));
vi.mock('@/app/contexts/call-auto-transcribe', async (importActual) => {
  const actual = await importActual<typeof import('@/app/contexts/call-auto-transcribe')>();
  return { ...actual, useAutoTranscribe: (input: { start: typeof h.start }) => { h.start = input.start; } };
});

import { toast } from 'sonner';
import { CallAutoTranscribePart } from '@/app/pages/chat/ChatTranscribe';

const dm = { conversationId: 'c1', kind: 'dm' } as ChatSummary;
const auto = { roomId: 'r1', roomCode: 'ABC234', createdAt: null };
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  h.startCapture.mockReset();
  h.start = null;
  vi.mocked(toast.error).mockClear();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  render(<MemoryRouter><CallAutoTranscribePart chat={dm} /></MemoryRouter>);
});
afterEach(() => warn.mockRestore());

const run = async (arg?: typeof auto) => {
  let ok: boolean | undefined;
  await act(async () => { ok = await h.start!(arg); });
  return ok;
};

describe('P1711 a failed automatic join, at the caller (round 121, Codex 5)', () => {
  it('a join that does not start for a reason other than the microphone is logged, with no toast', async () => {
    h.startCapture.mockResolvedValue({ started: false, reason: 'room-ended' });
    expect(await run(auto)).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[calls] joining the call transcript did not start:', 'room-ended');
  });

  it('a join whose start throws is logged, with no toast', async () => {
    h.startCapture.mockRejectedValue(new Error('offline'));
    expect(await run(auto)).toBe(false);
    expect(toast.error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('[calls] joining the call transcript did not start:', 'the start failed');
  });

  it('a join whose recording bar did not download is told to check the connection (P1924)', async () => {
    h.startCapture.mockResolvedValue({ started: false, reason: 'connection' });
    await run(auto);
    expect(toast.error).toHaveBeenCalledWith('Could not start transcribing. Check your connection and try again.');
  });

  it('control: a join whose microphone will not open is told', async () => {
    h.startCapture.mockResolvedValue({ started: false, reason: 'microphone' });
    await run(auto);
    expect(toast.error).toHaveBeenCalledTimes(1);
  });

  it('control: a press (not automatic) whose start throws is told', async () => {
    h.startCapture.mockRejectedValue(new Error('offline'));
    await run();
    expect(toast.error).toHaveBeenCalledTimes(1);
    expect(warn).not.toHaveBeenCalled();
  });
});
