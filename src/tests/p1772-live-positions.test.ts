/**
 * P1772: the live positions store. One batched read for many cards, made once the channel covering them has joined; a change re-reads
 * the point once per window (counts and own position from one query, the shown person's together); a removal is matched by a kept row
 * id only (the viewer's own row included); responses apply in order; a failed read leaves the row out; a hidden tab holds no channel and
 * makes no request, and reads once when shown.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type On = { change: (p: string) => void; remove: (id: string) => void; state: (s: 'joined' | 'rejoined' | 'failed') => void };
const svc = vi.hoisted(() => ({
  readPositionsOfUsers: vi.fn(),
  readPointSpreads: vi.fn(),
  channels: [] as { ids: readonly string[]; on: On; stopped: boolean }[],
}));
vi.mock('@/app/data/live-point-positions-service', () => ({
  readPositionsOfUsers: svc.readPositionsOfUsers,
  readPointSpreads: svc.readPointSpreads,
  subscribeToPositions: (ids: readonly string[], on: On) => {
    const e = { ids, on, stopped: false };
    svc.channels.push(e);
    return () => { e.stopped = true; };
  },
}));

import { LIVE_REREAD_DELAY_MS, livePointPositions } from '@/app/data/live-point-positions';

const row = (pointId: string, userId: string, position = 'agree', id = `row-${pointId}-${userId}`) => ({
  id, pointId, userId, position, userName: `Name ${userId}`, userAvatarUrl: undefined, userAvatarColor: undefined, userHasPledged: false, createdAt: '', updatedAt: '',
});
const counts = (agree: number) => ({ strongly_disagree: 0, disagree: 0, somewhat_disagree: 0, unsure: 0, somewhat_agree: 0, agree, strongly_agree: 0 });
const spread = (agree: number, mine: string | null = null) => ({ counts: counts(agree), mine: mine ? { id: 'mine-row', position: mine } : null });

let hidden = false;
const setHidden = (h: boolean) => {
  hidden = h;
  document.dispatchEvent(new Event('visibilitychange'));
};
beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (hidden ? 'hidden' : 'visible') });
  svc.readPositionsOfUsers.mockReset();
  svc.readPointSpreads.mockReset();
  svc.channels.length = 0;
});
afterEach(() => {
  livePointPositions.resetForTests();
  vi.useRealTimers();
});

const flush = async (ms = 400) => { await vi.advanceTimersByTimeAsync(ms); };
const live = () => svc.channels.filter((c) => !c.stopped).at(-1)!;
/** Watches, lets the channel be created and join. */
async function open(points: Array<[string, string | null]>, listener = () => undefined) {
  for (const [p, o] of points) livePointPositions.watch('me', p, o, listener);
  await flush();
  live().on.state('joined');
  await flush(10);
}

