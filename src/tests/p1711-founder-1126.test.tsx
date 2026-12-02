/**
 * P1711, the founder's six call fixes (2026-11-26, "All six first", "Stop with the call"):
 * - Transcribe is a main control of the call screen (Mute, Camera, Transcribe, Chat, End), blue and named "Stop transcribing" while on;
 * - "{name} is transcribing · Join" shows on the call screen;
 * - the notification offer is gone from the call screen and is one slim line at the top of the chats list;
 * - Minimise is a filled button, labelled from the sm width up;
 * - when the call ends, the transcript started in it stops, and both people are told; the other person hanging up a
 *   direct call is said in words ("The call has ended."), not only by the tone.
 * The call context, the capture, the chat's transcribe action and the toasts are stand-ins; no engine, no devices.
 */
import { act, fireEvent, render, screen, within } from '@testing-library/react';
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
  useMediaQuery: () => false,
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
import { CallNotifyBanner } from '@/app/pages/chat/call/CallNotifyBanner';
import { markCallsUsed, resetBannerMemory } from '@/app/pages/chat/call/call-notify-banner-state';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { CALL_SCREEN_COPY, INCOMING_COPY } from '@/app/pages/chat/call/call-screen-copy';
// Test changed (merge of P1722): P1722 removed CHAT_EXPLANATION; the same "Starting…" wording is TRANSCRIBE_STARTING now.
import { LIVE_SESSION_JOIN, LIVE_SESSION_STATUS, TRANSCRIBE_MENU_LABEL, TRANSCRIBE_STARTING, liveSessionLine } from '@/app/components/session/capture-copy';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, unreadCount: 0 } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const live = (iAmRecording = false) => ({ roomId: 'r1', roomCode: 'R1', starterName: 'Alex', recordingCount: 1, iAmRecording });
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
  endMyCapture.mockClear();
  localStorage.clear();
  resetCallEndNotices(); // review round 2 (Gemini 4, GLM 6): the module's per-page state never leaks from one test to the next
  resetBannerMemory(); // review round 3 (Codex 5): the unwritable-storage test leaves its in-memory "hidden" behind otherwise
});

