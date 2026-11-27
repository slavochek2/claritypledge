/**
 * P1733 fix round 9 (Codex r9 #3): the shared Clarify runner makes no request from a hidden tab (metered-services rule 3).
 * A run asked for while the tab is hidden is sent once when the tab is shown; a re-invoke whose pause ran while hidden waits the same way.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { invokeClarifyDraft, markClarifyFailed } = vi.hoisted(() => ({ invokeClarifyDraft: vi.fn(), markClarifyFailed: vi.fn() }));
vi.mock('@/app/data/clarify-service', () => ({ invokeClarifyDraft, markClarifyFailed }));

import { REINVOKES, forgetClarifyRun, resetClarifyRuns, runClarifyDraft } from '@/app/pages/chat/clarify-run';

let visibility: 'visible' | 'hidden' = 'visible';
const show = () => { visibility = 'visible'; document.dispatchEvent(new Event('visibilitychange')); };
const hide = () => { visibility = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); };
const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };

beforeEach(() => {
  resetClarifyRuns();
  invokeClarifyDraft.mockReset();
  markClarifyFailed.mockReset();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('runClarifyDraft and a hidden tab', () => {
  it('control: a visible tab invokes at once', async () => {
    invokeClarifyDraft.mockResolvedValue({ ok: true });
    await runClarifyDraft('d1');
    expect(invokeClarifyDraft).toHaveBeenCalledTimes(1);
  });

  it('a run asked for while hidden makes no request until the tab is shown, then exactly one', async () => {
    invokeClarifyDraft.mockResolvedValue({ ok: true });
    visibility = 'hidden';
    const done = runClarifyDraft('d1');
    await flush();
    document.dispatchEvent(new Event('visibilitychange')); // a change that is still hidden
    await flush();
    expect(invokeClarifyDraft, 'no request while hidden').toHaveBeenCalledTimes(0);
    show();
    await done;
    expect(invokeClarifyDraft, 'one request once shown').toHaveBeenCalledTimes(1);
    show();
    await flush();
    expect(invokeClarifyDraft, 'a later show sends nothing more').toHaveBeenCalledTimes(1);
  });

  it('a run parked while hidden and replaced by a retry sends nothing once shown: one invoke in total', async () => {
    invokeClarifyDraft.mockResolvedValue({ ok: true });
    visibility = 'hidden';
    const first = runClarifyDraft('d1');
    await flush();
    forgetClarifyRun('d1');
    const retry = runClarifyDraft('d1');
    await flush();
    expect(invokeClarifyDraft, 'no request while hidden').toHaveBeenCalledTimes(0);
    show();
    await Promise.all([first, retry]);
    await flush();
    expect(invokeClarifyDraft, 'only the retry sends').toHaveBeenCalledTimes(1);
  });

  it('control: one hidden-then-shown run, no retry, invokes once', async () => {
    invokeClarifyDraft.mockResolvedValue({ ok: true });
    visibility = 'hidden';
    const done = runClarifyDraft('d1');
    await flush();
    show();
    await done;
    expect(invokeClarifyDraft).toHaveBeenCalledTimes(1);
  });

  it('a run that ends failed while the tab is hidden never marks it failed (the server sweep does), not even once shown', async () => {
    let resolveInvoke: (v: unknown) => void = () => undefined;
    invokeClarifyDraft.mockImplementation(() => new Promise((res) => { resolveInvoke = res; }));
    markClarifyFailed.mockResolvedValue(undefined);
    const done = runClarifyDraft('d1');
    await flush();
    expect(invokeClarifyDraft).toHaveBeenCalledTimes(1);
    hide();
    resolveInvoke({ ok: false, reason: 'failed' });
    await flush();
    expect(markClarifyFailed, 'not while hidden').toHaveBeenCalledTimes(0);
    show();
    await done;
    await flush();
    expect(markClarifyFailed, 'not once shown either').toHaveBeenCalledTimes(0);
    show();
    await flush();
    expect(markClarifyFailed, 'a later show sends nothing').toHaveBeenCalledTimes(0);
  });

  it('control: failed while visible marks it failed at once', async () => {
    invokeClarifyDraft.mockResolvedValue({ ok: false, reason: 'failed' });
    markClarifyFailed.mockResolvedValue(undefined);
    await runClarifyDraft('d1');
    expect(markClarifyFailed).toHaveBeenCalledTimes(1);
  });

  it('a run whose call fails after a retry replaced it (tab visible) marks nothing; only the retry runs', async () => {
    const resolvers: Array<(v: unknown) => void> = [];
    invokeClarifyDraft.mockImplementationOnce(() => new Promise((res) => { resolvers.push(res); })).mockResolvedValue({ ok: true });
    markClarifyFailed.mockResolvedValue(undefined);
    const first = runClarifyDraft('d1');
    await flush();
    expect(invokeClarifyDraft, 'call 1 is out').toHaveBeenCalledTimes(1);
    forgetClarifyRun('d1');
    await runClarifyDraft('d1'); // the retry
    expect(invokeClarifyDraft, 'the retry sent its own call').toHaveBeenCalledTimes(2);
    resolvers[0]!({ ok: false, reason: 'failed' });
    await first;
    await flush();
    expect(markClarifyFailed, 'the replaced run marks nothing').toHaveBeenCalledTimes(0);
  });

  it('control: a call that fails visible with no retry in between marks it failed once', async () => {
    let resolveInvoke: (v: unknown) => void = () => undefined;
    invokeClarifyDraft.mockImplementation(() => new Promise((res) => { resolveInvoke = res; }));
    markClarifyFailed.mockResolvedValue(undefined);
    const done = runClarifyDraft('d1');
    await flush();
    resolveInvoke({ ok: false, reason: 'failed' });
    await done;
    await flush();
    expect(markClarifyFailed).toHaveBeenCalledTimes(1);
    expect(markClarifyFailed).toHaveBeenCalledWith('d1');
  });

  it('a re-invoke whose pause ran while hidden waits for the tab; the total stays 1 + REINVOKES', async () => {
    vi.useFakeTimers();
    invokeClarifyDraft.mockResolvedValue({ ok: true, pending: true });
    const done = runClarifyDraft('d1');
    await vi.advanceTimersByTimeAsync(0);
    expect(invokeClarifyDraft).toHaveBeenCalledTimes(1);
    hide();
    await vi.advanceTimersByTimeAsync(10_000); // well past the 1-3 s pause
    expect(invokeClarifyDraft, 'no re-invoke while hidden').toHaveBeenCalledTimes(1);
    show();
    await vi.advanceTimersByTimeAsync(10_000);
    await done;
    expect(invokeClarifyDraft, 'bounded: the first call plus REINVOKES').toHaveBeenCalledTimes(1 + REINVOKES);
  });
});