describe('P1772 live point positions', () => {
  it('reads nothing until the channel has joined, then ten cards make ONE request, filtered by points and people (the viewer too)', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([row('p0', 's0')]);
    for (let i = 0; i < 10; i++) livePointPositions.watch('me', `p${i}`, `s${i}`, () => undefined);
    await flush();
    expect(svc.readPositionsOfUsers).not.toHaveBeenCalled();
    live().on.state('joined');
    await flush(10);
    expect(svc.readPositionsOfUsers).toHaveBeenCalledTimes(1);
    const [pointIds, userIds] = svc.readPositionsOfUsers.mock.calls[0];
    expect(pointIds).toHaveLength(10);
    expect(userIds).toHaveLength(11);
    expect(userIds).toContain('me');
    expect(livePointPositions.snapshot('p0', 's0').owner).toMatchObject({ status: 'row' });
    expect(livePointPositions.snapshot('p1', 's1').owner).toEqual({ status: 'none' });
  });

  it('a channel that cannot join still reads, so the card is not left loading', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([]);
    livePointPositions.watch('me', 'p1', 's1', () => undefined);
    await flush();
    live().on.state('failed');
    await flush(10);
    expect(livePointPositions.snapshot('p1', 's1').owner).toEqual({ status: 'none' });
  });

  it('a failed read is "failed", never "no position"', async () => {
    svc.readPositionsOfUsers.mockRejectedValue(new Error('down'));
    await open([['p1', 's1']]);
    expect(livePointPositions.snapshot('p1', 's1').owner).toEqual({ status: 'failed' });
  });

  it('a change re-reads once (events joined), with counts and own position from one query', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([row('p1', 's1', 'agree')]);
    const listener = vi.fn();
    await open([['p1', 's1']], listener);
    svc.readPositionsOfUsers.mockResolvedValue([row('p1', 's1', 'disagree')]);
    svc.readPointSpreads.mockResolvedValue(new Map([['p1', spread(1, 'agree')]]));
    for (let i = 0; i < 3; i++) live().on.change('p1');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(svc.readPointSpreads).toHaveBeenCalledTimes(1);
    expect(svc.readPointSpreads.mock.calls[0]).toEqual([['p1'], 'me']);
    const snap = livePointPositions.snapshot('p1', 's1');
    expect(snap.owner).toMatchObject({ status: 'row', row: { position: 'disagree' } });
    expect(snap.fresh).toMatchObject({ totalPositions: 1, positionCounts: counts(1), userPosition: { position: 'agree' } });
    expect(listener).toHaveBeenCalled();
  });

  it('steady events never push the re-read past its window', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([]);
    svc.readPointSpreads.mockResolvedValue(new Map([['p1', spread(0)]]));
    await open([['p1', 's1']]);
    for (let i = 0; i < 6; i++) {
      live().on.change('p1');
      await flush(150);
    }
    expect(svc.readPointSpreads.mock.calls.length).toBeGreaterThanOrEqual(2);
  });

  it('an older response arriving last never overwrites a newer one', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([row('p1', 's1', 'agree')]);
    await open([['p1', 's1']]);
    let releaseOld: (v: unknown) => void = () => undefined;
    svc.readPointSpreads.mockImplementationOnce(() => new Promise((r) => { releaseOld = r; }));
    svc.readPositionsOfUsers.mockResolvedValueOnce([row('p1', 's1', 'agree')]);
    live().on.change('p1');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    svc.readPointSpreads.mockResolvedValueOnce(new Map([['p1', spread(1)]]));
    svc.readPositionsOfUsers.mockResolvedValueOnce([row('p1', 's1', 'disagree')]);
    live().on.change('p1');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(livePointPositions.snapshot('p1', 's1').owner).toMatchObject({ row: { position: 'disagree' } });
    releaseOld(new Map([['p1', spread(1)]]));
    await flush(10);
    expect(livePointPositions.snapshot('p1', 's1').owner).toMatchObject({ row: { position: 'disagree' } });
  });

  it('a failed re-read leaves the row out rather than keep a stale position', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([row('p1', 's1', 'agree')]);
    await open([['p1', 's1']]);
    svc.readPointSpreads.mockRejectedValue(new Error('down'));
    live().on.change('p1');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(livePointPositions.snapshot('p1', 's1').owner).toEqual({ status: 'failed' });
  });

  it('a removal of a kept row (the viewer\'s own included) re-reads that point; an unknown id is ignored', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([row('p1', 'me', 'agree', 'my-row')]);
    await open([['p1', 's1']]);
    svc.readPositionsOfUsers.mockResolvedValue([]);
    svc.readPointSpreads.mockResolvedValue(new Map([['p1', spread(0)]]));
    live().on.remove('someone-elses-id');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(svc.readPointSpreads).not.toHaveBeenCalled();
    live().on.remove('my-row');
    await flush(LIVE_REREAD_DELAY_MS + 10);
    expect(svc.readPointSpreads).toHaveBeenCalledTimes(1);
    expect(livePointPositions.snapshot('p1', 's1').fresh).toMatchObject({ userPosition: undefined, totalPositions: 0 });
  });

  it('a hidden tab holds no channel and makes no request; showing it joins again and reads once', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([row('p1', 's1')]);
    svc.readPointSpreads.mockResolvedValue(new Map([['p1', spread(1)]]));
    await open([['p1', 's1']]);
    const reads = svc.readPositionsOfUsers.mock.calls.length;
    setHidden(true);
    expect(svc.channels.every((c) => c.stopped)).toBe(true);
    await flush(2000);
    expect(svc.channels.filter((c) => !c.stopped)).toHaveLength(0);
    setHidden(false);
    expect(svc.readPointSpreads).not.toHaveBeenCalled();
    live().on.state('joined');
    await flush(10);
    expect(svc.readPointSpreads).toHaveBeenCalledTimes(1);
    expect(svc.readPositionsOfUsers.mock.calls.length).toBe(reads + 1);
  });

  it('a card watched while the tab is hidden makes no request and no channel until shown', async () => {
    hidden = true;
    svc.readPositionsOfUsers.mockResolvedValue([]);
    livePointPositions.watch('me', 'p1', 's1', () => undefined);
    await flush(1000);
    expect(svc.channels).toHaveLength(0);
    expect(svc.readPositionsOfUsers).not.toHaveBeenCalled();
    setHidden(false);
    live().on.state('joined');
    await flush(10);
    expect(svc.readPositionsOfUsers).toHaveBeenCalledTimes(1);
  });

  it('a reconnect re-reads; the first join does not', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([]);
    svc.readPointSpreads.mockResolvedValue(new Map([['p1', spread(0)]]));
    await open([['p1', null]]);
    expect(svc.readPointSpreads).not.toHaveBeenCalled();
    live().on.state('rejoined');
    await flush(10);
    expect(svc.readPointSpreads).toHaveBeenCalledTimes(1);
  });

  it('when nothing is watched the channel is dropped', async () => {
    svc.readPositionsOfUsers.mockResolvedValue([]);
    const stop = livePointPositions.watch('me', 'p1', 's1', () => undefined);
    await flush();
    stop();
    await flush();
    expect(svc.channels.every((c) => c.stopped)).toBe(true);
  });
});
