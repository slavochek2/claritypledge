/**
 * P1604 UI: the three-dot "Transcribe" item (not in the mirror), no explanation box (a tap starts at once; the server still records consent on the tap), and the live-session line ("{name} is transcribing", Join).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ChatSummary } from '@/app/data/chat-service';

const startCapture = vi.hoisted(() => vi.fn());
const capture = vi.hoisted(() => ({ value: { phase: 'idle', conversationId: null as string | null, eventId: null as string | null, roomId: null as string | null, startCapture: null as unknown } }));
const live = vi.hoisted(() => vi.fn());
const seated = vi.hoisted(() => vi.fn());
const processing = vi.hoisted(() => vi.fn());
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
// Test changed (P1711 review round 69, Codex 3): a call can be up in a chat, so a press there is that call's press. Null
// (no call) everywhere else, as with no provider.
const callCtx = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => callCtx.value,
}));

vi.mock('sonner', () => ({ toast: toastFn }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Ada', email: 'ada@example.com' }, sessionChecked: true }) }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => capture.value }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: live, hasTranscribedInChat: seated }));
vi.mock('@/app/data/room-transcription-state', () => ({ getChatTranscriptionProcessing: processing }));

// Test changed (merge of P1722 into P1711): P1722 removed the explanation box and lets the Mirror transcribe; P1711 moved
// Transcribe to a header icon. The tests are P1722's, pointed at the header icon (a button, not a menu item).
import { TranscribeHeaderButton, ChatTranscribe } from '@/app/pages/chat/ChatTranscribe';
import { liveSessionLine, LIVE_SESSION_JOIN, LIVE_SESSION_STATUS, TRANSCRIPT_FAILED, TRANSCRIPT_PROCESSING } from '@/app/components/session/capture-copy';
import { _resetMyStopsForTesting, noteMyStop } from '@/app/contexts/my-stops';

const chat = (kind: ChatSummary['kind'], id = 'chat-1'): ChatSummary => ({ conversationId: id, kind } as ChatSummary);

function Harness({ summary, tick = 0, paused }: { summary: ChatSummary; tick?: number; paused?: boolean }) {
  void tick;
  return (
    <MemoryRouter>
      <ChatTranscribe chat={summary} paused={paused}>
        {(onTranscribe, busy) => (
          // P1711 founder decision: Transcribe moved from the three-dot menu to a header icon; same control, same rules.
          <TranscribeHeaderButton onTranscribe={onTranscribe} busy={busy} />
        )}
      </ChatTranscribe>
    </MemoryRouter>
  );
}

beforeEach(() => {
  _resetMyStopsForTesting();
  startCapture.mockReset().mockResolvedValue({ started: true, room: { id: 'r1', code: 'ABC234', eventId: null } });
  capture.value = { phase: 'idle', conversationId: null, eventId: null, roomId: null, startCapture };
  live.mockReset().mockResolvedValue(null);
  seated.mockReset().mockResolvedValue(false);   // must stay uncalled: the component no longer asks
  processing.mockReset().mockResolvedValue([]);
  toastFn.mockReset();
  toastFn.error = vi.fn();
});

describe('the three-dot item', () => {
  it.each(['dm', 'group', 'event'] as const)('is there for a %s chat', async (kind) => {
    render(<Harness summary={chat(kind)} />);
    expect(await screen.findByRole('button', { name: /transcribe/i })).toBeTruthy();
  });

  it('is there for the mirror too (P1722)', async () => {
    render(<Harness summary={chat('mirror')} />);
    expect(await screen.findByRole('button', { name: /transcribe/i })).toBeTruthy();
  });

  it('is at least 44px high', async () => {
    render(<Harness summary={chat('dm')} />);
    const item = await screen.findByRole('button', { name: /transcribe/i });
    expect(item.className).toMatch(/min-h-11/);
  });
});

describe('a tap starts transcribing at once (no explanation box)', () => {
  it('the first tap in a group chat starts the capture in THIS chat, with the person\'s name, and shows no dialog', async () => {
    render(<Harness summary={chat('group', 'chat-7')} />);
    fireEvent.click(await screen.findByRole('button', { name: /transcribe/i }));
    await waitFor(() => expect(startCapture).toHaveBeenCalledTimes(1));
    expect(startCapture).toHaveBeenCalledWith({ eventId: null, conversationId: 'chat-7', displayName: 'Ada' });
    expect(screen.queryByTestId('chat-transcribe-explanation')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the first tap in the owner\'s Mirror starts at once too', async () => {
    render(<Harness summary={chat('mirror', 'chat-m')} />);
    fireEvent.click(await screen.findByRole('button', { name: /transcribe/i }));
    await waitFor(() => expect(startCapture).toHaveBeenCalledWith({ eventId: null, conversationId: 'chat-m', displayName: 'Ada' }));
    expect(screen.queryByTestId('chat-transcribe-explanation')).toBeNull();
  });

  it('does not look up whether the person has transcribed here before', async () => {
    render(<Harness summary={chat('group', 'chat-7')} />);
    fireEvent.click(await screen.findByRole('button', { name: /transcribe/i }));
    await waitFor(() => expect(startCapture).toHaveBeenCalled());
    expect(seated).not.toHaveBeenCalled();
  });

  it('a start that fails says so and does not pretend', async () => {
    startCapture.mockResolvedValue({ started: false, reason: 'microphone' });
    render(<Harness summary={chat('group')} />);
    fireEvent.click(await screen.findByRole('button', { name: /transcribe/i }));
    await waitFor(() => expect(toastFn.error).toHaveBeenCalled());
  });

  it('a second tap while the start is in flight starts nothing more', async () => {
    let finish: (v: unknown) => void = () => undefined;
    startCapture.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    render(<Harness summary={chat('dm', 'chat-3')} />);
    const join = await screen.findByRole('button', { name: LIVE_SESSION_JOIN });
    fireEvent.click(join);
    fireEvent.click(join);
    fireEvent.click(await screen.findByRole('button', { name: /transcribe/i }));
    await act(async () => { finish({ started: true }); });
    expect(startCapture, 'one start').toHaveBeenCalledTimes(1);
  });
});

describe('R3: pending feedback while a start is in flight', () => {
  it('the Transcribe item is disabled and aria-busy until the start answers, then back', async () => {
    let finish: (v: unknown) => void = () => undefined;
    startCapture.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    render(<Harness summary={chat('group')} />);
    fireEvent.click(await screen.findByRole('button', { name: /transcribe/i }));
    const item = await screen.findByTestId('chat-transcribe-item');
    await waitFor(() => expect(item.getAttribute('aria-busy')).toBe('true'));
    expect(item).toBeDisabled();   // a header button is disabled outright (a menu item used aria-disabled)
    await act(async () => { finish({ started: true }); });
    await waitFor(() => expect(item.getAttribute('aria-busy')).toBeNull());
    expect(item).not.toBeDisabled();
  });

  it('Join reads "Starting…", is disabled and aria-busy until the start answers, then reads Join again', async () => {
    let finish: (v: unknown) => void = () => undefined;
    startCapture.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    render(<Harness summary={chat('dm', 'chat-3')} />);
    fireEvent.click(await screen.findByRole('button', { name: LIVE_SESSION_JOIN }));
    const busy = await screen.findByRole('button', { name: 'Starting…' });
    expect(busy).toBeDisabled();
    expect(busy.getAttribute('aria-busy')).toBe('true');
    await act(async () => { finish({ started: false, reason: 'error' }); });
    expect(await screen.findByRole('button', { name: LIVE_SESSION_JOIN })).not.toBeDisabled();
  });
  // New (P1711 review round 61, Gemini 2). Test changed (merge of P1722): the box's Confirm is gone, so the double click
  // lands on the header Transcribe itself; it still starts once.
  it('a double click on Transcribe starts transcribing once', async () => {
    startCapture.mockReturnValue(new Promise(() => {})); // still starting
    render(<Harness summary={chat('group')} />);
    const button = await screen.findByRole('button', { name: /transcribe/i });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(startCapture).toHaveBeenCalledTimes(1));
  });
});

describe('the live-session line', () => {
  // Added (P1711 founder UAT 2026-11-30): right after this person's own Stop the others are still listed for a few
  // seconds; the chat does not offer to rejoin the transcript they just stopped.
  it('no line or Join for a transcript this person stopped', async () => {
    noteMyStop('r9');
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    render(<Harness summary={chat('dm', 'chat-3')} />);
    await waitFor(() => expect(live).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByTestId('chat-live-session')).toBeNull();
  });
  it('names who is transcribing and offers Join, which starts at once', async () => {
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    render(<Harness summary={chat('dm', 'chat-3')} />);
    // Changed (P1711 review round 10, Codex 4): the name and "is transcribing" are two spans now, so a long name is cut
    // short without hiding the status; the line still reads the same sentence.
    expect((await screen.findByTestId('chat-live-session')).textContent).toContain(liveSessionLine('Bo'));
    fireEvent.click(screen.getByRole('button', { name: LIVE_SESSION_JOIN }));
    await waitFor(() => expect(startCapture).toHaveBeenCalledWith({ eventId: null, conversationId: 'chat-3', displayName: 'Ada' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
  // New (P1711 review round 15, Codex 5): the line is also said to a screen reader. The announcer is not inside the line, so
  // it stays mounted when the line is absent and its text changes in place when the line appears.
  // Changed (review round 16, Gemini 5, Codex 4): the same chat reads again (the tab shown again) instead of a new mount,
  // so the test proves the empty status is the element that then holds the line.
  it('the line is announced: an always-present status outside the line, empty until someone transcribes', async () => {
    render(<Harness summary={chat('dm', 'chat-3')} />);
    await waitFor(() => expect(live).toHaveBeenCalledTimes(1));
    const announcer = screen.getByTestId('live-session-announcer');
    expect(announcer.getAttribute('role')).toBe('status');
    expect(announcer.textContent).toBe('');
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      setHidden(true);
      setHidden(false); // shown again: one read, which now finds Bo transcribing
      const line = await screen.findByTestId('chat-live-session');
      expect(screen.getByTestId('live-session-announcer')).toBe(announcer);
      expect(announcer.textContent).toBe(liveSessionLine('Bo'));
      expect(line.contains(announcer)).toBe(false);
    } finally {
      setHidden(false);
    }
  });
  // Changed (P1711 review round 34, Gemini 2 and Codex 2): replaces round 17's (Codex 3) 'a slow earlier read answered after
  // a newer one does not take the line away'. Reads no longer overlap, so that order no longer arises: a return to the tab
  // while the first read is open sends no second one, and the next return after it answers reads again.
  it('a return to the tab while a read is open sends no second read; the next one after it answers does', async () => {
    let first: (v: null) => void = () => {};
    live.mockImplementationOnce(() => new Promise((r) => { first = r; }));
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    render(<Harness summary={chat('dm', 'chat-3')} />);
    await waitFor(() => expect(live).toHaveBeenCalledTimes(1));
    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      setHidden(true);
      setHidden(false);
      expect(live, 'not doubled while the first is open').toHaveBeenCalledTimes(1);
      await act(async () => { first(null); });
      setHidden(true);
      setHidden(false);
      await screen.findByTestId('chat-live-session');
      expect(live).toHaveBeenCalledTimes(2);
    } finally {
      setHidden(false);
    }
  });
  // New (P1711 review round 36, Gemini 2): one failed read keeps the line that was showing, as the call's read does.
  it('a failed read keeps the transcribing line up', async () => {
    live.mockResolvedValueOnce({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    live.mockRejectedValue(new Error('offline'));
    render(<Harness summary={chat('dm', 'chat-3')} />);
    await screen.findByTestId('chat-live-session');
    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      setHidden(true);
      setHidden(false);
      await waitFor(() => expect(live).toHaveBeenCalledTimes(2));
      await act(async () => { await Promise.resolve(); });
      expect(live).toHaveBeenLastCalledWith('chat-3', expect.objectContaining({ throwOnError: true }));
      expect(screen.getByTestId('chat-live-session'), 'still up after the failed read').toBeTruthy();
    } finally {
      setHidden(false);
    }
  });
  // New (P1711 review round 35, Codex 1): the sessions-being-prepared read stalling must not hide the transcribing line.
  it('a stalled preparing read does not hold back the transcribing line', async () => {
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    processing.mockImplementation(() => new Promise(() => {}));
    render(<Harness summary={chat('dm', 'chat-3')} />);
    expect(await screen.findByTestId('chat-live-session')).toBeTruthy();
  });
  // New (P1711 review round 35, from Gemini 4): a chat opened in place of another does not show the other chat's line while
  // its own first read is still out.
  it("a chat opened in place of another never shows the other chat's line", async () => {
    live.mockImplementation((id: string) => (id === 'chat-3'
      ? Promise.resolve({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false })
      : new Promise(() => {})));
    // Changed (round 37, Gemini 3): the preparing line is checked too, as it has its own read.
    processing.mockImplementation((id: string) => (id === 'chat-3'
      ? Promise.resolve([{ roomId: 'r1', state: 'processing', endedAt: '2026-11-04T10:00:00Z' }])
      : new Promise(() => {})));
    const view = render(<Harness summary={chat('dm', 'chat-3')} />);
    await screen.findByTestId('chat-live-session');
    await screen.findByTestId('chat-transcription-state');
    view.rerender(<Harness summary={chat('dm', 'chat-4')} />);
    await waitFor(() => expect(live).toHaveBeenCalledWith('chat-4', expect.anything()));
    await waitFor(() => expect(processing).toHaveBeenCalledWith('chat-4', expect.anything()));
    expect(screen.queryByTestId('chat-live-session'), 'chat-3 line gone on chat-4').toBeNull();
    expect(screen.queryByTestId('chat-transcription-state'), "chat-3's preparing line gone on chat-4").toBeNull();
  });
  // New (P1711 review round 34, Codex 2): the request itself is cancelled when the line re-reads for a new reason (here the
  // person started recording), so a stalled one does not stay open beside the fresh one.
  it('a re-read for a new capture phase cancels the read still open', async () => {
    // Changed (P1711 review round 36, Codex 4): both reads are checked, as the chat now has a reader for each.
    const signals: Array<AbortSignal | undefined> = [];
    const preparing: Array<AbortSignal | undefined> = [];
    live.mockImplementation((_id: string, opts?: { signal?: AbortSignal }) => { signals.push(opts?.signal); return new Promise(() => {}); });
    processing.mockImplementation((_id: string, opts?: { signal?: AbortSignal }) => { preparing.push(opts?.signal); return new Promise(() => {}); });
    const view = render(<Harness summary={chat('dm', 'chat-3')} />);
    await waitFor(() => expect(live).toHaveBeenCalledTimes(1));
    expect(signals[0]?.aborted).toBe(false);
    expect(preparing[0]?.aborted).toBe(false);
    capture.value = { ...capture.value, phase: 'capturing', conversationId: 'chat-3', roomId: 'r1' };
    view.rerender(<Harness summary={chat('dm', 'chat-3')} tick={1} />);
    await waitFor(() => expect(live).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(processing).toHaveBeenCalledTimes(2));
    expect(signals[0]?.aborted, 'the earlier request is cancelled').toBe(true);
    expect(preparing[0]?.aborted, 'the earlier preparing request is cancelled too').toBe(true);
    expect(signals[1]?.aborted).toBe(false);
    expect(preparing[1]?.aborted).toBe(false);
  });
  // New (P1711 review round 11, Codex 5): the chat's Join line, the second site of the split line. jsdom measures no layout,
  // so this pins the structure that keeps the status whole beside Join; the rendered fit is a browser check.
  it('a long name is cut short on its own: "is transcribing" stays whole beside Join', async () => {
    const longName = 'Maximiliana Alexandrina Featherstonehaugh-Worthington';
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: longName, recordingCount: 1, iAmRecording: false });
    render(<Harness summary={chat('dm', 'chat-3')} />);
    const line = await screen.findByTestId('chat-live-session');
    const [name, status] = Array.from(within(line).getByTestId('live-session-text').children) as HTMLElement[];
    expect(name.textContent).toBe(longName);
    expect(name.className).toContain('truncate');
    expect(status.textContent).toBe(LIVE_SESSION_STATUS);
    expect(status.className).toContain('shrink-0');
    expect(status.className).not.toContain('truncate');
    expect(within(line).getByRole('button', { name: LIVE_SESSION_JOIN })).toBeTruthy();
  });

  it('is not shown when nobody is transcribing', async () => {
    render(<Harness summary={chat('dm')} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: LIVE_SESSION_JOIN })).toBeNull();
  });

  it('is not shown to the person who is already recording here (the bar is theirs)', async () => {
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Ada', recordingCount: 1, iAmRecording: true });
    render(<Harness summary={chat('dm')} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: LIVE_SESSION_JOIN })).toBeNull();
  });

  it('Join is at least 44px high', async () => {
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 2, iAmRecording: false });
    render(<Harness summary={chat('dm')} />);
    const join = await screen.findByRole('button', { name: LIVE_SESSION_JOIN });
    expect(join.className).toMatch(/min-h-11/);
  });

  it('asks the server about the mirror too (P1722)', async () => {
    render(<Harness summary={chat('mirror')} />);
    await act(async () => { await Promise.resolve(); });
    expect(live).toHaveBeenCalled();
  });
});

describe('review 9: same target, and the live line follows the capture', () => {
  const eventChat = { conversationId: 'chat-ev', kind: 'event', event: { id: 'ev-1', slug: 's', title: 'T', datetime: '2026-11-04T10:00:00Z' } } as unknown as ChatSummary;

  it('an event chat passes its event, so recording that event\'s room from the event page is the same place', async () => {
    render(<Harness summary={eventChat} />);
    fireEvent.click(await screen.findByRole('button', { name: /transcribe/i }));
    await waitFor(() => expect(startCapture).toHaveBeenCalledWith({ eventId: 'ev-1', conversationId: 'chat-ev', displayName: 'Ada' }));
  });

  // P1711 review round 12 (Codex 6): a chat covered by a phone thread reads nothing (the call bar reads the line then);
  // uncovered, it reads once. Control: every test above, uncovered, reads at mount.
  it('a covered chat makes no read, and reads once when uncovered', async () => {
    const { rerender } = render(<Harness summary={chat('dm', 'chat-3')} paused />);
    await act(async () => { await Promise.resolve(); });
    expect(live).not.toHaveBeenCalled();
    expect(processing).not.toHaveBeenCalled();
    rerender(<Harness summary={chat('dm', 'chat-3')} paused={false} />);
    await act(async () => { await Promise.resolve(); });
    expect(live).toHaveBeenCalledTimes(1);
    expect(processing).toHaveBeenCalledTimes(1);
  });

  // P1711 review round 13 (Codex 2, Gemini 2): a chat opened in a hidden tab reads nothing until the tab is shown, then
  // reads once (metered-services rule 3). Control: the tests above, in a visible tab, read at mount.
  it('a hidden tab makes no read until shown, then one', async () => {
    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    setHidden(true);
    try {
      render(<Harness summary={chat('dm', 'chat-3')} />);
      await act(async () => { await Promise.resolve(); });
      expect(live).not.toHaveBeenCalled();
      expect(processing).not.toHaveBeenCalled();
      await act(async () => { setHidden(false); await Promise.resolve(); });
      expect(live).toHaveBeenCalledTimes(1);
      expect(processing).toHaveBeenCalledTimes(1);
    } finally {
      setHidden(false);
    }
  });

  it('the line re-reads when the capture phase changes (the person started or stopped)', async () => {
    const { rerender } = render(<Harness summary={chat('dm', 'chat-3')} />);
    await act(async () => { await Promise.resolve(); });
    const before = live.mock.calls.length;
    capture.value = { ...capture.value, phase: 'capturing', conversationId: 'chat-3', roomId: 'r1' };
    rerender(<Harness summary={chat('dm', 'chat-3')} tick={1} />);
    await act(async () => { await Promise.resolve(); });
    expect(live.mock.calls.length, 'a new read after the phase changed').toBeGreaterThan(before);
  });

  it('the line is hidden while I am recording in this chat, even before the server has said so', async () => {
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 2, iAmRecording: false });
    capture.value = { ...capture.value, phase: 'capturing', conversationId: 'chat-3', roomId: 'r9' };
    render(<Harness summary={chat('dm', 'chat-3')} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: LIVE_SESSION_JOIN })).toBeNull();
  });

  it('and hidden while I am recording the event\'s room from the event page (the capture knows the event, not the chat)', async () => {
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 2, iAmRecording: false });
    capture.value = { ...capture.value, phase: 'capturing', conversationId: null, eventId: 'ev-1', roomId: 'r9' };
    render(<Harness summary={eventChat} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: LIVE_SESSION_JOIN })).toBeNull();
  });
});

describe('P1604 founder live test: the chat says where the thread will appear', () => {
  it('a session of this chat whose text is being prepared shows a line, once, with the proposed words', async () => {
    processing.mockResolvedValue([{ roomId: 'r1', state: 'processing', endedAt: '2026-11-04T10:00:00Z' }]);
    render(<Harness summary={chat('dm', 'chat-3')} />);
    const line = await screen.findByTestId('chat-transcription-state');
    expect(line.textContent).toContain(TRANSCRIPT_PROCESSING);
    expect(screen.getAllByTestId('chat-transcription-state')).toHaveLength(1);
    // Changed (P1711 review round 34, Codex 2): the read also carries the signal that cancels it; still this chat's read.
    expect(processing).toHaveBeenCalledWith('chat-3', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  // New (P1711 review round 36, Codex 1): one failed read keeps the preparing line up, as for the transcribing line.
  it('a failed read keeps the preparing line up', async () => {
    processing.mockResolvedValueOnce([{ roomId: 'r1', state: 'processing', endedAt: '2026-11-04T10:00:00Z' }]);
    processing.mockRejectedValue(new Error('offline'));
    render(<Harness summary={chat('dm', 'chat-3')} />);
    await screen.findByTestId('chat-transcription-state');
    const setHidden = (hidden: boolean) => {
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
      document.dispatchEvent(new Event('visibilitychange'));
    };
    try {
      setHidden(true);
      setHidden(false);
      await waitFor(() => expect(processing).toHaveBeenCalledTimes(2));
      await act(async () => { await Promise.resolve(); });
      expect(processing).toHaveBeenLastCalledWith('chat-3', expect.objectContaining({ throwOnError: true }));
      expect(screen.getByTestId('chat-transcription-state').textContent, 'still up after the failed read').toContain(TRANSCRIPT_PROCESSING);
    } finally {
      setHidden(false);
    }
  });

  it('a failed one says so', async () => {
    processing.mockResolvedValue([{ roomId: 'r1', state: 'failed', endedAt: '2026-11-04T10:00:00Z' }]);
    render(<Harness summary={chat('dm', 'chat-3')} />);
    expect((await screen.findByTestId('chat-transcription-state')).textContent).toContain(TRANSCRIPT_FAILED);
  });

  it('processing wins over failed when both exist (the clean text may still arrive)', async () => {
    processing.mockResolvedValue([
      { roomId: 'r1', state: 'failed', endedAt: '2026-11-04T09:00:00Z' }, { roomId: 'r2', state: 'processing', endedAt: '2026-11-04T10:00:00Z' }]);
    render(<Harness summary={chat('dm', 'chat-3')} />);
    expect((await screen.findByTestId('chat-transcription-state')).textContent).toContain(TRANSCRIPT_PROCESSING);
  });

  it('nothing when nothing is processing, and the mirror is read like any chat (P1722)', async () => {
    render(<Harness summary={chat('dm', 'chat-3')} />);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByTestId('chat-transcription-state')).toBeNull();
    render(<Harness summary={chat('mirror', 'chat-m')} />);
    await act(async () => { await Promise.resolve(); });
    // Test changed (merge of P1722 into P1711): P1711's read also passes its cancel signal and throwOnError, so the read
    // is matched on the chat it asks about.
    expect(processing).toHaveBeenCalledWith('chat-m', expect.objectContaining({ throwOnError: true }));
  });

  it('is not a spinner: a still mark, no animation (the loading-state rules)', async () => {
    processing.mockResolvedValue([{ roomId: 'r1', state: 'processing', endedAt: '2026-11-04T10:00:00Z' }]);
    render(<Harness summary={chat('dm', 'chat-3')} />);
    const line = await screen.findByTestId('chat-transcription-state');
    expect(line.innerHTML).not.toMatch(/animate-spin/);
    expect(line.className).toMatch(/min-h-11/);
  });

  it('clears itself on the existing 15 s poll, no faster', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      processing.mockResolvedValueOnce([{ roomId: 'r1', state: 'processing', endedAt: '2026-11-04T10:00:00Z' }]).mockResolvedValue([]);
      render(<Harness summary={chat('dm', 'chat-3')} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(0); });
      expect(screen.getByTestId('chat-transcription-state')).toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(14_000); });
      expect(screen.getByTestId('chat-transcription-state'), 'not before the poll').toBeTruthy();
      await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
      expect(screen.queryByTestId('chat-transcription-state')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});

// Test changed (merge of P1722 into P1711): the consent box, its once-per-chat seen check and the seen check's deadline
// tests were removed, as P1722 removed the box (decisions.md: "The transcription explanation box is removed from every
// chat"). A start during a call still stops with the call: see the P1711 call-end tests.
describe('founder look: the live-session Join is the outline variant, not a white outline', () => {
  it('Join', async () => {
    live.mockResolvedValue({ roomId: 'r9', roomCode: 'ZZZ999', starterName: 'Bo', recordingCount: 1, iAmRecording: false });
    render(<Harness summary={chat('dm', 'chat-3')} />);
    const join = await screen.findByRole('button', { name: LIVE_SESSION_JOIN });
    expect(join.className).toMatch(/border-blue-600/);
    expect(join.className).toMatch(/min-h-11/);
  });
});