describe('P1711 call screen: Transcribe is a main control (founder, 2026-11-26)', () => {
  // Renamed (review round 42, Gemini 3, Codex 4): "not pressed" left the title with the pressed state (round 40, Codex 4).
  it('off: "Transcribe", between Camera and Chat; pressing it runs the chat\'s transcribe action', async () => {
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe');
    expect(btn.getAttribute('aria-label')).toBe(TRANSCRIBE_MENU_LABEL);
    // New (review round 19, Gemini 2, Codex 4): its label hides under 640 px too, so it carries its name as a tooltip.
    expect(btn.getAttribute('title')).toBe(TRANSCRIBE_MENU_LABEL);
    // Changed (review round 40, Codex 4): an action named for what it does, as Mute is, so it carries no pressed state.
    expect(btn.hasAttribute('aria-pressed')).toBe(false);
    const order = ['chat-call-mute', 'chat-call-camera', 'call-transcribe', 'call-chat', 'chat-call-leave'].map((id) => screen.getByTestId(id));
    order.slice(1).forEach((el, i) => {
      expect(order[i]!.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    });
    fireEvent.click(btn);
    expect(h.ask).toHaveBeenCalledTimes(1);
    expect(endMyCapture).not.toHaveBeenCalled();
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
    fireEvent.click(btn);
    expect(first).not.toBeNull();
    expect(dropStartAfterCallEnded('c1', first)).toBe(false);
  });
  // Renamed (review round 41, Gemini 2): "pressed" left the title when the pressed state went (round 40, Codex 4).
  it('on in this call\'s chat: "Stop transcribing" and blue; pressing it stops this person\'s transcript', async () => {
    h.ctx.value = connected();
    h.capture.value = capturing('c1');
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe');
    expect(btn.getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.stopTranscribing);
    // Changed (review round 40, Codex 4): no pressed state, so a screen reader never meets a pressed "Stop transcribing".
    expect(btn.hasAttribute('aria-pressed')).toBe(false);
    expect(btn.className).toContain('bg-blue-600');
    fireEvent.click(btn);
    // Test change (P1711 round 122): the call screen's Stop is pressed by hand, so it tells the server it was a Stop.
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
    fireEvent.click(await screen.findByTestId('call-transcribe'));
    await act(async () => {});
    expect(err).toHaveBeenCalledWith('[calls] stopping the transcript failed:', expect.any(Error));
    err.mockRestore();
  });
  it('while the microphone and room open for this chat: "Starting…", busy, and a second press does nothing (review, Codex 6)', async () => {
    h.ctx.value = connected({ live: live() as never });
    h.capture.value = { ...capturing('c1'), phase: 'starting' } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe');
    expect(btn.getAttribute('aria-label')).toBe(TRANSCRIBE_STARTING);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true'); // added in review round 3 (Gemini 7, GLM 4)
    fireEvent.click(btn);
    const join = within(screen.getByTestId('call-live-session')).getByRole('button');
    expect(join.textContent).toBe(TRANSCRIBE_STARTING);
    fireEvent.click(join);
    expect(h.ask).not.toHaveBeenCalled();
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  // New (review round 8, Codex 5): Stop was pressed and the last audio is being saved; as on the recording line, the control
  // says the press landed and a second press does nothing.
  it('after Stop, while the last audio is saved: still "Stop transcribing", busy, and a second press does nothing', async () => {
    h.ctx.value = connected();
    h.capture.value = { ...capturing('c1'), stopping: true } as unknown as RoomCaptureContextValue;
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe');
    expect(btn.getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.stopTranscribing);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    expect(btn.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(btn);
    expect(endMyCapture).not.toHaveBeenCalled();
  });
  // New (review round 8, Codex 6): Safari does not focus a tapped button, so Transcribe and Join focus themselves, and the
  // first-time box (opened by the chat's action, a stand-in here) can return focus to the one pressed.
  it('Transcribe and Join take focus on a press, before the chat\'s action runs', async () => {
    let focusedAtAsk: Element | null = null;
    h.ask.mockImplementation(() => { focusedAtAsk = document.activeElement; });
    h.ctx.value = connected({ live: live() as never });
    render(withChat(<CallScreen />));
    const btn = await screen.findByTestId('call-transcribe');
    (document.activeElement as HTMLElement | null)?.blur();
    fireEvent.click(btn);
    expect(focusedAtAsk).toBe(btn);
    const join = screen.getByRole('button', { name: LIVE_SESSION_JOIN });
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
    const btn = await screen.findByTestId('call-transcribe');
    expect(btn.getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.stopTranscribing);
    fireEvent.click(btn);
    // Test change (P1711 round 122): the call screen's Stop is pressed by hand, so it tells the server it was a Stop.
    expect(endMyCapture).toHaveBeenCalledWith('r1', { stop: true });
  });
  it('control: not recording and the chat\'s Transcribe code not arrived: no control yet', async () => {
    h.noAction.value = true;
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    await screen.findByTestId('chat-call-leave');
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
  });
  it('control: a transcript running in another chat does not count as on here', async () => {
    h.ctx.value = connected();
    h.capture.value = capturing('other');
    render(withChat(<CallScreen />));
    // Changed (review round 40, Codex 4): "not on" is read from its name now that it has no pressed state.
    const btn = await screen.findByTestId('call-transcribe');
    expect(btn.getAttribute('aria-label')).toBe(TRANSCRIBE_MENU_LABEL);
    // P1725 UAT 3: off is a filled blue action now (was: not blue); the aria-label above still tells it from "running".
    expect(btn.className).toContain('bg-blue-600');
  });
  it('all five controls take the narrow size under sm, so they fit a 320 px phone', async () => {
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    await screen.findByTestId('call-transcribe');
    for (const id of ['chat-call-mute', 'chat-call-camera', 'call-transcribe', 'call-chat', 'chat-call-leave']) {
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
  // Changed (P1725 live UAT round 2, founder): in an event call the bar holds Transcribe only while it is off; "Stop
  // transcribing" moved to the transcribing banner at the top, so it is looked for there.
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
    // With the banner hidden (an automatic pause), Stop must not vanish: the bar keeps it.
    h.capture.value = capturing(null, 'e1');
    view.rerender(withChat(<CallScreen />, [ev]));
    expect(screen.queryByTestId('call-transcribe-stop')).toBeNull();
    expect(screen.getByTestId('call-transcribe').getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.stopTranscribing);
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
    expect(announcer.textContent).toBe(liveSessionLine('Alex'));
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
    h.ctx.value = connected({ live: live(true) as never });
    const view = render(withChat(<CallScreen />));
    await screen.findByTestId('call-transcribe');
    expect(screen.queryByTestId('call-live-session')).toBeNull();
    view.unmount();
    h.ctx.value = connected({ live: live() as never });
    h.capture.value = capturing('c1');
    render(withChat(<CallScreen />));
    await screen.findByTestId('call-transcribe');
    expect(screen.queryByTestId('call-live-session')).toBeNull();
  });
});

describe('P1711 call screen: no notification offer, and a findable Minimise (founder, 2026-11-26)', () => {
  it('the offer is not on the call screen, even where the browser has not been asked', async () => {
    h.perm.value = 'default';
    markCallsUsed();
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    await screen.findByTestId('call-transcribe');
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    expect(screen.queryByText(CALL_SCREEN_COPY.notifyOffer)).toBeNull();
  });
  it('Minimise is a filled button that carries its word from sm up', () => {
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    const btn = screen.getByTestId('call-minimise');
    expect(btn.className).toContain('bg-white/15');
    const word = btn.querySelector('span');
    expect(word?.textContent).toBe(CALL_SCREEN_COPY.minimise);
    expect(word?.className).toContain('sm:inline');
  });
  // New (review round 15, Gemini 5): jsdom has no layout, so this pins the class that caused it. Measured in a browser at
  // 800px with the 360px chat panel beside the screen: with min-w-0 a long chat name ran under Minimise (title 16-424px,
  // button 8-102px); without it the title starts at 110px.
  it('Minimise\'s column keeps the button\'s width, so a long chat name never runs under it', () => {
    h.ctx.value = connected();
    render(withChat(<CallScreen />));
    expect(screen.getByTestId('call-minimise-column').className).not.toContain('min-w-0');
  });
});

describe('P1711 the chats list\'s notification offer (founder, 2026-11-26)', () => {
  it('nothing until this person has been in a call here; then it shows at once, without a reload', () => {
    h.perm.value = 'default';
    render(<CallNotifyBanner />);
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    act(() => markCallsUsed());
    expect(screen.getByTestId('call-notify-offer').textContent).toContain(CALL_SCREEN_COPY.notifyOffer);
    // New (review round 13, Gemini 5): the offer is a region named by its own text.
    expect(screen.getByRole('region', { name: CALL_SCREEN_COPY.notifyOffer })).toBe(screen.getByTestId('call-notify-offer'));
  });
  it('nothing once notifications are allowed, or where the browser has none', () => {
    markCallsUsed();
    for (const perm of ['granted', 'unsupported']) {
      h.perm.value = perm;
      const view = render(<CallNotifyBanner />);
      expect(screen.queryByTestId('call-notify-offer')).toBeNull();
      view.unmount();
    }
  });
  // New (review round 14, Codex 3): an iPhone or iPad gets a notice only, never a notification, even where its browser
  // offers them (a Home Screen app), so the offer would promise ringing that never comes. The first test is the control.
  it('nothing on an iPhone or iPad, even where the browser offers notifications', () => {
    h.perm.value = 'default';
    h.ios.value = true;
    try {
      markCallsUsed();
      render(<CallNotifyBanner />);
      expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    } finally {
      h.ios.value = false;
    }
  });
  it('closed in another tab, or allowed there: this tab\'s line goes too (review, Gemini 6, Codex 5)', () => {
    h.perm.value = 'default';
    markCallsUsed();
    render(<CallNotifyBanner />);
    expect(screen.getByTestId('call-notify-offer')).toBeTruthy();
    localStorage.setItem('cp.callNotifyBanner.hidden', '1');
    // Changed (review round 51, Gemini 4 and Codex 4): the event a real browser sends, naming the key and local storage, so
    // the close is heard through its own key rather than as a storage clear. The setup file's localStorage is a plain object,
    // which jsdom refuses as `storageArea`, so the area is set afterwards.
    const closed = Object.defineProperty(new StorageEvent('storage', { key: 'cp.callNotifyBanner.hidden' }), 'storageArea', { value: localStorage });
    act(() => void window.dispatchEvent(closed));
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
  it('allowed in another tab: the line goes when this tab is back in front (review, Codex 5)', () => {
    h.perm.value = 'default';
    markCallsUsed();
    render(<CallNotifyBanner />);
    h.perm.value = 'granted';
    act(() => void window.dispatchEvent(new Event('focus')));
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
  it('storage that cannot be written (full or blocked): Not now still closes the line for this page (review round 2, Codex 8)', () => {
    h.perm.value = 'default';
    markCallsUsed();
    render(<CallNotifyBanner />);
    // Changed (review round 86, Codex 3): the test setup replaces localStorage with a plain object, so a spy on
    // Storage.prototype never threw; the throwing write is now on the object the banner writes to, and is checked to run.
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    // Restored whatever happens, so a failure here cannot leave later tests with a storage that throws (round 87, Gemini 2).
    try {
      fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyNotNow }));
      expect(set).toHaveBeenCalled();
    } finally {
      set.mockRestore();
    }
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
  // New (review round 87, Gemini 3): storage blocked for reading and writing from the start (a private window that refuses
  // it): a call still brings the offer for this page, and Not now still closes it.
  it('storage blocked for reading and writing from the start: the offer still shows after a call, and Not now closes it', () => {
    h.perm.value = 'default';
    const fail = () => { throw new Error('SecurityError'); };
    const get = vi.spyOn(localStorage, 'getItem').mockImplementation(fail);
    const set = vi.spyOn(localStorage, 'setItem').mockImplementation(fail);
    try {
      markCallsUsed();
      render(<CallNotifyBanner />);
      expect(screen.getByTestId('call-notify-offer')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyNotNow }));
      expect(screen.queryByTestId('call-notify-offer')).toBeNull();
      expect(get).toHaveBeenCalled();
      expect(set).toHaveBeenCalled();
    } finally {
      get.mockRestore();
      set.mockRestore();
    }
  });
  it('Not now hides it for good in this browser', () => {
    h.perm.value = 'default';
    markCallsUsed();
    const view = render(<CallNotifyBanner />);
    fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyNotNow }));
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    view.unmount();
    render(<CallNotifyBanner />);
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
  });
  it('Turn on asks the browser; after a refusal there, the line says calls ring only while Clarity is open', async () => {
    h.perm.value = 'default';
    h.askNotifications.mockResolvedValue('denied');
    markCallsUsed();
    render(<CallNotifyBanner />);
    // Changed (review round 15, Codex 3): Turn on is focused first, as a real press leaves it; focus now moves only from it.
    const turnOn = screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn });
    turnOn.focus();
    // New (review round 15, Codex 4): the status line is there, empty, before the refusal, and is the same element after.
    const status = screen.getByRole('status');
    expect(status.textContent).toBe('');
    await act(async () => {
      fireEvent.click(turnOn);
    });
    expect(h.askNotifications).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('call-notify-note').textContent).toContain(CALL_SCREEN_COPY.onlyWhileOpen);
    // New (review round 14, Gemini 3): Turn on had focus and is gone, so focus moves to the note's Close, and only the
    // note's text is the live status, not the button with it.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyClose }));
    expect(screen.getByRole('status')).toBe(status);
    expect(status.textContent).toBe(CALL_SCREEN_COPY.onlyWhileOpen);
  });
  // New (review round 16, Gemini 4): a tap that leaves the button unfocused (Safari) still takes focus to Close after a
  // refusal, as a keyboard press does. jsdom's click does not focus, as Safari's tap does not.
  it('a tap on Turn on, then a refusal, moves focus to Close', async () => {
    h.perm.value = 'default';
    h.askNotifications.mockResolvedValue('denied');
    markCallsUsed();
    render(<CallNotifyBanner />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn }));
    });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyClose }));
  });
  // New (review round 16, Codex 3): the tab coming back to front while its own question is open re-reads nothing, so Turn
  // on is still there when the refusal arrives and focus moves from it to Close.
  it('a window focus while the browser is asking does not pre-empt the answer', async () => {
    h.perm.value = 'default';
    let answer: (p: string) => void = () => {};
    h.askNotifications.mockImplementation(() => new Promise((r) => { answer = r; }));
    markCallsUsed();
    render(<CallNotifyBanner />);
    const turnOn = screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn });
    turnOn.focus();
    fireEvent.click(turnOn);
    h.perm.value = 'denied';
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(screen.getByTestId('call-notify-offer')).toBeTruthy();
    await act(async () => { answer('denied'); });
    expect(document.activeElement).toBe(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyClose }));
  });
  // New (review round 15, Codex 3): someone who moved on while the browser asked keeps their place.
  it('a refusal that arrives after focus moved elsewhere leaves focus where it is', async () => {
    h.perm.value = 'default';
    let answer: (p: string) => void = () => {};
    h.askNotifications.mockImplementation(() => new Promise((r) => { answer = r; }));
    markCallsUsed();
    render(
      <>
        <CallNotifyBanner />
        <input aria-label="search" />
      </>,
    );
    const turnOn = screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn });
    turnOn.focus();
    fireEvent.click(turnOn);
    const search = screen.getByRole('textbox', { name: 'search' });
    search.focus();
    await act(async () => { answer('denied'); });
    expect(screen.getByTestId('call-notify-note')).toBeTruthy();
    expect(document.activeElement).toBe(search);
  });
  // New (review round 4, Codex 11): a second press while the browser's question is open asks nothing more.
  it('while the browser is asking, Turn on is busy and a second press does not ask again; control: it frees after an answer', async () => {
    h.perm.value = 'default';
    let answer: (p: string) => void = () => {};
    h.askNotifications.mockImplementation(() => new Promise((r) => { answer = r; }));
    markCallsUsed();
    render(<CallNotifyBanner />);
    const btn = screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn });
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(h.askNotifications).toHaveBeenCalledTimes(1);
    expect(btn.getAttribute('aria-busy')).toBe('true');
    await act(async () => { answer('default'); }); // the browser's prompt was closed without an answer
    expect(btn.getAttribute('aria-busy')).toBeNull();
    fireEvent.click(btn);
    expect(h.askNotifications).toHaveBeenCalledTimes(2);
  });
  it('a browser that refused before shows nothing (the note is only for a refusal given here)', () => {
    h.perm.value = 'denied';
    markCallsUsed();
    render(<CallNotifyBanner />);
    expect(screen.queryByTestId('call-notify-offer')).toBeNull();
    expect(screen.queryByTestId('call-notify-note')).toBeNull();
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
  it('being in a call lets the chats list\'s offer show from now on', () => {
    run([up()]);
    expect(localStorage.getItem('cp.calls.used')).toBe('1');
  });
  // New (review round 31, Codex 3): a first call that never connected was not a call the person was in.
  it('a join that fails before it connects does not let the offer show', () => {
    run([
      { conversationId: 'c1', call: fakeCall({ status: 'joining' }) },
      { conversationId: 'c1', call: fakeCall({ status: 'leaving' }) },
      { conversationId: null, call: fakeCall({ status: 'failed' }) },
    ]);
    expect(localStorage.getItem('cp.calls.used')).toBeNull();
  });
});
