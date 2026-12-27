/** P1941: a call keeps the phone awake, but not while it floats with only a profile picture to show. */
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CallShare, CallTile } from '@/lib/calls/call-config';

const h = vi.hoisted(() => ({ floating: false, listeners: new Set<() => void>() }));
vi.mock('@/lib/store-app-call-view', async (orig) => {
  const { useSyncExternalStore } = await import('react');
  const sub = (l: () => void) => { h.listeners.add(l); return () => { h.listeners.delete(l); }; };
  return { ...(await orig<object>()), useAppFloating: () => useSyncExternalStore(sub, () => h.floating) };
});

import { useCallWakeLock } from '@/app/components/calls/use-call-wake-lock';

const video = {} as never;
const tile = (over: object) => ({ identity: 'x', isLocal: false, video: null, ...over }) as unknown as CallTile;
const voice = { tiles: [tile({ isLocal: true }), tile({})], share: null };
const mineOnly = { tiles: [tile({ isLocal: true, video }), tile({})], share: null };
const theirs = { tiles: [tile({ isLocal: true }), tile({ video })], share: null };
const share = (isLocal: boolean) => ({ ...voice, share: { identity: 'x', name: 'x', isLocal, video } as unknown as CallShare });
type Call = typeof voice | ReturnType<typeof share>;

let held: number;
const request = vi.fn(async () => { held += 1; return { release: async () => { held -= 1; } }; });
const float = (on: boolean) => act(async () => { h.floating = on; h.listeners.forEach((l) => l()); });
type Mode = Parameters<typeof useCallWakeLock>[0];
const start = async (call: Call | undefined, mode: Mode = 'direct') => {
  const view = renderHook((p: { call: Call | undefined }) => useCallWakeLock(mode, p.call), { initialProps: { call } });
  await act(async () => {});
  return (next: Call) => act(async () => view.rerender({ call: next }));
};

beforeEach(() => { held = 0; h.floating = false; Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true }); });
afterEach(() => { cleanup(); delete (navigator as unknown as { wakeLock?: unknown }).wakeLock; });

it('a voice call keeps the phone awake in front, lets it sleep while it floats, and keeps it awake again on return', async () => {
  await start(voice);
  expect(held).toBe(1);
  await float(true);
  expect(held).toBe(0);
  await float(false);
  expect(held).toBe(1);
});

it('while it floats, only a picture of somebody else keeps the phone awake', async () => {
  const become = await start(voice);
  await float(true);
  for (const [call, want] of [[theirs, 1], [mineOnly, 0], [share(false), 1], [share(true), 0]] as const) {
    await become(call);
    expect(held).toBe(want);
  }
});

it.each([['ringing', 1], ['connecting', 1], ['direct', 1], ['group', 1], ['ended', 0], [undefined, 0]] as const)('call screen %s: locks held %i', async (mode, want) => {
  const view = renderHook(() => useCallWakeLock(mode, undefined));
  await act(async () => {});
  expect(held).toBe(want);
  view.unmount();
});
