/**
 * P1857 round 2 (founder's look, approved 2026-12-17): the words and places decided in D20, D21, D23, D24, D26, D27,
 * D30, D31 and D32, one test each. D22 (a desktop request above the tray) is in p1857-round-in-view and p1725-ac-gaps;
 * D33 (the transcribing label) in p1783-call-pill.
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ListeningGameState } from '@/app/hooks/use-listening-game';
import type { ListeningRound } from '@/app/data/call-listening-types';

vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ roomId: 'r1', phase: 'capturing', conversationId: 'c1' }) }));
const h = vi.hoisted(() => ({ clarify: { value: true } }));
vi.mock('@/app/pages/chat/use-clarify-availability', () => ({ useClarifyDraftAvailability: () => h.clarify.value }));
vi.mock('@/app/pages/chat/use-clarify-recording', () => ({ useClarifyRecording: () => ({ press: vi.fn(), pending: false }) }));
// D114: Your Mirror asks whether the first words are in.
vi.mock('@/app/data/room-has-text', () => ({ roomHasText: () => Promise.resolve(true) }));

import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { RECORDING_COPY } from '@/app/components/calls/recording-copy';
import { askWord, foldedRoundParts, roundBarWord } from '@/app/components/calls/room/room-step';
import { RoomAskPair } from '@/app/components/calls/room/RoomAskPair';
import { MirrorTab } from '@/app/components/calls/room/MirrorTab';
import { OptInMark } from '@/app/components/calls/call-tile-principle';
import { ListeningPanelHeader } from '@/app/pages/chat/call/ListeningPanelHeader';
import { ThreadHeader } from '@/app/pages/chat/ThreadHeader';
import type { TranscribeAction } from '@/app/components/calls/CallControls';

afterEach(() => { cleanup(); h.clarify.value = true; });

const NAMES: Record<string, string> = { u1: 'Ada Lovelace', u2: 'Ben Okri', u3: 'Cleo Park' };
const nameOf = (id: string) => NAMES[id] ?? 'Someone';
const round = (over: Partial<ListeningRound> = {}): ListeningRound => ({
  id: 'r1', callId: 'c1', conversationId: 'conv1', eventId: 'ev1', threadRootId: 'root1', pointId: null, storyId: null,
  starterId: 'u1', partnerId: 'u2', speakerId: 'u1', listenerId: 'u2', speakerCard: 'speaker', listenerCard: 'listener',
  status: 'active', currentCheckIndex: 1, speakerSlider: null, listenerSlider: null, verified10At: null, lastRingBy: null,
  lastRingAt: null, stateVersion: 1, ringSeq: 0, endedBy: null, endReason: null, createdAt: '2026-12-02T10:00:00Z',
  acceptedAt: '2026-12-02T10:00:05Z', endedAt: null, ...over,
}) as ListeningRound;
const listening = (r: ListeningRound | null, checks: unknown[] = []) =>
  ({ openRound: r, rounds: r ? [r] : [], checksByRound: new Map(r ? [[r.id, checks]] : []) }) as unknown as ListeningGameState;
// P1857 D57: MirrorTab takes the Mirror's own state; no thread open.
const mirror = () => ({ summary: null, rootId: null, open: vi.fn(), back: vi.fn() }) as never;
const transcribe = (over: Partial<TranscribeAction> = {}): TranscribeAction =>
  ({ on: false, starting: false, start: vi.fn(), askStart: vi.fn(), tryAgain: vi.fn(), stop: vi.fn(), ...over }) as TranscribeAction;

// Round 3, D40 replaced D20's "Opt in to ask" with "Opt in"; D47 now says "Review principle" (the tap opens the principle first).
describe('D20, D47: the ask says what it needs first', () => {
  it('not opted in it says "Review principle"; opted in, the old word', () => {
    // P1857 D47: "Review principle" replaces "Opt in" on the ask of someone not opted in.
    expect(askWord(false)).toBe(LISTENING_GAME_UI.reviewPrinciple);
    expect(askWord(true)).toBe(LISTENING_GAME_UI.pullUpToSpeak);
    // D69: the ask stands in the pair's slot.
    render(<RoomAskPair slot={{ kind: 'ask', onAsk: vi.fn(), optedIn: false, busy: false }} transcribe={null} onClarify={vi.fn()} />);
    expect(screen.getByRole('button', { name: LISTENING_GAME_UI.reviewPrinciple })).toBeInTheDocument();
  });
});

// Round 3, D40 replaces D21's "Opt in" word with "Undecided", and adds "Opted in" beside the check.
describe('D21, D40: the mark on your own picture', () => {
  // Round 11, D121: "Undecided" again (round 8's "Opt in?" is gone).
  it('D121: says "Undecided" until you have opted in, then "Opted in" with a check', () => {
    const view = render(<OptInMark optedIn={false} onClick={vi.fn()} />);
    expect(screen.getByTestId('tile-review-principle')).toHaveTextContent('Undecided');
    view.rerender(<OptInMark optedIn onClick={vi.fn()} />);
    expect(screen.getByTestId('tile-review-principle').textContent).toBe('Opted in');
    expect(screen.getByTestId('tile-review-principle').querySelector('.lucide-check')).not.toBeNull();
  });
});

describe('D24: the folded line gives way in its name, never in what it says', () => {
  it('D73: splits into who and what the round needs ("your rating is needed")', () => {
    expect(foldedRoundParts(listening(round()), round(), 'u1', nameOf)).toEqual({ who: LISTENING_GAME_UI.roundWith('Ben'), says: 'your rating is needed' });
    expect(foldedRoundParts(listening(round()), round(), 'u2', nameOf).who).toBe(LISTENING_GAME_UI.roundWith('Ada'));
  });
});

describe('D26: the bar above the panel says "Listening round" and where it stands', () => {
  const bar = LISTENING_GAME_UI.roundBar;
  it('a request to you has no bar (its card stands over the panel); your own waiting request has one: "waiting"', () => {
    // P1857 D55, D56: your own waiting request lives in the panel (bar "Listening round · waiting"); a request to you is a card over the panel.
    expect(roundBarWord(listening(round({ status: 'pending', acceptedAt: null })), 'u2', nameOf)).toBeNull();
    expect(roundBarWord(listening(round({ status: 'pending', acceptedAt: null })), 'u1', nameOf)).toBe(bar('waiting'));
  });
  it('D73: your own running round: your rating, then answered, then the shown number', () => {
    expect(roundBarWord(listening(round()), 'u1', nameOf)).toBe(bar('your rating is needed'));
    expect(roundBarWord(listening(round(), [{ checkIndex: 1, speakerAnswered: true, listenerAnswered: false }]), 'u1', nameOf)).toBe(bar('answered'));
    const shown = round({ speakerSlider: 7, listenerSlider: 9 });
    expect(roundBarWord(listening(shown, [{ checkIndex: 1, revealedAt: '2020-01-01T00:00:00Z' }]), 'u1', nameOf)).toBe(bar('7/10'));
  });
  it('someone else\'s round: waiting, then the two first names', () => {
    expect(roundBarWord(listening(round({ status: 'pending', acceptedAt: null })), 'u3', nameOf)).toBe(bar('waiting'));
    expect(roundBarWord(listening(round()), 'u3', nameOf)).toBe('Listening round · Ada and Ben');
  });
  it('no round, no bar (control)', () => {
    expect(roundBarWord(listening(null), 'u1', nameOf)).toBeNull();
  });
});

// Round 5, D65 replaces D42's Back: the header has no Back; × closes, and while a request waits or a round runs the arrow "Hide" stands in its place.
describe('D65: the round panel header has no Back, × closes the panel, Hide stands in its place while a round is on', () => {
  it('× is named "Close chat", closes the panel, and there is no Back', () => {
    const onClose = vi.fn();
    render(<ListeningPanelHeader onClose={onClose} closeLabel={CALL_SCREEN_COPY.closeChat} />);
    expect(screen.queryByTestId('listening-panel-chat')).toBeNull();
    expect(screen.queryByText(LISTENING_GAME_UI.roundBack)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.closeChat }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it('with onHide: an arrow named "Hide" in the × place, and no ×; it only calls onHide', () => {
    const onClose = vi.fn();
    const onHide = vi.fn();
    render(<ListeningPanelHeader onClose={onClose} onHide={onHide} closeLabel={CALL_SCREEN_COPY.closeChat} />);
    expect(screen.queryByTestId('listening-panel-close')).toBeNull();
    const hide = screen.getByTestId('round-hide');
    expect(hide).toHaveAccessibleName('Hide');
    expect(hide.querySelector('.lucide-chevron-down')).not.toBeNull();
    fireEvent.click(hide);
    expect(onHide).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });
  it('a thread in the call panel: a back arrow always, and × only where the panel can be closed from it (D30: not the Mirror)', () => {
    const closePanel = vi.fn();
    const back = vi.fn();
    const view = render(<ThreadHeader onClose={vi.fn()} onBackToChat={back} inCallPanel={{ closePanel }}>Thread</ThreadHeader>);
    fireEvent.click(screen.getByTestId('thread-back'));
    expect(back).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('call-thread-close'));
    expect(closePanel).toHaveBeenCalledTimes(1);
    view.rerender(<ThreadHeader onClose={vi.fn()} onBackToChat={back} inCallPanel={{}}>Thread</ThreadHeader>);
    expect(screen.getByTestId('thread-back')).toBeInTheDocument();
    expect(screen.queryByTestId('call-thread-close')).toBeNull();
  });
});

describe('D31 and D32: Your Mirror, and the AI words', () => {
  it('nobody transcribing: says so, and offers "Start AI transcription for everyone"', () => {
    const t = transcribe();
    render(<MirrorTab mirror={mirror()} transcribe={t} visible trayHasClarify={false} />);
    expect(screen.getByTestId('call-mirror-cold')).toHaveTextContent(LISTENING_GAME_UI.clarifyNeedsTranscript);
    fireEvent.click(screen.getByRole('button', { name: 'Start AI transcription for everyone' }));
    // P1857 D128: it asks first.
    expect(t.askStart).toHaveBeenCalledTimes(1);
    expect(t.start).not.toHaveBeenCalled();
  });
  // D114: the button comes once the first words are in; until then the tab says it is listening.
  it('D114: transcribing with words in: what Clarify does, in the middle, and Clarify under it', async () => {
    render(<MirrorTab mirror={mirror()} transcribe={transcribe({ on: true })} visible trayHasClarify={false} />);
    await screen.findByTestId('mirror-clarify');
    const ready = screen.getByTestId('call-mirror-ready');
    expect(ready.className).toContain('justify-center');
    const intro = screen.getByTestId('mirror-intro');
    expect(intro).toHaveTextContent(LISTENING_GAME_UI.mirrorIntro);
    expect(intro.compareDocumentPosition(screen.getByTestId('mirror-clarify')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  // D114: the desktop button says Clarify; it says "AI transcribe" only where the server has no Clarify.
  it('D114: the call screen\'s transcribe words say AI; the desktop button says Clarify, "AI transcribe" with no Clarify', () => {
    expect(CALL_SCREEN_COPY.aiTranscribe).toBe('AI transcribe');
    expect(CALL_SCREEN_COPY.transcription).toBe('AI transcription');
    expect(RECORDING_COPY.alsoTranscribe).toBe('Also AI transcribe');
    const view = render(<RoomAskPair slot={null} transcribe={transcribe()} onClarify={vi.fn()} />);
    expect(screen.getByTestId('call-transcribe').textContent).toBe(LISTENING_GAME_UI.clarify);
    view.unmount();
    h.clarify.value = false;
    render(<RoomAskPair slot={null} transcribe={transcribe()} onClarify={vi.fn()} />);
    expect(screen.getByTestId('call-transcribe')).toHaveTextContent('AI transcribe');
  });
});
