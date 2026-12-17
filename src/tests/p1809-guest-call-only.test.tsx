/**
 * @file p1809-guest-call-only.test.tsx
 * @description P1809 D11 (founder, 2026-12-15): for a guest the call screen is the whole product. It cannot be closed while the
 * call is on (no Minimise, Escape, page change or "open the transcript room"), and the meeting chat and the Mirror are used in its
 * panel, on a phone too. Each refusal has a registered person as its control. The real call screen and Clarify hooks run.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { MemoryRouter, useLocation, useNavigate, type NavigateFunction } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { RoomCaptureContextValue } from '@/app/contexts/room-capture-context';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  desktop: { value: true },
  capturing: { value: false },
  nav: { current: null as NavigateFunction | null },
  start: vi.fn(),
  openRoom: vi.fn(),
}));
vi.mock('@/app/contexts/call-context', async (o) => ({
  ...(await o<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/contexts/room-capture-context', async (o) => ({
  ...(await o<typeof import('@/app/contexts/room-capture-context')>()),
  useRoomCapture: () => ({ phase: h.capturing.value ? 'capturing' : 'idle', roomId: h.capturing.value ? 'room1' : null, conversationId: null, eventId: null, barVisible: h.capturing.value, endMyCapture: vi.fn(), open: h.openRoom }) as unknown as RoomCaptureContextValue,
}));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: null, user: null, signOut: vi.fn() }) }));
vi.mock('@/app/data/meeting-service', async (o) => ({ ...(await o<typeof import('@/app/data/meeting-service')>()), leaveMeeting: vi.fn(async () => undefined) }));
vi.mock('@/app/components/session/capture-level-meter', () => ({ CaptureLevelMeter: () => null }));
vi.mock('@/app/hooks/use-media-query', async (o) => ({
  ...(await o<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('@/app/data/clarify-service', async (o) => ({
  ...(await o<typeof import('@/app/data/clarify-service')>()),
  startRecordingClarify: h.start,
  getActiveClarifyThread: vi.fn(async () => null),
  invokeClarifyDraft: vi.fn(async () => ({ ok: true })),
}));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyAvailable: () => true, useClarifyDraftAvailability: () => false }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => <div data-testid="call-chat-pane" /> }));
vi.mock('@/app/pages/chat/ThreadPanel', () => ({ ThreadPanel: ({ rootId }: { rootId: string }) => <div data-testid="mirror-thread" data-root={rootId} /> }));
vi.mock('@/app/pages/chat/meeting/MeetingWaitingChip', () => ({ MeetingWaitingChip: () => null }));
vi.mock('@/app/pages/chat/meeting/MeetingCallExtras', () => ({ MeetingCallExtras: () => null, MeetingDetailsButton: () => null, MeetingCallTitle: ({ name }: { name: string }) => <h2>{name}</h2> }));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { clearCallPanelMemory } from '@/app/components/calls/call-panel-memory';
import { resetClarifyRuns } from '@/app/pages/chat/clarify-run';
import { useClarifyRecording } from '@/app/pages/chat/use-clarify-recording';
import { ChatWords } from '@/app/pages/chat/ChatLinks';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const meeting = { conversationId: 'c1', kind: 'circle', title: 'Meeting', unreadCount: 0 } as unknown as ChatSummary;
const mirror = { conversationId: 'm1', kind: 'mirror', unreadCount: 0 } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const LINK = '/m/CODE22CODE22CODE22CODE2';
const goToChat = vi.fn();
let words = '/p/ana';
const LEFT: Partial<CallContextValue> = { conversationId: null, call: fakeCall(), left: { conversationId: 'c1', muted: false, cameraOn: false, ended: false, directCallId: null, lost: false } };
let setCall: (over: Partial<CallContextValue>) => void = () => {};

function App({ held }: { held: boolean }) {
  const [open, setOpen] = useState(true);
  const [over, setOver] = useState<Partial<CallContextValue>>({});
  setCall = setOver;
  h.ctx.value = fakeCtx({ held, conversationId: 'c1', lastConversationId: 'c1', screenOpen: open, setScreenOpen: setOpen, call: fakeCall({ status: 'in-call', tiles: [remote] as never }), ...over });
  const { press } = useClarifyRecording('room1', 'c1');
  const { pathname, search } = useLocation();
  h.nav.current = useNavigate();
  return (
    <>
      <button type="button" data-testid="clarify" onClick={press} />
      <output data-testid="where">{pathname + search}</output>
      <output data-testid="open">{String(open)}</output>
      <ChatWords text={`see ${window.location.origin}${words}`} />
      <CallScreen />
    </>
  );
}
const setup = (held: boolean, chats = [meeting, mirror]) => render(
  <ChatContext.Provider value={{ chats, authors: {}, setManualUnread: vi.fn(), refresh: vi.fn(), goToChat } as unknown as ChatContextValue}>
    <MemoryRouter initialEntries={[LINK]}><App held={held} /></MemoryRouter>
  </ChatContext.Provider>,
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });
const open = () => screen.getByTestId('open').textContent;
const where = () => screen.getByTestId('where').textContent;

beforeEach(() => {
  cleanup();
  vi.clearAllMocks();
  clearCallPanelMemory();
  resetClarifyRuns();
  h.desktop.value = true;
  h.capturing.value = false;
  h.start.mockResolvedValue({ status: 'started', draftId: 'd', threadRootId: 'root1', mirrorConversationId: 'm1' });
});

describe('a guest cannot close the call screen while the call is on', () => {
  it('no Minimise button (control: a registered person has it)', () => {
    setup(true);
    expect(screen.getByTestId('call-screen')).toBeTruthy();
    expect(screen.queryByTestId('call-minimise')).toBeNull();
    cleanup();
    setup(false);
    expect(screen.getByTestId('call-minimise')).toBeTruthy();
  });

  it('nor before the meeting is in the chat list', () => {
    setup(true, []);
    expect(screen.getByTestId('call-screen')).toBeTruthy();
    expect(screen.queryByTestId('call-minimise')).toBeNull();
  });

  it.each([[true, 'true'], [false, 'false']])('Escape (guest: %s) leaves the screen open: %s', (held, stays) => {
    setup(held);
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(open()).toBe(stays);
  });

  it.each([[true, 'true'], [false, 'false']])('a page change (guest: %s) leaves the screen open: %s', async (held, stays) => {
    setup(held);
    await act(async () => { h.nav.current?.('/feed'); });
    expect(open()).toBe(stays);
  });

  it('the after-call screen is not locked: a page change closes it', async () => {
    setup(true);
    await act(async () => setCall(LEFT));
    await act(async () => { h.nav.current?.('/feed'); });
    expect(open()).toBe('false');
  });

  // The after-call screen carries the sign-up: nothing but the guest's own choice may take it away.
  it('a phone: leaving with the Mirror open keeps the after-call screen', async () => {
    h.desktop.value = false;
    setup(true);
    await act(async () => { fireEvent.click(screen.getByTestId('clarify')); });
    await settle();
    await screen.findByTestId('mirror-thread');
    await act(async () => setCall(LEFT));
    expect(open()).toBe('true');
    expect(screen.getByTestId('call-after-leave-sign-up')).toBeTruthy();
  });

  it('the after-call screen has no Minimise, Escape does not close it, and the transcription pill is gone (control: registered)', async () => {
    h.capturing.value = true;
    setup(true);
    await act(async () => setCall(LEFT));
    expect(screen.getByTestId('call-after-leave')).toBeTruthy();
    expect(screen.queryByTestId('call-minimise')).toBeNull();
    expect(screen.queryByTestId('call-transcribe-pill')).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(open()).toBe('true');
    cleanup();
    setup(false);
    await act(async () => setCall(LEFT));
    expect(screen.getByTestId('call-minimise')).toBeTruthy();
    expect(screen.getByTestId('call-transcribe-pill')).toBeTruthy();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(open()).toBe('false');
  });

  it('the transcription pill has no "open the room" button (control: a registered person has it)', () => {
    h.capturing.value = true;
    setup(true);
    expect(screen.getByTestId('call-transcribe-pill')).toBeTruthy();
    expect(screen.queryByTestId('call-transcribe-open-room')).toBeNull();
    cleanup();
    setup(false);
    expect(screen.getByTestId('call-transcribe-open-room')).toBeTruthy();
  });
});

describe('the meeting chat and the Mirror are in the call screen', () => {
  it('phone: Chat opens the meeting chat under the tiles, never the chat page', async () => {
    h.desktop.value = false;
    setup(true);
    await act(async () => { fireEvent.click(screen.getByTestId('call-chat')); });
    expect(await screen.findByTestId('call-chat-pane')).toBeTruthy();
    expect(screen.getByTestId('call-mobile-drawer')).toBeTruthy();
    expect(goToChat).not.toHaveBeenCalled();
    expect(open()).toBe('true');
  });

  // Changed by P1857 D12 (founder, P1844): opening the chat never leaves the call, for a registered person too, so the
  // guest's rule above is now everyone's. Was: "a registered person still goes to the chat page".
  it('phone: a registered person\'s Chat also stays in the call (P1857 D12)', async () => {
    h.desktop.value = false;
    setup(false);
    await act(async () => { fireEvent.click(screen.getByTestId('call-chat')); });
    expect(await screen.findByTestId('call-chat-pane')).toBeTruthy();
    expect(goToChat).not.toHaveBeenCalled();
    expect(open()).toBe('true');
  });

  it.each([['wide', true], ['phone', false]])('%s: Clarify opens the Mirror in the panel and stays on the meeting link', async (_l, desktop) => {
    h.desktop.value = desktop;
    setup(true);
    await act(async () => { fireEvent.click(screen.getByTestId('clarify')); });
    await settle();
    expect((await screen.findByTestId('mirror-thread')).dataset.root).toBe('root1');
    expect(where()).toBe(`${LINK}?clarify=root1`);
    expect(open()).toBe('true');
  });

  // Changed after review (Codex 4, Gemini 2): a press that leads outside says "Sign up to continue" over the call (the gate does it, so
  // the address goes through this tab), and the meeting's own link must not open a second tab, which would take the call over.
  it.each([
    ['a page outside the meeting', '/p/ana', null],
    ['this meeting\'s own link', LINK, null],
    ['another meeting\'s link', '/m/CODE33CODE33CODE33CODE3', '_blank'],
    ['a legal page', '/terms-of-service', '_blank'],
    ['a broken meeting link', '/m/%', '_blank'],
  ])('a guest\'s tap on %s (%s) opens in: %s', (_l, to, target) => {
    words = to;
    setup(true);
    expect(screen.getByRole('link').getAttribute('target')).toBe(target);
    cleanup();
    setup(false);
    expect(screen.getByRole('link').getAttribute('target')).toBeNull(); // control: a registered person's stays in this tab
  });

  it('the meeting is named as a meeting after Leave, though it is off the guest\'s chat list by then', async () => {
    setup(true, []);
    await act(async () => setCall(LEFT));
    expect(screen.getByText('You left the meeting')).toBeTruthy();
  });
});
