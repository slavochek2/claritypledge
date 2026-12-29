/**
 * P1965 parts 5 and 6: two minutes to answer with a fixed end, and what a reconnect and a short visit do to the clock.
 * Driven through the real dialog; only the server write and the time are stand-ins.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AloneCheckDialog } from '@/app/components/calls/AloneCheckDialog';
import { ALONE_ANSWER_MS, ALONE_ASK_MS, ALONE_END_MS } from '@/app/components/calls/alone-clock';
import { WAKE_LOOK_MS } from '@/app/components/calls/alone-check-model';
import type { CallTile } from '@/lib/calls/use-call';

vi.mock('@/app/data/chat-calls', () => ({ stillHere: vi.fn(async () => true) }));
const signals = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn() }));
vi.mock('@/app/components/calls/alone-signals', () => ({ startAloneSignals: (o: unknown) => { signals.start(o); return signals.stop; } }));

const MIN = 60_000;
const me: CallTile = { identity: 'me', name: 'Me', isLocal: true, isSpeaking: false, micMuted: false, video: null };
const other: CallTile = { ...me, identity: 'o', name: 'Other', isLocal: false };
type Status = 'in-call' | 'reconnecting' | 'idle';

const setVisibility = (v: 'visible' | 'hidden') => Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });

function mount({ stillHere = vi.fn(async (): Promise<boolean> => true), tiles = [me] as CallTile[] } = {}) {
  const leave = vi.fn(async () => {});
  const el = (status: Status, t: CallTile[], elsewhere: boolean) => (
    <AloneCheckDialog call={{ status, eventMeeting: true, tiles: t }} conversationId="conv-1" onLeave={leave} othersElsewhere={elsewhere} stillHereOverride={stillHere} />
  );
  const view = render(el('in-call', tiles, false));
  return { leave, stillHere, view, see: (status: Status, t: CallTile[], elsewhere = false) => view.rerender(el(status, t, elsewhere)) };
}
const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
/** The clock moves on while the page's timers do not: a tab the browser slowed, or a laptop asleep. */
const sleep = (ms: number) => vi.setSystemTime(Date.now() + ms);
const open = () => screen.queryByTestId('alone-check') !== null;
const shows = (time: string) => expect(screen.getByTestId('alone-check').textContent).toContain(`You will leave it in ${time}.`);

beforeEach(() => { vi.useFakeTimers(); signals.start.mockClear(); signals.stop.mockClear(); });
afterEach(() => { cleanup(); setVisibility('visible'); vi.useRealTimers(); });

