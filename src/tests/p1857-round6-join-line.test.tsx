/**
 * P1857 round 6: D85 (joining the transcript is automatic, so while you are muted there is no Join button and nothing offers
 * to start a transcription that already runs; unmuting joins by itself) and D89 (Your Mirror's one sentence).
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({
  joining: { value: false },
  clarify: { value: true },
  capture: { value: { phase: 'idle', roomId: null as string | null, conversationId: null as string | null, eventId: null as string | null, stopping: false, endMyCapture: vi.fn() } },
}));
vi.mock('@/app/contexts/room-capture-context', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/room-capture-context')>()), useRoomCapture: () => h.capture.value }));
vi.mock('@/app/contexts/call-auto-transcribe', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/call-auto-transcribe')>()), useJoiningByItself: () => h.joining.value }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => h.clarify.value, useClarifyAvailable: () => h.clarify.value }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));

import { useCallTranscribe } from '@/app/components/calls/use-call-transcribe';
import { RoomAskPair } from '@/app/components/calls/room/RoomAskPair';
import { MirrorTab } from '@/app/components/calls/room/MirrorTab';
import { CallMoreSheet } from '@/app/components/calls/room/CallMoreSheet';
import { fakeCall, fakeCtx } from '@/tests/helpers/p1711-call-fakes';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { _resetAutoTranscribeForTesting, useAutoJoinedBy, useAutoTranscribe, type AutoTranscribeInput } from '@/app/contexts/call-auto-transcribe';
import type { TranscribeAction } from '@/app/components/calls/CallControls';
import type { CallMirror } from '@/app/components/calls/use-call-mirror';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';

beforeEach(() => {
  h.joining.value = false;
  h.clarify.value = true;
  h.capture.value = { ...h.capture.value, phase: 'idle', roomId: null, conversationId: null };
  _resetAutoTranscribeForTesting();
});
afterEach(cleanup);

const ctxWith = (muted: boolean, someoneElse: boolean) => ({
  live: someoneElse ? { roomId: 'room-1', iAmRecording: false, starterName: 'Grace', recordingIds: ['grace'], stoppedIds: [] } : null,
  call: { muted, status: 'in-call', tiles: [{ identity: 'me', name: 'Ada', isLocal: true }, { identity: 'grace', name: 'Grace', isLocal: false }] },
}) as unknown as CallContextValue;
const model = { conversationId: 'chat-1', chat: null } as unknown as ScreenModel;

function transcribeHook(ctx: CallContextValue) {
  const view = renderHook(({ c }) => useCallTranscribe(c, model, true), { initialProps: { c: ctx } });
  act(() => view.result.current.onAction(() => undefined)); // the chat's action has arrived
  return view;
}

describe('D85: the Join line', () => {
  it('someone else transcribes and you are not muted: Join is there, and the line names them', () => {
    const { result } = transcribeHook(ctxWith(false, true));
    expect(result.current.otherName).toBe('Grace');
    expect(result.current.onJoin).toBeDefined();
    expect(result.current.transcribe?.held).toBe(false);
  });

  it('muted: no Join, the line stays, and the transcription is held', () => {
    const { result, rerender } = transcribeHook(ctxWith(true, true));
    expect(result.current.otherName).toBe('Grace');
    expect(result.current.onJoin).toBeUndefined();
    expect(result.current.transcribe?.held).toBe(true);
    rerender({ c: ctxWith(false, true) });
    expect(result.current.onJoin).toBeDefined();
    expect(result.current.transcribe?.held).toBe(false);
  });

  it('while an automatic join is about to run or running there is no Join; it is back after that failed', () => {
    h.joining.value = true;
    const { result, rerender } = transcribeHook(ctxWith(false, true));
    expect(result.current.onJoin).toBeUndefined();
    h.joining.value = false;
    rerender({ c: ctxWith(false, true) });
    expect(result.current.onJoin).toBeDefined();
  });

  it('D33: Join pressed: the label names who started it, never you; a transcription you start yourself names nobody', () => {
    const { result } = transcribeHook(ctxWith(false, true));
    const by = renderHook(() => useAutoJoinedBy('room-1'));
    expect(by.result.current).toBeNull();
    act(() => result.current.onJoin?.());
    expect(by.result.current).toBe('Grace');
    cleanup();
    _resetAutoTranscribeForTesting();
    const own = transcribeHook(ctxWith(false, false));
    act(() => own.result.current.transcribe?.start());
    expect(renderHook(() => useAutoJoinedBy('room-1')).result.current).toBeNull();
  });

  it('muted with nobody transcribing: nothing is held, so the call can still start one', () => {
    const { result } = transcribeHook(ctxWith(true, false));
    expect(result.current.transcribe?.held).toBe(false);
    expect(result.current.otherName).toBeNull();
  });
});

const askSlot = { kind: 'ask', onAsk: vi.fn(), optedIn: true, busy: false } as const;
const action = (over: Partial<TranscribeAction> = {}) => ({ on: false, starting: false, held: false, stopping: false, start: vi.fn(), tryAgain: vi.fn(), askStart: vi.fn((then?: () => void) => then?.()), stop: vi.fn(), ...over }) as unknown as TranscribeAction;

describe('D85: Clarify\'s place above the tray', () => {
  // D114: while you are muted and someone else transcribes, Clarify stays; a press only opens Your Mirror, which says to unmute.
  it('D114: held: Clarify stays in its place, and a press only calls onClarify, never start', () => {
    const onClarify = vi.fn();
    const held = action({ held: true, elsewhere: true });
    const view = render(<RoomAskPair slot={askSlot} transcribe={held} onClarify={onClarify} />);
    const pill = screen.getByTestId('call-transcribe');
    expect(pill).toHaveTextContent(LISTENING_GAME_UI.clarify);
    expect(screen.getByTestId('call-clarify-place')).toContainElement(pill);
    fireEvent.click(pill);
    expect(onClarify).toHaveBeenCalledTimes(1);
    expect(held.start).not.toHaveBeenCalled();
    view.rerender(<RoomAskPair slot={askSlot} transcribe={action({ held: false })} onClarify={onClarify} />);
    expect(screen.getByTestId('call-clarify-place')).toContainElement(screen.getByTestId('call-transcribe'));
  });

  it('D128: "AI transcribe", where the server has no Clarify, asks before it starts', () => {
    h.clarify.value = false;
    const t = action();
    render(<RoomAskPair slot={askSlot} transcribe={t} onClarify={vi.fn()} />);
    fireEvent.click(screen.getByTestId('call-transcribe'));
    expect(t.askStart).toHaveBeenCalledTimes(1);
    expect(t.start).not.toHaveBeenCalled();
  });

  it('D114: held where the server has no Clarify: the place is empty as before, so nothing moves', () => {
    h.clarify.value = false;
    const view = render(<RoomAskPair slot={askSlot} transcribe={action({ held: true })} onClarify={vi.fn()} />);
    expect(screen.queryByTestId('call-transcribe')).toBeNull();
    expect(screen.queryByTestId('call-clarify')).toBeNull();
    expect(screen.getByTestId('call-clarify-place')).toBeEmptyDOMElement();
    view.rerender(<RoomAskPair slot={askSlot} transcribe={action({ held: false })} onClarify={vi.fn()} />);
    expect(screen.getByTestId('call-clarify-place')).toContainElement(screen.getByTestId('call-transcribe'));
  });
});

const mirror = { summary: null, rootId: null, back: vi.fn(), open: vi.fn(), since: null, earlierOpen: false, setEarlierOpen: vi.fn() } as unknown as CallMirror;
const tab = (transcribe: TranscribeAction | null, trayHasClarify = false) => <MirrorTab mirror={mirror} transcribe={transcribe} visible trayHasClarify={trayHasClarify} />;

describe('D85 and D89: Your Mirror', () => {
  it('held: it says your words are added when you unmute, and offers no start button', () => {
    render(tab(action({ held: true })));
    expect(screen.getByTestId('call-mirror-muted')).toHaveTextContent(LISTENING_GAME_UI.clarifyWhenUnmuted);
    expect(screen.queryByTestId('mirror-start-transcribing')).toBeNull();
    expect(screen.queryByTestId('call-mirror-cold')).toBeNull();
  });

  it('control: nobody transcribing and not held: the sentence about starting, and the start button on a phone', () => {
    render(tab(action({ held: false })));
    expect(screen.getByTestId('call-mirror-cold')).toHaveTextContent(LISTENING_GAME_UI.clarifyNeedsTranscript);
    expect(screen.getByTestId('mirror-start-transcribing')).toBeInTheDocument();
    expect(screen.queryByTestId('call-mirror-muted')).toBeNull();
  });

  it('D89: somebody transcribes and you are not in it: the same sentence, never that nobody is transcribing', () => {
    render(tab(action({ elsewhere: true })));
    expect(screen.getByTestId('call-mirror-cold').textContent).toContain('Clarify tells you what it understood from what was just said.');
    expect(screen.getByTestId('call-mirror-cold').textContent).not.toContain('Nobody');
  });

  it('D89: the empty list says exactly one short sentence', async () => {
    expect(LISTENING_GAME_UI.mirrorIntro).toBe('Clarify tells you what it understood from what was just said.');
    h.capture.value = { ...h.capture.value, phase: 'capturing', roomId: 'room-1', conversationId: 'chat-1' };
    render(tab(action({ on: true })));
    expect((await screen.findByTestId('mirror-intro')).textContent).toBe('Clarify tells you what it understood from what was just said.');
  });
});

describe('D85: unmuting joins by itself', () => {
  const input = (over: Partial<AutoTranscribeInput> = {}): AutoTranscribeInput => ({
    inCall: true,
    live: { roomId: 'room-9', roomCode: 'code-9', roomCreatedAt: null, iAmRecording: false, recordingIds: ['user-id-2'], stoppedIds: [], starterName: 'Grace' } as never,
    people: [{ id: 'user-id-1', name: 'Ada' }, { id: 'user-id-2', name: 'Grace' }],
    me: 'user-id-1', myRoomId: null, recordingElsewhere: false, micLost: false, muted: true, starting: false,
    start: vi.fn().mockResolvedValue(true), stop: vi.fn(), ...over,
  });

  it('muted: nothing joins; unmuted: it joins once', async () => {
    const first = input();
    const view = renderHook(({ i }) => useAutoTranscribe(i), { initialProps: { i: first } });
    await act(async () => {});
    expect(first.start).not.toHaveBeenCalled();
    const unmuted = { ...first, muted: false };
    view.rerender({ i: unmuted });
    await act(async () => {});
    expect(first.start).toHaveBeenCalledTimes(1);
    expect(first.start).toHaveBeenCalledWith({ roomId: 'room-9', roomCode: 'code-9', createdAt: null });
    view.rerender({ i: { ...unmuted } });
    await act(async () => {});
    expect(first.start).toHaveBeenCalledTimes(1);
  });
});

describe('D85: More', () => {
  const row = (held: boolean) => {
    const transcribe: TranscribeAction = { on: false, starting: false, held, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn(), stop: vi.fn() };
    const sheets = { open: 'more' as const, show: vi.fn(), close: vi.fn(), hide: vi.fn() };
    render(<CallMoreSheet ctx={fakeCtx({ call: fakeCall({ status: 'in-call' }) })} transcribe={transcribe} listening={{ enabled: false } as never} userId="u1" authorNames={{}} isDesktop={false} sheets={sheets} onRecord={vi.fn()} onReviewPrinciple={vi.fn()} onOpenRound={vi.fn()} />);
    return screen.queryByTestId('more-transcription');
  };

  it('muted while someone else transcribes: More offers no start either; with nothing running it does (control)', () => {
    expect(row(true)).toBeNull();
    cleanup();
    expect(row(false)).not.toBeNull();
  });
});
