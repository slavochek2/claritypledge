/** P1862: whose connection is weak, the record of a call's quality, and your own picture mirrored in every tile. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { RoomEvent } from 'livekit-client';

const h = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: h.track } }));

import { CallNotices } from '@/app/components/calls/CallNotices';
import { ConnectionBars, WeakConnectionSaid } from '@/app/components/calls/ConnectionBars';
import { FloatingCallView } from '@/app/components/calls/CallFloatingWindow';
import { CallStage } from '@/app/components/calls/CallStage';
import { CallTileView } from '@/app/components/calls/call-tile';
import { useReportCallQuality } from '@/app/contexts/use-report-call-quality';
import { ratingOf, steadyWeak, STEADY_MS, type WeakMemory } from '@/lib/calls/connection-rating';
import { QualityReader, QualityRecord } from '@/lib/calls/call-quality-record';
import { ROOM_EVENTS, tilesOf } from '@/lib/calls/call-engine';
import type { CallRoom, CallTile } from '@/lib/calls/call-config';
import type { UseCall } from '@/lib/calls/use-call';
import { fakeCall } from './helpers/p1711-call-fakes';

const video = { attach: vi.fn(), detach: vi.fn() } as unknown as CallTile['video'];
const tile = (over: Partial<CallTile> = {}): CallTile => ({ identity: 'a', name: 'Ann', isLocal: false, isSpeaking: false, micMuted: false, video: null, ...over });

beforeEach(() => { vi.useFakeTimers(); h.track.mockClear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('tiles', () => {
  const view = (t: CallTile, compact = false) => render(
    <CallTileView tile={t} speakingLabel="Speaking" mutedLabel="Muted"
      listening={compact ? ({ hasCard: true, cardSide: 'speaker', compactPinned: true, isSelf: t.isLocal, canSlideUp: false, canSlideDown: false } as never) : undefined} />,
  );

  it.each([false, true])('mirrors your own picture only (compact pair: %s)', (compact) => {
    const mine = view(tile({ isLocal: true, video }), compact);
    expect(mine.getByTestId('call-video').className).toContain('-scale-x-100');
    mine.unmount();
    expect(view(tile({ video }), compact).getByTestId('call-video').className).not.toContain('-scale-x-100');
  });

  it.each([false, true])('shows the bars in the name label (compact pair: %s)', (compact) => {
    const v = view(tile({ quality: 'poor' }), compact);
    expect(v.getByTestId('connection-bars').parentElement).toHaveTextContent('Ann');
  });

  it('carries the engine rating, and refreshes when it changes', () => {
    const p = { identity: 'a', name: 'Ann', isSpeaking: false, connectionQuality: 'poor', getTrackPublication: () => undefined };
    const room = { localParticipant: p, remoteParticipants: new Map() } as unknown as CallRoom;
    expect(tilesOf(room, false)[0]?.quality).toBe('poor');
    expect(ROOM_EVENTS).toContain(RoomEvent.ConnectionQualityChanged);
  });
});

describe('places without a name label', () => {
  const me = tile({ identity: 'me', name: 'Me', isLocal: true, quality: 'good' });
  const ann = tile({ quality: 'poor' });
  const inside = (id: string) => screen.getByTestId(id).querySelectorAll('[data-testid="connection-bars"]').length;
  const all = () => screen.queryAllByTestId('connection-bars').map((b) => b.dataset.quality);

  // P1857 round 11, D122: on a phone your own small picture carries the bars only while they are weak.
  it.each([
    ['both cameras on', { ...ann, video }, { ...me, video }, ['poor']],
    ['the other camera off', ann, { ...me, video }, ['poor']],
    ['both cameras on, mine weak', { ...ann, video }, { ...me, quality: 'lost' as const, video }, ['poor', 'lost']],
    ['my camera off', { ...ann, video }, me, ['poor']],
  ])('one-on-one stage on a phone, %s', (_, them, mine, expected) => {
    const model = { mode: 'direct' as const, conversationId: 'c', name: 'Ann', status: '00:10', direct: true, message: null, chat: undefined };
    render(<CallStage model={model} call={fakeCall({ status: 'in-call', tiles: [mine, them] })} preview={null} onOk={() => {}} />);
    expect(all()).toEqual(expected);
    expect(screen.getAllByTestId('connection-bars').map((b) => b.parentElement?.textContent)).toEqual(expected.map((q) => (q === 'poor' ? 'Ann' : 'Me')));
  });

  it('one-on-one stage on a desktop: your own bars show when good too', () => {
    const model = { mode: 'direct' as const, conversationId: 'c', name: 'Ann', status: '00:10', direct: true, message: null, chat: undefined };
    render(<CallStage isDesktopOverride model={model} call={fakeCall({ status: 'in-call', tiles: [{ ...me, video }, { ...ann, video }] })} preview={null} onOk={() => {}} />);
    expect(all()).toEqual(['poor', 'good']);
  });

  it.each([['on', { ...ann, video }], ['off', ann]])('floating window, their camera %s: one set each', (_, them) => {
    render(<FloatingCallView call={fakeCall({ status: 'in-call', tiles: [{ ...me, video }, them] })} onEnd={vi.fn()} shown={them} />);
    expect(all()).toEqual(['poor', 'good']);
    expect(inside('floating-call-self-view')).toBe(1);
  });
});

describe('ConnectionBars', () => {
  it('draws nothing without a rating', () => {
    expect(render(<><ConnectionBars quality={undefined} /><ConnectionBars quality="unknown" /></>).container).toBeEmptyDOMElement();
    expect(ratingOf('something new')).toBe('unknown');
  });

  it.each([['excellent', 3, 'bg-white'], ['good', 2, 'bg-white'], ['poor', 1, 'bg-blue-400'], ['lost', 0, 'bg-blue-400']] as const)('%s fills %i', (q, n, colour) => {
    render(<ConnectionBars quality={q} />);
    const bars = [...screen.getByRole('img').children];
    expect(bars.filter((b) => b.classList.contains(colour))).toHaveLength(n);
  });
});

describe('P1957: a weak connection is told to a screen reader, never drawn', () => {
  const me = tile({ identity: 'me', name: 'Me', isLocal: true, quality: 'good' });
  const line = () => screen.getByTestId('call-weak-connection-said').textContent;
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it('appears after 6 weak seconds, names the person, and goes after 6 good ones', () => {
    const v = render(<WeakConnectionSaid connected tiles={[me, tile({ quality: 'poor' })]} />);
    wait(STEADY_MS - 100);
    expect(line()).toBe('');
    wait(200);
    expect(line()).toBe("Ann's connection is weak");
    v.rerender(<WeakConnectionSaid connected tiles={[me, tile({ quality: 'good' })]} />);
    wait(STEADY_MS - 100);
    expect(line()).not.toBe('');
    wait(200);
    expect(line()).toBe('');
  });

  it('says yours first, stays quiet while reconnecting, and drops a person who left', () => {
    const weakMe = { ...me, quality: 'lost' as const };
    const v = render(<WeakConnectionSaid connected tiles={[weakMe, tile({ quality: 'poor' })]} />);
    wait(STEADY_MS + 100);
    expect(line()).toBe('Your connection is weak');
    v.rerender(<WeakConnectionSaid connected={false} tiles={[weakMe, tile({ quality: 'poor' })]} />);
    expect(line()).toBe('');
    v.rerender(<WeakConnectionSaid connected tiles={[{ ...me }]} />);
    wait(STEADY_MS + 100);
    expect(line()).toBe('');
  });

  it('a short dip says nothing, re-renders do not restart the wait, and a missing rating clears', () => {
    let m: WeakMemory = new Map();
    const at = (quality: CallTile['quality'], now: number) => { m = steadyWeak(m, [{ identity: 'a', quality }], now).memory; return m.get('a')!.weak; };
    expect(at('poor', 0)).toBe(false);
    expect(at('good', 3000)).toBe(false);
    expect(at('poor', 4000)).toBe(false);
    expect(at('lost', 9000)).toBe(false);
    expect(at('poor', 10_000)).toBe(true);
    expect(at('unknown', 11_000)).toBe(true);
    expect(at('unknown', 17_000)).toBe(false);
  });

  it('the call notices draw nothing for it, however long it lasts; a lost microphone is drawn', () => {
    const people = (quality: CallTile['quality'], over: Partial<UseCall> = {}) => <CallNotices call={fakeCall({ status: 'in-call', tiles: [{ ...me, quality }, tile({ quality })], ...over })} />;
    const v = render(people('good'));
    for (const q of ['poor', 'good', 'lost'] as const) {
      v.rerender(people(q));
      wait(10_000);
      expect([...v.container.children].filter((c) => !c.classList.contains('sr-only'))).toHaveLength(0);
    }
    v.rerender(people('poor', { micLost: true }));
    expect(screen.getByTestId('chat-call-mic-again')).toBeInTheDocument();
  });
});

type Row = Record<string, unknown>;
const stats = (...rows: Row[]) => ({ getStats: async () => new Map(rows.map((r, i) => [String(i), r])) });
const out = (o: Row = {}) => ({ type: 'outbound-rtp', kind: 'video', active: true, framesPerSecond: 12, qualityLimitationReason: 'bandwidth', ...o });
const back = { type: 'remote-inbound-rtp', kind: 'video', fractionLost: 0.28, roundTripTime: 0.2 };
function roomOf(sender: unknown, receiver?: unknown, quality = 'poor') {
  return {
    localParticipant: { connectionQuality: quality, getTrackPublications: () => [{ source: 'camera', isMuted: false, track: { sender } }, { source: 'screen_share', track: { sender: stats(out({ framesPerSecond: 1 })) } }] },
    remoteParticipants: new Map(receiver === null ? [] : [['b', { getTrackPublications: () => [{ source: 'camera', isMuted: false, track: { receiver } }] }]]),
  } as unknown as CallRoom;
}

describe('reading the statistics', () => {
  it('reads the camera, never the shared screen', async () => {
    expect(await new QualityReader().read(roomOf(stats(out(), back)))).toMatchObject({ rating: 'poor', sentFps: 12, sentLoss: 0.28, limitedBy: 'network', roundTripMs: 200 });
  });

  it('a paused picture, or nobody to send it to, is not a slow one', async () => {
    expect(await new QualityReader().read(roomOf(stats(out({ active: false, framesPerSecond: 0 }), back)))).toEqual({ rating: 'poor', receivedFps: undefined, roundTripMs: 200 });
    expect((await new QualityReader().read(roomOf(stats(out()), null))).sentFps).toBeUndefined();
    expect((await new QualityReader().read(roomOf(stats(out({ framesPerSecond: 0 }))))).sentFps).toBe(0);
  });

  it('received loss is what was lost since the last reading', async () => {
    let row: Row = { type: 'inbound-rtp', kind: 'video', id: 'x', packetsReceived: 1000, packetsLost: 500, framesPerSecond: 30 };
    const room = roomOf(stats(), { getStats: async () => new Map([['x', row]]) });
    const reader = new QualityReader();
    expect((await reader.read(room)).receivedLoss).toBeUndefined();
    row = { ...row, packetsReceived: 1090, packetsLost: 510 };
    expect(await reader.read(room)).toMatchObject({ receivedLoss: 0.1, receivedFps: 30 });
  });

  it('a hidden page is not read, and its time is not added to the next reading', async () => {
    let got = 1000;
    const room = roomOf(stats(), { getStats: async () => new Map([['x', { type: 'inbound-rtp', kind: 'video', id: 'x', packetsReceived: (got += 100), packetsLost: got, framesPerSecond: 30 }]]) });
    const reader = new QualityReader();
    await reader.read(room);
    const hidden = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    expect((await reader.read(room)).receivedFps).toBeUndefined();
    hidden.mockRestore();
    expect((await reader.read(room)).receivedLoss).toBeUndefined();
    expect((await reader.read(room)).receivedLoss).toBe(0.5);
  });

  it('no loss counter: received loss is left out, the picture rate is kept', async () => {
    let got = 0;
    const room = roomOf(stats(), { getStats: async () => new Map([['x', { type: 'inbound-rtp', kind: 'video', id: 'x', packetsReceived: (got += 100), framesPerSecond: 30 }]]) });
    const reader = new QualityReader();
    await reader.read(room);
    const second = await reader.read(room);
    expect(second.receivedFps).toBe(30);
    expect(second.receivedLoss).toBeUndefined();
  });

  it('a negative loss (duplicate packets) is no loss', async () => {
    expect((await new QualityReader().read(roomOf(stats(out(), { ...back, fractionLost: -0.1 })))).sentLoss).toBe(0);
  });

  it('a failing read leaves the values out', async () => {
    const bad = { getStats: () => Promise.reject(new Error('gone')) };
    expect(await new QualityReader().read(roomOf(bad, bad))).toEqual({ rating: 'poor', receivedFps: undefined });
  });
});

describe('the record', () => {
  it('adds up time, leaves out what was never measured, and caps a sleep', () => {
    const r = new QualityRecord(0);
    r.add({ rating: 'poor', sentFps: 10, sentLoss: 0.3, limitedBy: 'network' }, 5000);
    r.add({ rating: 'good', sentFps: 20, sentLoss: 0.1 }, 10_000);
    r.add({ rating: 'good' }, 3_600_000);
    expect(r.result(3_600_000)).toEqual({
      call_s: 3600, measured_s: 20, weak_s: 5, sent_fps_avg: 15, sent_low_fps_s: 5, sent_loss_avg_pct: 20, sent_loss_max_pct: 30,
      limited_by_network_s: 5, limited_by_computer_s: 0,
    });
  });

  it('a browser that never says why the picture was held back gets no such numbers', async () => {
    const s = await new QualityReader().read(roomOf(stats(out({ qualityLimitationReason: undefined }))));
    const r = new QualityRecord(0);
    r.add(s, 10_000);
    const result = r.result(10_000)!;
    expect(result).toHaveProperty('sent_low_fps_s', 10);
    expect(result).not.toHaveProperty('limited_by_network_s');
    expect(result).not.toHaveProperty('limited_by_computer_s');
  });

  it('a failed reading is not measured time, for itself or for the next one', () => {
    const r = new QualityRecord(0);
    r.skip(5000);
    r.add({ rating: 'poor' }, 10_000);
    expect(r.result(10_000)).toBeNull();
    r.add({ rating: 'poor' }, 15_000);
    expect(r.result(15_000)).toMatchObject({ measured_s: 10, weak_s: 10 });
  });

  it('says nothing for a call measured under 10 seconds', () => {
    const r = new QualityRecord(0);
    r.add({ rating: 'good' }, 5000);
    expect(r.result(9000)).toBeNull();
  });
});

describe('useReportCallQuality', () => {
  const start = (room: CallRoom) => renderHook(({ status }: { status: UseCall['status'] }) => useReportCallQuality({ status, room: () => room }), { initialProps: { status: 'in-call' as UseCall['status'] } });
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('sends one event when the call ends, numbers only, and one stint covers a reconnect', async () => {
    const v = start(roomOf(stats(out(), back)));
    await pass(11_000);
    v.rerender({ status: 'reconnecting' });
    v.rerender({ status: 'in-call' });
    await pass(5000);
    expect(h.track).not.toHaveBeenCalled();
    v.rerender({ status: 'leaving' });
    v.rerender({ status: 'idle' });
    v.unmount();
    expect(h.track).toHaveBeenCalledTimes(1);
    const [name, props] = h.track.mock.calls[0];
    expect(name).toBe('call_quality');
    expect(props).toMatchObject({ sent_fps_avg: 12, weak_s: 15 });
    expect(Object.values(props).every((x) => typeof x === 'number')).toBe(true);
  });

  it('closing the tab sends it once', async () => {
    const v = start(roomOf(stats(out())));
    await pass(11_000);
    window.dispatchEvent(new Event('pagehide'));
    v.unmount();
    expect(h.track).toHaveBeenCalledTimes(1);
  });

  it('a call that ends while the tab is hidden is sent once, when the tab is shown', async () => {
    const v = start(roomOf(stats(out())));
    await pass(11_000);
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    v.unmount();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(h.track).not.toHaveBeenCalled();
    state.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    state.mockRestore();
    expect(h.track).toHaveBeenCalledTimes(1);
  });

  it('a short call, or a room that throws, sends nothing and breaks nothing', async () => {
    const short = start(roomOf(stats(out())));
    await pass(6000);
    short.unmount();
    const broken = start({ get localParticipant() { throw new Error('gone'); } } as unknown as CallRoom);
    await pass(20_000);
    broken.unmount();
    expect(h.track).not.toHaveBeenCalled();
  });
});
