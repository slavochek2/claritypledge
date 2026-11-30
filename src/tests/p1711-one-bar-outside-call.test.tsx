/**
 * P1711 (founder, 2026-11-28: "one combined bar" outside the call): with the call screen minimised and this person
 * transcribing the call's own chat, the call's green strip stands for both, so the transcription bar is not drawn beside
 * it, in the layout's slot or in the no-slot fallback. Every other case keeps the transcription bar: no call, the call
 * screen up (the banner inside it is the one with Clarify, Pause and Stop), a recording of a different chat, and a call
 * that is not live, a strip that cannot yet say who is transcribing, and any pause or capture warning (said only by the
 * transcription bar). One assertion per branch, at each of the three places the bar draws outside the call screen.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const cap = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
const call = vi.hoisted(() => ({ value: null as null | Record<string, unknown> }));
const net = vi.hoisted(() => ({ offline: false }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => cap.value }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => call.value }));
vi.mock('@/app/contexts/call-auto-transcribe', () => ({ useAutoJoinedBy: () => null }));
vi.mock('@/app/data/room-transcription-state', () => ({ getMyRoomStates: vi.fn(async () => new Map()) }));
vi.mock('@/app/contexts/offline-status-context', () => ({ useConnectivity: () => ({ offline: net.offline }), useOfflineStripShown: () => false }));
vi.mock('@/app/components/session/transcript-ready-watcher', () => ({ TranscriptReadyWatcher: () => null }));

import { RoomCaptureBarFallback, RoomCaptureBarSlot } from '@/app/components/session/room-capture-bar';
import { CallBarFallback } from '@/app/components/calls/call-bar-slot';

const capture = {
  phase: 'capturing', roomId: 'r1', open: vi.fn(), endMyCapture: vi.fn(), pauseMine: vi.fn(), resumeMine: vi.fn(), manualPaused: false,
  pausedByLiveRecord: false, micLost: false, tapDown: false, stopping: false, inputSilent: false, micSwitched: false, audioLost: false,
  reconnectMic: vi.fn(), subscribeLevel: () => () => undefined, destination: null, conversationId: 'chat-1', eventId: null,
  barVisible: true, barSlotCount: 0, registerBarSlot: () => () => undefined,
};
const inCall = { screenOpen: false, call: { status: 'in-call' }, lastConversationId: 'chat-1', live: { starterName: 'Ada' }, barSlots: { layout: 0, page: 0 } };
const drawn = (el: React.ReactElement) => {
  render(<MemoryRouter initialEntries={['/feed']}>{el}</MemoryRouter>);
  // Offline, the bar renders as its offline form, under its own test id (session-bar.tsx).
  return !!screen.queryByTestId('room-capture-bar') || !!screen.queryByTestId('room-capture-bar-offline');
};

beforeEach(() => {
  cap.value = capture;
  call.value = null;
  net.offline = false;
});

describe('P1711 one bar outside the call', () => {
  const sites = [['the layout slot', <RoomCaptureBarSlot key="s" />], ['the no-slot fallback', <RoomCaptureBarFallback key="f" />],
    ['the call bar fallback', <CallBarFallback key="c" />]] as const;
  for (const [where, el] of sites) {
    it(`${where}: the call minimised over its own chat's transcription draws no transcription bar`, () => {
      call.value = inCall;
      expect(drawn(el)).toBe(false);
    });
    // The call bar's fallback exists only during a call; with none, the transcription bar's own fallback draws it.
    if (where !== 'the call bar fallback') it(`${where}: with no call, the transcription bar shows`, () => {
      expect(drawn(el)).toBe(true);
    });
    it(`${where}: with the call screen up, the transcription bar is not folded away`, () => {
      call.value = { ...inCall, screenOpen: true };
      expect(drawn(el)).toBe(true);
    });
    it(`${where}: a transcription of a different chat keeps its own bar`, () => {
      call.value = { ...inCall, lastConversationId: 'chat-2' };
      expect(drawn(el)).toBe(true);
    });
    it(`${where}: a call that is not live (ended) keeps the transcription bar`, () => {
      call.value = { ...inCall, call: { status: 'idle' } };
      expect(drawn(el)).toBe(true);
    });
    // Added (review: Gemini 3): until the live read names who is transcribing, the strip says nothing about it.
    it(`${where}: before the strip has its "is transcribing" line, the transcription bar stays`, () => {
      call.value = { ...inCall, live: undefined };
      expect(drawn(el)).toBe(true);
    });
    // Added (review: GLM 2): a recording with no chat (a room or an event) is never the call's.
    it(`${where}: a recording with no chat keeps its bar`, () => {
      call.value = inCall;
      cap.value = { ...capture, conversationId: null };
      expect(drawn(el)).toBe(true);
    });
    // Added (review round 2, Gemini 2): offline, the transcription bar is what says the text is held back.
    it(`${where}: offline, the transcription bar shows again`, () => {
      call.value = inCall;
      net.offline = true;
      expect(drawn(el)).toBe(true);
    });
    // Added (review: Gemini 2, GLM 5): a pause or a capture warning is said only by the transcription bar.
    for (const [state, over] of [['paused', { phase: 'paused', manualPaused: true }], ['microphone lost', { micLost: true }],
      ['microphone silent', { inputSilent: true }], ['audio lost', { audioLost: true }], ['send stalled', { tapDown: true }],
      ['stopping', { stopping: true }], ['microphone switched', { micSwitched: true }]] as const) {
      it(`${where}: ${state}, the transcription bar shows again to say so`, () => {
        call.value = inCall;
        cap.value = { ...capture, ...over };
        expect(drawn(el)).toBe(true);
      });
    }
  }
});
