/**
 * @file p1799-start-room.test.ts
 * @description P1799 review r4 (Codex 2): Join on a call already recording waits on a read (and maybe a question). A
 * newer press made meanwhile wins: the older one, resolved last, starts nothing; nor does one whose wait outlasted the
 * start of a sign-out. The control: a single press goes ahead.
 */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ live: [] as Array<(v: unknown) => void> }));
vi.mock('@/app/data/call-recordings', () => ({
  getLiveRecording: vi.fn(() => new Promise((r) => { h.live.push(r as (v: unknown) => void); })),
}));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: vi.fn().mockResolvedValue(null) }));

import { useStartRoom } from '@/app/contexts/use-start-room';
import { whileSigningOut } from '@/app/data/before-sign-out';

function mount() {
  const order: string[] = [];
  const start = vi.fn(async (id: string) => { order.push(`start:${id}`); });
  const attempt = { current: 0 };
  const hook = renderHook(({ account }: { account: string | null }) => useStartRoom(account, attempt, () => order.push('close'), () => order.push('leave'), start), { initialProps: { account: 'u1' as string | null } });
  return { hook, order, attempt };
}

describe('P1799 useStartRoom', () => {
  it('a single press goes ahead once the read says not recording (control)', async () => {
    h.live.length = 0;
    const { hook, order } = mount();
    let p: Promise<boolean> = Promise.resolve(false);
    act(() => { p = hook.result.current.tryStartRoom('a'); });
    await act(async () => { h.live[0]!(null); expect(await p).toBe(true); });
    expect(order).toEqual(['close', 'leave', 'start:a']);
  });

  it('a recording call asks first, also when this tab has not heard of the running call; Leave joins nothing', async () => {
    h.live.length = 0;
    const { hook, order } = mount();
    let p: Promise<boolean> = Promise.resolve(true);
    act(() => { p = hook.result.current.tryStartRoom('a'); });
    await act(async () => { h.live[0]!({ recordingId: 'r1' }); });
    expect(hook.result.current.joinNotice.ask).toEqual({ transcribed: false });
    expect(order).toEqual([]);
    await act(async () => { hook.result.current.joinNotice.answer(false); expect(await p).toBe(false); });
    expect(order).toEqual([]);
  });

  it('signed out (say, in another tab) while the question is open: it closes and nothing starts', async () => {
    h.live.length = 0;
    const { hook, order } = mount();
    let p: Promise<boolean> = Promise.resolve(true);
    act(() => { p = hook.result.current.tryStartRoom('a'); });
    await act(async () => { h.live[0]!({ recordingId: 'r1' }); });
    expect(hook.result.current.joinNotice.ask).not.toBeNull();
    act(() => hook.rerender({ account: null }));
    await act(async () => { expect(await p).toBe(false); });
    expect(hook.result.current.joinNotice.ask).toBeNull();
    expect(order).toEqual([]);
  });

  it('the older press, resolved after a newer one, starts nothing', async () => {
    h.live.length = 0;
    const { hook, order } = mount();
    let older: Promise<boolean> = Promise.resolve(false);
    let newer: Promise<boolean> = Promise.resolve(false);
    act(() => { older = hook.result.current.tryStartRoom('a'); });
    act(() => { newer = hook.result.current.tryStartRoom('b'); });
    await act(async () => { h.live[1]!(null); expect(await newer).toBe(true); });
    await act(async () => { h.live[0]!(null); expect(await older).toBe(false); });
    expect(order).toEqual(['close', 'leave', 'start:b']);
  });

  it('Leave (or another account) while the read was out stops the press: it moves the shared counter on', async () => {
    h.live.length = 0;
    const { hook, order, attempt } = mount();
    let p: Promise<boolean> = Promise.resolve(true);
    act(() => { p = hook.result.current.tryStartRoom('a'); });
    attempt.current += 1;
    await act(async () => { h.live[0]!(null); expect(await p).toBe(false); });
    expect(order).toEqual([]);
  });

  it('a sign-out begun while the read was out stops the press', async () => {
    h.live.length = 0;
    const { hook, order } = mount();
    let p: Promise<boolean> = Promise.resolve(true);
    act(() => { p = hook.result.current.tryStartRoom('a'); });
    let settle: () => void = () => {};
    const signingOut = whileSigningOut(() => new Promise<void>((r) => { settle = r; }));
    await act(async () => { h.live[0]!(null); expect(await p).toBe(false); });
    expect(order).toEqual([]);
    settle();
    await signingOut;
  });
});
