/**
 * P1799: the recording nudge over the call's data channel, and the uplink read for the upload queue's pacing.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { sendRecordingNudge, onRecordingNudge, RECORDING_TOPIC, NUDGE_MIN_GAP_MS } from '@/lib/calls/call-signal';
import { cpuLimitedIn, outgoingEstimate, readUplink } from '@/lib/calls/call-uplink';
import type { CallRoom } from '@/lib/calls/call-config';

type Handler = (payload: Uint8Array, who: unknown, kind: unknown, topic?: string) => void;

function fakeDataRoom(publishData: () => Promise<void> = () => Promise.resolve()) {
  const handlers = new Set<Handler>();
  const room = {
    localParticipant: { publishData: vi.fn(publishData) },
    on: vi.fn((_e: string, h: Handler) => { handlers.add(h); }),
    off: vi.fn((_e: string, h: Handler) => { handlers.delete(h); }),
  };
  const emit = (topic?: string) => handlers.forEach((h) => h(new Uint8Array([1]), null, null, topic));
  return { room: room as unknown as CallRoom, raw: room, handlers, emit };
}

afterEach(() => { vi.useRealTimers(); });

describe('sendRecordingNudge', () => {
  it('resolves with no room', async () => {
    await expect(sendRecordingNudge(null)).resolves.toBeUndefined();
  });

  it('publishes a byte on the recording topic, reliably', async () => {
    const f = fakeDataRoom();
    await sendRecordingNudge(f.room);
    expect(f.raw.localParticipant.publishData).toHaveBeenCalledTimes(1);
    const [data, opts] = f.raw.localParticipant.publishData.mock.calls[0] as unknown as [Uint8Array, unknown];
    expect(data).toBeInstanceOf(Uint8Array);
    expect(opts).toEqual({ reliable: true, topic: 'cp.recording' });
    expect(RECORDING_TOPIC).toBe('cp.recording');
  });

  it('does not throw when publishing fails', async () => {
    const f = fakeDataRoom(() => Promise.reject(new Error('channel closed')));
    await expect(sendRecordingNudge(f.room)).resolves.toBeUndefined();
  });
});

describe('onRecordingNudge', () => {
  it('returns a harmless unsubscribe with no room', () => {
    expect(() => onRecordingNudge(null, vi.fn())()).not.toThrow();
  });

  it('ignores other topics and looks once for the recording topic', () => {
    const f = fakeDataRoom();
    const look = vi.fn();
    onRecordingNudge(f.room, look, () => 10_000);
    f.emit('something.else');
    f.emit(undefined);
    expect(look).not.toHaveBeenCalled();
    f.emit('cp.recording');
    expect(look).toHaveBeenCalledTimes(1);
  });

  it('a second nudge inside the gap is delivered once the gap ends, not dropped', () => {
    vi.useFakeTimers();
    let t = 10_000;
    const f = fakeDataRoom();
    const look = vi.fn();
    onRecordingNudge(f.room, look, () => t);
    f.emit('cp.recording');
    expect(look).toHaveBeenCalledTimes(1);
    t += 500;
    f.emit('cp.recording');
    expect(look).toHaveBeenCalledTimes(1);
    t += NUDGE_MIN_GAP_MS;
    vi.advanceTimersByTime(NUDGE_MIN_GAP_MS - 500);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('several nudges inside the gap produce exactly one trailing look', () => {
    vi.useFakeTimers();
    let t = 10_000;
    const f = fakeDataRoom();
    const look = vi.fn();
    onRecordingNudge(f.room, look, () => t);
    f.emit('cp.recording');
    t += 100;
    f.emit('cp.recording');
    f.emit('cp.recording');
    f.emit('cp.recording');
    t += NUDGE_MIN_GAP_MS;
    vi.advanceTimersByTime(NUDGE_MIN_GAP_MS * 2);
    expect(look).toHaveBeenCalledTimes(2);
  });

  it('the unsubscribe removes the handler and cancels a pending look', () => {
    vi.useFakeTimers();
    let t = 10_000;
    const f = fakeDataRoom();
    const look = vi.fn();
    const off = onRecordingNudge(f.room, look, () => t);
    f.emit('cp.recording');
    t += 100;
    f.emit('cp.recording');
    off();
    expect(f.handlers.size).toBe(0);
    vi.advanceTimersByTime(NUDGE_MIN_GAP_MS * 2);
    expect(look).toHaveBeenCalledTimes(1);
  });
});

const pair = (over: Record<string, unknown>) => ({ type: 'candidate-pair', state: 'succeeded', nominated: true, ...over });

describe('outgoingEstimate', () => {
  it('picks availableOutgoingBitrate of a succeeded nominated pair from a Map', () => {
    const report = new Map<string, unknown>([
      ['a', { type: 'inbound-rtp' }],
      ['b', pair({ availableOutgoingBitrate: 5e6 })],
    ]);
    expect(outgoingEstimate(report)).toBe(5e6);
  });

  it('ignores a failed pair and pairs without the field', () => {
    const report = new Map<string, unknown>([
      ['a', pair({ state: 'failed', availableOutgoingBitrate: 9e6 })],
      ['b', pair({})],
    ]);
    expect(outgoingEstimate(report)).toBeNull();
  });

  it('returns null for an empty report', () => {
    expect(outgoingEstimate(new Map())).toBeNull();
  });
});

describe('readUplink', () => {
  it('is null with no room', async () => {
    expect(await readUplink(null)).toBeNull();
  });

  function roomWith(quality: string, report: Map<string, unknown>): CallRoom {
    return {
      localParticipant: {
        connectionQuality: quality,
        getTrackPublications: () => [{ track: { sender: { getStats: () => Promise.resolve(report) } } }],
      },
    } as unknown as CallRoom;
  }

  it('reads the quality and the estimate of a published track', async () => {
    const report = new Map<string, unknown>([['p', pair({ availableOutgoingBitrate: 9e6 })]]);
    expect(await readUplink(roomWith('good', report))).toEqual({ quality: 'good', estimateBps: 9e6, cpuLimited: false });
  });

  it('maps an unknown quality string to unknown', async () => {
    expect(await readUplink(roomWith('wonderful', new Map()))).toEqual({ quality: 'unknown', estimateBps: null, cpuLimited: false });
  });

  it('P1799 §2: says the call is CPU-limited when its outbound video reports it', async () => {
    const report = new Map<string, unknown>([
      ['p', pair({ availableOutgoingBitrate: 9e6 })],
      ['o', { type: 'outbound-rtp', kind: 'video', qualityLimitationReason: 'cpu' }],
    ]);
    expect((await readUplink(roomWith('good', report)))?.cpuLimited).toBe(true);
    const bw = new Map<string, unknown>([['o', { type: 'outbound-rtp', kind: 'video', qualityLimitationReason: 'bandwidth' }]]);
    expect((await readUplink(roomWith('good', bw)))?.cpuLimited).toBe(false);
  });
});

describe('cpuLimitedIn (spec §2; review r1, Gemini 2)', () => {
  const rep = (...stats: object[]) => ({ forEach: (cb: (v: unknown) => void) => stats.forEach(cb) });
  const video = (o: object) => ({ type: 'outbound-rtp', kind: 'video', ...o });
  it('the CPU named as the limit counts', () => {
    expect(cpuLimitedIn(rep(video({ qualityLimitationReason: 'cpu', framesPerSecond: 30 })))).toBe(true);
  });
  it('a sent frame rate under 15 counts unless bandwidth is the limit', () => {
    expect(cpuLimitedIn(rep(video({ qualityLimitationReason: 'none', framesPerSecond: 12 })))).toBe(true);
    expect(cpuLimitedIn(rep(video({ framesPerSecond: 14.9 })))).toBe(true);
    expect(cpuLimitedIn(rep(video({ qualityLimitationReason: 'bandwidth', framesPerSecond: 8 })))).toBe(false);
  });
  it('15 fps and above, a paused stream (0 fps) and audio never count', () => {
    expect(cpuLimitedIn(rep(video({ qualityLimitationReason: 'none', framesPerSecond: 15 })))).toBe(false);
    expect(cpuLimitedIn(rep(video({ qualityLimitationReason: 'none', framesPerSecond: 0 })))).toBe(false);
    expect(cpuLimitedIn(rep({ type: 'outbound-rtp', kind: 'audio', framesPerSecond: 3 }))).toBe(false);
  });
});
