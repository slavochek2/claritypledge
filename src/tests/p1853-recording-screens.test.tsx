/**
 * P1853: the recording screens say less. The Record panel closes itself, a gray wave replaces the dot, the corner's one
 * wave says in its name what is on, and the chat's Recording row says "Processing video" with a predicted bar.
 */
import { useRef } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  capture: {} as Record<string, unknown>,
  list: vi.fn(),
  ages: vi.fn(),
  poll: null as (() => void) | null,
}));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => h.capture }));
vi.mock('@/app/data/call-recordings', () => ({
  listCallRecordings: (...a: unknown[]) => h.list(...a),
  readJoinAges: (...a: unknown[]) => h.ages(...a),
  signRecordingDownload: vi.fn(),
  deleteRecording: vi.fn(),
}));
vi.mock('@/lib/visible-poll', () => ({ startVisiblePoll: (f: () => void) => { h.poll = f; return () => { h.poll = null; }; } }));

import { CallActivityLabels } from '@/app/components/calls/CallActivityLabels';
import { CallRecordPanel } from '@/app/components/calls/CallRecordPanel';
import { SHRINK_AFTER_MS } from '@/app/components/calls/use-shrink-after';
import { useRecordPanel } from '@/app/components/calls/use-record-panel';
import type { PeopleWiring } from '@/app/components/calls/use-call-screen-actions';
import { RECORDING_COPY } from '@/app/components/calls/recording-copy';
import type { CallRecording } from '@/app/contexts/use-call-recording';
import { CallLineRecordings } from '@/app/pages/chat/call/CallLineRecordings';
import { joinProgress, predictedJoinMs } from '@/app/pages/chat/call/recording-row-model';

const LIVE = { recordingId: 'rec-1', startedBy: 'user-id-1234', starterName: 'Test Person', startedAt: '2026-12-09T10:00:00Z' };
const MIN = 60_000;

function rec(on: boolean, over: Partial<CallRecording> = {}): CallRecording {
  return {
    snapshot: on ? { live: LIVE, mine: { kind: 'recording', recordingId: 'rec-1' } } : { live: null, mine: { kind: 'off' } },
    canRecord: true, onPhone: false, start: vi.fn().mockResolvedValue({ ok: true }), stop: vi.fn().mockResolvedValue(true), ...over,
  };
}
const capturing = (over: Record<string, unknown> = {}) => ({
  open: vi.fn(), stopping: false, phase: 'capturing', roomId: 'r1', conversationId: 'c1', manualPaused: false, inputSilent: false,
  micLost: false, micSwitched: false, tapDown: false, audioStuck: false, pausedForMute: false, subscribeLevel: () => () => undefined,
  reconnectMic: vi.fn(), endMyCapture: vi.fn(), barVisible: true, ...over,
});

