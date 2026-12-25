/**
 * P1711 (founder, 2026-11-28: "one combined bar" outside the call): with the call screen minimised and this person
 * transcribing the call's own chat, the call's green strip stands for both, so the transcription bar is not drawn beside
 * it, in the layout's slot or in the no-slot fallback. Every other case keeps the transcription bar: no call, the call
 * screen up (the banner inside it is the one with Clarify, Pause and Stop), a recording of a different chat, and a call
 * that is not live, a strip that cannot yet say who is transcribing, and any pause or capture warning (said only by the
 * transcription bar). One assertion per branch, at each of the three places the bar draws outside the call screen.
 * Changed (P1863, founder): one bar from the transcript's first second to its last, through a mute, a stop and the hang-up.
 */
import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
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
// P1917: the bars come in the call screen's file; only the real bars are loaded here, not the whole call screen.
vi.mock('@/app/contexts/call-layer-overlays', async () => ({ CallBars: (await import('@/app/components/calls/call-bars')).default }));

import { RoomCaptureBarFallback, RoomCaptureBarSlot } from '@/app/components/session/room-capture-bar-slot';
import { captureBarPart, captureNoticesPart } from '@/app/components/session/capture-bar-part';
import { callBarsPart } from '@/app/components/calls/call-bars-part';
import { CallBarFallback } from '@/app/components/calls/call-bar-slot';
import { END_GRACE_MS, useCallBarTranscribing } from '@/app/components/calls/use-capture-in-call-bar';
import type { CallContextValue } from '@/app/contexts/call-context';

const capture = {
  pausedForMute: false, phase: 'capturing', roomId: 'r1', open: vi.fn(), endMyCapture: vi.fn(), pauseMine: vi.fn(), resumeMine: vi.fn(), manualPaused: false,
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

// P1917: the bars load after opening; here they have.
beforeAll(async () => { await Promise.all([captureBarPart.load(), captureNoticesPart.load(), callBarsPart.load()]); });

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
    // Changed (P1863 review): a few seconds' failed upload (audioLost) has no words of its own on the transcription bar, so it
    // brings back nothing; audio that keeps failing (audioStuck) does.
    it(`${where}: one failed upload, still one bar`, () => {
      call.value = inCall;
      cap.value = { ...capture, audioLost: true };
      expect(drawn(el)).toBe(false);
    });
    // Changed (P1863, founder): before the live read names the starter, the bar used to show above the call bar for up to
    // 15 s, then fold. The call bar now says "Transcribing" from this person's own capture, so one bar shows from the start.
    it(`${where}: before anyone is named as transcribing, still one bar`, () => {
      call.value = { ...inCall, live: undefined };
      expect(drawn(el)).toBe(false);
    });
    it(`${where}: stopping, or muted in the call, still one bar`, () => {
      call.value = inCall;
      cap.value = { ...capture, stopping: true };
      expect(drawn(el)).toBe(false);
      cleanup();
      cap.value = { ...capture, phase: 'paused', pausedForMute: true };
      expect(drawn(el)).toBe(false);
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
      ['microphone silent', { inputSilent: true }], ['audio not reaching us', { audioStuck: true }], ['text stalled', { phase: 'stalled' }], ['send stalled', { tapDown: true }],
      ['recorded in another tab', { phase: 'observing' }],
      ['microphone switched', { micSwitched: true }]] as const) {
      it(`${where}: ${state}, the transcription bar shows again to say so`, () => {
        call.value = inCall;
        cap.value = { ...capture, ...over };
        expect(drawn(el)).toBe(true);
      });
    }
  }
});

describe('P1863 hanging up does not bring the transcription bar up', () => {
  const tree = () => <MemoryRouter initialEntries={['/feed']}><RoomCaptureBarSlot /></MemoryRouter>;
  const shown = () => !!screen.queryByTestId('room-capture-bar');
  const over = { ...inCall, call: { status: 'idle' }, live: undefined };
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  for (const [from, screenOpen] of [['minimised', false], ['on the call screen', true]] as const) {
    it(`${from}: the bar stays away while the transcript the call started stops`, () => {
      call.value = { ...inCall, screenOpen };
      const view = render(tree());
      call.value = over;
      view.rerender(tree());
      expect(shown()).toBe(false);
      cap.value = { ...capture, stopping: true };
      view.rerender(tree());
      act(() => { vi.advanceTimersByTime(END_GRACE_MS * 3); });
      expect(shown()).toBe(false);
    });
  }
  it('a warning that is up at the hang-up stays up', () => {
    call.value = inCall;
    cap.value = { ...capture, micLost: true };
    const view = render(tree());
    expect(shown()).toBe(true);
    call.value = over;
    view.rerender(tree());
    expect(shown()).toBe(true);
  });
  it('a transcript that goes on after the call gets its bar back', () => {
    call.value = inCall;
    const view = render(tree());
    call.value = over;
    view.rerender(tree());
    expect(shown()).toBe(false);
    act(() => { vi.advanceTimersByTime(END_GRACE_MS); });
    expect(shown()).toBe(true);
  });
});

describe('P1863 when the call bar says Transcribing', () => {
  const says = (ctx: object, over: object = {}) => {
    cap.value = { ...capture, ...over };
    return renderHook(() => useCallBarTranscribing({ ...inCall, ...ctx } as unknown as CallContextValue)).result.current;
  };
  it.each([
    ['this person, before the live read', { live: undefined }, {}, true],
    ['someone else only', {}, { conversationId: null }, true],
    ['nobody', { live: null }, { conversationId: null }, false],
    ['this person\'s recording still opening', { live: null }, { phase: 'starting', barVisible: false }, false],
    ['this person stopping', {}, { stopping: true }, false],
    ['paused by hand, where the other bar says so', {}, { phase: 'paused', manualPaused: true }, false],
    ['audio not reaching us', {}, { audioStuck: true }, false],
    ['muted, the others go on', { live: { starterName: 'Me', recordingCount: 2, iAmRecording: true } }, { phase: 'paused', pausedForMute: true }, true],
    ['muted, nobody else', { live: null }, { phase: 'paused', pausedForMute: true }, false],
    ['muted, only this person in the live read', { live: { starterName: 'Me', recordingCount: 1, iAmRecording: true } }, { phase: 'paused', pausedForMute: true }, false],
  ])('%s', (_name, ctx, over, want) => {
    expect(says(ctx, over)).toBe(want);
  });
});
