/**
 * P1741: a hidden tab sends no connection check and tells no page to re-read (metered-services rule 3). Shown again, it
 * checks once at once if a request had failed, and hands out the re-read it held back.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { OfflineStatusProvider, useConnectivity, _resetProbeForTesting } from '@/app/contexts/offline-status-context';
import { recordNetworkFailure, recordNetworkSuccess, _resetNetworkOutcomeForTesting } from '@/lib/network-outcome';

function Probe() {
  const { offline, reconnectTick } = useConnectivity();
  return <p data-testid="state">{`${offline ? 'offline' : 'online'} ${reconnectTick}`}</p>;
}
const state = () => screen.getByTestId('state').textContent;

let vis: DocumentVisibilityState = 'visible';
const show = (v: DocumentVisibilityState) => act(async () => { vis = v; document.dispatchEvent(new Event('visibilitychange')); await vi.advanceTimersByTimeAsync(0); });
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const answers = async () => new Response('{}');
const fails = async () => { throw new TypeError('Failed to fetch'); };
const net = vi.fn<() => Promise<Response>>();

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-30T10:00:00Z') });
  _resetNetworkOutcomeForTesting();
  _resetProbeForTesting();
  net.mockReset();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://x.supabase.test');
  vi.stubGlobal('fetch', net);
  vis = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => vis });
  render(<OfflineStatusProvider><Probe /></OfflineStatusProvider>);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('P1741: a hidden tab', () => {
  it('sends no check after a failed request; shown again it sends one at once, and the pages re-read', async () => {
    net.mockImplementation(answers);
    await show('hidden');
    act(() => recordNetworkFailure());
    await advance(60_000);
    expect(net).not.toHaveBeenCalled();
    await show('visible');
    expect(net).toHaveBeenCalledTimes(1);
    await advance(0);
    expect(state()).toBe('online 1');
  });

  it('sends no check on the browser\'s online event; shown again it sends one', async () => {
    net.mockImplementation(fails);
    await show('hidden');
    act(() => recordNetworkFailure());
    act(() => { window.dispatchEvent(new Event('online')); });
    await advance(1_000);
    expect(net).not.toHaveBeenCalled();
    await show('visible');
    expect(net).toHaveBeenCalledTimes(1);
    expect(state()).toBe('offline 0');
  });

  it('holds the re-read when the connection comes back while hidden, and hands out one when shown', async () => {
    net.mockImplementation(fails);
    act(() => recordNetworkFailure());
    await advance(0);
    expect(state()).toBe('offline 0');
    await show('hidden');
    act(() => recordNetworkSuccess()); // a call in this tab, say, got an answer
    await advance(60_000);
    expect(state()).toBe('online 0');
    await show('visible');
    await advance(0);
    expect(state()).toBe('online 1');
    await show('hidden');
    await show('visible');
    await advance(60_000);
    expect(state()).toBe('online 1');
  });

  it('hands out no re-read if the connection dropped again before the tab was shown', async () => {
    net.mockImplementation(fails);
    act(() => recordNetworkFailure());
    await advance(0);
    await show('hidden');
    act(() => recordNetworkSuccess());
    await advance(5_000);
    act(() => recordNetworkFailure());
    await advance(5_000);
    await show('visible');
    await advance(0);
    expect(state()).toBe('offline 0');
  });

  it('keeps an outage it had confirmed, and checks again at once when shown, not up to 20 s later', async () => {
    net.mockImplementation(fails);
    act(() => recordNetworkFailure());
    await advance(0);
    const before = net.mock.calls.length;
    await show('hidden');
    expect(state()).toBe('offline 0');
    await advance(120_000);
    expect(net).toHaveBeenCalledTimes(before);
    net.mockImplementation(answers);
    await show('visible');
    expect(net).toHaveBeenCalledTimes(before + 1);
    await advance(0);
    expect(state()).toBe('online 1');
  });

  it('counts the 20 s repeat from the show, so no second check follows close behind', async () => {
    net.mockImplementation(fails);
    act(() => recordNetworkFailure());
    await advance(5_000);
    await show('hidden');
    await advance(48_000); // a repeat counted from the failure would fall due 7 s after the show
    net.mockClear();
    await show('visible');
    await advance(19_000);
    expect(net).toHaveBeenCalledTimes(1);
    await advance(1_500);
    expect(net).toHaveBeenCalledTimes(2);
  });

  it('keeps the wait between re-reads while the connection flaps: showing the tab does not cut it short', async () => {
    net.mockImplementation(fails);
    const flap = async () => { act(() => recordNetworkFailure()); await advance(0); act(() => recordNetworkSuccess()); };
    await flap();
    await advance(0);
    expect(state()).toBe('online 1');
    await flap(); // again within 30 s: the next re-read waits 2 s
    await show('hidden');
    await advance(500);
    await show('visible');
    await advance(500);
    expect(state()).toBe('online 1');
    await advance(1_100);
    expect(state()).toBe('online 2');
  });

  it('makes no check when shown if nothing failed', async () => {
    await show('hidden');
    await show('visible');
    await advance(60_000);
    expect(net).not.toHaveBeenCalled();
    expect(state()).toBe('online 0');
  });
});

describe('P1741: a visible tab is as before', () => {
  it('checks on the browser\'s online event', async () => {
    net.mockImplementation(fails);
    act(() => recordNetworkFailure());
    await advance(5_000);
    net.mockClear();
    act(() => { window.dispatchEvent(new Event('online')); });
    await advance(0);
    expect(net).toHaveBeenCalledTimes(1);
  });

  it('checks at once after a failure, then every 20 s', async () => {
    net.mockImplementation(fails);
    act(() => recordNetworkFailure());
    await advance(0);
    expect(net).toHaveBeenCalledTimes(1);
    await advance(20_000);
    expect(net).toHaveBeenCalledTimes(2);
    await advance(20_000);
    expect(net).toHaveBeenCalledTimes(3);
  });
});