beforeEach(() => { h.capture = capturing(); h.list.mockReset(); h.ages.mockReset(); h.poll = null; });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('the Record panel after Start', () => {
  const people = { close: vi.fn(), toggle: vi.fn() } as unknown as PeopleWiring;
  function Screen({ recording, isDesktop }: { recording: CallRecording; isDesktop: boolean }) {
    const root = useRef<HTMLDivElement>(null);
    const panel = useRecordPanel(isDesktop, people, vi.fn(), root);
    return (
      <div ref={root}>
        <button type="button" data-testid="call-more" onClick={panel.show}>more</button>
        <button type="button" data-testid="chat" onClick={panel.hide}>chat</button>
        {panel.open && <CallRecordPanel recording={recording} transcribe={null} onClose={panel.close} asDialog={!isDesktop} />}
      </div>
    );
  }

  it.each([['desktop', true], ['small screen', false]])('%s: closes by itself and focus ends on ⋮', async (_n, isDesktop) => {
    const user = userEvent.setup();
    render(<Screen recording={rec(false)} isDesktop={isDesktop} />);
    await user.click(screen.getByTestId('call-more'));
    await user.click(await screen.findByTestId('record-panel-start'));
    await user.click(await screen.findByTestId('record-start-confirm'));
    await waitFor(() => expect(screen.queryByTestId('record-panel')).toBeNull());
    expect(screen.queryByTestId('record-start-dialog')).toBeNull();
    await waitFor(() => expect(screen.getByTestId('call-more')).toHaveFocus());
  });

  it('desktop: a failed start keeps the panel and the question, with its error', async () => {
    const user = userEvent.setup();
    render(<Screen recording={rec(false, { start: vi.fn().mockResolvedValue({ ok: false, reason: 'failed' }) })} isDesktop />);
    await user.click(screen.getByTestId('call-more'));
    await user.click(await screen.findByTestId('record-panel-start'));
    await user.click(await screen.findByTestId('record-start-confirm'));
    expect(await screen.findByTestId('record-start-failed')).toHaveTextContent(RECORDING_COPY.startFailed);
    expect(screen.getByTestId('record-panel')).toBeInTheDocument();
  });

  it('a start that answers after the person moved to the chat does not take focus from it', async () => {
    const user = userEvent.setup();
    let answer: (v: { ok: true }) => void = () => undefined;
    const start = vi.fn(() => new Promise<{ ok: true }>((r) => { answer = r; }));
    render(<Screen recording={rec(false, { start: start as unknown as CallRecording['start'] })} isDesktop />);
    await user.click(screen.getByTestId('call-more'));
    await user.click(await screen.findByTestId('record-panel-start'));
    await user.click(await screen.findByTestId('record-start-confirm'));
    fireEvent.click(screen.getByTestId('chat'));
    act(() => screen.getByTestId('chat').focus());
    await act(async () => { answer({ ok: true }); await new Promise((r) => setTimeout(r, 5)); });
    expect(screen.getByTestId('call-more')).not.toHaveFocus();
  });
});

describe('one wave, no dot', () => {
  const shrunk = (recording: CallRecording | undefined, barVisible: boolean) => {
    vi.useFakeTimers();
    render(<CallActivityLabels recording={recording} transcribe={null} barVisible={barVisible} onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} />);
    act(() => { vi.advanceTimersByTime(SHRINK_AFTER_MS); });
    return { toggle: screen.getByTestId('call-activity-toggle'), wave: screen.getByTestId('call-activity-wave') };
  };

  it('(founder 2026-12-16) the Recording label is the word alone: no wave, no dot', () => {
    render(<CallActivityLabels recording={rec(true)} transcribe={null} barVisible={false} onOpenRoom={vi.fn()} onStopTranscribing={vi.fn()} />);
    const pill = screen.getByTestId('call-recording-pill');
    expect(pill).toHaveTextContent(/^Recording$/);
    expect(pill.querySelector('i')).toBeNull();
    expect(pill.querySelector('.h-2\\.5')).toBeNull();
    expect(screen.queryByTestId('call-recording-pill-space')).toBeNull();
  });

  it('only under a Transcribing row does the Recording row keep the place of its wave, for the columns', () => {
    shrunk(rec(true), true);
    expect(screen.getByTestId('call-recording-pill-space')).toBeInTheDocument();
  });

  it('another tab transcribes: the row above has no wave, so the Recording row keeps no place for one', () => {
    h.capture = capturing({ phase: 'observing' });
    shrunk(rec(true), true);
    expect(screen.queryByTestId('call-recording-pill-space')).toBeNull();
  });

  it('the corner wave is gray and stands still with reduced motion', () => {
    const bars = [...shrunk(rec(true), false).wave.querySelectorAll('i')];
    expect(bars).toHaveLength(5);
    for (const b of bars) expect(b.className).toMatch(/bg-white\/60.*clarity-wave.*motion-reduce:animate-none/);
  });

  it.each([
    ['both', true, true, {}, 'Transcribing, Recording. Show call activity', 'true'],
    ['recording only', true, false, {}, 'Recording. Show call activity', 'true'],
    ['transcribing only', false, true, {}, 'Transcribing. Show call activity', 'true'],
    ['muted, recording', true, true, { pausedForMute: true }, 'Muted, Recording. Show call activity', 'true'],
    ['muted, not recording', false, true, { pausedForMute: true }, 'Muted. Show call activity', 'false'],
    ['paused, not recording', false, true, { phase: 'paused', manualPaused: true }, 'Paused. Show call activity', 'false'],
    ['stopping, not recording', false, true, { stopping: true }, 'Stopping. Show call activity', 'false'],
  ])('the corner: %s', (_n, recording, bar, capture, name, moving) => {
    h.capture = capturing(capture);
    const { toggle, wave } = shrunk(rec(recording), bar);
    expect(toggle).toHaveAccessibleName(name);
    expect(toggle).toHaveAttribute('title', name);
    expect(wave).toHaveAttribute('data-moving', moving);
    expect(wave.querySelector('i')!.className.includes('clarity-wave')).toBe(moving === 'true');
    expect(screen.getAllByTestId('call-activity-wave')).toHaveLength(1);
  });
});