describe('P1965 part 5: two minutes, and a fixed end', () => {
  it('asks at 20 minutes with 2:00 left, and leaves at 22', async () => {
    const { leave } = mount();
    await advance(ALONE_ASK_MS);
    shows('2:00');
    await advance(15_000);
    shows('1:45');
    await advance(ALONE_ANSWER_MS - 15_001);
    expect(leave).not.toHaveBeenCalled();
    await advance(1);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(open()).toBe(false);
  });

  it('a question that appears 60 seconds late shows 1:00, not 2:00', async () => {
    mount();
    await advance(ALONE_ASK_MS - 1000);
    sleep(MIN);
    await advance(1000);
    shows('1:00');
  });

  it('a page that wakes after the end leaves without asking, once the call has had time to say who is there', async () => {
    const { leave } = mount();
    await advance(ALONE_ASK_MS - 1000);
    sleep(5 * MIN);
    await advance(1000);
    expect(leave).not.toHaveBeenCalled();
    await advance(WAKE_LOOK_MS);
    expect(open()).toBe(false);
    expect(signals.start).not.toHaveBeenCalled();
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('a page that wakes after the end stays with a guest who came meanwhile', async () => {
    const { leave, see } = mount();
    await advance(5 * MIN);
    sleep(25 * MIN);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    see('reconnecting', [me]);
    await advance(20_000);
    see('in-call', [me, other]);
    await advance(MIN);
    expect(leave).not.toHaveBeenCalled();
  });

  it('time up while reconnecting: leaves only when the call is back and still empty', async () => {
    const { leave, see } = mount();
    await advance(ALONE_END_MS - 15_000);
    see('reconnecting', [me]);
    await advance(20_000);
    expect(leave).not.toHaveBeenCalled();
    see('in-call', [me]);
    await advance(1000);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('coming back to a page that slept looks at the clock at once', async () => {
    mount();
    await advance(5 * MIN);
    sleep(15 * MIN + 30_000);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    shows('1:30');
  });

  it('after a Stay the next 20 minutes count from the press, not from the answer', async () => {
    let answer: (ok: boolean) => void = () => {};
    const stillHere = vi.fn(async (): Promise<boolean> => true);
    mount({ stillHere });
    await advance(ALONE_ASK_MS);
    stillHere.mockImplementationOnce(() => new Promise<boolean>((r) => { answer = r; }));
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    await advance(30_000);
    await act(async () => answer(true));
    expect(open()).toBe(false);
    await advance(ALONE_ASK_MS - 30_001);
    expect(open()).toBe(false);
    await advance(1);
    shows('2:00');
  });

  it('the page never gives more time than the newest chat_call_sweep_call does', () => {
    const dir = join(process.cwd(), 'supabase/migrations');
    const newest = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()
      .map((f) => readFileSync(join(dir, f), 'utf8')).filter((s) => s.includes('FUNCTION public.chat_call_sweep_call(')).at(-1)!;
    const alone = /WHEN v_long_alone THEN interval '(\d+) minutes'/.exec(newest);
    const ack = /v_ack <= now\(\) - interval '(\d+) minutes'/.exec(newest);
    expect(Number(alone?.[1]) * MIN).toBeGreaterThanOrEqual(ALONE_END_MS);
    expect(Number(ack?.[1]) * MIN).toBeGreaterThanOrEqual(ALONE_END_MS);
  });
});

describe('P1965 part 6: a reconnect does not restart the clock', () => {
  it('hidden, with a reconnect at minute 10: asked at minute 20', async () => {
    setVisibility('hidden');
    const { see } = mount();
    await advance(10 * MIN);
    see('reconnecting', [me]);
    await advance(8000);
    see('in-call', [me]);
    await advance(10 * MIN - 8001);
    expect(open()).toBe(false);
    await advance(1);
    shows('2:00');
  });

  it('a reconnect while the question is open keeps it, with the right time and one run of signals', async () => {
    const { see, leave } = mount();
    await advance(ALONE_ASK_MS + 10_000);
    see('reconnecting', [me]);
    await advance(10_000);
    shows('1:40');
    see('in-call', [me]);
    await advance(10_000);
    shows('1:30');
    expect(signals.start).toHaveBeenCalledTimes(1);
    expect(signals.stop).not.toHaveBeenCalled();
    await advance(90_000);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('alone only after a reconnect: counted from when the reconnect began', async () => {
    const { see } = mount({ tiles: [me, other] });
    await advance(5 * MIN);
    see('reconnecting', [me, other]);
    await advance(40_000);
    see('in-call', [me]);
    await advance(ALONE_ASK_MS - 40_001);
    expect(open()).toBe(false);
    await advance(1);
    shows('2:00');
  });

  it('hidden, with a 20-second visit at minute 10: asked at minute 20', async () => {
    setVisibility('hidden');
    const { see, stillHere } = mount();
    await advance(10 * MIN);
    see('in-call', [me, other]);
    await advance(20_000);
    see('in-call', [me]);
    await advance(10 * MIN - 20_000);
    shows('2:00');
    expect(stillHere).not.toHaveBeenCalled(); // a hidden page tells the server nothing by itself (metered rule 3)
  });

  it('hidden, a guest who drops soon after coming late: the host is not taken out, and is asked 20 minutes after the drop', async () => {
    setVisibility('hidden');
    const { see, leave } = mount();
    await advance(21 * MIN);
    see('in-call', [me, other]);
    await advance(100_000);
    see('in-call', [me]);
    await advance(ALONE_ASK_MS - 1);
    expect(leave).not.toHaveBeenCalled();
    await advance(1);
    shows('2:00');
    await advance(ALONE_ANSWER_MS);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('hidden, a guest whose connection drops again and again never costs the host the meeting', async () => {
    setVisibility('hidden');
    const { see, leave } = mount();
    await advance(14 * MIN);
    for (let i = 0; i < 12; i++) {
      see('in-call', [me, other]);
      await advance(110_000);
      see('in-call', [me]);
      await advance(3000);
    }
    expect(leave).not.toHaveBeenCalled();
  });

  it('hidden, a short visit: asked by the older stretch; at its end the server decides, and the page counts on from the visit', async () => {
    setVisibility('hidden');
    const { see, leave } = mount();
    await advance(10 * MIN);
    see('in-call', [me, other]);
    await advance(20_000);
    see('in-call', [me]);
    await advance(10 * MIN - 20_000);
    shows('2:00');
    await advance(ALONE_ANSWER_MS);
    expect(open()).toBe(false);
    expect(leave).not.toHaveBeenCalled(); // the server saw the visitor, or it has ended the meeting by now
    await advance(8 * MIN + 20_000);
    shows('2:00');
    await advance(ALONE_ANSWER_MS);
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('hidden, a short visit and then a long sleep: awake, the page still waits to see who is there', async () => {
    setVisibility('hidden');
    const { see, leave } = mount();
    await advance(5 * MIN);
    see('in-call', [me, other]);
    await advance(20_000);
    see('in-call', [me]);
    sleep(30 * MIN); // past the end of the older stretch, and of the one that counts from the visit
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await advance(WAKE_LOOK_MS - 1000);
    expect(leave).not.toHaveBeenCalled();
    see('in-call', [me, other]); // came while the page slept
    await advance(MIN);
    expect(leave).not.toHaveBeenCalled();
  });

  it('control: hidden, with a visit of 2 minutes, starts the 20 minutes again', async () => {
    setVisibility('hidden');
    const { see } = mount();
    await advance(10 * MIN);
    see('in-call', [me, other]);
    await advance(2 * MIN);
    see('in-call', [me]);
    await advance(ALONE_ASK_MS - 1);
    expect(open()).toBe(false);
    await advance(1);
    shows('2:00');
  });

  it('a short visit seen by a visible page starts again, unless the server was not told', async () => {
    const stillHere = vi.fn(async (): Promise<boolean> => true);
    const { see } = mount({ stillHere });
    await advance(10 * MIN);
    see('in-call', [me, other]);
    await advance(20_000);
    see('in-call', [me]);
    await advance(10 * MIN);
    expect(open()).toBe(false); // told: 20 minutes from the visitor's leaving
    see('in-call', [me, other]);
    await advance(20_000);
    stillHere.mockResolvedValueOnce(false);
    see('in-call', [me]);
    await advance(10 * MIN - 20_000);
    shows('2:00'); // not told: the stretch before the visit goes on
  });

  it('others in breakout rooms: not asked, no signals; a reconnect there does not change that', async () => {
    const { see } = mount();
    see('in-call', [me], true);
    await advance(ALONE_ASK_MS);
    see('reconnecting', [me], true);
    await advance(ALONE_ASK_MS);
    expect(open()).toBe(false);
    expect(signals.start).not.toHaveBeenCalled();
  });

  it('signals run once per question, and stop with a joiner, a Stay, and the end of the time', async () => {
    const { see } = mount();
    await advance(ALONE_ASK_MS);
    expect(signals.start).toHaveBeenLastCalledWith({ conversationId: 'conv-1', endsAt: Date.now() + ALONE_ANSWER_MS });
    fireEvent.click(screen.getByTestId('alone-check-stay'));
    await advance(0);
    expect(signals.stop).toHaveBeenCalledTimes(1);
    await advance(ALONE_ASK_MS);
    expect(signals.start).toHaveBeenCalledTimes(2);
    see('in-call', [me, other]);
    expect(signals.stop).toHaveBeenCalledTimes(2);
    await advance(3 * MIN);
    see('in-call', [me]);
    await advance(ALONE_ASK_MS);
    expect(signals.start).toHaveBeenCalledTimes(3);
    await advance(ALONE_ANSWER_MS);
    expect(signals.stop).toHaveBeenCalledTimes(3);
  });
});
