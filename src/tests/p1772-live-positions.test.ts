/**
 * P1772: the live positions store. One kind of read (every position on a batch of points, one query, one snapshot), made once the channel
 * covering the points has joined; a change reads the point again once per window; a removal of a known row (anyone's) reads again, an
 * unknown one only while a read is in flight; responses apply in order; a failed read leaves the row out; nothing is kept for a point no
 * card shows; a hidden tab holds no channel and makes no request, and reads once when shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type On = { change: (p: string) => void; remove: (id: string) => void; state: (s: 'joined' | 'rejoined' | 'failed') => void };
const svc = vi.hoisted(() => ({
  readLivePoints: vi.fn(),
  channels: [] as { ids: readonly string[]; on: On; stopped: boolean }[],
}));
vi.mock('@/app/data/live-point-positions-service', () => ({
  readLivePoints: svc.readLivePoints,
  subscribeToPositions: (ids: readonly string[], on: On) => {
    const e = { ids, on, stopped: false };
    svc.channels.push(e);
    return () => { e.stopped = true; };
  },
}));

import { LIVE_REREAD_DELAY_MS, livePointPositions } from '@/app/data/live-point-positions';

const row = (pointId: string, userId: string, position: string | null = 'agree', id = `row-${pointId}-${userId}`) => ({
  id, pointId, userId, position, userName: `Name ${userId}`, userAvatarUrl: undefined, userAvatarColor: undefined, userHasPledged: false, createdAt: '', updatedAt: '',
});
type Row = ReturnType<typeof row>;
const counts = (agree: number) => ({ strongly_disagree: 0, disagree: 0, somewhat_disagree: 0, unsure: 0, somewhat_agree: 0, agree, strongly_agree: 0 });
/** The service's answer for these rows (counts only from 'agree' rows, which is all these tests count). */
const answer = (rows: Row[], viewer = 'me') => async (pointIds: string[]) => {
  const out = new Map<string, { counts: ReturnType<typeof counts>; mine: Row | null; rows: Row[] }>();
  for (const p of pointIds) out.set(p, { counts: counts(0), mine: null, rows: [] });
  for (const r of rows) {
    const e = out.get(r.pointId);
    if (!e) continue;
    e.rows.push(r);
    if (r.position === 'agree') e.counts.agree += 1;
    if (r.userId === viewer && r.position) e.mine = r;
  }
  return out;
};
const serve = (rows: Row[]) => svc.readLivePoints.mockImplementation(answer(rows));

let hidden = false;
const setHidden = (h: boolean) => {
  hidden = h;
  document.dispatchEvent(new Event('visibilitychange'));
};
beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  svc.readLivePoints.mockReset();
  svc.channels.length = 0;
});
afterEach(() => {
  livePointPositions.resetForTests();
  vi.useRealTimers();
});

const flush = async (ms = 400) => { await vi.advanceTimersByTimeAsync(ms); };
const live = () => svc.channels.filter((c) => !c.stopped).at(-1)!;
const owner = (p: string, o: string) => livePointPositions.snapshot(p, o).owner;
async function open(points: Array<[string, string | null]>, listener = () => undefined) {
  for (const [p, o] of points) livePointPositions.watch('me', p, o, listener);
  await flush();
  live().on.state('joined');
  await flush(10);
}
const change = async (p: string) => {
  live().on.change(p);
  await flush(LIVE_REREAD_DELAY_MS + 10);
};