describe('the prediction', () => {
  it.each([
    ['prod', 90, 1, 144], ['test', 138, 2, 271], ['test', 103, 2, 205], ['fake cameras', 80, 2, 140], ['fake cameras', 31, 2, 108],
  ])('%s, %i s with %i separate videos: within 25%% of the measured %i s', (_n, length, devices, measured) => {
    const predicted = predictedJoinMs(length * 1000, devices) / 1000;
    expect(Math.abs(predicted - measured) / measured).toBeLessThan(0.25);
  });

  it('the bar only grows, slows past the prediction, and never reaches 100', () => {
    const T = 10 * MIN;
    const at = [-5, 0, 2.5, 5, 9.9, 10, 11, 20, 100, 100_000].map((m) => joinProgress(m * MIN, T).percent);
    expect(at).toEqual([0, 0, 22, 45, 89, 90, 90, 94, 98, 98]);
  });

  it('minutes are rounded up, at least 1, and gone past the prediction', () => {
    const T = 10 * MIN;
    expect([0, 0.1, 9, 9.99, 10, 12].map((m) => joinProgress(m * MIN, T).minutesLeft)).toEqual([10, 10, 1, 1, null, null]);
    expect([1, 59, 60, 109].map(RECORDING_COPY.timeLeft)).toEqual(['about 1 min left', 'about 59 min left', 'about 1 h left', 'about 1 h 49 min left']);
  });
});

