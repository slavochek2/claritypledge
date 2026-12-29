/**
 * P1965, P1587: the sound and the notification are downloaded when the call starts, apart from the app's main code. The
 * question never depends on that download, a failed one is tried again, and one that arrives after the answer starts nothing.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { UseCall } from '@/lib/calls/use-call';
import { ALONE_ANSWER_MS, ALONE_ASK_MS } from '@/app/components/calls/alone-clock';
import { fakeCall } from './helpers/p1711-call-fakes';

vi.mock('@/app/data/chat-calls', () => ({ stillHere: vi.fn(async () => true) }));

const stop = vi.fn();
const start = vi.fn((_question: { conversationId: string; endsAt: number }) => stop);
let download: () => Promise<{ startAloneSignals: typeof start }>;
const downloads = vi.fn(() => download());
const works = async () => ({ startAloneSignals: start });
const fails = async () => { throw new Error('no connection'); };
const advance = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

beforeEach(() => {
  vi.useFakeTimers();
  vi.resetModules(); // the download is remembered for the life of the page
  vi.clearAllMocks();
  vi.doMock('@/app/components/calls/alone-signals', () => downloads());
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

async function join() {
  const { AloneCheckDialog } = await import('@/app/components/calls/AloneCheckDialog');
  const call = fakeCall({ status: 'in-call', eventMeeting: true, tiles: [{ identity: 'Me', name: 'Me', isLocal: true }] } as unknown as Partial<UseCall>);
  render(<AloneCheckDialog call={call} conversationId="c1" onLeave={async () => {}} stillHereOverride={async () => true} />);
  await advance(0);
}
const question = () => screen.queryByTestId('alone-check');
const stay = async () => { fireEvent.click(screen.getByTestId('alone-check-stay')); await advance(0); };

describe('P1965 the download of the sound and the notification', () => {
  it('starts with the call, so the question 20 minutes later does not wait for it', async () => {
    download = works;
    await join();
    expect(downloads).toHaveBeenCalledTimes(1);
    expect(start).not.toHaveBeenCalled();
    const asksAt = Date.now() + ALONE_ASK_MS;
    await advance(ALONE_ASK_MS);
    expect(start).toHaveBeenCalledTimes(1);
    expect(start.mock.calls[0]![0].conversationId).toBe('c1');
    expect(Math.abs(start.mock.calls[0]![0].endsAt - asksAt - ALONE_ANSWER_MS)).toBeLessThan(1500);
    await stay();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('failed: the question still shows, and the download is tried again for it', async () => {
    download = fails;
    await join();
    download = works;
    await advance(ALONE_ASK_MS);
    expect(question()).not.toBeNull();
    expect(downloads).toHaveBeenCalledTimes(2);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it('failing every time: the question shows and Stay works', async () => {
    download = fails;
    await join();
    await advance(ALONE_ASK_MS);
    expect(question()).not.toBeNull();
    await stay();
    expect(question()).toBeNull();
    expect(start).not.toHaveBeenCalled();
  });

  it('arriving after the answer: nothing sounds', async () => {
    let arrive!: () => void;
    download = () => new Promise((r) => { arrive = () => r({ startAloneSignals: start }); });
    await join();
    await advance(ALONE_ASK_MS);
    await stay();
    arrive();
    await advance(1000);
    expect(start).not.toHaveBeenCalled();
  });
});
