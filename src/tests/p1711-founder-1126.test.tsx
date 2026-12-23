/**
 * P1711, the founder's six call fixes (2026-11-26, "All six first", "Stop with the call"):
 * - Transcribe is a main control of the call screen (Mute, Camera, Transcribe, Chat, End), blue and named "Stop transcribing" while on;
 * - "{name} is transcribing · Join" shows on the call screen;
 * - the notification offer is gone from the call screen (P1770: it is a card after the call, p1770-call-notify-card.test.tsx);
 * - Minimise is the first thing in the top bar, a round filled button with its full name for a screen reader;
 * - when the call ends, the transcript started in it stops, and both people are told; the other person hanging up a
 *   direct call is said in words ("The call has ended."), not only by the tone.
 * The call context, the capture, the chat's transcribe action and the toasts are stand-ins; no engine, no devices.
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { RoomCaptureContextValue } from '@/app/contexts/room-capture-context';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  capture: { value: null as unknown },
  perm: { value: 'granted' as string },
  ask: vi.fn(),
  askNotifications: vi.fn(),
  toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }),
  playEndTone: vi.fn(),
  ios: { value: false },
  noAction: { value: false },
  desktop: { value: false },
}));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => h.ios.value }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/contexts/room-capture-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/room-capture-context')>()),
  useRoomCapture: () => h.capture.value as RoomCaptureContextValue,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => h.perm.value, askNotifications: h.askNotifications }));
vi.mock('@/lib/calls/call-sounds', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/calls/call-sounds')>()),
  playEndTone: h.playEndTone,
}));
vi.mock('sonner', () => ({ toast: h.toast }));
// The chat's own transcribe action (its first-time explanation and seen check are covered by the p1604 tests).
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({
  ChatTranscribeAction: ({ onAction }: { onAction: (ask: (() => void) | undefined) => void }) => {
    useEffect(() => {
      if (h.noAction.value) return undefined; // the chat's Transcribe code has not arrived (review round 23, Codex 3)
      onAction(h.ask);
      return () => onAction(undefined);
    }, [onAction]);
    return null;
  },
}));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { _resetMyStopsForTesting, noteMyStop } from '@/app/contexts/my-stops';
import { announceOtherEnded, dropStartAfterCallEnded, noteCallTranscribeStart, noteChatTranscribeStart, resetCallEndNotices, useTranscriptStopsWithCall, withdrawCallTranscribeStart } from '@/app/contexts/use-call-end-notices';
import { noteCallEnded, resetCardMemory } from '@/app/pages/chat/call/call-notify-card-state';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { CALL_SCREEN_COPY, INCOMING_COPY, transcribingEveryoneLine } from '@/app/pages/chat/call/call-screen-copy';
// Test changed (merge of P1722): P1722 removed CHAT_EXPLANATION; the same "Starting…" wording is TRANSCRIBE_STARTING now.
import { LIVE_SESSION_JOIN, LIVE_SESSION_STATUS, TRANSCRIBE_STARTING, liveSessionLine } from '@/app/components/session/capture-copy';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';
import { resetClarifyAvailability, seedClarifyAvailability } from '@/app/pages/chat/use-clarify-availability';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, unreadCount: 0 } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const live = (iAmRecording = false) => ({ roomId: 'r1', roomCode: 'R1', starterName: 'Alex', recordingCount: 1, recordingIds: iAmRecording ? ['u1', 'o'] : ['o'], stoppedIds: [], iAmRecording });
const endMyCapture = vi.fn(async () => {});
const idleCapture = () => ({ phase: 'idle', roomId: null, conversationId: null, eventId: null, endMyCapture }) as unknown as RoomCaptureContextValue;
const capturing = (conversationId: string | null, eventId: string | null = null) =>
  ({ phase: 'capturing', roomId: 'r1', conversationId, eventId, endMyCapture }) as unknown as RoomCaptureContextValue;
const connected = (over: Partial<CallContextValue> = {}) =>
  fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [remote] as never }), ...over });
const withChat = (el: React.ReactElement, chats: ChatSummary[] = [dm]) => (
  <ChatContext.Provider value={{ chats, goToChat: vi.fn() } as unknown as ChatContextValue}>
    <MemoryRouter initialEntries={['/feed']}>{el}</MemoryRouter>
  </ChatContext.Provider>
);

/** P1857 D128: whoever would start it is asked first; this answers Start. */
const pressStart = async () => fireEvent.click(await screen.findByTestId('transcribe-start-confirm'));

beforeEach(() => {
  _resetMyStopsForTesting();   // a Stop noted by one test must not hide another test's line
  h.ctx.value = null;
  h.capture.value = idleCapture();
  h.perm.value = 'granted';
  h.ask.mockReset();
  h.askNotifications.mockReset();
  h.toast.mockReset();
  h.playEndTone.mockReset();
  h.noAction.value = false;
  h.desktop.value = false;
  endMyCapture.mockClear();
  resetClarifyAvailability();
  localStorage.clear();
  resetCallEndNotices(); // review round 2 (Gemini 4, GLM 6): the module's per-page state never leaks from one test to the next
  resetCardMemory(); // review round 3 (Codex 5): the unwritable-storage test leaves its in-memory "hidden" behind otherwise
});

