/**
 * P1799: consent surfaces of studio recording: the notice before joining a recording call, the sign-out question while
 * recorded video is still uploading, and the recorder's CPU-pressure step down to 720p.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const h = vi.hoisted(() => ({
  getLive: vi.fn(),
  getTranscription: vi.fn(),
}));
vi.mock('@/app/data/call-recordings', () => ({
  getLiveRecording: (...a: unknown[]) => h.getLive(...a),
}));
vi.mock('@/app/data/chat-live-transcription', () => ({
  getChatLiveTranscription: (...a: unknown[]) => h.getTranscription(...a),
}));

import { useRecordingJoinNotice } from '@/app/contexts/use-recording-join-notice';
import { RecordingJoinNotice, RecordingSignOutQuestion } from '@/app/components/calls/RecordingNoticeDialogs';
import { askBeforeSignOut, signOutAgreed } from '@/app/data/before-sign-out';
import {
  RecordingController, COUNTDOWN_MS, RECORDING_CAMERA_CONSTRAINTS_720, type RecordingApi,
} from '@/lib/recording/recording-controller';
import type { RecorderLike } from '@/lib/recording/device-recorder';
import { FinishLedger } from '@/lib/recording/finish-ledger';
import { SegmentStore } from '@/lib/recording/segment-store';
import type { RecorderFormat } from '@/lib/recording/recorder-format';

const LIVE = { recordingId: 'rec-1', startedBy: 'user-id-1234', starterName: 'Test Person', startedAt: '2026-12-09T10:00:00Z' };

beforeEach(() => {
  h.getLive.mockReset();
  h.getTranscription.mockReset();
});
afterEach(() => cleanup());

// ── 1. useRecordingJoinNotice ────────────────────────────────────────────────

describe('useRecordingJoinNotice', () => {
  it('no live recording: confirm resolves true and nothing is asked', async () => {
    h.getLive.mockResolvedValue(null);
    const { result } = renderHook(() => useRecordingJoinNotice());
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.confirm('conv-1'); });
    expect(ok).toBe(true);
    expect(result.current.ask).toBeNull();
  });

  it('a failed read lets the join go ahead', async () => {
    h.getLive.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useRecordingJoinNotice());
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.confirm('conv-1'); });
    expect(ok).toBe(true);
    expect(result.current.ask).toBeNull();
  });

  it('(review r3) both reads start together: a slow transcription read does not wait behind the recording read', async () => {
    // The recording read answers only once the transcription read has started: read one after the other, the question
    // could not appear before the 3 s limit gave up on the recording read (and let the join go ahead unasked).
    let started!: () => void;
    const transcriptionStarted = new Promise<void>((r) => { started = r; });
    h.getLive.mockImplementation(async () => { await transcriptionStarted; return LIVE; });
    h.getTranscription.mockImplementation(async () => { started(); return null; });
    const { result } = renderHook(() => useRecordingJoinNotice());
    await act(async () => { void result.current.confirm('conv-1'); });
    await waitFor(() => expect(result.current.ask).toEqual({ transcribed: false }), { timeout: 1000 });
    act(() => result.current.answer(false));
  });

  it('live recording without transcription asks {transcribed:false}; Join resolves true, Leave resolves false', async () => {
    h.getLive.mockResolvedValue(LIVE);
    h.getTranscription.mockResolvedValue(null);
    const { result } = renderHook(() => useRecordingJoinNotice());

    let first!: Promise<boolean>;
    act(() => { first = result.current.confirm('conv-1'); });
    await waitFor(() => expect(result.current.ask).toEqual({ transcribed: false }));
    act(() => result.current.answer(true));
    await expect(first).resolves.toBe(true);
    expect(result.current.ask).toBeNull();

    let second!: Promise<boolean>;
    act(() => { second = result.current.confirm('conv-1'); });
    await waitFor(() => expect(result.current.ask).toEqual({ transcribed: false }));
    act(() => result.current.answer(false));
    await expect(second).resolves.toBe(false);
    expect(result.current.ask).toBeNull();
  });

  it('live recording with transcription asks {transcribed:true}', async () => {
    h.getLive.mockResolvedValue(LIVE);
    h.getTranscription.mockResolvedValue({ id: 'tr-1' });
    const { result } = renderHook(() => useRecordingJoinNotice());
    act(() => { void result.current.confirm('conv-1'); });
    await waitFor(() => expect(result.current.ask).toEqual({ transcribed: true }));
  });

  it('a second confirm before answering: the first resolves false, the second waits for the answer', async () => {
    h.getLive.mockResolvedValue(LIVE);
    h.getTranscription.mockResolvedValue(null);
    const { result } = renderHook(() => useRecordingJoinNotice());

    let first!: Promise<boolean>;
    let second!: Promise<boolean>;
    act(() => { first = result.current.confirm('conv-1'); });
    await waitFor(() => expect(result.current.ask).not.toBeNull());
    act(() => { second = result.current.confirm('conv-1'); });
    await expect(first).resolves.toBe(false);

    let secondSettled = false;
    void second.then(() => { secondSettled = true; });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    expect(secondSettled).toBe(false);

    act(() => result.current.answer(true));
    await expect(second).resolves.toBe(true);
  });

  it('a late read of a press that no longer counts asks nothing and leaves the newer question open', async () => {
    let lateRead!: (v: unknown) => void;
    h.getLive.mockImplementationOnce(() => new Promise((r) => { lateRead = r; })).mockResolvedValue(LIVE);
    h.getTranscription.mockResolvedValue(null);
    const { result } = renderHook(() => useRecordingJoinNotice());
    let older!: Promise<boolean>;
    let newer!: Promise<boolean>;
    let olderCounts = true;
    act(() => { older = result.current.confirm('conv-1', () => olderCounts); });
    olderCounts = false;
    act(() => { newer = result.current.confirm('conv-2'); });
    await waitFor(() => expect(result.current.ask).not.toBeNull());
    await act(async () => { lateRead(LIVE); await expect(older).resolves.toBe(false); });
    expect(result.current.ask).not.toBeNull();
    act(() => result.current.answer(true));
    await expect(newer).resolves.toBe(true); // Join answers the press the person sees
  });

  it('(review r8) a newer press into a call nobody records closes the older question: it must not stay over that call', async () => {
    h.getLive.mockResolvedValueOnce(LIVE).mockResolvedValueOnce(null);
    h.getTranscription.mockResolvedValue(null);
    const { result } = renderHook(() => useRecordingJoinNotice());
    let older!: Promise<boolean>;
    act(() => { older = result.current.confirm('conv-1'); });
    await waitFor(() => expect(result.current.ask).not.toBeNull());
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.confirm('conv-2'); }); // e.g. Accept on an incoming call
    expect(ok).toBe(true);
    expect(result.current.ask).toBeNull();
    await expect(older).resolves.toBe(false);
  });

  it('unmounting while asking resolves false', async () => {
    h.getLive.mockResolvedValue(LIVE);
    h.getTranscription.mockResolvedValue(null);
    const { result, unmount } = renderHook(() => useRecordingJoinNotice());
    let p!: Promise<boolean>;
    act(() => { p = result.current.confirm('conv-1'); });
    await waitFor(() => expect(result.current.ask).not.toBeNull());
    unmount();
    await expect(p).resolves.toBe(false);
  });
});

// ── 2. RecordingJoinNotice ───────────────────────────────────────────────────

describe('RecordingJoinNotice', () => {
  it('renders nothing when there is no question', () => {
    render(<RecordingJoinNotice ask={null} onPhone={false} onAnswer={vi.fn()} />);
    expect(screen.queryByText(/This call is being recorded/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Join' })).toBeNull();
  });

  it('asks with Join and Leave; Join answers true, Leave answers false', async () => {
    const onAnswer = vi.fn();
    render(<RecordingJoinNotice ask={{ transcribed: false }} onPhone={false} onAnswer={onAnswer} />);
    expect(screen.getByText('This call is being recorded')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Join' }));
    expect(onAnswer).toHaveBeenLastCalledWith(true);
    await userEvent.click(screen.getByRole('button', { name: 'Leave' }));
    expect(onAnswer).toHaveBeenLastCalledWith(false);
  });

  it('says "and transcribed" when the call is transcribed', () => {
    render(<RecordingJoinNotice ask={{ transcribed: true }} onPhone={false} onAnswer={vi.fn()} />);
    expect(screen.getByText('This call is being recorded and transcribed')).toBeTruthy();
  });

  it('adds "This phone is not recorded" only on a phone', () => {
    const { unmount } = render(<RecordingJoinNotice ask={{ transcribed: false }} onPhone onAnswer={vi.fn()} />);
    expect(screen.getByText('This phone is not recorded')).toBeTruthy();
    unmount();
    render(<RecordingJoinNotice ask={{ transcribed: false }} onPhone={false} onAnswer={vi.fn()} />);
    expect(screen.queryByText('This phone is not recorded')).toBeNull();
  });

  it('P1809 D14: a guest on a computer is told their device is not recorded', () => {
    render(<RecordingJoinNotice ask={{ transcribed: false }} onPhone={false} held onAnswer={vi.fn()} />);
    expect(screen.getByText('This call is being recorded')).toBeInTheDocument();
    expect(screen.getByText('Not recorded on this device')).toBeInTheDocument();
  });
});

// ── 3. signOutAgreed ─────────────────────────────────────────────────────────

describe('signOutAgreed', () => {
  const removers: Array<() => void> = [];
  const register = (q: () => Promise<boolean>) => { removers.push(askBeforeSignOut(q)); };
  afterEach(() => { while (removers.length) removers.pop()!(); });

  it('true with no questions', async () => {
    await expect(signOutAgreed()).resolves.toBe(true);
  });

  it('true when a question answers yes', async () => {
    register(() => Promise.resolve(true));
    await expect(signOutAgreed()).resolves.toBe(true);
  });

  it('false when a question answers no', async () => {
    register(() => Promise.resolve(false));
    await expect(signOutAgreed()).resolves.toBe(false);
  });

  it('false when a question rejects', async () => {
    register(() => Promise.reject(new Error('boom')));
    await expect(signOutAgreed()).resolves.toBe(false);
  });

  it('the returned function unregisters the question', async () => {
    const remove = askBeforeSignOut(() => Promise.resolve(false));
    await expect(signOutAgreed()).resolves.toBe(false);
    remove();
    await expect(signOutAgreed()).resolves.toBe(true);
  });
});

// ── 4. RecordingSignOutQuestion ──────────────────────────────────────────────

describe('RecordingSignOutQuestion', () => {
  it('with nothing pending, sign-out is agreed and no dialog shows', async () => {
    render(<RecordingSignOutQuestion pending={false} />);
    await expect(signOutAgreed()).resolves.toBe(true);
    expect(screen.queryByText('Your recording is still uploading')).toBeNull();
  });

  it('with video pending, asks; Keep uploading resolves false', async () => {
    render(<RecordingSignOutQuestion pending />);
    let p!: Promise<boolean>;
    act(() => { p = signOutAgreed(); });
    expect(await screen.findByText('Your recording is still uploading')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Keep uploading' }));
    await expect(p).resolves.toBe(false);
    await waitFor(() => expect(screen.queryByText('Your recording is still uploading')).toBeNull());
  });

  it('says signing out loses part when some of it is only in memory', async () => {
    render(<RecordingSignOutQuestion pending unsaved />);
    let p!: Promise<boolean>;
    act(() => { p = signOutAgreed(); });
    expect(await screen.findByText(/signing out now would lose part of your recording/)).toBeTruthy();
    expect(screen.queryByText(/finishes uploading the next time/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Keep uploading' }));
    await expect(p).resolves.toBe(false);
  });

  it('with video pending, Sign out resolves true', async () => {
    render(<RecordingSignOutQuestion pending />);
    let p!: Promise<boolean>;
    act(() => { p = signOutAgreed(); });
    await screen.findByText('Your recording is still uploading');
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await expect(p).resolves.toBe(true);
  });

  it('unmounting unregisters the question', async () => {
    const { unmount } = render(<RecordingSignOutQuestion pending />);
    unmount();
    await expect(signOutAgreed()).resolves.toBe(true);
    expect(screen.queryByText('Your recording is still uploading')).toBeNull();
  });
});

// ── 5. RecordingController.cpuPressure ───────────────────────────────────────

const FORMAT: RecorderFormat = { video: 'video/webm;codecs=vp9,opus', audio: 'audio/webm;codecs=opus', container: 'webm' };

class FakeTrack {
  stop = vi.fn();
  readyState: 'live' | 'ended' = 'live';
  /** Stands in for the call's resize too (call-camera-size.ts has its own test, p1799-camera-size). */
  applyConstraints = vi.fn(async () => true);
  getConstraints = () => ({});
  getSettings = () => ({ height: 720 });
  constructor(public kind: 'audio' | 'video') {}
  clone = () => new FakeTrack(this.kind);
  addEventListener(): void { /* not needed */ }
}

