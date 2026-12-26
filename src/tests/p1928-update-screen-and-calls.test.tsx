/**
 * @file p1928-update-screen-and-calls.test.tsx
 * @description P1928: the Android app's "Update the app" screen never covers a call, and the minimum it reads is one the
 * release script can have written.
 */
import { readFileSync } from 'node:fs';
import { act, cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StoreAppUpdateGate } from '@/app/components/pwa/store-app-update-gate';
import { useReportCallShown } from '@/app/contexts/call-presence';
import { __resetStoreAppForTests, compareVersions, isStoreAppTooOld, MIN_STORE_APP_VERSION } from '@/lib/store-app';
import { __resetHandoverForTests, endHandover, takeAnswerMarker } from '@/lib/store-app-calls';
import minimum from '@/lib/store-app-minimum.json';

const CALL = '0f1e2d3c-4b5a-4978-8796-a5b4c3d2e1f0';
type W = { Capacitor?: unknown };
/** The Android app, too old for any minimum, as it answers the page. */
function oldApp() {
  (window as unknown as W).Capacitor = {
    isNativePlatform: () => true,
    Plugins: { StoreShell: { getInfo: async () => ({ version: '0.5' }), setReceiveCalls: async () => ({}) } },
  };
  __resetStoreAppForTests();
}
const Call = ({ on }: { on: boolean }) => { useReportCallShown(on); return null; };
const at = (path: string, on = false) => (
  <MemoryRouter initialEntries={[path]}><StoreAppUpdateGate /><Call on={on} /></MemoryRouter>
);
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

beforeEach(() => { sessionStorage.clear(); window.history.replaceState({}, '', '/'); oldApp(); });
afterEach(() => {
  cleanup();
  __resetHandoverForTests();
  delete (window as unknown as W).Capacitor;
  __resetStoreAppForTests();
});

describe('the update screen and calls', () => {
  it('is away while a call is shown, from the first ring, and comes back after', async () => {
    const view = render(at('/chat'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    view.rerender(at('/chat', true));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    view.rerender(at('/chat', false));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('is away while a call accepted on the phone is handed to the page', async () => {
    window.history.replaceState({}, '', `/chat#answer=${CALL}`);
    expect(takeAnswerMarker()).toBe(CALL);
    render(at('/chat'));
    await settle();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await act(async () => { endHandover(CALL); await Promise.resolve(); });
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('lies under the incoming call card and over the page', async () => {
    const card = /fixed z-\[(\d+)\]/.exec(readFileSync('src/app/components/calls/IncomingCall.tsx', 'utf8'));
    render(at('/chat'));
    const gate = /z-\[(\d+)\]/.exec((await screen.findByRole('dialog')).className);
    expect(Number(gate![1])).toBeLessThan(Number(card![1]));
    expect(Number(gate![1])).toBeGreaterThan(60);
  });

  it.each(['/live', '/live/ABC123', '/transcribe/x', '/LIVE/ABC123'])('stays off %s', async (path) => {
    render(at(path));
    await settle();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});

describe('the minimum', () => {
  it('is 1, or the name of an uploaded version', () => {
    const { releases } = JSON.parse(readFileSync('android/play-releases.json', 'utf8')) as { releases: { versionCode: number }[] };
    const named = releases.map((r) => r.versionCode).filter((c) => c >= 4); // 2 and 3 call themselves "1.0"
    expect(['1', ...named.map((c) => `1.${c}`)]).toContain(minimum.minimum);
    expect([null, ...named]).toContain(minimum.waiting);
    expect(MIN_STORE_APP_VERSION).toBe(minimum.minimum);
  });
  it('tells the versions apart: 2 and 3 are "1.0", version 10 is newer than 9', () => {
    const app = (version: string | null) => ({ shell: 'capacitor' as const, version });
    expect(isStoreAppTooOld(app('1.0'), '1.4')).toBe(true);
    expect(isStoreAppTooOld(app('1.4'), '1.4')).toBe(false);
    expect(isStoreAppTooOld(app('1.10'), '1.9')).toBe(false);
    expect(isStoreAppTooOld(app(null), '1.4')).toBe(false);
    expect(compareVersions('1.10', '1.9')).toBe(1);
  });
});