describe('the chat\'s Recording row while the server joins the video', () => {
  let n = 0;
  // 5 min with 2 devices: predicted 30 s + 0.6 x 5 min x 3 = 9.5 min.
  const row = (over = {}) => ({
    recordingId: 'rec-1', callId: 'call-1', startedAt: '2026-12-09T10:00:00Z', stoppedAt: '2026-12-09T10:05:00Z',
    combineState: 'running', devicesTotal: 2, devicesFinished: 2, outputs: [], canDelete: false, ...over,
  });
  const settle = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const open = async () => {
    render(<CallLineRecordings conversationId={`p1853-${++n}`} callId="call-1" nameOf={() => null} />);
    await settle();
  };
  const poll = async () => { await act(async () => { h.poll?.(); await vi.advanceTimersByTimeAsync(0); }); };
  const bar = () => Number(screen.getByTestId('call-recording-processing-bar').getAttribute('aria-valuenow'));
  beforeEach(() => { vi.useFakeTimers(); });

  it('every device done, join not started: empty bar and the full prediction, with no read of a start', async () => {
    h.list.mockResolvedValue([row({ combineState: 'waiting' })]);
    await open();
    expect(screen.getByText('Processing video')).toBeInTheDocument();
    expect(bar()).toBe(0);
    expect(screen.getByTestId('call-recording-time-left')).toHaveTextContent('about 10 min left');
    expect(h.ages).not.toHaveBeenCalled();
  });

  it('a known start: the bar is where the server\'s clock says, moves by itself, and drops the minutes past the prediction', async () => {
    h.list.mockResolvedValue([row()]);
    h.ages.mockResolvedValue(new Map([['rec-1', 4.75 * MIN]]));
    await open();
    expect(bar()).toBe(45);
    expect(screen.getByTestId('call-recording-time-left')).toHaveTextContent('about 5 min left');
    await act(async () => { await vi.advanceTimersByTimeAsync(MIN); });
    expect(bar()).toBeGreaterThan(50);
    expect(h.list).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(10 * MIN); });
    expect(screen.queryByTestId('call-recording-time-left')).toBeNull();
    expect(bar()).toBeGreaterThanOrEqual(90);
    expect(bar()).toBeLessThan(100);
  });

  it('a start that cannot be read: the title alone, and no second try before 5 minutes', async () => {
    h.list.mockResolvedValue([row()]);
    h.ages.mockResolvedValue(null);
    await open();
    expect(screen.getByText('Processing video')).toBeInTheDocument();
    expect(screen.queryByTestId('call-recording-processing-bar')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(4 * MIN); });
    await poll();
    expect(h.ages).toHaveBeenCalledTimes(1);
    h.ages.mockResolvedValue(new Map([['rec-1', 5 * MIN]]));
    await act(async () => { await vi.advanceTimersByTimeAsync(MIN); });
    await poll();
    expect(h.ages).toHaveBeenCalledTimes(2);
    expect(bar()).toBeGreaterThan(40);
  });

  it('a chat opened in a hidden tab asks for no start until the tab is shown', async () => {
    const tab = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    h.list.mockResolvedValue([row()]);
    h.ages.mockResolvedValue(new Map([['rec-1', 4.75 * MIN]]));
    await open();
    expect(h.ages).not.toHaveBeenCalled();
    tab.mockRestore();
    await poll(); // what the poll does the moment the tab is shown
    expect(h.ages).toHaveBeenCalledTimes(1);
    expect(bar()).toBe(45);
  });

  it('a join that failed and runs again starts its bar again', async () => {
    h.list.mockResolvedValueOnce([row()]);
    h.ages.mockResolvedValueOnce(new Map([['rec-1', 9 * MIN]]));
    await open();
    expect(bar()).toBe(85);
    h.list.mockResolvedValueOnce([row({ combineState: 'waiting' })]);
    await poll();
    expect(bar()).toBe(0);
    h.list.mockResolvedValueOnce([row()]);
    h.ages.mockResolvedValueOnce(new Map([['rec-1', 0]]));
    await poll();
    expect(h.ages).toHaveBeenCalledTimes(2);
    expect(bar()).toBe(0);
  });

  it('a second recording that starts being joined is asked about at once; after that both wait 5 minutes', async () => {
    const second = { recordingId: 'rec-2', startedAt: '2026-12-09T10:06:00Z', stoppedAt: '2026-12-09T10:11:00Z' };
    h.list.mockResolvedValueOnce([row(), row({ ...second, combineState: 'waiting' })]);
    h.ages.mockResolvedValueOnce(new Map([['rec-1', 4.75 * MIN]]));
    await open();
    expect(h.ages).toHaveBeenCalledTimes(1);
    h.list.mockResolvedValue([row(), row(second)]);
    h.ages.mockResolvedValue(new Map([['rec-1', 4.75 * MIN], ['rec-2', 0]]));
    await poll();
    expect(h.ages).toHaveBeenLastCalledWith(['rec-1', 'rec-2']);
    expect(screen.getAllByTestId('call-recording-processing-bar').map((b) => Number(b.getAttribute('aria-valuenow')))).toEqual([45, 0]);
    await poll();
    expect(h.ages).toHaveBeenCalledTimes(2);
  });

  it('a start that answers after the video is ready changes nothing; the row is Download', async () => {
    let answer: (v: Map<string, number>) => void = () => undefined;
    h.list.mockResolvedValueOnce([row()]);
    h.ages.mockReturnValueOnce(new Promise((r) => { answer = r; }));
    await open();
    h.list.mockResolvedValueOnce([row({ combineState: 'done', outputs: [{ kind: 'combined', index: 0, bytes: 1 }] })]);
    await poll();
    await act(async () => { answer(new Map([['rec-1', MIN]])); await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByTestId('call-recording-download')).toBeInTheDocument();
    expect(screen.queryByTestId('call-recording-processing')).toBeNull();
  });
});
