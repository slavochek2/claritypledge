/** P1950: the saver behind your own slider: one save at a time, the newest number last, retries, and when it stops. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ListeningRound } from '@/app/data/call-listening-types';

const h = vi.hoisted(() => ({ sentry: vi.fn() }));
vi.mock('@sentry/react', () => ({ captureMessage: h.sentry }));
import { createSliderSaver, forgetSliderReports, RETRY_MS, SAVE_LIMIT_MS } from '@/app/hooks/slider-saver';

interface Call { roundId: string; value: number; ok: (version: number) => Promise<void>; no: (words: string) => Promise<void> }
let calls: Call[];
const flush = async () => { for (let i = 0; i < 6; i++) await Promise.resolve(); };
const at = (i: number): Call => { const c = calls[i]; if (!c) throw new Error(`no save ${i}`); return c; };
function make(inCall = true) {
  const onSaved = vi.fn();
  const onRefused = vi.fn();
  const saver = createSliderSaver({
    inCall, onSaved, onRefused,
    send: (roundId, value) => new Promise((resolve, reject) => {
      calls.push({
        roundId, value,
        ok: async (stateVersion) => { resolve({ id: roundId, stateVersion } as ListeningRound); await flush(); },
        no: async (words) => { reject(new Error(words)); await flush(); },
      });
    }),
  });
  const stop = saver.start();
  const pick = (value: number, roundId = 'r1') => { saver.move(roundId, value); saver.save(); };
  return { saver, onSaved, onRefused, stop, pick };
}
beforeEach(() => { vi.useFakeTimers(); calls = []; h.sentry.mockReset(); forgetSliderReports(); });
afterEach(() => vi.useRealTimers());
const NET = 'TypeError: Failed to fetch';

describe('one save at a time', () => {
  it('a second number waits for the first answer, and numbers in between are skipped', async () => {
    const { saver, pick } = make();
    pick(5); pick(4); pick(2);
    expect(calls.map((c) => c.value)).toEqual([5]);
    await at(0).ok(3);
    expect(calls.map((c) => c.value)).toEqual([5, 2]);
    expect(saver.get()?.value).toBe(2);
    await at(1).ok(4);
    expect(saver.get()).toBeNull();
  });
  it('a number the finger is still moving over is not sent until the drag pauses', async () => {
    const { saver, pick } = make();
    pick(5);
    saver.move('r1', 4);
    await at(0).ok(3);
    expect(calls).toHaveLength(1);
    saver.save();
    expect(at(1).value).toBe(4);
  });
  it('5, 3 and back to 5: the 3 is never shown again', async () => {
    const { saver, pick } = make();
    pick(5); pick(3); pick(5);
    await at(0).ok(3);
    expect(saver.get()).toBeNull();
    expect(calls).toHaveLength(1);
  });
  it('save() with nothing held sends nothing', () => {
    const { saver } = make();
    saver.save();
    expect(calls).toHaveLength(0);
  });
});

describe('retries', () => {
  it('waits 1, 2, 4, then 8 s each time, and sends the newest number', async () => {
    const { saver, pick } = make();
    pick(5);
    for (const [i, ms] of [...RETRY_MS, 8000].entries()) {
      await at(i).no(NET);
      expect(saver.get()?.failing).toBe(true);
      vi.advanceTimersByTime(ms - 1);
      expect(calls).toHaveLength(i + 1);
      vi.advanceTimersByTime(1);
      expect(calls).toHaveLength(i + 2);
    }
  });
  it('a new number, or the connection coming back, does not wait for the next try', async () => {
    const { pick, saver } = make();
    pick(5);
    await at(0).no(NET);
    pick(2);
    expect(at(1).value).toBe(2);
    await at(1).no(NET);
    saver.save();
    expect(at(2).value).toBe(2);
    vi.advanceTimersByTime(60_000 - SAVE_LIMIT_MS * 6);
    expect(calls).toHaveLength(3); // no second try beside the one on its way
  });
  it('stops when the screen is gone', async () => {
    const { pick, stop } = make();
    pick(5);
    await at(0).no(NET);
    stop();
    vi.advanceTimersByTime(60_000);
    expect(calls).toHaveLength(1);
  });
});

describe('a save without an answer', () => {
  it('counts as failed after the limit; landing late over a newer number, it is put right', async () => {
    const { saver, pick, onSaved } = make();
    pick(5);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    pick(2);
    await at(1).ok(3);
    expect(saver.get()).toBeNull();
    await at(0).ok(4); // the old 5 was stored after the 2
    expect(onSaved).toHaveBeenCalledTimes(2);
    expect(at(2).value).toBe(2);
    expect(saver.get()?.value).toBe(2);
    await at(2).ok(5);
    expect(saver.get()).toBeNull();
    expect(calls).toHaveLength(3);
  });
  it('landing late while the newer number is on its way: sent again only if the old one was stored last', async () => {
    const { saver, pick } = make();
    pick(5);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    pick(2);
    await at(0).ok(4);
    await at(1).ok(3);
    expect(at(2).value).toBe(2);
    await at(2).ok(5);
    expect(saver.get()).toBeNull();
  });
  it('landing late but stored before the newer number: nothing more is sent', async () => {
    const { saver, pick } = make();
    pick(5);
    await vi.advanceTimersByTimeAsync(SAVE_LIMIT_MS);
    pick(2);
    await at(1).ok(4);
    await at(0).ok(3);
    expect(calls).toHaveLength(2);
    expect(saver.get()).toBeNull();
  });
});

describe('when it gives up', () => {
  it.each(['round is not active', 'call has ended'])('"%s": over, so no retry and no message', async (words) => {
    const { saver, pick, onRefused } = make();
    pick(5);
    await at(0).no(`listening_game: ${words}`);
    vi.advanceTimersByTime(60_000);
    expect(calls).toHaveLength(1);
    expect(saver.get()).toBeNull();
    expect(onRefused).toHaveBeenCalledWith(null);
  });
  it('any other refusal is said in the server\'s words', async () => {
    const { pick, onRefused } = make();
    pick(5);
    await at(0).no('listening_game: only the pair can update sliders');
    expect(onRefused).toHaveBeenCalledWith('only the pair can update sliders');
  });
  it('"must be in the call": tried again in the call (coming back), final outside it', async () => {
    const words = 'listening_game: must be in the call to update slider';
    const inside = make(true);
    inside.pick(5);
    await at(0).no(words);
    expect(inside.saver.get()?.failing).toBe(true);
    calls = [];
    const outside = make(false);
    outside.pick(5);
    await at(0).no(words);
    expect(outside.saver.get()).toBeNull();
    expect(outside.onRefused).toHaveBeenCalledWith('must be in the call to update slider');
  });
  it('drop: the ended round\'s number goes, another round\'s stays', async () => {
    const { saver, pick } = make();
    pick(5);
    saver.drop('r1');
    expect(saver.get()).toBeNull();
    pick(3, 'r2');
    saver.drop('r1');
    expect(saver.pendingFor('r2')).toBe(3);
    expect(saver.pendingFor('r1')).toBeNull();
    await at(0).no('listening_game: round is not active');
    expect(at(1)).toMatchObject({ roundId: 'r2', value: 3 });
  });
  it('drop: the next round starts with the short wait again', async () => {
    const { saver, pick } = make();
    pick(3);
    await at(0).no(NET);
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    await at(1).no(NET);
    saver.drop('r1');
    pick(6, 'r2');
    await at(2).no(NET);
    await vi.advanceTimersByTimeAsync(RETRY_MS[0]);
    expect(calls).toHaveLength(4);
  });
  it('reset: an answer from the earlier call changes nothing, and the next call can save', async () => {
    const { saver, pick, onSaved } = make();
    pick(5);
    saver.reset();
    pick(3, 'r2');
    expect(at(1)).toMatchObject({ roundId: 'r2', value: 3 });
    await at(0).ok(9);
    expect(onSaved).not.toHaveBeenCalled();
    expect(saver.get()?.value).toBe(3);
  });
});

describe('what Sentry hears', () => {
  it('nothing for a save that lands at once; one event per page load after a failure is settled', async () => {
    const { pick } = make();
    pick(5);
    await at(0).ok(3);
    expect(h.sentry).not.toHaveBeenCalled();
    pick(4);
    await at(1).no(NET);
    expect(h.sentry).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    await at(2).ok(4);
    expect(h.sentry).toHaveBeenCalledTimes(1);
    expect(h.sentry.mock.calls[0]?.[1]).toMatchObject({ tags: { settled: 'saved' }, extra: { tries: 1, lastWords: NET } });
    pick(3);
    await at(3).no('listening_game: only the pair can update sliders');
    expect(h.sentry).toHaveBeenCalledTimes(1);
  });
});
