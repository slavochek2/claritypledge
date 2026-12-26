/**
 * P1849: the Android app never rang in the background, because the component that turns "receive calls" on was tested
 * alone and never mounted. These tests render the real ChatLayer (the app's mount point), so removing the mount fails
 * them. Auth, home readiness and the call engine are stand-ins; a /live path keeps the chat's own reads off.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  auth: {
    user: { id: 'A' } as { id: string } | null,
    session: { user: { id: 'A' } } as { user: { id: string } } | null,
    isLoading: false,
    sessionChecked: true,
  },
  call: { status: 'idle' as string, failure: null, tiles: [] as unknown[], place: { room: null, session: null, seat: 0 }, moving: null, join: vi.fn(), leave: vi.fn() },
  registerThisPhone: vi.fn(async () => 'registered'),
}));
vi.mock('@/auth', async (ia) => ({ ...(await ia<typeof import('@/auth')>()), useAuth: () => h.auth }));
vi.mock('@/app/routes/home-readiness', () => ({ useHomeReadiness: () => ({ state: 'signed-in', retry: () => {} }) }));
vi.mock('@/lib/calls/use-call', async (ia) => ({ ...(await ia<typeof import('@/lib/calls/use-call')>()), useCall: () => ({ ...h.call }) }));
vi.mock('@/lib/push-registration', () => ({ registerThisPhone: h.registerThisPhone }));

import { ChatLayer } from '@/app/contexts/chat-layer';
import { STORE_APP_CALLS_COPY as COPY } from '@/app/components/pwa/store-app-calls-copy';
import { __resetStoreAppForTests } from '@/lib/store-app';

type Phone = { receiveCalls: boolean; notificationsEnabled: boolean; fullScreenAllowed: boolean };
type W = { Capacitor?: unknown };

/** A phone as StoreShellPlugin answers: turning calls on asks `answer()` when notifications are off. */
function installPhone(over: Partial<Phone> = {}, answer: () => Promise<boolean> | boolean = () => true) {
  const phone: Phone = { receiveCalls: false, notificationsEnabled: false, fullScreenAllowed: true, ...over };
  const read = () => ({ ...phone, canRing: phone.receiveCalls && phone.notificationsEnabled && phone.fullScreenAllowed });
  const asked = vi.fn();
  const shell = {
    getInfo: vi.fn(async () => read()),
    setReceiveCalls: vi.fn(async ({ on }: { on: boolean }) => {
      if (on && !phone.notificationsEnabled) {
        asked();
        phone.notificationsEnabled = await answer();
        phone.receiveCalls = phone.notificationsEnabled;
      } else phone.receiveCalls = on;
      return read();
    }),
    openCallSetting: vi.fn(async () => {}),
    setAccount: vi.fn(async () => ({})),
    callState: vi.fn(async () => {}),
    confirmAnswer: vi.fn(async () => ({ ok: true })),
    addListener: vi.fn(async () => ({ remove: vi.fn() })),
  };
  (window as unknown as W).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: shell } };
  __resetStoreAppForTests();
  return { phone, shell, asked, read };
}
const tree = () => (
  <MemoryRouter initialEntries={['/live/x']}>
    <ChatLayer><div>page</div></ChatLayer>
  </MemoryRouter>
);
const settle = () => act(async () => { for (let i = 0; i < 10; i++) await Promise.resolve(); });
const comeBack = async () => { act(() => { document.dispatchEvent(new Event('visibilitychange')); }); await settle(); };
/** The app closed and opened again: a new page load, with the app session's storage gone. */
async function reopen() {
  cleanup();
  sessionStorage.clear();
  __resetStoreAppForTests();
  render(tree());
  await settle();
}

/** The person was asked once, refused, and the card is up. The card alone can be drawn an instant before the question. */
async function refused(p: ReturnType<typeof installPhone>) {
  await waitFor(() => expect(p.asked).toHaveBeenCalledTimes(1));
  await settle();
  expect(await screen.findByText(COPY.cannotRing)).toBeTruthy();
}

// ChatLayer loads this part on demand. Its first load alone can outlast the tests' 1 s waits on a busy machine.
beforeAll(async () => { await import('@/app/contexts/call-layer-overlays'); }, 60_000);
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  h.auth.user = { id: 'A' };
  h.auth.session = { user: { id: 'A' } };
  h.call.status = 'idle';
  h.registerThisPhone.mockClear();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as unknown as W).Capacitor;
  __resetStoreAppForTests();
});