// P1857 D16 and D17: on a desktop Transcribe stands beside the ask, above the tray (Clarify takes its place while it runs);
// on a phone it is the Transcription row in More. Stop stays in the top label and in More's row, and asks first.
describe('P1711 call screen: Transcribe is a main control (founder, 2026-11-26)', () => {
  const openMore = async () => {
    fireEvent.click(await screen.findByTestId('call-more'));
    return screen.findByTestId('more-transcription');
  };
  beforeEach(() => { h.desktop.value = true; });

  // P1857 D114: the desktop's button is called Clarify; the press asks first (D128), and Start starts the transcription and opens Your Mirror.
  it('D114, D128: desktop, off: "Clarify" above the tray; pressing it and Start runs the chat\'s transcribe action and opens Your Mirror', async () => {
    seedClarifyAvailability(true); // Your Mirror stands in the panel once the server has said it has Clarify
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe');
    expect(btn.textContent).toBe(LISTENING_GAME_UI.clarify);
    expect(screen.queryByTestId('call-mirror-tab')).toBeNull();
    // Its word always shows, so it needs no tooltip; no pressed state, as Mute has none.
    expect(btn.hasAttribute('aria-pressed')).toBe(false);
    const pair = screen.getByTestId('call-ask-pair');
    expect(pair.contains(btn)).toBe(true);
    expect(pair.compareDocumentPosition(screen.getByTestId('call-controls-bar')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    fireEvent.click(btn);
    expect(h.ask).not.toHaveBeenCalled();
    await pressStart();
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(endMyCapture).not.toHaveBeenCalled();
    // The chat panel and its tab load lazily: a first load can take longer than the default wait.
    expect(await screen.findByTestId('call-mirror-tab', undefined, { timeout: 4000 })).toBeInTheDocument();
  });
  it('D114: pressed before the server has said whether it has Clarify: Your Mirror opens all the same', async () => {
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    fireEvent.click(await screen.findByTestId('call-transcribe'));
    await pressStart();
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId('call-mirror-tab', undefined, { timeout: 4000 })).toBeInTheDocument();
  });
  it('phone, off: the Transcription row in More says Off, and pressing it and Start runs the chat\'s transcribe action', async () => {
    h.desktop.value = false;
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
    const row = await openMore();
    expect(row.textContent).toContain(CALL_SCREEN_COPY.transcription);
    expect(row.textContent).toContain(CALL_SCREEN_COPY.off);
    fireEvent.click(row);
    expect(h.ask).not.toHaveBeenCalled();
    await pressStart();
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(endMyCapture).not.toHaveBeenCalled();
    expect(screen.queryByTestId('call-sheet-more')).toBeNull();
  });
  // New (review round 20, Codex 1): a second tap while the first press's seen check is out is ignored by the chat's action,
  // and must not replace that press, or the first check starts nothing and no box opens.
  it('a second tap during the seen check leaves the first press to start', async () => {
    h.ctx.value = connected();
    let first: number | null = null;
    let busy = false;
    h.ask.mockImplementation(() => { // stand-in for the chat's action: it takes one press until its check answers
      if (busy) return;
      busy = true;
      first = noteChatTranscribeStart('c1');
    });
    render(withChat(<><Harness /><CallScreen /></>));
    const btn = await screen.findByTestId('call-transcribe');
    fireEvent.click(btn);
    await pressStart();
    fireEvent.click(btn);
    await pressStart();
    expect(h.ask).toHaveBeenCalledTimes(2);
    expect(first).not.toBeNull();
    expect(dropStartAfterCallEnded('c1', first)).toBe(false);
  });
  it('on in this call\'s chat: the top label\'s "Stop transcribing" asks first, then stops this person\'s transcript', async () => {
    h.ctx.value = connected();
    h.capture.value = { ...capturing('c1'), barVisible: true, subscribeLevel: () => () => {} } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe-stop');
    expect(btn.getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.stopTranscribing);
    expect(btn.hasAttribute('aria-pressed')).toBe(false);
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
    fireEvent.click(btn);
    // P1783: Stop asks first; nothing stops until the answer is Stop.
    expect(endMyCapture).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('stop-confirm-stop'));
    // Test change (P1711 round 122): the call screen's Stop is pressed by hand, so it tells the server it was a Stop.
    expect(endMyCapture).toHaveBeenCalledWith('r1', { stop: true });
    expect(h.ask).not.toHaveBeenCalled();
  });
  it('on in this call\'s chat, More\'s Transcription row says On and stops this person\'s transcript after the question', async () => {
    h.ctx.value = connected();
    h.capture.value = capturing('c1');
    render(withChat(<CallScreen />));
    const row = await openMore();
    expect(row.textContent).toContain(CALL_SCREEN_COPY.on);
    fireEvent.click(row);
    expect(endMyCapture).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('stop-confirm-stop'));
    expect(endMyCapture).toHaveBeenCalledWith('r1', { stop: true });
    expect(h.ask).not.toHaveBeenCalled();
  });
  // Added (review round 43, Gemini 3): the call screen's own Stop had no test of a stop that fails.
  it('a Stop transcribing press that fails is logged, never an unhandled rejection', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    endMyCapture.mockRejectedValueOnce(new Error('offline'));
    h.ctx.value = connected();
    h.capture.value = capturing('c1');
    render(withChat(<CallScreen />));
    fireEvent.click(await openMore());
    fireEvent.click(await screen.findByTestId('stop-confirm-stop'));   // P1783: Stop asks first
    await act(async () => {});
    expect(err).toHaveBeenCalledWith('[stop-confirm] stop failed:', expect.any(Error));
    err.mockRestore();
  });
  // P1857 D114: where the server has Clarify the button keeps its word and is only busy; a press starts nothing more.
  it('D114: while the microphone and room open for this chat: Clarify is busy, Join says "Starting…", and a press starts nothing', async () => {
    h.ctx.value = connected({ live: live() as never });
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe') as HTMLButtonElement;
    expect(btn.textContent).toBe(LISTENING_GAME_UI.clarify);
    expect(btn).toHaveAttribute('aria-busy', 'true');
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    const join = within(screen.getByTestId('call-live-session')).getByRole('button');
    expect(join.textContent).toBe(TRANSCRIBE_STARTING);
    fireEvent.click(join);
    expect(h.ask).not.toHaveBeenCalled();
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  it('where the server has no Clarify, while the microphone and room open: "Starting…", disabled, and a second press does nothing (review, Codex 6)', async () => {
    seedClarifyAvailability(false);
    h.ctx.value = connected({ live: live() as never });
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe') as HTMLButtonElement;
    expect(btn.textContent).toBe(TRANSCRIBE_STARTING);
    // Busy, not natively disabled: the first-time box gives focus back to it, and a disabled button takes none.
    expect(btn).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(btn);
    const join = within(screen.getByTestId('call-live-session')).getByRole('button');
    expect(join.textContent).toBe(TRANSCRIBE_STARTING);
    fireEvent.click(join);
    expect(h.ask).not.toHaveBeenCalled();
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  // New (review round 8, Codex 5): Stop was pressed and the last audio is being saved; as on the recording line, the control
  // says the press landed and a second press does nothing.
  it('after Stop, while the last audio is saved: More\'s row still says On, is disabled, and a second press does nothing', async () => {
    h.ctx.value = connected();
    h.capture.value = { ...capturing('c1'), stopping: true } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    const row = await openMore() as HTMLButtonElement;
    expect(row.textContent).toContain(CALL_SCREEN_COPY.on);
    expect(row.disabled).toBe(true);
    fireEvent.click(row);
    expect(screen.queryByTestId('stop-confirm-stop')).toBeNull();
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  // New (review round 8, Codex 6): Safari does not focus a tapped button, so Transcribe and Join focus themselves, and the
  // first-time box (opened by the chat's action, a stand-in here) can return focus to the one pressed.
  it('Transcribe takes focus on a press, before the chat\'s action runs', async () => {
    let focusedAtAsk: Element | null = null;
    h.ask.mockImplementation(() => { focusedAtAsk = document.activeElement; });
    h.ctx.value = connected({ live: live() as never });
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe');
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(btn);
    expect(focusedAtAsk).toBe(btn);
  });
  it('Join takes focus on a press, before the chat\'s action runs', async () => {
    let focusedAtAsk: Element | null = null;
    h.ask.mockImplementation(() => { focusedAtAsk = document.activeElement; });
    h.ctx.value = connected({ live: live() as never });
    render(withChat(<CallScreen />));
    const join = await screen.findByRole('button', { name: LIVE_SESSION_JOIN });
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(join);
    expect(focusedAtAsk).toBe(join);
  });
  // New (review round 23, Codex 3): Stop needs only the capture, so it stays while the chat's start action has not arrived.
  it('recording this chat while the chat\'s Transcribe code has not arrived: Stop is still there and works', async () => {
    h.noAction.value = true;
    h.ctx.value = connected();
    h.capture.value = capturing('c1');
    render(withChat(<CallScreen />));
    const row = await openMore();
    expect(row.textContent).toContain(CALL_SCREEN_COPY.on);
    fireEvent.click(row);
    // P1783: Stop asks first; nothing stops until the answer is Stop.
    expect(endMyCapture).not.toHaveBeenCalled();
    fireEvent.click(await screen.findByTestId('stop-confirm-stop'));
    // Test change (P1711 round 122): the call screen's Stop is pressed by hand, so it tells the server it was a Stop.
    expect(endMyCapture).toHaveBeenCalledWith('r1', { stop: true });
  });
  it('control: not recording and the chat\'s Transcribe code not arrived: no control yet', async () => {
    h.noAction.value = true;
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    await screen.findByTestId('chat-call-leave');
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
    fireEvent.click(screen.getByTestId('call-more'));
    await screen.findByTestId('call-sheet-more');
    expect(screen.queryByTestId('more-transcription')).toBeNull();
  });
  it('control: a transcript running in another chat does not count as on here', async () => {
    h.ctx.value = connected();
    h.capture.value = capturing('other');
    render(withChat(<CallScreen />));
    // "Not on" is read from its place: the starting button, not the running Clarify or a Stop. D114: its word is Clarify.
    const btn = await screen.findByTestId('call-transcribe');
    expect(btn.textContent).toBe(LISTENING_GAME_UI.clarify);
    expect(screen.queryByTestId('call-clarify')).toBeNull();
    // P1857 D19: a blue-bordered action; the one filled button is the ask.
    expect(btn.className).toContain('border-blue-500');
    expect(btn.className).not.toContain('bg-blue-600');
  });
  // P1857 D17: the phone's bottom row is Mute, Camera, Chat, More and Leave; all five take the narrow size.
  it('all five dock controls take the narrow size under sm, so they fit a 320 px phone', async () => {
    h.desktop.value = false;
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    await screen.findByTestId('call-more');
    for (const id of ['chat-call-mute', 'chat-call-camera', 'call-chat', 'call-more', 'chat-call-leave']) {
      expect(screen.getByTestId(id).className).toContain('h-12 w-12 sm:h-14 sm:w-14');
    }
  });
  it('ringing: no Transcribe yet', async () => {
    const direct = fakeDirect({ outgoing: { conversationId: 'c1', video: false, callId: 'call1', phase: 'ringing', refusal: null } });
    h.ctx.value = fakeCtx({ screenOpen: true, direct });
    render(withChat(<CallScreen />));
    await screen.findByTestId('call-screen');
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
  });
});

describe('P1711 call screen: "{name} is transcribing · Join" (founder, 2026-11-26)', () => {
  // Added (founder UAT 2026-11-30): right after this person's own Stop the others are still listed for up to 15 s; the
  // screen does not offer to rejoin the transcript they just stopped. Another room is offered as usual.
  it('no line or Join for a transcript this person stopped; a new transcript is offered', async () => {
    _resetMyStopsForTesting();
    noteMyStop('r1');
    h.ctx.value = connected({ live: live() as never });
    const { unmount } = render(withChat(<CallScreen />));
    await screen.findByTestId('call-screen');
    expect(screen.queryByTestId('call-live-session')).toBeNull();
    unmount();
    h.ctx.value = connected({ live: { ...live(), roomId: 'r2' } as never });
    render(withChat(<CallScreen />));
    expect(await screen.findByTestId('call-live-session')).toBeTruthy();
  });
  it('someone else transcribing: the line and a blue Join, which runs the chat\'s transcribe action', async () => {
    h.ctx.value = connected({ live: live() as never });
    render(withChat(<CallScreen />));
    const line = await screen.findByTestId('call-live-session');
    expect(line.textContent).toContain(liveSessionLine('Alex'));
    const join = screen.getByRole('button', { name: LIVE_SESSION_JOIN });
    expect(join.className).toContain('bg-blue-600');
    fireEvent.click(join);
    expect(h.ask).toHaveBeenCalledTimes(1);
  });
  // New (review round 82, Gemini 3): the line's other branch. While the chat's Transcribe code has not arrived there is
  // nothing for Join to run, so the line says who is transcribing and shows no Join.
  it('someone else transcribing before the chat\'s Transcribe code arrives: the line, and no Join', async () => {
    h.noAction.value = true;
    h.ctx.value = connected({ live: live() as never });
    render(withChat(<CallScreen />));
    const line = await screen.findByTestId('call-live-session');
    expect(line.textContent).toContain(liveSessionLine('Alex'));
    // A macrotask later, so the chat's action stand-in has mounted and run its effect: still no Join (round 83, Codex 3).
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    expect(within(line).queryByRole('button')).toBeNull();
    expect(screen.queryByRole('button', { name: LIVE_SESSION_JOIN })).toBeNull();
  });
  // New (review round 83, Gemini 3): the microphone is opening for this chat (started elsewhere) before the call screen's
  // Transcribe code arrives: Join says "Starting…", is busy, and a press does nothing.
  it('someone else transcribing while this person\'s start is opening, before the code arrives: Join is "Starting…" and busy', async () => {
    h.noAction.value = true;
    h.ctx.value = connected({ live: live() as never });
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    const join = within(await screen.findByTestId('call-live-session')).getByRole('button');
    expect(join.textContent).toBe(TRANSCRIBE_STARTING);
    expect(join.getAttribute('aria-busy')).toBe('true');
    expect(join.getAttribute('aria-disabled')).toBe('true');
    // No press check here: with no action arrived there is nothing a press could call, so it would prove nothing; the
    // "Starting…" test above, which has the action, checks that a press does nothing (review round 84, Codex 3).
  });
  // New (review round 84, Gemini 3): the same, in an event's chat whose start was opened from the event page, so the
  // capture knows the event and not the chat.
  it('an event chat, its start opening from the event page before the code arrives: Join is "Starting…" and busy', async () => {
    const ev = { ...dm, kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
    h.noAction.value = true;
    h.ctx.value = connected({ live: live() as never });
    h.capture.value = { ...capturing(null, 'e1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />, [ev]));
    const join = within(await screen.findByTestId('call-live-session')).getByRole('button');
    expect(join.textContent).toBe(TRANSCRIBE_STARTING);
    expect(join.getAttribute('aria-busy')).toBe('true');
    expect(join.getAttribute('aria-disabled')).toBe('true'); // added in review round 85 (Codex 4, Gemini 2)
  });
  // New (review round 85, Codex 3): first prove Join reaches the chat's action, so the press check after it can fail: once
  // this person's start is opening, a press on "Starting…" adds no call.
  it('Join reaches the chat\'s action; once this person\'s start is opening, a press adds no call', async () => {
    h.ctx.value = connected({ live: live() as never });
    const view = render(withChat(<CallScreen />));
    fireEvent.click(await screen.findByRole('button', { name: LIVE_SESSION_JOIN }));
    expect(h.ask).toHaveBeenCalledTimes(1);
    h.ask.mockClear();
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<CallScreen />));
    const join = within(screen.getByTestId('call-live-session')).getByRole('button');
    expect(join.textContent).toBe(TRANSCRIBE_STARTING);
    fireEvent.click(join);
    expect(h.ask).not.toHaveBeenCalled();
  });
  // New (review round 85, Gemini 3): an event chat whose transcript runs from the event page (the capture knows the event,
  // not the chat): the call screen shows it as on, and the line is gone.
  // Changed (P1725 live UAT round 2, founder): "Stop transcribing" is in the transcribing label at the top. P1857 D17: with
  // the label hidden it is More's Transcription row.
  it('an event chat recorded from the event page: "Stop transcribing" and no "is transcribing" line', async () => {
    const ev = { ...dm, kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
    // Someone else's start as the server last said, before it has seen this person's capture (review round 86, Gemini 3,
    // Codex 2), so the line is gone only because this person's own capture is on.
    h.ctx.value = connected({ live: live(false) as never });
    h.capture.value = { ...capturing(null, 'e1'), barVisible: true, subscribeLevel: () => () => {} } as unknown as RoomCaptureContextValue;
    const view = render(withChat(<CallScreen />, [ev]));
    const btn = await screen.findByTestId('call-transcribe-stop');
    expect(btn.getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.stopTranscribing);
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
    expect(screen.queryByTestId('call-live-session')).toBeNull();
    // With the banner hidden (an automatic pause), Stop must not vanish: More's row keeps it.
    h.capture.value = capturing(null, 'e1');
    view.rerender(withChat(<CallScreen />, [ev]));
    expect(screen.queryByTestId('call-transcribe-stop')).toBeNull();
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
    fireEvent.click(screen.getByTestId('call-more'));
    expect((await screen.findByTestId('more-transcription')).textContent).toContain(CALL_SCREEN_COPY.on);
  });
  // New (P1783, founder 2026-12-04): a one-on-one call shows the same transcription pill as a meeting call, above the name,
  // and not the page's blue capture bar.
  it('a one-on-one call that is transcribing shows the pill in the top row, not the blue capture bar', async () => {
    h.ctx.value = connected();
    h.capture.value = { ...capturing('c1'), barVisible: true, subscribeLevel: () => () => {} } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    const row = await screen.findByTestId('call-top-row');
    expect(within(row).getByTestId('call-transcribe-pill')).toBeTruthy();
    expect(within(row).getByTestId('call-transcribe-stop').getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.stopTranscribing);
    expect(screen.queryByTestId('room-capture-bar')).toBeNull();
    // P1857 D14: one top bar holds the name and the pill.
    expect(within(row).getByTestId('call-screen-name')).toBeTruthy();
  });
  // New (P1783, founder chose "pill with warnings, now"): a dead mic is named on the pill on every screen, with Reconnect mic.
  it('the pill names a lost mic in red and offers Reconnect mic; healthy, it shows no warning', async () => {
    const reconnectMic = vi.fn(() => Promise.resolve());
    h.ctx.value = connected();
    h.capture.value = { ...capturing('c1'), barVisible: true, micLost: true, reconnectMic, subscribeLevel: () => () => {} } as unknown as RoomCaptureContextValue;
    const view = render(withChat(<CallScreen />));
    const status = await screen.findByTestId('call-transcribe-pill-status');
    expect(status.textContent).toBe('Mic lost');
    expect(status.getAttribute('data-warn')).toBe('true');
    expect(status.className).not.toMatch(/\bhidden\b/);   // a warning shows on a phone too
    fireEvent.click(screen.getByTestId('call-transcribe-reconnect'));
    expect(reconnectMic).toHaveBeenCalledTimes(1);
    h.capture.value = { ...capturing('c1'), barVisible: true, subscribeLevel: () => () => {} } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<CallScreen />));
    expect(screen.getByTestId('call-transcribe-pill-status').getAttribute('data-warn')).toBe('false');
    expect(screen.queryByTestId('call-transcribe-reconnect')).toBeNull();
  });
  // New (P1783 review round 3): recording in another chat during a one-on-one call, the pill still offers Stop (as the blue
  // bar did), and it asks first.
  it('a transcript running in another chat can be stopped from the direct-call pill, after the question', async () => {
    const endMyCapture = vi.fn(() => Promise.resolve());
    h.ctx.value = connected();
    h.capture.value = { ...capturing('other-chat'), roomId: 'room-other', barVisible: true, endMyCapture, subscribeLevel: () => () => {} } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    fireEvent.click(await screen.findByTestId('call-transcribe-stop'));
    fireEvent.click(await screen.findByTestId('stop-confirm-stop'));
    await waitFor(() => expect(endMyCapture).toHaveBeenCalledWith('room-other', { stop: true }));
  });
  // New (review round 15, Codex 5): the line appearing during the call is said to a screen reader, inside the call's dialog
  // (a region outside a modal dialog can go unread): the same status element, empty before, then holds the line.
  it('someone starting to transcribe during the call is announced on the call screen', () => {
    h.ctx.value = connected();
    const view = render(withChat(<CallScreen />));
    const announcer = screen.getByTestId('live-session-announcer');
    expect(announcer.textContent).toBe('');
    expect(screen.getByTestId('call-screen').contains(announcer)).toBe(true);
    h.ctx.value = connected({ live: live() as never });
    view.rerender(withChat(<CallScreen />));
    expect(screen.getByTestId('live-session-announcer')).toBe(announcer);
    // Changed by P1857 round 2, D33 (approved 2026-12-17): the call screen reads the label's words. Was: "Alex is transcribing".
    expect(announcer.textContent).toBe(transcribingEveryoneLine('Alex'));
  });
  // New (review round 10, Codex 4): at 320 px a long name must not push "is transcribing" out of view.
  // Changed (review round 11, Codex 5): a long name, not "Alex". jsdom measures no layout, so this pins the structure that
  // keeps the status whole (its own non-shrinking span, the name alone truncating); the rendered fit is a browser check.
  it('a long name is cut short on its own, and "is transcribing" never truncates', async () => {
    const longName = 'Maximiliana Alexandrina Featherstonehaugh-Worthington';
    h.ctx.value = connected({ live: { ...live(), starterName: longName } as never });
    render(withChat(<CallScreen />));
    const text = within(await screen.findByTestId('call-live-session')).getByTestId('live-session-text');
    const [name, status] = Array.from(text.children) as HTMLElement[];
    expect(name.textContent).toBe(longName);
    expect(name.className).toContain('truncate');
    expect(status.textContent).toBe(LIVE_SESSION_STATUS);
    expect(status.className).toContain('shrink-0');
    expect(status.className).not.toContain('truncate');
  });
  it('no line once this person is recording too, or when they started it', async () => {
    // On a desktop, so the chat's action has arrived once Transcribe (off) or the More row shows.
    h.desktop.value = true;
    h.ctx.value = connected({ live: live(true) as never });
    const view = render(withChat(<CallScreen />));
    await screen.findByTestId('call-transcribe');
    expect(screen.queryByTestId('call-live-session')).toBeNull();
    view.unmount();
    h.ctx.value = connected({ live: live() as never });
    h.capture.value = capturing('c1');
    render(withChat(<CallScreen />));
    fireEvent.click(await screen.findByTestId('call-more'));
    await screen.findByTestId('more-transcription');
    expect(screen.queryByTestId('call-live-session')).toBeNull();
  });
});

describe('P1711 call screen: no notification offer, and a findable Minimise (founder, 2026-11-26)', () => {
  it('the offer is not on the call screen, even where the browser has not been asked', async () => {
    h.perm.value = 'default';
    noteCallEnded('u1');
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    await screen.findByTestId('call-more');
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    expect(screen.queryByText(CALL_SCREEN_COPY.notifyOffer)).toBeNull();
  });
  // Changed (P1857, the approved top bar): Minimise is a round chevron, first in the bar. Its name is on the button, not beside it.
  it('Minimise is a filled round button, first in the top bar, that still says its name', () => {
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    const btn = screen.getByTestId('call-minimise');
    expect(btn).toHaveAccessibleName(CALL_SCREEN_COPY.minimise);
    expect(btn).toHaveAttribute('title', CALL_SCREEN_COPY.minimise);
    expect(btn.className).toMatch(/h-11 w-11/);
    expect(screen.getByTestId('call-top-row').querySelector('button')).toBe(btn);
  });
  // New (review round 15, Gemini 5): jsdom has no layout, so this pins the class that caused it: with a long chat name the
  // title ran under Minimise. P1857 D14: Minimise is the first item of the top bar's flex row; it must not shrink, and the name alone truncates.
  it('Minimise keeps the button\'s width, so a long chat name never runs under it', () => {
    h.desktop.value = true;
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    expect(screen.getByTestId('call-minimise').className).toContain('shrink-0');
    const name = screen.getByTestId('call-screen-name');
    expect(name.className).toContain('min-w-0');
    expect(name.querySelector('span')?.className).toContain('truncate');
  });
});

describe('P1711 the other person ending a direct call is said in words (founder, 2026-11-26, replaces D23\'s silent close)', () => {
  it('a hang-up: the end tone and "The call has ended."', () => {
    announceOtherEnded('hung_up');
    expect(h.playEndTone).toHaveBeenCalledTimes(1);
    expect(h.toast).toHaveBeenCalledWith(INCOMING_COPY.ended, { id: 'call-end' });
  });
  it('the hour or budget end keeps its own message with OK, so no second notice', () => {
    for (const reason of ['hour', 'budget'] as const) announceOtherEnded(reason);
    expect(h.playEndTone).toHaveBeenCalledTimes(2);
    expect(h.toast).not.toHaveBeenCalled();
  });
});

function Harness() {
  useTranscriptStopsWithCall();
  return null;
}

describe('P1711 "Stop with the call" (founder, 2026-11-26)', () => {
  const run = (steps: Partial<CallContextValue>[], chats?: ChatSummary[]) => {
    h.ctx.value = fakeCtx(steps[0]);
    const view = render(withChat(<Harness />, chats));
    for (const s of steps.slice(1)) {
      h.ctx.value = fakeCtx(s);
      view.rerender(withChat(<Harness />, chats));
    }
  };
  const up = (over: Partial<CallContextValue> = {}) => ({ conversationId: 'c1', call: fakeCall({ status: 'in-call' }), ...over });
  const ended = { conversationId: null, call: fakeCall({ status: 'idle' }) } as Partial<CallContextValue>;

  // Changed after review (Codex 2): the capture now starts during the call (it was seeded before the call came up, which
  // the founder's rule "the transcript started in the call" leaves running; that case is a control further down).
  it('this person\'s transcript in the call\'s chat stops when the call ends, and they are told where its text goes', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
    expect(h.toast).toHaveBeenCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
  });
  // New (P1809): a guest's way to the chat closes with the call, so the line does not send them there.
  it('a guest is told the transcript stopped, and not that it will be in a chat', () => {
    h.ctx.value = fakeCtx(up({ held: true }));
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx({ ...ended, held: true });
    view.rerender(withChat(<Harness />));
    expect(h.toast).toHaveBeenCalledWith('Transcript stopped with the call.', { id: 'call-end' });
  });
  // New (review round 53, Codex 2): the release after a hang-up can take seconds; the transcript stops as the call starts
  // leaving, not once it lands on idle, and the idle that follows does not stop it a second time.
  it('the transcript stops as the call starts leaving, once, before the release lands', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'leaving' }) });
    view.rerender(withChat(<Harness />));
    expect(endMyCapture, 'stopped while still leaving').toHaveBeenCalledWith('r1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledTimes(1);
  });
  // Changed after review (Codex 2): this test used to seed the event capture BEFORE the call came up and expect it to stop.
  // The founder's rule is "the transcript started in the call", so the capture now starts during the call; the old case
  // (running before the call) is the control below, and it keeps running.
  it('an event chat\'s transcript started from the event page during the call (the capture knows the event, not the chat) stops too', () => {
    const ev = { ...dm, conversationId: 'c1', kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />, [ev]));
    h.capture.value = capturing(null, 'e1');
    view.rerender(withChat(<Harness />, [ev]));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />, [ev]));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  // New (review round 29, Codex 1): switching calls lands the old call's idle and the new join in one update, so the
  // hook sees the old call leaving and the next one joining, with no idle between them.
  // Changed (review round 30, Gemini 1): also from in-call straight to joining, with no leaving render either.
  it('switching straight to another call (no idle render between) stops the transcript started in the old one', () => {
    for (const [next, last] of [['c2', 'leaving'], ['c1', 'leaving'], ['c1', 'in-call']] as const) {
      endMyCapture.mockClear();
      h.toast.mockClear();
      resetCallEndNotices();
      h.capture.value = idleCapture();
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      h.capture.value = capturing('c1');
      view.rerender(withChat(<Harness />));
      h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: last }) });
      view.rerender(withChat(<Harness />));
      h.ctx.value = fakeCtx({ conversationId: next, call: fakeCall({ status: 'joining' }) });
      view.rerender(withChat(<Harness />));
      expect(endMyCapture, `to ${next} from ${last}`).toHaveBeenCalledWith('r1');
      expect(h.toast, `to ${next} from ${last}`).toHaveBeenCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
      view.unmount();
    }
  });
  // New (review round 30, Gemini 3): the switch's stop has not landed when the next call in the same chat is first seen,
  // so the transcript still reads as running; it is the old call's, and if that stop never lands the next call's end
  // stops it.
  it('a transcript the switch stopped in the same chat is not taken as one from before the next call', () => {
    h.capture.value = idleCapture();
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'leaving' }) });
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'joining' }) });
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledTimes(1);
    h.ctx.value = fakeCtx(up());
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture, 'the stop that did not land is tried again as the next call ends').toHaveBeenCalledTimes(2);
  });
  // New (review round 28, Codex 4): Stop pressed, then a hang-up while the last audio saves: the person stopped it.
  it('a transcript this person already stopped, still saving as the call ends, is not stopped again and nothing is said', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    h.capture.value = { ...capturing('c1'), stopping: true } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('control: a transcript already running when the call came up is not the call\'s to stop, and nothing is said (review, Codex 2)', () => {
    const ev = { ...dm, conversationId: 'c1', kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
    h.capture.value = capturing(null, 'e1');
    run([up(), ended], [ev]);
    expect(endMyCapture).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('the other person hangs up while this person transcribes: "The call has ended." stays the title, the transcript line under it (review, Codex 4)', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    announceOtherEnded('hung_up');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
    expect(h.toast).toHaveBeenLastCalledWith(INCOMING_COPY.ended, { id: 'call-end', description: CALL_SCREEN_COPY.transcriptStopped });
  });
  // New (review round 71, Codex 2): the reverse order. The call's way out begins first (the transcript line is shown on its
  // own), and the hang-up is known only after: "The call has ended." keeps the line under it. Control: the next call starts
  // from a fresh notice (the test below it), and the test above.
  it('the call leaves before the hang-up is known: "The call has ended." still carries the transcript line', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(h.toast).toHaveBeenLastCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
    announceOtherEnded('hung_up');
    expect(h.toast).toHaveBeenLastCalledWith(INCOMING_COPY.ended, { id: 'call-end', description: CALL_SCREEN_COPY.transcriptStopped });
    announceOtherEnded('hung_up');
    expect(h.toast).toHaveBeenLastCalledWith(INCOMING_COPY.ended, { id: 'call-end' });
  });
  // New (review round 72, Gemini 5): the line shown on its own is gone from the screen after its 3 seconds, so a later
  // "The call has ended." (another call's, or this one's long after) is not given it. Control: the test above, within them.
  it('"The call has ended." more than 3 s after the transcript line was shown alone stands on its own', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      h.capture.value = capturing('c1');
      view.rerender(withChat(<Harness />));
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(h.toast).toHaveBeenLastCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
      vi.setSystemTime(3_000);
      announceOtherEnded('hung_up');
      expect(h.toast).toHaveBeenLastCalledWith(INCOMING_COPY.ended, { id: 'call-end' });
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 72, Codex 3): the call ends with a start still opening, "The call has ended." comes after, then the
  // start goes live and is stopped: its line goes under that title, not over it. Control: the late-start test below, with
  // no hang-up said, shows the line alone.
  it('a late start stopped after "The call has ended." was said keeps that title', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    announceOtherEnded('hung_up');
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
    expect(h.toast).toHaveBeenLastCalledWith(INCOMING_COPY.ended, { id: 'call-end', description: CALL_SCREEN_COPY.transcriptStopped });
  });
  // New (review round 73, Codex 4, Gemini 3): the same, but the start goes live after "The call has ended." has left the
  // screen (3 s): the line stands on its own rather than bringing that title back. Control: the test above, within them.
  it('a late start stopped after "The call has ended." has gone shows the line alone', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
      view.rerender(withChat(<Harness />));
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      announceOtherEnded('hung_up');
      vi.setSystemTime(3_000);
      h.capture.value = capturing('c1');
      view.rerender(withChat(<Harness />));
      expect(endMyCapture).toHaveBeenCalledWith('r1');
      expect(h.toast).toHaveBeenLastCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 73, Codex 3): the Toaster merges an update into the notice still up, so a notice with no line under
  // it says so (an empty line), and the line an earlier one carried does not stay. Control: the tests above, with a line.
  it('"The call has ended." with no line under it clears the line of the notice it replaces', () => {
    announceOtherEnded('hung_up');
    const opts = h.toast.mock.lastCall?.[1] as Record<string, unknown>;
    expect(Object.keys(opts)).toContain('description');
    expect(opts.description).toBeUndefined();
  });
  it('the direct flag clears one render before the status leaves the call: the partner is still told (review, Gemini 1)', () => {
    const direct = fakeDirect({ directCallId: 'call1' } as never);
    run([
      up({ direct }),
      up({ direct, live: live() as never }),
      up({ live: live() as never }), // onEnd cleared the direct call id; the status is still in-call
      ended,
    ]);
    expect(h.toast).toHaveBeenCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
  });
  it('a start pressed in the call that only begins after it ended is stopped as it begins (review, Codex 1)', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
    expect(h.toast).toHaveBeenCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
  });
  // New (review round 4, Codex 1): the chat's own Transcribe records no call-screen press, so only the capture's
  // "starting" phase shows the start belongs to the call.
  it('a start pressed in the chat during the call, still opening as the call ends, is stopped as it begins', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue; // the chat header's press
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
    expect(h.toast).toHaveBeenCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
  });
  // New (review round 54, Codex 1, Gemini 2 and 3): the release after a hang-up can take seconds, and a start still opening
  // at hang-up can arrive inside it; it is the call's late start, stopped as it begins, not taken as a call's own.
  it('a start still opening at hang-up that arrives while the call is leaving is stopped as it begins', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<Harness />));
    const leaving = { conversationId: 'c1', call: fakeCall({ status: 'leaving' }) } as Partial<CallContextValue>;
    h.ctx.value = fakeCtx(leaving);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture, 'stopped while the call is still leaving').toHaveBeenCalledWith('r1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledTimes(1);
  });
  // New (review round 54, Codex 3): a hang-up that stopped nothing leaves nothing to carry, so a transcript started while
  // the call was leaving predates the next call in that chat, and that call's end leaves it running.
  it('a transcript started while the call was leaving, then a call in that chat straight after: its end leaves it running', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'leaving' }) });
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1'); // started separately, nothing pressed in the call
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'joining' }) });
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up());
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  // New (review round 55, Codex 1): the late start goes live in the same render as the next call in that chat joins; that
  // call takes it, so its hang-up stops it.
  it('a late start that goes live as the next call in that chat joins stops with that call', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'joining' }) });
    h.capture.value = capturing('c1'); // in the same render
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up());
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  // New (review round 55, Codex 2): the hang-up stopped the call's transcript, the stop landed while the call was leaving,
  // and a separate transcript started there before a call in that chat joined straight from the way out: it predates that
  // call, so its end leaves it running.
  it('a transcript started after the hang-up stop landed, then a call in that chat: its end leaves the new one running', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1'); // started during the call
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'leaving' }) });
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledTimes(1);
    h.capture.value = idleCapture(); // the stop landed
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1'); // a separate transcript
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'joining' }) });
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up());
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledTimes(1);
  });
  it('control: a start pressed in the chat during the call that fails, then a start after the call: that one keeps running', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = idleCapture();
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1'); // started from the chat after the call, nothing opening when it ended
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  // New (review round 5, Gemini 1, Codex 1): the event page's start withdraws nothing when it fails, so its failure is seen
  // from the capture itself: opening, then nothing.
  it('a start still opening as the call ended that then fails: a deliberate start after it keeps running', () => {
    const ev = { ...dm, conversationId: 'c1', kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />, [ev]));
    h.capture.value = { ...capturing(null, 'e1'), phase: 'starting' } as unknown as RoomCaptureContextValue; // the event page
    view.rerender(withChat(<Harness />, [ev]));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />, [ev]));
    h.capture.value = idleCapture(); // that start failed
    view.rerender(withChat(<Harness />, [ev]));
    h.capture.value = { ...capturing(null, 'e1'), phase: 'starting' } as unknown as RoomCaptureContextValue; // pressed again
    view.rerender(withChat(<Harness />, [ev]));
    h.capture.value = capturing(null, 'e1');
    view.rerender(withChat(<Harness />, [ev]));
    expect(endMyCapture).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });
  // New (review round 5, Codex 2): joining another call before the first call's start arrives must not let it run on.
  it('a start still opening as the call ended, arriving while another chat\'s call is up: it is still stopped', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up({ conversationId: 'c2' }));
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  // New (review round 6, Codex 1): the other chat's call ending too, before the first start arrives, must not drop it.
  it('a start still opening as the call ended, and another chat\'s call joined and ended before it arrives: it is still stopped', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up({ conversationId: 'c2' }));
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  // New (review round 6, Codex 2): a call up again in the same chat takes the start as its own, so it stops with that call.
  it('a start still opening as the call ended, and a new call in the same chat before it arrives: it stops when that call ends', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up());
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  // New (review round 7, Codex 2): the press is still in its seen check (nothing opening yet) when the call ends, a new call
  // in the same chat comes up and ends too, and only then does the start arrive.
  it('a press still in its seen check, two calls in the same chat ending before it arrives: it is still stopped', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up());
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  // New (review round 8, Codex 1): a press whose call ends before its seen check answers is dropped by the chat's action
  // (ChatTranscribe asks dropStartAfterCallEnded), so nothing starts in a tab that may be hidden by then.
  it('a press whose call ended during its seen check: the start is dropped, once', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(dropStartAfterCallEnded('c1')).toBe(true);
    expect(dropStartAfterCallEnded('c1')).toBe(false);
  });
  // New (review round 19, Codex 3): the call's press is still in its seen check at the hang-up, and the person presses again in
  // the chat after it. Whichever check answers first, only the fresh press can start, and it is not stopped as the call's.
  it('a fresh press after the hang-up, while the call\'s press is still in its check: only the fresh press starts', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    const old = noteChatTranscribeStart('c1');
    expect(old).not.toBeNull();
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    const fresh = noteChatTranscribeStart('c1');
    expect(fresh).toBeNull();
    expect(dropStartAfterCallEnded('c1', fresh)).toBe(false); // the fresh check answers first: it starts
    h.capture.value = capturing('c1'); // and its transcript begins before the call's check answers
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled(); // not stopped as the call's late start
    expect(dropStartAfterCallEnded('c1', old)).toBe(true); // the call's check answers later: it starts nothing
  });
  it('the same, with the call\'s check answering first: it starts nothing, and the fresh press still starts', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    const old = noteChatTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    const fresh = noteChatTranscribeStart('c1');
    expect(dropStartAfterCallEnded('c1', old)).toBe(true);
    expect(dropStartAfterCallEnded('c1', fresh)).toBe(false);
  });
  // New (review round 19, closes round 18's Gemini 3): Transcribe pressed on the call screen and again in its chat panel within
  // one slow check: the later press decides, so a hang-up before either answers leaves nothing to start after the call.
  it('two presses in one call: the earlier check starts nothing, and the later one is dropped once the call has ended', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    const first = noteChatTranscribeStart('c1');
    const second = noteChatTranscribeStart('c1');
    expect(dropStartAfterCallEnded('c1', first)).toBe(true);
    expect(dropStartAfterCallEnded('c1', second)).toBe(false); // the call is still up: it starts as the call's
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(dropStartAfterCallEnded('c1', second)).toBe(true);
  });
  it('control: a press whose call is still up is not dropped, nor one in another chat', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    view.rerender(withChat(<Harness />));
    expect(dropStartAfterCallEnded('c1')).toBe(false);
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(dropStartAfterCallEnded('c2')).toBe(false);
  });
  it('control: a new call in the same chat takes the press, so it is not dropped', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up());
    view.rerender(withChat(<Harness />));
    expect(dropStartAfterCallEnded('c1')).toBe(false);
  });
  it('control: a later press after a dropped one is not dropped', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1'); // a start that arrived another way; the late-start stop takes it
    view.rerender(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    expect(dropStartAfterCallEnded('c1')).toBe(false);
  });
  // New (review round 8, Codex 3): a press taken by a new call in the same chat counts from that call, so the second call's
  // end still finds it, though the press itself is more than 30 seconds old by then.
  it('a press 28 s into a call, a new call in the same chat, ending 31 s after the press: the start is still dropped', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      vi.setSystemTime(28_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(29_000);
      h.ctx.value = fakeCtx(up());
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(31_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(32_000);
      expect(dropStartAfterCallEnded('c1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 9, Codex 1): a seen check still out more than 30 s after its press when the call ends.
  it('a press 31 s before the call ends, its seen check still out: the start is dropped all the same', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      vi.setSystemTime(31_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it('control: a press 31 s before the call ends that was withdrawn (the box opened) is not dropped later', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      withdrawCallTranscribeStart('c1');
      vi.setSystemTime(31_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c1')).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 10, Gemini 2): past the 30 s window there is no late start to carry, but the press is still out.
  it('a press older than the window, its seen check still out, and another chat\'s call joined: the start is still dropped', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      vi.setSystemTime(31_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(70_000);
      h.ctx.value = fakeCtx(up({ conversationId: 'c2' }));
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  it('control: past the window, a new call in the same chat takes the press as its own, so it is not dropped', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      vi.setSystemTime(31_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(70_000);
      h.ctx.value = fakeCtx(up());
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c1')).toBe(false);
      h.ctx.value = fakeCtx(ended); // and it still stops with that call
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c1')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 12, Codex 1): past the window, the start is already opening (not only in its seen check) when a new
  // call in the same chat comes up; it begins during that call, which must stop it at its own end.
  it('a start still opening past the window, a new call in the same chat: it begins in that call and stops when it ends', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
      view.rerender(withChat(<Harness />));
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(40_000);
      h.ctx.value = fakeCtx(up());
      view.rerender(withChat(<Harness />));
      h.capture.value = capturing('c1'); // the setup finishes during the second call
      view.rerender(withChat(<Harness />));
      expect(endMyCapture).not.toHaveBeenCalled();
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(endMyCapture).toHaveBeenCalledWith('r1');
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 13, Gemini 1): past the window, the press's seen check still out, a transcript begins in that chat with
  // no call up (from elsewhere, such as the event page); a new call there must not take it as its own and stop it. Held by
  // the in-call rule clearing the press before the carry-over reads it (verified by trace; no code change).
  it('a transcript begun with no call up while an old press is out is not stopped by the next call in that chat', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      vi.setSystemTime(31_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(90_000);
      h.capture.value = capturing('c1'); // begun with no call up
      view.rerender(withChat(<Harness />));
      h.ctx.value = fakeCtx(up());
      view.rerender(withChat(<Harness />));
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(endMyCapture).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 14, Codex 1): call A's late start in c1 is still open, its press dropped; a press in call B (c2)
  // waits on its check; a separate transcript in c1 begins. That must not clear B's press, so B's start is still dropped
  // when B ends before its check answers.
  it('an old late start meeting a separate transcript in its chat leaves another chat\'s press noted', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      vi.setSystemTime(5_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c1')).toBe(true); // A's press: dropped
      vi.setSystemTime(10_000);
      h.ctx.value = fakeCtx(up({ conversationId: 'c2' }));
      view.rerender(withChat(<Harness />));
      noteCallTranscribeStart('c2'); // B's press, its check still out
      vi.setSystemTime(15_000);
      h.capture.value = capturing('c1'); // a separate transcript in c1
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(20_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c2')).toBe(true); // B's start is not begun after B ended
      expect(endMyCapture).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 15, Gemini 2): an event-page start still opening as call 1 ended is taken by call 2 in that chat, then
  // fails during call 2. Its press must go with it, or call 2's end makes it a late start and a deliberate transcript begun
  // after call 2 is stopped.
  it('a taken-over start that fails during the next call leaves a later, deliberate transcript running', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const ev = { ...dm, kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
      const opening = { ...capturing(null, 'e1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />, [ev]));
      vi.setSystemTime(2_000);
      h.capture.value = opening; // the event page's start, opening during call 1
      view.rerender(withChat(<Harness />, [ev]));
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />, [ev]));
      vi.setSystemTime(5_000);
      h.ctx.value = fakeCtx(up()); // call 2, same chat: it takes the opening start as its own
      view.rerender(withChat(<Harness />, [ev]));
      vi.setSystemTime(7_000);
      h.capture.value = idleCapture(); // the start fails during call 2
      view.rerender(withChat(<Harness />, [ev]));
      vi.setSystemTime(15_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />, [ev]));
      vi.setSystemTime(20_000);
      h.capture.value = capturing(null, 'e1'); // a deliberate start, after call 2
      view.rerender(withChat(<Harness />, [ev]));
      expect(endMyCapture).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 16, Codex 1): as above, but the start fails in the same render as call 2 ends, so the call is no
  // longer up when the failure is seen; its press must still go.
  it('a taken-over start that fails as the next call ends leaves a later, deliberate transcript running', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const ev = { ...dm, kind: 'event', event: { id: 'e1' } } as unknown as ChatSummary;
      const opening = { ...capturing(null, 'e1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />, [ev]));
      vi.setSystemTime(2_000);
      h.capture.value = opening;
      view.rerender(withChat(<Harness />, [ev]));
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />, [ev]));
      vi.setSystemTime(5_000);
      h.ctx.value = fakeCtx(up());
      view.rerender(withChat(<Harness />, [ev]));
      vi.setSystemTime(15_000);
      h.capture.value = idleCapture(); // the start fails ...
      h.ctx.value = fakeCtx(ended); // ... in the render call 2 ends
      view.rerender(withChat(<Harness />, [ev]));
      vi.setSystemTime(20_000);
      h.capture.value = capturing(null, 'e1'); // a deliberate start, after call 2
      view.rerender(withChat(<Harness />, [ev]));
      expect(endMyCapture).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 15, Codex 2): call B (c2) ends with its press's check still out in the same render as call A's late
  // start in c1 goes live. B's record replaces A's; A's capture must not be read as B's, so B's start is still dropped.
  it('one chat\'s late capture going live as another call ends leaves that call\'s press noted', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      vi.setSystemTime(2_000);
      h.ctx.value = fakeCtx(ended); // A ends, its press's check still out
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(4_000);
      h.ctx.value = fakeCtx(up({ conversationId: 'c2' }));
      view.rerender(withChat(<Harness />));
      noteCallTranscribeStart('c2'); // B's press, its check still out
      vi.setSystemTime(6_000);
      h.ctx.value = fakeCtx(ended); // B ends ...
      h.capture.value = capturing('c1'); // ... in the same render as A's start goes live
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c2')).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 13, Codex 1): the press is dropped when its check answers after the hang-up; a separate transcript
  // then opening in that chat, within the window, is not the old call's late start, so the next call does not stop it.
  it('a dropped press leaves a later, separate start its own: the next call in that chat does not stop it', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(0);
      h.ctx.value = fakeCtx(up());
      const view = render(withChat(<Harness />));
      noteCallTranscribeStart('c1');
      vi.setSystemTime(5_000);
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(dropStartAfterCallEnded('c1')).toBe(true); // the press's check answers: dropped
      vi.setSystemTime(10_000);
      h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue; // a separate start
      view.rerender(withChat(<Harness />));
      vi.setSystemTime(15_000);
      h.ctx.value = fakeCtx(up());
      view.rerender(withChat(<Harness />));
      h.capture.value = capturing('c1');
      view.rerender(withChat(<Harness />));
      h.ctx.value = fakeCtx(ended);
      view.rerender(withChat(<Harness />));
      expect(endMyCapture).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
  // New (review round 11, Codex 1): a call ending in a chat whose own transcript was running before it must not clear the
  // press another chat's ended call left waiting.
  it('a press left by one chat\'s ended call survives another chat\'s call ending over its own running transcript', () => {
    h.capture.value = capturing('c2'); // c2's transcript was running before either call
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(up({ conversationId: 'c2' }));
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled(); // c2's transcript predates its call, so it keeps running
    expect(dropStartAfterCallEnded('c1')).toBe(true);
  });
  // New (review round 7, Codex 3): the chat's own Transcribe or Join line pressed during the call (ChatTranscribe notes it),
  // and the call ends while its seen check is out.
  it('a start pressed in the chat itself during its call, arriving after the hang-up: it is stopped', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteChatTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  it('control: a start pressed in a chat whose call is not up is not the call\'s, and keeps running', () => {
    h.ctx.value = fakeCtx(up({ conversationId: 'c2' }));
    const view = render(withChat(<Harness />));
    noteChatTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  it('control: a start that arrived during the call is not pending, so a deliberate start after the call keeps running', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    h.capture.value = idleCapture(); // stopped by hand during the call
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1'); // started again from the chat after the call
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  it('a transcript that predates the call, stopped and started again in the call: the new one stops with the call (review round 2, Codex 3, Gemini 1)', () => {
    h.capture.value = capturing('c1'); // running before the call came up
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = idleCapture(); // stopped by hand during the call
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1'); // started again from the call screen
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
    expect(h.toast).toHaveBeenCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
  });
  it('a press that opened the first-time box instead: a deliberate start after the call keeps running (review round 2, Codex 2, Gemini 3, GLM 1)', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    withdrawCallTranscribeStart('c1'); // what ChatTranscribe does when the box opens, or the start fails
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1'); // started from the chat, after the call
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('control: a withdrawal for another chat leaves this call\'s press in place, and its late start is still stopped', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    withdrawCallTranscribeStart('other');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  it('a start that begins more than 30 seconds after the call ended is not the call\'s, and keeps running (review round 2, GLM 8)', () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1');
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    now.mockReturnValue(1_000_000 + 30_001);
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    now.mockRestore();
  });
  it('the partner\'s transcript was running at the call\'s first read of the line: nobody is told it stopped (review round 2, Codex 4)', () => {
    const direct = fakeDirect({ directCallId: 'call1' } as never);
    run([
      up({ direct, live: undefined }), // the first read has not answered yet
      up({ direct, live: live() as never }), // its first answer: already transcribing
      ended,
    ]);
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('control: the first read answered nobody, and the partner started later in the call: this person is told', () => {
    const direct = fakeDirect({ directCallId: 'call1' } as never);
    run([up({ direct, live: undefined }), up({ direct, live: null }), up({ direct, live: live() as never }), ended]);
    expect(h.toast).toHaveBeenCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
  });
  it('joining reads "nobody" before the line is read: a partner transcript already running at the first real read is not announced (review round 3, Codex 1)', () => {
    const direct = fakeDirect({ directCallId: 'call1' } as never);
    run([
      { conversationId: 'c1', call: fakeCall({ status: 'joining' }), direct, live: null }, // the provider reads nothing yet
      up({ direct, live: undefined }), // up: the first read is under way
      up({ direct, live: live() as never }), // its answer: already transcribing
      ended,
    ]);
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('a start already under way when the call came up, that goes live in the call, is not the call\'s and keeps running (review round 3, GLM 1)', () => {
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue; // pressed before the call
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1'); // it arrives during the call
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('control: a start under way before the call that fails, then a start in the call: the new one stops with the call', () => {
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = idleCapture(); // the earlier start failed
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1'); // started from the call screen
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  it('the first-time box opened in the call and confirmed there: a start that arrives after the call ended is stopped (review round 3, Codex 3)', () => {
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    noteCallTranscribeStart('c1'); // the call screen's press
    expect(withdrawCallTranscribeStart('c1')).toBe(true); // the box opened instead
    noteCallTranscribeStart('c1'); // its Confirm (ChatTranscribe notes it again; p1711-transcribe-withdraw.test.tsx)
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    expect(endMyCapture).toHaveBeenCalledWith('r1');
  });
  it('a failed stop is logged, never an unhandled rejection', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    endMyCapture.mockRejectedValueOnce(new Error('offline'));
    h.ctx.value = fakeCtx(up());
    const view = render(withChat(<Harness />));
    h.capture.value = capturing('c1');
    view.rerender(withChat(<Harness />));
    h.ctx.value = fakeCtx(ended);
    view.rerender(withChat(<Harness />));
    await act(async () => {});
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
  it('control: a transcript in another chat keeps running, and nothing is said', () => {
    h.capture.value = capturing('other');
    run([up(), ended]);
    expect(endMyCapture).not.toHaveBeenCalled();
    expect(h.toast).not.toHaveBeenCalled();
  });
  it('control: while the call is up, nothing stops', () => {
    h.capture.value = capturing('c1');
    run([up(), up()]);
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  it('a direct call where the other person was transcribing: this person is told too, through the way out (leaving clears the line)', () => {
    const direct = fakeDirect({ directCallId: 'call1' } as never);
    // Changed after review (Codex 2): the other person's transcript now appears during the call, not before it came up.
    run([
      up({ direct }),
      up({ direct, live: live() as never }),
      { conversationId: 'c1', call: fakeCall({ status: 'leaving' }), live: null },
      ended,
    ]);
    expect(endMyCapture).not.toHaveBeenCalled();
    expect(h.toast).toHaveBeenCalledWith(CALL_SCREEN_COPY.transcriptStopped, { id: 'call-end' });
  });
  it('a group call goes on for the others: someone else\'s transcript is not announced to the person leaving', () => {
    run([up({ live: live() as never }), ended]);
    expect(h.toast).not.toHaveBeenCalled();
  });
});
