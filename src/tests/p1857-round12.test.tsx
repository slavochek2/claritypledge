/**
 * P1857 round 12: D128 (whoever would start AI transcription is asked first, and the others are told), D131 (your own small
 * picture in a watcher's strip carries no name or mark, and More has "Review principle") and D132 (a watcher's sheet stands
 * above the call's buttons). D129 is in p1857-round4-mirror.test.tsx, D130 in p1857-round5-row.test.tsx.
 */
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({
  capture: { value: { phase: 'idle', roomId: null as string | null, conversationId: null as string | null, eventId: null, stopping: false, endMyCapture: vi.fn() } },
}));
vi.mock('@/app/contexts/room-capture-context', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/room-capture-context')>()), useRoomCapture: () => h.capture.value }));
vi.mock('@/app/contexts/call-auto-transcribe', async (orig) => ({ ...(await orig<typeof import('@/app/contexts/call-auto-transcribe')>()), useJoiningByItself: () => false }));

import { useCallTranscribe } from '@/app/components/calls/use-call-transcribe';
import { StartTranscribingDialog } from '@/app/components/calls/StartTranscribingDialog';
import { useTranscribeNotice } from '@/app/components/calls/room/use-transcribe-notice';
import { PEOPLE_SETTLE_MS } from '@/app/components/calls/room/use-people-notices';
import { clearCallNotices, useCallNotices } from '@/app/components/calls/room/call-notices';
import { CallMoreSheet } from '@/app/components/calls/room/CallMoreSheet';
import { CallTileView } from '@/app/components/calls/call-tile';
import { SHEET_FRAME } from '@/app/components/calls/room/room-style';
import { LISTENING_GAME_UI } from '@/app/pages/chat/call/call-listening-copy';
import type { ScreenModel } from '@/app/components/calls/call-screen-model';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

afterEach(() => { cleanup(); vi.useRealTimers(); });
beforeEach(() => {
  clearCallNotices();
  h.capture.value = { ...h.capture.value, phase: 'idle', roomId: null, conversationId: null };
});

const person = (id: string, name: string, isLocal = false) => ({ identity: id, name, isLocal, isSpeaking: false, micMuted: false, video: null });
const ME = person('me', 'Ada Test', true);
const GRACE = person('grace', 'Grace Test');
const CLEO = person('cleo', 'Cleo Test');
/** What the call reads about the chat's transcription: `ids` in the order they started. */
const live = (ids: string[], roomId = 'room-1', starterName = 'Grace Test') =>
  ({ roomId, roomCode: 'code', roomCreatedAt: null, iAmRecording: ids.includes('me'), recordingIds: ids, stoppedIds: [], starterName, recordingCount: ids.length }) as never;

describe('D128: when it asks', () => {
  const model = { conversationId: 'chat-1', chat: null } as unknown as ScreenModel;
  type Over = { muted?: boolean; status?: string; ids?: string[]; tiles?: unknown[] };
  const ctxOf = ({ muted = false, status = 'in-call', ids, tiles = [ME, GRACE] }: Over = {}) =>
    ({ live: ids ? live(ids) : null, call: { muted, status, tiles } }) as unknown as CallContextValue;
  const setup = (over?: Over) => {
    const ask = vi.fn();
    const then = vi.fn();
    const view = renderHook(({ ctx, inCall, count }) => useCallTranscribe(ctx, model, inCall, count), { initialProps: { ctx: ctxOf(over), inCall: true, count: 1 } });
    act(() => view.result.current.onAction(ask));
    return {
      ask, then,
      press: () => act(() => view.result.current.transcribe?.askStart(then)),
      open: () => view.result.current.question.open,
      confirm: () => act(() => view.result.current.question.confirm()),
      cancel: () => act(() => view.result.current.question.cancel()),
      failed: () => view.result.current.transcribe?.failed,
      again: () => act(() => view.result.current.transcribe?.tryAgain()),
      show: (next: Over, count = 1, inCall = true) => view.rerender({ ctx: ctxOf(next), inCall, count }),
    };
  };

  it.each([[false], [true]])('nobody transcribes (muted: %s): the press asks; Start starts it once and then goes on', (muted) => {
    const t = setup({ muted });
    t.press();
    expect(t.open()).toBe(true);
    expect(t.ask).not.toHaveBeenCalled();
    expect(t.then).not.toHaveBeenCalled();
    t.confirm();
    expect(t.open()).toBe(false);
    expect(t.ask).toHaveBeenCalledTimes(1);
    expect(t.then).toHaveBeenCalledTimes(1);
  });

  it('Cancel starts nothing and opens nothing', () => {
    const t = setup();
    t.press();
    t.cancel();
    expect(t.open()).toBe(false);
    t.confirm();
    expect(t.ask).not.toHaveBeenCalled();
    expect(t.then).not.toHaveBeenCalled();
  });

  it('someone else in the call transcribes: it joins without a question', () => {
    const t = setup({ ids: ['grace'] });
    t.press();
    expect(t.open()).toBe(false);
    expect(t.ask).toHaveBeenCalledTimes(1);
    expect(t.then).toHaveBeenCalledTimes(1);
  });

  it('only a chat member outside the call transcribes: nobody in the call does, so it asks', () => {
    const t = setup({ ids: ['outsider'] });
    t.press();
    expect(t.open()).toBe(true);
    expect(t.ask).not.toHaveBeenCalled();
  });

  it('Try again after a start you confirmed: no second question', () => {
    vi.useFakeTimers();
    const t = setup();
    t.press();
    t.confirm();
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(t.failed()).toBe(true);
    t.again();
    expect(t.open()).toBe(false);
    expect(t.ask).toHaveBeenCalledTimes(2);
  });

  it('Try again after a join that failed: joins while they still transcribe; once they stopped it would start it, so it asks', () => {
    vi.useFakeTimers();
    const t = setup({ ids: ['grace'] });
    t.press();
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(t.failed()).toBe(true);
    t.again();
    expect(t.open()).toBe(false);
    expect(t.ask).toHaveBeenCalledTimes(2);
    act(() => { vi.advanceTimersByTime(10_000); });
    t.show({});
    t.again();
    expect(t.open()).toBe(true);
    expect(t.ask).toHaveBeenCalledTimes(2);
  });

  it('someone in the call starts while it is open: it closes, starts and opens nothing, and does not come back', () => {
    const t = setup();
    t.press();
    t.show({ ids: ['grace'] });
    expect(t.open()).toBe(false);
    t.confirm();
    t.show({});
    expect(t.open()).toBe(false);
    expect(t.ask).not.toHaveBeenCalled();
    expect(t.then).not.toHaveBeenCalled();
  });

  it('the call ends while it is open: it closes, and the next call does not bring it back', () => {
    const t = setup();
    t.press();
    t.show({ status: 'leaving' });
    expect(t.open()).toBe(false);
    t.show({}, 2);
    expect(t.open()).toBe(false);
    expect(t.ask).not.toHaveBeenCalled();
  });

  it('another call began in the same render: a question asked in the one before is gone', () => {
    const t = setup();
    t.press();
    t.show({}, 2);
    expect(t.open()).toBe(false);
  });

  it('read for longer than 10 seconds and cancelled: no failed start; not taken 10 seconds after Start: failed', () => {
    vi.useFakeTimers();
    const t = setup();
    t.press();
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(t.failed()).toBe(false);
    t.cancel();
    expect(t.failed()).toBe(false);
    t.press();
    act(() => { vi.advanceTimersByTime(60_000); });
    t.confirm();
    act(() => { vi.advanceTimersByTime(9_999); });
    expect(t.failed()).toBe(false);
    act(() => { vi.advanceTimersByTime(1); });
    expect(t.failed()).toBe(true);
  });

  it('the dialog says the question, Cancel and Start; Escape cancels', () => {
    const question = { open: true, cancel: vi.fn(), confirm: vi.fn() };
    render(<StartTranscribingDialog question={question} />);
    expect(screen.getByRole('dialog', { name: 'Start AI transcription for everyone?' })).toHaveTextContent('Everyone in the call is told. Ask them before you start.');
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(question.confirm).toHaveBeenCalledTimes(1);
    expect(question.cancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(question.cancel).toHaveBeenCalledTimes(2);
  });
});

describe('D128: the others are told', () => {
  type Seen = { l: unknown; tiles?: unknown[]; on?: boolean };
  const watch = (first: Seen) => {
    vi.useFakeTimers();
    const view = renderHook(({ l, tiles = [ME, GRACE], on = true }: Seen) => {
      useTranscribeNotice(l as CallContextValue['live'], tiles as never, on);
      return useCallNotices().map((n) => n.text);
    }, { initialProps: first });
    act(() => { vi.advanceTimersByTime(PEOPLE_SETTLE_MS); });
    return { said: () => view.result.current, now: (next: Seen) => view.rerender(next) };
  };

  it('someone in the call starts: one notice with their first name, once', () => {
    const t = watch({ l: null });
    expect(t.said()).toEqual([]);
    t.now({ l: live(['grace']) });
    t.now({ l: live(['grace', 'me']) });
    expect(t.said()).toEqual(['Grace started AI transcription']);
  });

  it('you started it: nothing, also once the others have joined', () => {
    const t = watch({ l: null });
    t.now({ l: live(['me']) });
    t.now({ l: live(['me', 'grace']) });
    expect(t.said()).toEqual([]);
  });

  it('it ran when you came in: nothing; the next one is told', () => {
    const t = watch({ l: live(['grace']) });
    expect(t.said()).toEqual([]);
    t.now({ l: null });
    t.now({ l: live(['grace'], 'room-2') });
    expect(t.said()).toEqual(['Grace started AI transcription']);
  });

  it('a chat member outside the call transcribes: nobody is named until someone in the call does, and then that person', () => {
    const t = watch({ l: null, tiles: [ME, GRACE, CLEO] });
    t.now({ l: live(['outsider'], 'room-1', 'Outsider Test'), tiles: [ME, GRACE, CLEO] });
    expect(t.said()).toEqual([]);
    t.now({ l: live(['outsider', 'cleo'], 'room-1', 'Outsider Test'), tiles: [ME, GRACE, CLEO] });
    expect(t.said()).toEqual(['Cleo started AI transcription']);
  });

  it('who started leaves the call while the notice shows: it still names them, not the next one who transcribes', () => {
    const t = watch({ l: null, tiles: [ME, GRACE, CLEO] });
    t.now({ l: live(['grace', 'cleo']), tiles: [ME, GRACE, CLEO] });
    t.now({ l: live(['grace', 'cleo']), tiles: [ME, CLEO] });
    expect(t.said()).toEqual(['Grace started AI transcription']);
  });

  it('with no name yet it says "Someone", and the name once it is there', () => {
    const t = watch({ l: null });
    const nameless = [ME, { ...GRACE, name: '' }];
    t.now({ l: live(['grace'], 'room-1', ''), tiles: nameless });
    expect(t.said()).toEqual(['Someone started AI transcription']);
    t.now({ l: live(['grace'], 'room-1', '') });
    expect(t.said()).toEqual(['Grace started AI transcription']);
  });
});

describe('D131: your own small picture, and More', () => {
  const marks = { optedIn: false, optIn: 'undecided', isSelf: true, cardSide: null, isRinging: false, onReviewPrinciple: vi.fn(), notice: null } as const;
  const tile = (over: object = {}) => render(<CallTileView tile={{ ...ME, quality: 'poor', micMuted: true } as never} speakingLabel="Speaking" mutedLabel="Muted" listening={marks as never} small {...over} />);

  it('without its mark it shows no name and no mark, and still the muted microphone and the weak connection', () => {
    tile({ ownOnPhone: true, noMark: true });
    expect(screen.queryByTestId('tile-review-principle')).toBeNull();
    expect(screen.queryByTestId('call-tile-name')).toBeNull();
    expect(screen.getByTestId('call-tile-muted')).toBeInTheDocument();
    expect(screen.getByTestId('connection-bars')).toBeInTheDocument();
  });
  it('control: the one-to-one corner picture keeps its mark', () => {
    tile({ ownOnPhone: true });
    expect(screen.getByTestId('tile-review-principle')).toBeInTheDocument();
  });

  const more = (enabled: boolean, isDesktop: boolean) => {
    const sheets = { open: 'more' as const, show: vi.fn(), close: vi.fn(), hide: vi.fn() };
    const onReviewPrinciple = vi.fn();
    render(<CallMoreSheet ctx={fakeCtx({ call: fakeCall({ status: 'in-call' }) })} transcribe={null} listening={{ enabled, rounds: [], openRounds: [], checksByRound: new Map() } as never} userId="me" authorNames={{}} isDesktop={isDesktop} sheets={sheets} onRecord={vi.fn()} onReviewPrinciple={onReviewPrinciple} onOpenRound={vi.fn()} />);
    return { sheets, onReviewPrinciple };
  };
  it.each([[true], [false]])('More has "Review principle" where the call offers listening (desktop: %s); it closes More and opens it', (isDesktop) => {
    const { sheets, onReviewPrinciple } = more(true, isDesktop);
    const row = screen.getByTestId('more-review-principle');
    expect(row).toHaveTextContent(LISTENING_GAME_UI.reviewPrinciple);
    fireEvent.click(row);
    expect(sheets.close).toHaveBeenCalledTimes(1);
    expect(onReviewPrinciple).toHaveBeenCalledTimes(1);
  });
  it('no such row where the call offers no listening', () => {
    more(false, false);
    expect(screen.queryByTestId('more-review-principle')).toBeNull();
  });
});

describe('D132: a watcher\'s sheet on a phone', () => {
  it('stands above the call\'s buttons, with a least height; measured in e2e/p1857-call-layout.spec.ts', () => {
    const classes = SHEET_FRAME.phoneRound.split(' ');
    expect(classes).toContain('bottom-[var(--tray)]');
    expect(classes).not.toContain('bottom-0');
    expect(classes).toContain('max-h-[max(var(--round-room),11.75rem)]');
  });
});
