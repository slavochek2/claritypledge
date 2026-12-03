/**
 * P1725 (founder, 2026-12-02): while a call runs in an event/group chat, the chat offers ONE join: the header's "Join call".
 * The "{name} is transcribing" line stays as information but has no Join of its own, and the "Call in progress" row is gone.
 * With no call running (a transcription-only chat) the transcription Join works as before.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ChatSummary } from '@/app/data/chat-service';

const capture = vi.hoisted(() => ({ value: { phase: 'idle', conversationId: null as string | null, eventId: null as string | null, roomId: null as string | null, startCapture: vi.fn() } }));
const live = vi.hoisted(() => vi.fn());
const callCtx = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => callCtx.value,
}));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Ada', email: 'ada@example.com' }, sessionChecked: true }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => capture.value }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: live, hasTranscribedInChat: vi.fn() }));
vi.mock('@/app/data/room-transcription-state', () => ({ getChatTranscriptionProcessing: vi.fn().mockResolvedValue([]) }));
// ConversationTop's own header and hooks are not under test: only which rows it puts under the header.
vi.mock('@/app/pages/chat/ConversationHeader', () => ({ ConversationHeader: ({ callControl }: { callControl?: unknown }) => <div data-testid="header">{callControl as never}</div> }));
vi.mock('@/app/pages/chat/call/CallControl', () => ({ CallControl: () => <button data-testid="chat-call-control">Join call</button> }));
// Changed (review 26, Codex): the header shows its call button only with the call offered here (and not on iOS); this
// file models that case, and p1725-review26 covers the cases where it does not.
vi.mock('@/app/pages/chat/call/call-offer-reads', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/call/call-offer-reads')>()),
  cachedOffer: () => true,
}));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
vi.mock('@/app/pages/chat/use-my-round-threads', () => ({ useMyRoundThreads: () => [] }));
vi.mock('@/app/pages/chat/use-chat-points', () => ({ useChatPoints: () => ({ status: 'loading', rows: [] }) }));
vi.mock('@/app/pages/chat/chat-hooks', () => ({ useChatNavigate: () => vi.fn() }));

import { ConversationTop } from '@/app/pages/chat/MyRounds';
import { LIVE_SESSION_JOIN } from '@/app/components/session/capture-copy';

const chat = { conversationId: 'c1', kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
const callRunning = () => ({ conversationId: null, running: new Map([['c1', { people: 2 }]]), call: { status: 'idle', tiles: [] }, start: vi.fn() });

async function top() {
  render(<MemoryRouter><ConversationTop summary={chat} blocked={false} actions={{} as never} /></MemoryRouter>);
  await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  capture.value = { phase: 'idle', conversationId: null, eventId: null, roomId: null, startCapture: vi.fn() };
  live.mockReset().mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
  callCtx.value = null;
});

describe('P1725 one join', () => {
  it('call running + someone transcribing: exactly one join action, the header one; the info line stays', async () => {
    callCtx.value = callRunning();
    await top();
    expect(await screen.findByTestId('chat-live-session')).toBeTruthy();
    expect(screen.queryByRole('button', { name: LIVE_SESSION_JOIN })).toBeNull();
    expect(screen.queryByTestId('chat-call-join-bar')).toBeNull();
    expect(screen.queryByTestId('chat-call-join')).toBeNull();
    expect(screen.getAllByRole('button', { name: /join/i })).toHaveLength(1);
    expect(screen.getByTestId('chat-call-control')).toBeTruthy();
  });

  it('no call + someone transcribing: the transcription Join is still there', async () => {
    callCtx.value = { ...callRunning(), running: new Map() };
    await top();
    expect(await screen.findByRole('button', { name: LIVE_SESSION_JOIN })).toBeTruthy();
  });

  it('no call provider at all: the transcription Join is still there', async () => {
    await top();
    expect(await screen.findByRole('button', { name: LIVE_SESSION_JOIN })).toBeTruthy();
  });
});
