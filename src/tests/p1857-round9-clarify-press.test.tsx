/**
 * P1857 round 9, D114: one press on Clarify, and Start (round 12, D128), starts the live text and opens Your Mirror, which says how it goes: starting,
 * listening, listening while muted, failed with Try again, and the usual view once words are in.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => {
  const endMyCapture = vi.fn(async () => {});
  const idle = () => ({ phase: 'idle', roomId: null as string | null, conversationId: null as string | null, eventId: null as string | null, destination: null as string | null, stopping: false, barVisible: false, endMyCapture });
  return {
    idle,
    capture: { value: idle() },
    ctx: { value: null as unknown },
    ask: vi.fn(),
    hasText: vi.fn(async (_roomId: string) => false),
  };
});
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/call-context')>()), useRoomCall: () => h.ctx.value as CallContextValue | null }));
vi.mock('@/app/contexts/room-capture-context', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/room-capture-context')>()), useRoomCapture: () => h.capture.value }));
vi.mock('@/app/contexts/call-auto-transcribe', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/call-auto-transcribe')>()), useJoiningByItself: () => false }));
vi.mock('@/app/hooks/use-media-query', async (orig) => ({ ...(await orig<typeof import('@/app/hooks/use-media-query')>()), useMediaQuery: () => false }));
// As the real one: no answer until it is asked for, so the card has no Clarify before the chat's action has arrived.
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: (asked: boolean) => (asked ? true : null), useClarifyAvailable: () => true }));
// The server's answer to every press here: no words yet (p1857-round9-clarify-no-words.test.tsx has the real one).
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: (_room: unknown, _chat: unknown, onNoWords?: () => void) => ({ press: () => onNoWords?.(), pending: false }) }));
vi.mock('@/app/data/room-has-text', () => ({ roomHasText: (roomId: string) => h.hasText(roomId) }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({
  ChatTranscribeAction: ({ onAction }: { onAction: (ask: (() => void) | undefined) => void }) => {
    useEffect(() => { onAction(h.ask); return () => onAction(undefined); }, [onAction]);
    return null;
  },
}));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => <div data-testid="call-chat-pane" /> }));
// The phone's card with nothing running: which step a call is at belongs to the listening game, not to this press.
vi.mock('@/app/components/calls/room/room-step', async (orig) => ({ ...(await orig<typeof import('@/app/components/calls/room/room-step')>()), roomStep: () => ({ kind: 'idle' }) }));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { TranscribePill } from '@/app/components/calls/room/RoomAskPair';
import { MirrorTab } from '@/app/components/calls/room/MirrorTab';
import { FIRST_TEXT_POLL_MS, useFirstText } from '@/app/components/calls/room/use-first-text';
import { useCallTranscribe } from '@/app/components/calls/use-call-transcribe';
import { resetCallEndNotices } from '@/app/contexts/use-call-end-notices';
import { clearCallPanelMemory } from '@/app/components/calls/call-panel-memory';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { TranscribeAction } from '@/app/components/calls/CallControls';
import type { CallMirror } from '@/app/components/calls/use-call-mirror';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Test Partner' }, unreadCount: 0 } as unknown as ChatSummary;
const remote = { identity: 'user-id-5678', name: 'Test Partner', isLocal: false, isSpeaking: false, micMuted: false, video: null };

const transcribing = (over: Partial<TranscribeAction> = {}) => ({ on: false, starting: false, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn(), stop: vi.fn(), ...over }) as TranscribeAction;

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  h.capture.value = h.idle();
  h.ask.mockReset();
  h.hasText.mockReset();
  h.hasText.mockResolvedValue(false);
  resetCallEndNotices();
  clearCallPanelMemory();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setVisibility('visible');
});

describe('D114: the desktop\'s one press', () => {
  it('off: the button says Clarify, and a press calls only onClarify', () => {
    const t = transcribing();
    const onClarify = vi.fn();
    render(<TranscribePill transcribe={t} onClarify={onClarify} />);
    const btn = screen.getByTestId('call-transcribe');
    expect(btn.textContent).toBe(LISTENING_GAME_UI.clarify);
    expect(btn).not.toHaveAttribute('aria-busy');
    fireEvent.click(btn);
    expect(onClarify).toHaveBeenCalledTimes(1);
    expect(t.start).not.toHaveBeenCalled();
  });

  it('on, and nothing said yet: a press leads to Your Mirror again', () => {
    h.capture.value = { ...h.idle(), phase: 'capturing', roomId: 'room-silent', conversationId: 'chat-1' };
    const onClarify = vi.fn();
    render(<TranscribePill transcribe={transcribing({ on: true })} onClarify={onClarify} />);
    fireEvent.click(screen.getByTestId('call-clarify'));
    expect(onClarify).toHaveBeenCalledTimes(1);
  });

  it('starting: the same word, marked busy', () => {
    render(<TranscribePill transcribe={transcribing({ starting: true })} onClarify={vi.fn()} />);
    const btn = screen.getByTestId('call-transcribe');
    expect(btn.textContent).toBe(LISTENING_GAME_UI.clarify);
    expect(btn).toHaveAttribute('aria-busy', 'true');
  });
});

describe('D114: the phone\'s one press, before any live text', () => {
  const phone = async (over: Partial<CallContextValue> = {}) => {
    h.ctx.value = fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [remote] as never }), ...over });
    render(
      <ChatContext.Provider value={{ chats: [dm], authors: {}, goToChat: vi.fn(), refresh: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter initialEntries={['/feed']}><CallScreen /></MemoryRouter>
      </ChatContext.Provider>,
    );
    // The chat's action has to have arrived before the card has a Clarify.
    return screen.findByTestId('call-clarify', undefined, { timeout: 4000 });
  };
  const mirrorTab = () => screen.findByTestId('call-mirror-tab', undefined, { timeout: 4000 });

  it('off: one press and Start starts the transcript and opens Your Mirror', async () => {
    const btn = await phone();
    expect(h.ask).not.toHaveBeenCalled();
    fireEvent.click(btn);
    expect(h.ask).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('transcribe-start-confirm'));
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(await mirrorTab()).toBeInTheDocument();
  });

  it('already starting: the press opens Your Mirror, which says it is starting, and starts nothing more', async () => {
    h.capture.value = { ...h.idle(), phase: 'starting', conversationId: 'c1' };
    fireEvent.click(await phone());
    expect(await mirrorTab()).toBeInTheDocument();
    expect(await screen.findByTestId('call-mirror-listening')).toHaveTextContent(LISTENING_GAME_UI.clarifyStarting);
    expect(h.ask).not.toHaveBeenCalled();
  });

  it('on, and nothing said yet: the press opens Your Mirror, which says it is listening', async () => {
    h.capture.value = { ...h.idle(), phase: 'capturing', roomId: 'room-quiet', conversationId: 'c1' };
    fireEvent.click(await phone());
    expect(await mirrorTab()).toBeInTheDocument();
    expect(await screen.findByTestId('call-mirror-listening')).toHaveTextContent(LISTENING_GAME_UI.clarifyListening);
    expect(h.ask).not.toHaveBeenCalled();
  });

  it('muted while someone else transcribes: the press starts nothing, and Your Mirror says to unmute', async () => {
    const btn = await phone({
      live: { roomId: 'room-1', iAmRecording: false, starterName: 'Test Partner', recordingIds: [remote.identity], stoppedIds: [] } as never,
      call: fakeCall({ status: 'in-call', muted: true, tiles: [remote] as never }),
    });
    fireEvent.click(btn);
    expect(await screen.findByTestId('call-mirror-muted', undefined, { timeout: 4000 })).toHaveTextContent(LISTENING_GAME_UI.clarifyWhenUnmuted);
    expect(h.ask).not.toHaveBeenCalled();
  });
});

describe('D114: what Your Mirror says after the press', () => {
  const mirror = { summary: null, rootId: null, open: vi.fn(), back: vi.fn(), since: '', earlierOpen: false, setEarlierOpen: vi.fn() } as unknown as CallMirror;
  const tab = (t: TranscribeAction) => render(<MirrorTab mirror={mirror} transcribe={t} visible trayHasClarify={false} />);
  const live = (roomId: string) => { h.capture.value = { ...h.idle(), phase: 'capturing', roomId, conversationId: 'chat-1' }; };

  it('starting', () => {
    tab(transcribing({ starting: true }));
    expect(screen.getByRole('status')).toHaveTextContent(LISTENING_GAME_UI.clarifyStarting);
    expect(screen.queryByTestId('mirror-clarify')).toBeNull();
  });

  it('listening, with no words yet and so no Clarify button', async () => {
    live('room-listening');
    tab(transcribing({ on: true }));
    expect((await screen.findByRole('status')).textContent).toBe(LISTENING_GAME_UI.clarifyListening);
    expect(screen.queryByTestId('mirror-clarify')).toBeNull();
  });

  it('listening while muted', async () => {
    live('room-muted');
    tab(transcribing({ on: true, muted: true }));
    expect((await screen.findByRole('status')).textContent).toBe(LISTENING_GAME_UI.clarifyListeningMuted);
  });

  it('failed: it says so, and Try again is the call\'s own try again (D128: p1857-round12)', () => {
    const t = transcribing({ failed: true });
    tab(t);
    expect(screen.getByRole('alert')).toHaveTextContent(LISTENING_GAME_UI.clarifyStartFailed);
    const again = screen.getByTestId('mirror-try-again');
    expect(again).toHaveTextContent(LISTENING_GAME_UI.tryAgain);
    fireEvent.click(again);
    expect(t.tryAgain).toHaveBeenCalledTimes(1);
  });

  it('words in: the usual view, with Clarify on a phone', async () => {
    live('room-words');
    h.hasText.mockResolvedValue(true);
    tab(transcribing({ on: true }));
    expect(await screen.findByTestId('mirror-clarify')).toHaveTextContent(LISTENING_GAME_UI.clarify);
    expect(screen.getByTestId('call-mirror-ready')).toBeInTheDocument();
    expect(screen.queryByTestId('call-mirror-listening')).toBeNull();
  });
});

describe('D114: whether the first words are in', () => {
  const live = (roomId: string) => { h.capture.value = { ...h.idle(), phase: 'capturing', roomId, conversationId: 'chat-1' }; };
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('asks only while the page is visible', async () => {
    vi.useFakeTimers();
    live('room-poll');
    setVisibility('hidden');
    renderHook(() => useFirstText(true));
    await pass(FIRST_TEXT_POLL_MS * 3);
    expect(h.hasText).not.toHaveBeenCalled();
    await act(async () => { setVisibility('visible'); });
    await pass(FIRST_TEXT_POLL_MS);
    expect(h.hasText).toHaveBeenCalled();
  });

  it('asks nothing while it is not on screen', async () => {
    vi.useFakeTimers();
    live('room-off');
    renderHook(() => useFirstText(false));
    await pass(FIRST_TEXT_POLL_MS * 3);
    expect(h.hasText).not.toHaveBeenCalled();
  });

  it('a read that keeps failing costs no more than one that keeps saying no: 20 in the first minute, then 4 a minute', async () => {
    vi.useFakeTimers();
    live('room-failing');
    h.hasText.mockRejectedValue(new Error('no connection'));
    renderHook(() => useFirstText(true));
    await pass(60_000);
    expect(h.hasText.mock.calls.length).toBeGreaterThanOrEqual(20);
    expect(h.hasText.mock.calls.length).toBeLessThanOrEqual(22);
    h.hasText.mockClear();
    await pass(10 * 60_000);
    expect(h.hasText.mock.calls.length).toBeGreaterThanOrEqual(39);
    expect(h.hasText.mock.calls.length).toBeLessThanOrEqual(41);
  });

  it('stops once the words are in, and remembers the room', async () => {
    vi.useFakeTimers();
    live('room-remember');
    const first = renderHook(() => useFirstText(true));
    await pass(0);
    expect(first.result.current).toBe(false);
    h.hasText.mockResolvedValue(true);
    await pass(FIRST_TEXT_POLL_MS);
    expect(first.result.current).toBe(true);
    const asked = h.hasText.mock.calls.length;
    await pass(FIRST_TEXT_POLL_MS * 4);
    expect(h.hasText).toHaveBeenCalledTimes(asked);
    first.unmount();
    const again = renderHook(() => useFirstText(true));
    expect(again.result.current).toBe(true);
    await pass(FIRST_TEXT_POLL_MS * 2);
    expect(h.hasText).toHaveBeenCalledTimes(asked);
  });
});

describe('D114: a press that did not start the live text', () => {
  const model = { conversationId: 'chat-1', chat: null } as unknown as ScreenModel;
  const ctx = { live: null, call: { muted: false } } as unknown as CallContextValue;
  const hook = () => {
    vi.useFakeTimers();
    const view = renderHook(() => useCallTranscribe(ctx, model, true));
    act(() => view.result.current.onAction(h.ask));
    const phase = (p: string) => {
      h.capture.value = { ...h.idle(), phase: p, conversationId: p === 'idle' ? null : 'chat-1' };
      view.rerender();
    };
    const press = () => act(() => view.result.current.transcribe?.start());
    return { ...view, phase, press, failed: () => view.result.current.transcribe?.failed };
  };

  it('it started and then stopped without running: failed; a new press clears it', () => {
    const t = hook();
    t.press();
    expect(h.ask).toHaveBeenCalledTimes(1);
    t.phase('starting');
    expect(t.failed()).toBe(false);
    t.phase('idle');
    expect(t.failed()).toBe(true);
    t.press();
    expect(t.failed()).toBe(false);
  });

  it('it was not taken within 10 seconds: failed', () => {
    const t = hook();
    t.press();
    act(() => { vi.advanceTimersByTime(9_999); });
    expect(t.failed()).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(t.failed()).toBe(true);
  });

  it('it is running: not failed, also after 10 seconds', () => {
    const t = hook();
    t.press();
    t.phase('starting');
    t.phase('capturing');
    act(() => { vi.advanceTimersByTime(20_000); });
    expect(t.failed()).toBe(false);
  });
});
