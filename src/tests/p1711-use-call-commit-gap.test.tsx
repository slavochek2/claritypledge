/**
 * P1711 review round 17 (Codex 1, GLM 5): `alive` refused only a join that STARTED after unmount. A join already waiting
 * on its pass, whose pass came back inside the commit that unmounts the hook, went on to ask for the microphone: the
 * passive cleanup that moves the join's generation on runs later. act() flushes that cleanup at once, so these render
 * without act (as p1711-call-provider-commit-gap.test.tsx does). Control: the same pass, no unmount, and the join goes on.
 */
import { useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCallRuntime } from '@/lib/calls/call-loader';
import { useCall, type UseCall } from '@/lib/calls/use-call';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let prevActEnv: boolean | undefined;
let root: Root;
let call: UseCall | null = null;
let onCommit: (() => void) | null = null;

const requestPass = vi.fn();
const acquireMic = vi.fn(() => new Promise<MediaStream>(() => {})); // never answers: the test only asks whether it is asked

function Host() {
  call = useCall({ signedIn: true, requestPass, acquireMic, createRoom: vi.fn() } as never);
  return null;
}
/** A sibling whose layout cleanup runs in the same commit as the hook's, and hands the pass back there. */
function Commit() {
  useLayoutEffect(() => () => onCommit?.(), []);
  return null;
}
const tree = (on: boolean) => (on ? <><Host /><Commit /></> : null);

/** Starts a join waiting on its pass; returns the pass's resolver. */
async function pendingJoin() {
  let answer!: () => void;
  requestPass.mockImplementation(() => new Promise((r) => {
    answer = () => r({ ok: true, pass: {} });
  }));
  void call?.join('chat-1');
  await tick(10);
  expect(requestPass).toHaveBeenCalledTimes(1);
  return answer;
}

// P1749: the join also waits for the call engine. Loaded first, or both cases would end before the join gets anywhere.
beforeAll(() => loadCallRuntime());
beforeEach(async () => {
  prevActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = false;
  requestPass.mockReset();
  acquireMic.mockClear();
  onCommit = null;
  call = null;
  root = createRoot(document.createElement('div'));
  root.render(tree(true));
  await tick(20);
});
afterEach(async () => {
  root.unmount();
  await tick(0);
  actEnv.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
});

describe('P1711 useCall: a pass that comes back inside the unmount commit', () => {
  it('the hook unmounts: the pass arrives during the commit, and the microphone is never asked for', async () => {
    onCommit = await pendingJoin();
    root.render(tree(false)); // a default-lane update, as a sign-out or account switch is
    await tick(50);
    expect(acquireMic).not.toHaveBeenCalled();
  });
  it('control: no unmount, the same pass, and the join goes on to the microphone', async () => {
    const answer = await pendingJoin();
    answer();
    await tick(20);
    expect(acquireMic).toHaveBeenCalledTimes(1);
  });
});