describe('P1849: the app turns calls on at the first open after sign-in', () => {
  it('asks by itself, with no card of ours first; after Allow the phone can ring and is registered', async () => {
    let allow: (v: boolean) => void = () => {};
    const p = installPhone({}, () => new Promise<boolean>((r) => { allow = r; }));
    render(tree());
    await waitFor(() => expect(p.asked).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('region', { name: /calls/i })).toBeNull();
    h.registerThisPhone.mockClear();
    await act(async () => { allow(true); });
    await settle();
    expect(p.read().canRing).toBe(true);
    expect(h.registerThisPhone).toHaveBeenCalledWith('A');
    expect(screen.queryByRole('region', { name: /calls/i })).toBeNull();
  });

  it('with notifications already allowed, calls turn on without a question', async () => {
    const p = installPhone({ notificationsEnabled: true });
    render(tree());
    await waitFor(() => expect(p.read().canRing).toBe(true));
    expect(p.asked).not.toHaveBeenCalled();
  });

  it('after a refusal: no later open asks again, the card opens the setting, and coming back with notifications on turns calls on', async () => {
    const p = installPhone({}, () => false);
    render(tree());
    await refused(p);
    expect(screen.getByText(COPY.needNotifications)).toBeTruthy();
    await reopen();
    await comeBack();
    expect(p.shell.setReceiveCalls).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: COPY.openSetting }));
    expect(p.shell.openCallSetting).toHaveBeenCalledWith({ which: 'notifications' });
    await comeBack(); // without changing anything
    expect(p.shell.setReceiveCalls).toHaveBeenCalledTimes(1);
    p.phone.notificationsEnabled = true;
    await comeBack();
    expect(p.read().canRing).toBe(true);
    expect(screen.queryByText(COPY.cannotRing)).toBeNull();
  });

  it('after a refusal, notifications turned on elsewhere do not turn calls on: the card offers it', async () => {
    const p = installPhone({}, () => false);
    render(tree());
    await refused(p);
    p.phone.notificationsEnabled = true;
    await reopen();
    expect(p.phone.receiveCalls).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: COPY.turnOn }));
    await settle();
    expect(p.read().canRing).toBe(true);
  });

  it('"Turn off calls" closes the card and is never undone by a later open', async () => {
    const p = installPhone({ receiveCalls: true, notificationsEnabled: true, fullScreenAllowed: false });
    render(tree());
    fireEvent.click(await screen.findByRole('button', { name: COPY.turnOff }));
    await settle();
    expect(p.phone.receiveCalls).toBe(false);
    expect(screen.queryByRole('region', { name: /calls/i })).toBeNull();
    await reopen();
    await comeBack();
    expect(p.phone.receiveCalls).toBe(false);
    expect(p.shell.setReceiveCalls).toHaveBeenCalledTimes(1);
  });

  it('waits while a call is on, and asks when it ends', async () => {
    h.call.status = 'in-call';
    const p = installPhone();
    const view = render(tree());
    await settle();
    expect(p.shell.setReceiveCalls).not.toHaveBeenCalled();
    h.call.status = 'idle';
    view.rerender(tree());
    await waitFor(() => expect(p.asked).toHaveBeenCalledTimes(1));
  });

  it('an app that could not ask (the request failed) asks at the next open', async () => {
    const p = installPhone();
    const works = p.shell.setReceiveCalls.getMockImplementation()!;
    p.shell.setReceiveCalls.mockRejectedValue(new Error('closing'));
    render(tree());
    await waitFor(() => expect(p.shell.setReceiveCalls).toHaveBeenCalledTimes(1));
    await settle();
    await comeBack();
    expect(p.shell.setReceiveCalls).toHaveBeenCalledTimes(1); // once per open, not in a loop
    p.shell.setReceiveCalls.mockImplementation(works);
    await reopen();
    expect(p.asked).toHaveBeenCalledTimes(1);
    expect(p.read().canRing).toBe(true);
  });

  it('a second account on the same phone is asked once too', async () => {
    const p = installPhone({}, () => false);
    render(tree());
    await refused(p);
    h.auth.user = { id: 'B' };
    h.auth.session = { user: { id: 'B' } };
    await reopen();
    await reopen();
    expect(p.asked).toHaveBeenCalledTimes(2);
  });

  it('"Not now" after a visit to the settings takes back the wish to turn calls on, and counts for this account only', async () => {
    const p = installPhone({}, () => false);
    render(tree());
    fireEvent.click(await screen.findByRole('button', { name: COPY.openSetting }));
    await comeBack();
    fireEvent.click(screen.getByRole('button', { name: COPY.notNow }));
    p.phone.notificationsEnabled = true;
    await comeBack();
    expect(p.phone.receiveCalls).toBe(false);
    p.phone.notificationsEnabled = false;
    cleanup(); // the same app session, another account
    h.auth.user = { id: 'B' };
    h.auth.session = { user: { id: 'B' } };
    render(tree());
    expect(await screen.findByText(COPY.cannotRing)).toBeTruthy();
  });

  it('signing out while the question is open does not register the phone for the person who left', async () => {
    let allow: (v: boolean) => void = () => {};
    const p = installPhone({}, () => new Promise<boolean>((r) => { allow = r; }));
    const view = render(tree());
    await waitFor(() => expect(p.asked).toHaveBeenCalledTimes(1));
    h.auth.user = null;
    h.auth.session = null;
    view.rerender(tree());
    h.registerThisPhone.mockClear();
    await act(async () => { allow(true); });
    await settle();
    expect(h.registerThisPhone).not.toHaveBeenCalledWith('A');
  });

  it('without storage it never asks by itself (it could not remember the answer); the card is there instead', async () => {
    const p = installPhone();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('blocked'); });
    render(tree());
    expect(await screen.findByText(COPY.cannotRing)).toBeTruthy();
    expect(p.shell.setReceiveCalls).not.toHaveBeenCalled();
  });

  it('in a browser nothing is asked and nothing shows', async () => {
    const p = installPhone();
    (window as unknown as { Capacitor: { isNativePlatform: () => boolean } }).Capacitor.isNativePlatform = () => false;
    __resetStoreAppForTests();
    render(tree());
    await settle();
    expect(p.shell.getInfo).not.toHaveBeenCalled();
    expect(p.shell.setReceiveCalls).not.toHaveBeenCalled();
    expect(screen.queryByRole('region', { name: /calls/i })).toBeNull();
  });
});
