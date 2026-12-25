/** P1910: with the website's off switch off, the app is never told that a call may float, and nothing is drawn. */
import { act, render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown }, on: false }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => h.ctx.value }));
vi.mock('@/lib/app-call-floats', () => ({ get CALL_FLOATS_IN_APP() { return h.on; } }));

import { AppCallWindow } from '@/app/components/calls/AppCallWindow';
import { __resetStoreAppForTests } from '@/lib/store-app';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

let floats: ((d: { floating: boolean }) => void) | null;
const setCallFloat = vi.fn(async () => ({}));

beforeEach(() => {
  floats = null;
  setCallFloat.mockClear();
  const addListener = vi.fn(async (_: string, fn: typeof floats) => { floats = fn; return { remove: vi.fn() }; });
  (window as unknown as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: { setCallFloat, addListener } } };
  __resetStoreAppForTests();
  const video = { attach: vi.fn(), detach: vi.fn(() => []) };
  h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'in-call', share: null, tiles: [{ identity: 'a', name: 'Ann', isLocal: false, isSpeaking: false, micMuted: false, video }] } as never) });
});

async function floatIt() {
  await act(async () => { render(<AppCallWindow />); });
  act(() => floats?.({ floating: true }));
  return document.querySelector('[data-app-call-window]');
}

it('on: the app is told and the window is drawn (the control)', async () => {
  h.on = true;
  expect(await floatIt()).not.toBeNull();
  expect(setCallFloat).toHaveBeenCalledWith({ on: true, wide: false });
});

it('off: the app is told nothing and nothing is drawn', async () => {
  h.on = false;
  expect(await floatIt()).toBeNull();
  expect(setCallFloat).not.toHaveBeenCalled();
});
