/** P1477: what somebody sees while the microphone is asked for on the way back into a session, and that it is asked once. */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { completedRoundCount, partnerInSession, useMicGate, waitBeforeStart } from '@/app/pages/live/live-view-rules';

describe('waitBeforeStart', () => {
  it.each([
    ['restoring', [true, true, false, false, false], 'loader'],
    ['back in a session, being asked', [false, true, true, true, false], 'loader'],
    ['back in a session, refused', [false, true, true, false, true], 'dialog'],
    ['control: the lobby, no session', [false, true, false, false, false], null],
    ['control: a refused join holds no session, so the join form stays with its own dialog', [false, true, false, false, true], null],
    ['control: the waiting room draws itself and its own dialog', [false, false, true, true, true], null],
    ['control: a session that is not going live', [false, true, true, false, false], null],
  ] as const)('%s', (_name, [restoring, atStart, held, goingLive, refused], expected) => {
    expect(waitBeforeStart(restoring, atStart, held, goingLive, refused)).toBe(expected);
  });
});

describe('partnerInSession', () => {
  it('a guest is with the host; a host only once a guest came', () => {
    expect(partnerInSession({ joinerName: null }, false, false)).toBe(true);
    expect(partnerInSession({ joinerName: 'Bob' }, true, false)).toBe(true);
    expect(partnerInSession({ joinerName: null }, true, true)).toBe(true);
    expect(partnerInSession({ joinerName: null }, true, false)).toBe(false);
  });
});

describe('useMicGate', () => {
  it('asks once while the gate is rebuilt mid-question, clears the pending move, and can ask again later', async () => {
    let answer: () => void = () => {};
    const ask = vi.fn(() => new Promise<void>((resolve) => { answer = resolve; }));
    const setPending = vi.fn();
    const view = renderHook(({ pending, gate }) => useMicGate(pending, gate, setPending), { initialProps: { pending: true, gate: () => ask() } });
    view.rerender({ pending: true, gate: () => ask() }); // the microphone's status changed to "checking"
    view.rerender({ pending: true, gate: () => ask() }); // and to "denied"
    expect(ask).toHaveBeenCalledTimes(1);
    await act(async () => { answer(); });
    expect(setPending).toHaveBeenCalledWith(false);
    view.rerender({ pending: false, gate: () => ask() });
    expect(ask).toHaveBeenCalledTimes(1);
    view.rerender({ pending: true, gate: () => ask() });
    expect(ask).toHaveBeenCalledTimes(2);
  });
});

describe('completedRoundCount', () => {
  it('leaves skipped rounds out, and counts none for no history', () => {
    expect(completedRoundCount([{}, { skipped: true }, { skipped: false }])).toBe(2);
    expect(completedRoundCount(undefined)).toBe(0);
  });
});