describe('P1772 live point positions', () => {
  it('reads nothing until the channel has joined, then ten cards make ONE request', async () => {
    serve([row('p0', 's0')]);
    for (let i = 0; i < 10; i++) livePointPositions.watch('me', `p${i}`, `s${i}`, () => undefined);
    await flush();
    expect(svc.readLivePoints).not.toHaveBeenCalled();
    live().on.state('joined');
    await flush(10);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(1);
    expect(svc.readLivePoints.mock.calls[0][0]).toHaveLength(10);
    expect(svc.readLivePoints.mock.calls[0][1]).toBe('me');
    expect(owner('p0', 's0')).toMatchObject({ status: 'row' });
    expect(owner('p1', 's1')).toEqual({ status: 'none' });
  });

  it('counts, own position and the shown row come from the same read', async () => {
    serve([row('p1', 's1', 'agree'), row('p1', 'me', 'agree')]);
    await open([['p1', 's1']]);
    expect(livePointPositions.snapshot('p1', 's1').fresh).toMatchObject({ totalPositions: 2, userPosition: { userId: 'me' } });
  });

  it('a channel that cannot join still reads, and reads again once it joins', async () => {
    serve([]);
    livePointPositions.watch('me', 'p1', 's1', () => undefined);
    await flush();
    live().on.state('failed');
    await flush(10);
    expect(owner('p1', 's1')).toEqual({ status: 'none' });
    live().on.state('joined');
    await flush(10);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(2);
  });

  it('a failed read is "failed", never "no position" and never a stale row', async () => {
    serve([row('p1', 's1', 'agree')]);
    await open([['p1', 's1']]);
    expect(owner('p1', 's1')).toMatchObject({ status: 'row' });
    svc.readLivePoints.mockRejectedValue(new Error('down'));
    await change('p1');
    expect(owner('p1', 's1')).toEqual({ status: 'failed' });
  });

  it('a change reads again once (events joined) and shows the new row', async () => {
    serve([row('p1', 's1', 'agree')]);
    const listener = vi.fn();
    await open([['p1', 's1']], listener);
    serve([row('p1', 's1', 'disagree')]);
    for (let i = 0; i < 3; i++) live().on.change('p1');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(2);
    expect(owner('p1', 's1')).toMatchObject({ status: 'row', row: { position: 'disagree' } });
    expect(listener).toHaveBeenCalled();
  });

  it('steady events never push the read past its window', async () => {
    serve([]);
    await open([['p1', 's1']]);
    for (let i = 0; i < 6; i++) {
      live().on.change('p1');
      await flush(150);
    }
    expect(svc.readLivePoints.mock.calls.length).toBeGreaterThanOrEqual(3);
  });

  it('an older response arriving last never overwrites a newer one', async () => {
    serve([row('p1', 's1', 'agree')]);
    await open([['p1', 's1']]);
    let releaseOld: (v: unknown) => void = () => undefined;
    svc.readLivePoints.mockImplementationOnce(() => new Promise((r) => { releaseOld = r; }));
    await change('p1');
    serve([row('p1', 's1', 'disagree')]);
    await change('p1');
    expect(owner('p1', 's1')).toMatchObject({ row: { position: 'disagree' } });
    releaseOld(await answer([row('p1', 's1', 'agree')])(['p1']));
    await flush(10);
    expect(owner('p1', 's1')).toMatchObject({ row: { position: 'disagree' } });
  });

  it('anyone\'s removal of a known row reads again; an unknown id with nothing in flight is ignored', async () => {
    serve([row('p1', 'third', 'agree', 'third-row'), row('p1', 'me', 'agree', 'my-row')]);
    await open([['p1', 's1']]);
    serve([row('p1', 'me', 'agree', 'my-row')]);
    live().on.remove('someone-elses-id');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(1);
    live().on.remove('third-row');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(2);
    expect(livePointPositions.snapshot('p1', 's1').fresh).toMatchObject({ totalPositions: 1 });
    serve([]);
    live().on.remove('my-row');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(livePointPositions.snapshot('p1', 's1').fresh).toMatchObject({ userPosition: undefined, totalPositions: 0 });
  });

  it('a removal of an unknown row while a read is in flight reads that point again', async () => {
    serve([]);
    await open([['p1', 's1']]);
    let release: (v: unknown) => void = () => undefined;
    svc.readLivePoints.mockImplementationOnce(() => new Promise((r) => { release = r; }));
    await change('p1'); // the sharer sets a position: this read is in flight
    live().on.remove('row-p1-s1'); // ...and removes it before the read answers
    release(await answer([row('p1', 's1', 'agree')])(['p1']));
    serve([]);
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(owner('p1', 's1')).toEqual({ status: 'none' });
  });

  it('a card scrolled away and back reads again: no row is kept for a point nobody shows', async () => {
    serve([row('p1', 'alice', 'agree')]);
    const stop = livePointPositions.watch('me', 'p1', 'alice', () => undefined);
    await flush();
    live().on.state('joined');
    await flush(10);
    stop();
    await flush();
    serve([]);
    livePointPositions.watch('me', 'p1', 'alice', () => undefined);
    expect(owner('p1', 'alice')).toEqual({ status: 'pending' });
    await flush();
    live().on.state('joined');
    await flush(10);
    expect(owner('p1', 'alice')).toEqual({ status: 'none' });
  });

  it('two sharers of one point: one read serves both, and a change shows both current', async () => {
    serve([row('p1', 'alice', 'agree'), row('p1', 'bob', 'agree')]);
    await open([['p1', 'alice'], ['p1', 'bob']]);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(1);
    serve([row('p1', 'bob', 'agree')]);
    await change('p1');
    expect(owner('p1', 'alice')).toEqual({ status: 'none' });
    expect(owner('p1', 'bob')).toMatchObject({ status: 'row' });
  });

  it('a hidden tab holds no channel and makes no request; showing it joins again and reads once', async () => {
    serve([row('p1', 's1')]);
    await open([['p1', 's1']]);
    setHidden(true);
    expect(svc.channels.every((c) => c.stopped)).toBe(true);
    await flush(2000);
    expect(svc.channels.filter((c) => !c.stopped)).toHaveLength(0);
    setHidden(false);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(1);
    live().on.state('joined');
    await flush(10);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(2);
  });

  it('a card watched while the tab is hidden makes no request and no channel until shown', async () => {
    hidden = true;
    serve([]);
    livePointPositions.watch('me', 'p1', 's1', () => undefined);
    await flush(1000);
    expect(svc.channels).toHaveLength(0);
    expect(svc.readLivePoints).not.toHaveBeenCalled();
    setHidden(false);
    live().on.state('joined');
    await flush(10);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(1);
  });

  it('a reconnect reads again; the first join reads only the waiting points', async () => {
    serve([]);
    await open([['p1', null]]);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(1);
    live().on.state('rejoined');
    await flush(10);
    expect(svc.readLivePoints).toHaveBeenCalledTimes(2);
  });

  it('a response from an earlier visit never fills a card that came back', async () => {
    serve([]);
    const stop = livePointPositions.watch('me', 'p1', 'alice', () => undefined);
    await flush();
    let releaseOld: (v: unknown) => void = () => undefined;
    svc.readLivePoints.mockImplementationOnce(() => new Promise((r) => { releaseOld = r; }));
    live().on.state('joined');
    await flush(10);
    stop();
    svc.readLivePoints.mockImplementationOnce(() => new Promise(() => undefined)); // the new visit's read is still out
    livePointPositions.watch('me', 'p1', 'alice', () => undefined);
    releaseOld(await answer([row('p1', 'alice', 'agree')])(['p1']));
    await flush(10);
    expect(owner('p1', 'alice')).toEqual({ status: 'pending' });
  });

  it('a point the batch could not read alone is "failed"; the others show', async () => {
    svc.readLivePoints.mockResolvedValue(new Map([['p2', { counts: counts(0), mine: null, rows: [] }]]));
    await open([['p1', 's1'], ['p2', 's2']]);
    expect(owner('p1', 's1')).toEqual({ status: 'failed' });
    expect(owner('p2', 's2')).toEqual({ status: 'none' });
  });

  it('a replacement for a channel that failed still reads everything once it joins', async () => {
    serve([]);
    await open([['p1', 's1']]);
    const reads = svc.readLivePoints.mock.calls.length;
    livePointPositions.watch('me', 'p2', 's2', () => undefined);
    await flush();
    live().on.state('failed'); // the replacement fails; the working channel for p1 is gone
    await flush(10);
    livePointPositions.watch('me', 'p3', 's3', () => undefined);
    await flush();
    live().on.state('joined');
    await flush(10);
    const last = svc.readLivePoints.mock.calls.slice(reads).at(-1)?.[0] as string[];
    expect(last).toEqual(expect.arrayContaining(['p1', 'p2', 'p3']));
  });

  it('when nothing is watched the channel is dropped', async () => {
    serve([]);
    const stop = livePointPositions.watch('me', 'p1', 's1', () => undefined);
    await flush();
    stop();
    await flush();
    expect(svc.channels.every((c) => c.stopped)).toBe(true);
  });
});
