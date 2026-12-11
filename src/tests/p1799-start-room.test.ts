/**
 * @file p1799-start-room.test.ts
 * @description P1799 review r4 (Codex 2): Join on a call already recording waits on a read (and maybe a question). A
 * newer press made meanwhile wins: the older one, resolved last, starts nothing; nor does one whose wait outlasted the
 * start of a sign-out. The control: a single press goes ahead.
 */
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ live: [] as Array<(v: null) => void> }));
vi.mock('@/app/data/call-recordings', () => ({
  getLiveRecording: vi.fn(() => new Promise((r) => { h.live.push(r as (v: null) => void); })),
}));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: vi.fn().mockResolvedValue(null) }));

import { useStartRoom } from '@/app/contexts/use-start-room';
import { whileSigningOut } from '@/app/data/before-sign-out';
import type { ChatCall } from '@/app/data/chat-calls';

function mount() {
  const order: string[] = [];
  const running = new Map([['a', {} as ChatCall], ['b', {} as ChatCall]]);
  const start = vi.fn(async (id: string) => { order.push(`start:${id}`); });
  const hook = renderHook(() => useStartRoom('u1', running, () => order.push('close'), () => order.push('leave'), start));
  return { hook, order };
}

describe('P1799 useStartRoom', () => {
  it('a single press goes ahead once the read says not recording (control)', async () => {
    h.live.length = 0;
    const { hook, order } = mount();
    let p: Promise<boolean> = Promise.resolve(false);
    act(() => { p = hook.result.current.tryStartRoom('a'); });
    await act(async () => { h.live[0](null); expect(await p).toBe(true); });
    expect(order).toEqual(['close', 'leave', 'start:a']);
  });

  it('the older press, resolved after a newer one, starts nothing', async () => {
    h.live.length = 0;
    const { hook, order } = mount();
    let older: Promise<boolean> = Promise.resolve(false);
    let newer: Promise<boolean> = Promise.resolve(false);
    act(() => { older = hook.result.current.tryStartRoom('a'); });
    act(() => { newer = hook.result.current.tryStartRoom('b'); });
    await act(async () => { h.live[1](null); expect(await newer).toBe(true); });
    await act(async () => { h.live[0](null); expect(await older).toBe(false); });
    expect(order).toEqual(['close', 'leave', 'start:b']);
  });

  it('a sign-out begun while the read was out stops the press', async () => {
    h.live.length = 0;
    const { hook, order } = mount();
    let p: Promise<boolean> = Promise.resolve(true);
    act(() => { p = hook.result.current.tryStartRoom('a'); });
    let settle: () => void = () => {};
    const signingOut = whileSigningOut(() => new Promise<void>((r) => { settle = r; }));
    await act(async () => { h.live[0](null); expect(await p).toBe(false); });
    expect(order).toEqual([]);
    settle();
    await signingOut;
  });
});
