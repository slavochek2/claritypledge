/**
 * P1861: after a session ends the server first decides how the transcript is made. Until then every waiting surface says
 * "Preparing the transcript…"; "Cleaning up the transcript…" shows only once the cleanup is chosen. Both mean "not here yet".
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ChatSummary } from '@/app/data/chat-service';
import type { SessionSummary } from '@/app/data/sessions-service';

const rpcRows = vi.hoisted(() => ({ rooms: new Map<string, Record<string, unknown>>(), chat: [] as unknown[] }));
const rpc = vi.hoisted(() => vi.fn());
const processing = vi.hoisted(() => vi.fn());
const toastFn = vi.hoisted(() => vi.fn());
const capture = vi.hoisted(() => ({ value: { phase: 'idle', conversationId: null as string | null, eventId: null as string | null, roomId: null as string | null, startCapture: vi.fn() } }));

vi.mock('sonner', () => ({ toast: toastFn }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Ada', email: 'a@example.com' }, sessionChecked: true }) }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => capture.value }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({ ...(await importActual<typeof import('@/app/contexts/call-context')>()), useRoomCall: () => null }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: vi.fn(async () => null), hasTranscribedInChat: vi.fn(async () => false) }));
vi.mock('@/app/data/transcript-thread', () => ({ getMyTranscriptThread: vi.fn(async () => ({ conversationId: 'c1', rootMessageId: 'm1' })) }));
vi.mock('@/app/data/transcribe-capture-status', () => ({ readRoomEnds: vi.fn(async (ids: string[]) => ({ ended: new Set(ids), gone: new Set<string>() })) }));
vi.mock('@/app/data/room-transcription-state', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/room-transcription-state')>()),
  getChatTranscriptionProcessing: processing,
}));

import { getMyRoomStates } from '@/app/data/room-transcription-state';
import { isTranscriptPending } from '@/app/data/transcript-pending';
import { TRANSCRIPT_PREPARING, TRANSCRIPT_PROCESSING, TRANSCRIPT_FAILED } from '@/app/components/session/capture-copy';
import { SessionList } from '@/app/components/sessions/session-list';
import { TranscriptionStateNote } from '@/app/pages/transcription-state-note';
import { useRoomTranscriptionState, STATE_POLL_MS } from '@/app/pages/use-room-transcription-state';
import { ChatTranscribe } from '@/app/pages/chat/ChatTranscribe';
import { TranscriptReadyWatcher } from '@/app/components/session/transcript-ready-watcher';
import { watchTranscript, readWatched } from '@/app/components/session/transcript-watch';

const setRoom = (id: string, state: string, preparing?: boolean) => rpcRows.rooms.set(id, { room_id: id, state, chat_name: null, ...(preparing === undefined ? {} : { preparing }) });
const tick = async (ms = STATE_POLL_MS + 100) => { await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  localStorage.clear();
  rpcRows.rooms.clear();
  rpcRows.chat = [];
  toastFn.mockReset();
  processing.mockReset().mockResolvedValue([]);
  rpc.mockReset().mockImplementation(async (name: string, args: { p_room_ids?: string[] }) => (
    name === 'get_my_room_transcription_states'
      ? { data: (args.p_room_ids ?? []).filter((i) => rpcRows.rooms.has(i)).map((i) => rpcRows.rooms.get(i)), error: null }
      : { data: rpcRows.chat, error: null }
  ));
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('the data layer', () => {
  it('a processing row with preparing true reads as preparing; false or a missing column stays processing', async () => {
    setRoom('a', 'processing', true);
    setRoom('b', 'processing', false);
    setRoom('c', 'processing');   // an older database: no column
    const map = await getMyRoomStates(['a', 'b', 'c']);
    expect(map.get('a')?.state).toBe('preparing');
    expect(map.get('b')?.state).toBe('processing');
    expect(map.get('c')?.state).toBe('processing');
  });

  it('never trusts an unknown state, nor a state string "preparing" sent as such', async () => {
    setRoom('a', 'bogus', true);
    setRoom('b', 'preparing');
    const map = await getMyRoomStates(['a', 'b']);
    expect(map.get('a')?.state).toBe('none');
    expect(map.get('b')?.state).toBe('none');
  });

  it('the chat read maps the same way, and failed stays failed', async () => {
    rpcRows.chat = [
      { room_id: 'r1', state: 'processing', ended_at: 't', preparing: true },
      { room_id: 'r2', state: 'processing', ended_at: 't' },
      { room_id: 'r3', state: 'failed', ended_at: 't', preparing: true },
    ];
    const { getChatTranscriptionProcessing: realChatRead } = await vi.importActual<typeof import('@/app/data/room-transcription-state')>('@/app/data/room-transcription-state');
    expect((await realChatRead('chat-1')).map((r) => r.state)).toEqual(['preparing', 'processing', 'failed']);
  });

  it('both preparing and processing are pending, nothing else is', () => {
    expect(['preparing', 'processing', 'ready', 'failed', 'none'].map(isTranscriptPending)).toEqual([true, true, false, false, false]);
  });
});

describe('every surface shows the neutral copy for preparing, never the cleanup copy', () => {
  const session = (state: SessionSummary['transcriptionState']): SessionSummary => ({
    id: 's1', partnerName: 'Ada', roundCount: 0, date: '2026-11-04T10:05:00Z', sessionHistory: [], isPrivate: false,
    transcriptStatus: 'completed', roomId: 'room-1', transcriptionState: state, chatName: null,
  });

  it('the history row', () => {
    render(<MemoryRouter><SessionList sessions={[session('preparing')]} isLoading={false} isError={false} onRetry={vi.fn()} onSessionClick={vi.fn()} /></MemoryRouter>);
    const text = screen.getByTestId('transcript-row').textContent;
    expect(text).toContain(TRANSCRIPT_PREPARING);
    expect(text).not.toContain(TRANSCRIPT_PROCESSING);
  });

  it('the history row still says cleaning up once the cleanup is chosen', () => {
    render(<MemoryRouter><SessionList sessions={[session('processing')]} isLoading={false} isError={false} onRetry={vi.fn()} onSessionClick={vi.fn()} /></MemoryRouter>);
    expect(screen.getByTestId('transcript-row').textContent).toContain(TRANSCRIPT_PROCESSING);
  });

  it('the session page note', () => {
    render(<TranscriptionStateNote state="preparing" />);
    const note = screen.getByTestId('transcription-state');
    expect(note.textContent).toBe(TRANSCRIPT_PREPARING);
    expect(note.textContent).not.toContain(TRANSCRIPT_PROCESSING);
    cleanup();
    render(<TranscriptionStateNote state="processing" />);
    expect(screen.getByTestId('transcription-state').textContent).toBe(TRANSCRIPT_PROCESSING);
  });
});

describe('the chat line', () => {
  const Harness = ({ id }: { id: string }) => (
    <MemoryRouter><ChatTranscribe chat={{ conversationId: id, kind: 'dm' } as ChatSummary}>{() => null}</ChatTranscribe></MemoryRouter>
  );
  const row = (state: 'preparing' | 'processing' | 'failed', roomId = 'r1') => ({ roomId, state, endedAt: 't' });

  it('preparing shows the neutral line in the same element', async () => {
    processing.mockResolvedValue([row('preparing')]);
    render(<Harness id="chat-1" />);
    const line = await screen.findByTestId('chat-transcription-state');
    expect(line.textContent).toBe(TRANSCRIPT_PREPARING);
    expect(screen.getAllByTestId('chat-transcription-state')).toHaveLength(1);
  });

  it('mixed rooms: any processing shows cleaning up, else any preparing shows preparing, else failed', async () => {
    processing.mockResolvedValue([row('preparing', 'r1'), row('processing', 'r2'), row('failed', 'r3')]);
    const first = render(<Harness id="chat-1" />);
    expect((await screen.findByTestId('chat-transcription-state')).textContent).toBe(TRANSCRIPT_PROCESSING);
    first.unmount();
    processing.mockResolvedValue([row('failed', 'r3'), row('preparing', 'r1')]);
    render(<Harness id="chat-2" />);
    await waitFor(() => expect(screen.getByTestId('chat-transcription-state').textContent).toBe(TRANSCRIPT_PREPARING));
    cleanup();
    processing.mockResolvedValue([row('failed', 'r3')]);
    render(<Harness id="chat-3" />);
    await waitFor(() => expect(screen.getByTestId('chat-transcription-state').textContent).toBe(TRANSCRIPT_FAILED));
  });

  it('preparing -> processing -> gone while polling changes the line twice', async () => {
    processing.mockResolvedValue([row('preparing')]);
    render(<Harness id="chat-1" />);
    expect((await screen.findByTestId('chat-transcription-state')).textContent).toBe(TRANSCRIPT_PREPARING);
    processing.mockResolvedValue([row('processing')]);
    await tick(15_100);
    await waitFor(() => expect(screen.getByTestId('chat-transcription-state').textContent).toBe(TRANSCRIPT_PROCESSING));
    processing.mockResolvedValue([]);
    await tick(15_100);
    await waitFor(() => expect(screen.queryByTestId('chat-transcription-state')).toBeNull());
  });
});

describe('the session view hook', () => {
  it('preparing -> processing -> ready while polling: the line changes twice and onReady runs once', async () => {
    const onReady = vi.fn();
    setRoom('r1', 'processing', true);
    const { result } = renderHook(() => useRoomTranscriptionState('r1', 'preparing', onReady));
    const seen: string[] = [result.current];
    const note = () => { if (seen[seen.length - 1] !== result.current) seen.push(result.current); };
    await tick(); note();
    expect(result.current, 'still preparing: no change').toBe('preparing');
    setRoom('r1', 'processing', false);
    await tick(); note();
    expect(result.current).toBe('processing');
    expect(onReady).not.toHaveBeenCalled();
    setRoom('r1', 'ready');
    await tick(); note();
    expect(result.current).toBe('ready');
    expect(seen).toEqual(['preparing', 'processing', 'ready']);
    expect(onReady).toHaveBeenCalledTimes(1);
  });

  it('preparing -> ready directly', async () => {
    const onReady = vi.fn();
    const { result } = renderHook(() => useRoomTranscriptionState('r1', 'preparing', onReady));
    setRoom('r1', 'ready');
    await tick();
    expect(result.current).toBe('ready');
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});

describe('the ready-watcher', () => {
  const mount = () => render(<MemoryRouter><TranscriptReadyWatcher /></MemoryRouter>);

  it('keeps waiting on preparing and processing, and tells once when ready', async () => {
    watchTranscript('r1', 'u1');
    setRoom('r1', 'processing', true);
    mount();
    await tick();
    expect(toastFn).not.toHaveBeenCalled();
    expect(readWatched('u1').map((w) => w.roomId)).toEqual(['r1']);
    setRoom('r1', 'processing', false);
    await tick();
    expect(toastFn).not.toHaveBeenCalled();
    expect(readWatched('u1').map((w) => w.roomId)).toEqual(['r1']);
    setRoom('r1', 'ready');
    await tick();
    expect(toastFn).toHaveBeenCalledTimes(1);
    expect(readWatched('u1')).toEqual([]);
  });
});