class FakeMediaStream {
  constructor(private readonly tracks: FakeTrack[] = []) {}
  getAudioTracks = () => this.tracks.filter((t) => t.kind === 'audio');
  getVideoTracks = () => this.tracks.filter((t) => t.kind === 'video');
  getTracks = () => [...this.tracks];
}

class FakeRecorder implements RecorderLike {
  state: 'inactive' | 'recording' | 'paused' = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  constructor(public stream: FakeMediaStream, public options: Record<string, unknown>) {}
  start(): void { this.state = 'recording'; }
  stop(): void { this.state = 'inactive'; this.onstop?.(); }
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 8; i++) await new Promise((r) => setTimeout(r, 0));
};

describe('RecordingController.cpuPressure', () => {
  let realMediaStream: unknown;
  beforeEach(() => {
    realMediaStream = (globalThis as { MediaStream?: unknown }).MediaStream;
    (globalThis as { MediaStream?: unknown }).MediaStream = FakeMediaStream;
  });
  afterEach(() => {
    (globalThis as { MediaStream?: unknown }).MediaStream = realMediaStream;
  });

  async function recording() {
    const storageMap = new Map<string, string>();
    const storage = { getItem: (k: string) => storageMap.get(k) ?? null, setItem: (k: string, v: string) => { storageMap.set(k, v); } };
    const api = {
      getLive: vi.fn(async () => ({ recordingId: 'rec-1', startedBy: 'user-id-5678', starterName: 'Starter', startedAt: '2026-01-01T00:00:00Z', iRecord: false })),
      start: vi.fn(async () => ({ ok: true as const, recordingId: 'rec-1' })),
      join: vi.fn(async () => ({ ok: true as const, nextAvSpan: 0, nextAudioSpan: 0 })),
      stop: vi.fn(async () => undefined),
      present: vi.fn(async () => true),
      startSpan: vi.fn(async () => true),
      serverNowMs: vi.fn(async () => 1_000_000),
    };
    const timers: Array<{ fn: () => void; ms: number; cleared: boolean; fired: boolean }> = [];
    const gainNode = { gain: { value: 1 }, connect: vi.fn(), disconnect: vi.fn() };
    const ctx = {
      state: 'running',
      resume: vi.fn(async () => undefined),
      close: vi.fn(async () => undefined),
      createGain: vi.fn(() => gainNode),
      createMediaStreamDestination: vi.fn(() => ({ stream: new FakeMediaStream([new FakeTrack('audio')]) })),
      createMediaStreamSource: vi.fn(() => ({ connect: vi.fn(), disconnect: vi.fn() })),
    };
    const ctrl = new RecordingController({
      userId: 'user-id-1234', conversationId: 'conv-1', deviceId: 'dev-1', label: 'laptop',
      onPhone: false, format: FORMAT,
      api: api as unknown as RecordingApi,
      store: new SegmentStore(null),
      ledger: new FinishLedger('user-id-1234', storage, () => 1),
      stored: vi.fn(),
      createRecorder: vi.fn((s: unknown, o: Record<string, unknown>) => new FakeRecorder(s as FakeMediaStream, o)) as never,
      createAudioContext: () => ctx as unknown as AudioContext,
      onChange: () => undefined,
      setTimer: (fn: () => void, ms: number) => {
        const t = { fn, ms, cleared: false, fired: false };
        timers.push(t);
        return t;
      },
      clearTimer: (t: unknown) => { (t as { cleared: boolean }).cleared = true; },
      now: () => 5000,
    });
    ctrl.mic(new FakeTrack('audio') as unknown as MediaStreamTrack);
    await ctrl.refresh();
    const t = timers.find((x) => x.ms === COUNTDOWN_MS && !x.cleared && !x.fired);
    if (!t) throw new Error('no countdown timer');
    t.fired = true;
    t.fn();
    await flush();
    expect(ctrl.snapshot().mine.kind).toBe('recording');
    return ctrl;
  }

  const camera = () => new FakeTrack('video');
  const asTrack = (t: FakeTrack) => t as unknown as MediaStreamTrack;

  it('under pressure with the camera on, the source drops to 1280x720 once', async () => {
    const ctrl = await recording();
    const cam = camera();
    ctrl.camera(asTrack(cam), cam.applyConstraints);
    await flush();
    cam.applyConstraints.mockClear();

    ctrl.cpuPressure(true);
    expect(cam.applyConstraints).toHaveBeenCalledTimes(1);
    const arg = cam.applyConstraints.mock.calls[0] as unknown as [MediaTrackConstraints];
    expect(arg[0]).toMatchObject(RECORDING_CAMERA_CONSTRAINTS_720);
    expect(JSON.stringify(arg[0])).toContain('1280');
    expect(JSON.stringify(arg[0])).toContain('720');

    ctrl.cpuPressure(true);
    expect(cam.applyConstraints).toHaveBeenCalledTimes(1);
  });

  it('cpuPressure(false) never touches the camera', async () => {
    const ctrl = await recording();
    const cam = camera();
    ctrl.camera(asTrack(cam), cam.applyConstraints);
    await flush();
    cam.applyConstraints.mockClear();
    ctrl.cpuPressure(false);
    expect(cam.applyConstraints).not.toHaveBeenCalled();
  });

  it('a camera turned on after the pressure is raised to 720, not 1080', async () => {
    const ctrl = await recording();
    ctrl.cpuPressure(true);
    const cam = camera();
    ctrl.camera(asTrack(cam), cam.applyConstraints);
    await flush();
    expect(cam.applyConstraints).toHaveBeenCalledTimes(1);
    const arg = cam.applyConstraints.mock.calls[0] as unknown as [MediaTrackConstraints];
    expect(arg[0]).toMatchObject(RECORDING_CAMERA_CONSTRAINTS_720);
  });
});
