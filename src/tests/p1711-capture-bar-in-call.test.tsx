/**
 * P1711 (founder, 2026-11-27): during a call, the recording bar names who started the transcript for a person who joined it
 * automatically, and drops the "Transcribing into {chat}" link while the call's chat is in view (its screen open, the chat
 * page, or a thread in it). Elsewhere, with the call minimised, the link stays and says where the text goes. One assertion
 * per branch (review round 116, Gemini 8 and GLM 4). Round 117 added: a long name is cut short while "is transcribing"
 * stays (Gemini 5, Codex 7). GLM 2 asked for a test of the branch for a bar outside a router; writing it showed the branch
 * could never render (the chat link is itself a router link), so the branch was removed instead. Round 120 added: the full
 * bar names the starter (Codex 4), and the meter steps aside on a phone while it does (the 375 px e2e wrap).
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const cap = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const call = vi.hoisted(() => ({ value: null as null | Record<string, unknown> }));
const starter = vi.hoisted(() => ({ name: null as string | null }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => cap.value }));
vi.mock('@/app/contexts/call-context', () => ({ useRoomCall: () => call.value }));
vi.mock('@/app/contexts/call-auto-transcribe', () => ({ useAutoJoinedBy: () => starter.name }));
vi.mock('@/app/data/room-transcription-state', () => ({ getMyRoomStates: vi.fn(async () => new Map([['r1', { state: 'none', chatName: 'Ada' }]])) }));
vi.mock('@/app/contexts/offline-status-context', () => ({ useConnectivity: () => ({ offline: false }), useOfflineStripShown: () => false }));

import { RoomCaptureBar } from '@/app/components/session/room-capture-bar';
import { LIVE_SESSION_STATUS, liveSessionLine } from '@/app/components/session/capture-copy';
import { SHORT, STATUS } from '@/app/components/session/capture-status';

const base = {
  phase: 'capturing', roomId: 'r1', open: vi.fn(), endMyCapture: vi.fn(), pauseMine: vi.fn(), resumeMine: vi.fn(), manualPaused: false,
  pausedByLiveRecord: false, micLost: false, tapDown: false, stopping: false, inputSilent: false, micSwitched: false, audioLost: false,
  reconnectMic: vi.fn(), subscribeLevel: () => () => undefined, destination: null, conversationId: 'chat-1', eventId: null,
};
const show = (path: string) => render(<MemoryRouter initialEntries={[path]}><RoomCaptureBar short /></MemoryRouter>);

beforeEach(() => {
  cap.value = base;
  call.value = null;
  starter.name = null;
});

describe('P1711 the recording bar during a call', () => {
  it('names the starter for a person who joined automatically, in the bar and for assistive tech', () => {
    starter.name = 'Ada';
    show('/feed');
    const line = liveSessionLine('Ada');
    expect(screen.getByTestId('room-capture-bar-status').textContent).toBe(line);
    expect(screen.getByTestId('room-capture-bar-status').getAttribute('title')).toBe(line);
    expect(screen.getByTestId('room-capture-bar').getAttribute('aria-label')).toBe(`Room transcription: ${line}`);
  });

  it('round 117: a long starter name is the part that is cut short, never "is transcribing"', () => {
    starter.name = 'Bartholomew Maximilian Featherstonehaugh-Worthington';
    show('/feed');
    const text = screen.getByTestId('live-session-text');
    const [name, status] = Array.from(text.children) as HTMLElement[];
    expect(name?.textContent).toBe(starter.name);
    expect(name?.className).toContain('truncate');
    expect(status?.textContent).toBe(LIVE_SESSION_STATUS);
    expect(status?.className).toContain('shrink-0');
  });

  // Added (round 120, Codex 4): the call minimised onto a page with no bar slot draws the full bar, which named nobody.
  it('round 120: the full bar names the starter too, in the bar and for assistive tech', () => {
    starter.name = 'Ada';
    render(<MemoryRouter initialEntries={['/feed']}><RoomCaptureBar /></MemoryRouter>);
    const line = liveSessionLine('Ada');
    expect(screen.getByTestId('room-capture-bar-status').textContent).toBe(line);
    expect(screen.getByLabelText(`Room transcription: ${line}`)).toBeTruthy();
  });

  // Added (round 124, Gemini 5): a pause or a microphone warning is what the bar must say then, so the starter's name gives
  // way to it, on both bars (the name is shown only while the capture runs). A pause is phase 'paused' with manualPaused,
  // as the provider sets it (capture-status.ts). Round 125 (Codex 3): the cases also assert what the bar says instead, in
  // its own words for each bar, so an empty status or a "Transcribing" left in place fails them.
  for (const [state, over, kind] of [['paused', { phase: 'paused', manualPaused: true }, 'paused'], ['silent microphone', { inputSilent: true }, 'silent']] as const) {
    for (const bar of ['compact', 'full'] as const) {
      it(`round 124: ${state}, the ${bar} bar says so and does not name the starter`, () => {
        starter.name = 'Ada';
        cap.value = { ...base, ...over };
        render(<MemoryRouter initialEntries={['/feed']}><RoomCaptureBar short={bar === 'compact'} /></MemoryRouter>);
        expect(screen.queryByTestId('live-session-text')).toBeNull();
        expect(screen.getByTestId('room-capture-bar').textContent).not.toContain('Ada');
        if (bar === 'compact') expect(screen.getByTestId('room-capture-bar-status').textContent).toBe(SHORT[kind]);
        else expect(screen.getByTestId('room-capture-bar').textContent).toContain(STATUS[kind]);
      });
    }
  }

  it('round 120: the full bar says Transcribing for the person who started it', () => {
    render(<MemoryRouter initialEntries={['/feed']}><RoomCaptureBar /></MemoryRouter>);
    expect(screen.queryByTestId('live-session-text')).toBeNull();
    expect(screen.getByLabelText('Room transcription active')).toBeTruthy();
  });

  // Added (round 120 e2e at 375 px): with the name on a phone, the meter steps aside so " is transcribing" fits on one line;
  // without a name it stays (the class is the whole mechanism, so the class is what is asserted).
  it('round 120: the level meter steps aside on a phone only while the starter is named', () => {
    starter.name = 'Ada';
    const { unmount } = show('/feed');
    expect(screen.getByTestId('room-capture-bar-meter').className).toContain('max-sm:hidden');
    expect((screen.getByTestId('live-session-text').lastElementChild as HTMLElement).textContent).toBe(LIVE_SESSION_STATUS);
    unmount();
    starter.name = null;
    show('/feed');
    expect(screen.getByTestId('room-capture-bar-meter').className).not.toContain('max-sm:hidden');
  });

  it('says Transcribing for the person who started it', () => {
    show('/feed');
    expect(screen.getByTestId('room-capture-bar-status').textContent).toBe('Transcribing');
  });

  it('drops the chat link while the call screen is open', () => {
    call.value = { conversationId: 'chat-1', screenOpen: true };
    show('/feed');
    expect(screen.queryByTestId('capture-chat-hint')).toBeNull();
  });

  it('drops the chat link on the call\'s chat page', () => {
    call.value = { conversationId: 'chat-1', screenOpen: false };
    show('/chats/c/chat-1');
    expect(screen.queryByTestId('capture-chat-hint')).toBeNull();
  });

  it('drops the chat link in a thread of the call\'s chat', () => {
    call.value = { conversationId: 'chat-1', screenOpen: false };
    show('/chats/c/chat-1/t/root-1');
    expect(screen.queryByTestId('capture-chat-hint')).toBeNull();
  });

  it('keeps the chat link with the call minimised on another page', async () => {
    call.value = { conversationId: 'chat-1', screenOpen: false };
    show('/feed');
    expect(await screen.findByTestId('capture-chat-hint')).toBeTruthy();
  });

  it('keeps the chat link when the call is in another chat', async () => {
    call.value = { conversationId: 'chat-2', screenOpen: true };
    show('/chats/c/chat-1');
    expect(await screen.findByTestId('capture-chat-hint')).toBeTruthy();
  });
});
