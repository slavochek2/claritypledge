/**
 * @file p1738-part-b-page.test.tsx
 * @description P1738 Part B, the page's side of the store app's ringing: the StoreShell wrappers, the answer marker,
 * the call-state and hold hook, the ring signals in the app, the canRing branch of push registration, and the
 * receive-calls card.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  startTone: vi.fn(),
  showCallNotice: vi.fn(),
  closeCallNotice: vi.fn(),
  ctx: { value: null as unknown },
}));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc } }));
vi.mock('@/lib/calls/call-sounds', () => ({ startTone: h.startTone }));
vi.mock('@/lib/calls/call-notify', () => ({ showCallNotice: h.showCallNotice, closeCallNotice: h.closeCallNotice }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => h.ctx.value }));

import { __resetStoreAppForTests } from '@/lib/store-app';
import {
  noteCallsAsked, onCallHold, openCallSetting, readCallSettings, reportCallState, setAppAccount, setReceiveCalls,
  storeAppCanRingCalls, takeAnswerMarker, __resetHandoverForTests,
} from '@/lib/store-app-calls';
import { useStoreAppCall } from '@/app/contexts/use-store-app-call';
import { useRingSignals } from '@/app/contexts/use-ring-signals';
import { __resetPushRegistrationForTests, registerThisPhone } from '@/lib/push-registration';
import { StoreAppCallsCard } from '@/app/components/pwa/StoreAppCallsCard';
import { STORE_APP_CALLS_COPY as COPY } from '@/app/components/pwa/store-app-calls-copy';

const CALL_X = '11111111-1111-4111-8111-111111111111';
const CALL_Y = '22222222-2222-4222-8222-222222222222';
const CONV = '33333333-3333-4333-8333-333333333333';

type W = { Capacitor?: unknown };
type Shell = Record<string, ReturnType<typeof vi.fn>>;

/** Fakes the Capacitor app with a StoreShell plugin; `over` replaces or adds methods. */
function idleCtx(account: string | null, status = 'idle', incoming: unknown = null) {
  return { account, call: { status }, direct: { incoming, outgoing: null } };
}

function installApp(over: Shell = {}): Shell {
  const shell: Shell = {
    setAccount: vi.fn(async () => ({})),
    setReceiveCalls: vi.fn(async () => ({})),
    openCallSetting: vi.fn(async () => {}),
    callState: vi.fn(async () => {}),
    // The app confirms the Accept it handed over (security review); tests that refuse it override this.
    confirmAnswer: vi.fn(async () => ({ ok: true })),
    getInfo: vi.fn(async () => ({})),
    addListener: vi.fn(async () => ({ remove: vi.fn() })),
    ...over,
  };
  (window as unknown as W).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: shell } };
  __resetStoreAppForTests();
  return shell;
}
function settings(o: Partial<{ receiveCalls: boolean; notificationsEnabled: boolean; fullScreenAllowed: boolean; canRing: boolean }>) {
  return { receiveCalls: false, notificationsEnabled: false, fullScreenAllowed: false, canRing: false, ...o };
}
function setHash(hash: string) { history.replaceState(null, '', `/chats${hash}`); }
function setVisibility(v: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => v });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  vi.useRealTimers();
  h.rpc.mockReset();
  h.rpc.mockResolvedValue({ error: null });
  h.startTone.mockReset();
  h.showCallNotice.mockReset();
  h.closeCallNotice.mockReset();
  h.ctx.value = idleCtx('user-1');
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', '/chats');
  __resetPushRegistrationForTests();
});
afterEach(() => {
  cleanup();
  __resetHandoverForTests();
  vi.useRealTimers();
  delete (window as unknown as W).Capacitor;
  localStorage.clear();
  sessionStorage.clear();
  __resetStoreAppForTests();
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => false });
});

describe('store-app-calls outside the app and the answer marker', () => {
  it('every function is a no-op outside the store app (no plugin call)', async () => {
    const shell: Shell = { setAccount: vi.fn(), setReceiveCalls: vi.fn(), openCallSetting: vi.fn(), callState: vi.fn(), getInfo: vi.fn(), addListener: vi.fn() };
    (window as unknown as W).Capacitor = { isNativePlatform: () => false, Plugins: { StoreShell: shell } };
    __resetStoreAppForTests();
    expect(storeAppCanRingCalls()).toBe(false);
    await setAppAccount('u', 'key');
    expect(await readCallSettings()).toBeNull();
    expect(await setReceiveCalls(true)).toBeNull();
    await openCallSetting('notifications');
    await reportCallState('connected', CONV);
    await reportCallState('ended');
    const off = onCallHold(() => {});
    off();
    Object.values(shell).forEach((fn) => expect(fn).not.toHaveBeenCalled());
  });

  it('takeAnswerMarker answers nothing in a browser: a link carrying the marker is left alone (review round 1)', () => {
    setHash(`#answer=${CALL_X}`);
    expect(takeAnswerMarker()).toBeNull();
    expect(window.location.hash).toBe(`#answer=${CALL_X}`);
  });

  it('takeAnswerMarker, in the app, reads the call id and removes the fragment', () => {
    installApp();
    setHash(`#answer=${CALL_X}`);
    expect(takeAnswerMarker()).toBe(CALL_X);
    expect(window.location.hash).toBe('');
    expect(window.location.pathname).toBe('/chats');
    expect(takeAnswerMarker()).toBeNull();
  });

  it('takeAnswerMarker rejects malformed ids and leaves the address alone', () => {
    installApp();
    for (const bad of ['#answer=not-a-uuid', '#answer=AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA', `#answer=${CALL_X}x`, '#answer=', '#other=1']) {
      setHash(bad);
      expect(takeAnswerMarker()).toBeNull();
      expect(window.location.hash).toBe(bad);
    }
    // 36 characters of the right alphabet but the wrong shape
    setHash('#answer=' + 'a'.repeat(36));
    expect(takeAnswerMarker()).toBeNull();
    expect(window.location.hash).toBe('#answer=' + 'a'.repeat(36));
  });
});

describe('store-app-calls inside the app', () => {
  it('setAppAccount sends the user and the anon key only when given', async () => {
    const shell = installApp();
    await setAppAccount('u1', 'anon');
    expect(shell.setAccount).toHaveBeenCalledWith({ userId: 'u1', anonKey: 'anon' });
    await setAppAccount(null, undefined);
    expect(shell.setAccount).toHaveBeenLastCalledWith({ userId: null });
  });

  it('reportCallState("connected") refuses a non-UUID conversation id', async () => {
    const shell = installApp();
    await reportCallState('connected', 'not-a-uuid');
    await reportCallState('connected', null);
    await reportCallState('connected');
    expect(shell.callState).not.toHaveBeenCalled();
    await reportCallState('connected', CONV);
    expect(shell.callState).toHaveBeenCalledWith({ state: 'connected', conversationId: CONV });
    await reportCallState('ended');
    expect(shell.callState).toHaveBeenLastCalledWith({ state: 'ended' });
  });

  it('onCallHold forwards held true and false', async () => {
    let cb: (d: { held?: boolean }) => void = () => {};
    const remove = vi.fn();
    const shell = installApp({ addListener: vi.fn(async (_e: string, fn: typeof cb) => { cb = fn; return { remove }; }) });
    const seen: boolean[] = [];
    const off = onCallHold((held) => seen.push(held));
    await Promise.resolve();
    expect(shell.addListener).toHaveBeenCalledWith('callHold', expect.any(Function));
    cb({ held: true });
    cb({ held: false });
    cb({});
    expect(seen).toEqual([true, false, false]);
    off();
    await Promise.resolve();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it('the unsubscribe removes the listener also when called before addListener resolves', async () => {
    const remove = vi.fn();
    let resolve!: (v: { remove: () => void }) => void;
    installApp({ addListener: vi.fn(() => new Promise((r) => { resolve = r as typeof resolve; })) });
    const off = onCallHold(() => {});
    off();
    expect(remove).not.toHaveBeenCalled();
    resolve({ remove });
    await waitFor(() => expect(remove).toHaveBeenCalledTimes(1));
  });

  it('readCallSettings returns null for an answer without the booleans', async () => {
    installApp({ getInfo: vi.fn(async () => ({ version: '1' })) });
    expect(await readCallSettings()).toBeNull();
  });
});

describe('useStoreAppCall', () => {
  type Props = { incomingCallId: string | null; connected: boolean; conversationId: string | null; muted: boolean };
  function setup(initial: Partial<Props> = {}) {
    const accept = vi.fn();
    const toggleMute = vi.fn();
    const base: Props = { incomingCallId: null, connected: false, conversationId: null, muted: false, ...initial };
    const view = renderHook((p: Props) => useStoreAppCall({ ...p, accept, toggleMute }), { initialProps: base });
    return { accept, toggleMute, view, base };
  }

  it('a marker for call X accepts once when X becomes the incoming call', async () => {
    installApp();
    setHash(`#answer=${CALL_X}`);
    const { accept, view, base } = setup();
    expect(accept).not.toHaveBeenCalled();
    view.rerender({ ...base, incomingCallId: CALL_X });
    await act(async () => { await Promise.resolve(); });
    expect(accept).toHaveBeenCalledTimes(1);
    view.rerender({ ...base, incomingCallId: null });
    view.rerender({ ...base, incomingCallId: CALL_X });
    await act(async () => { await Promise.resolve(); });
    expect(accept).toHaveBeenCalledTimes(1);
    expect(window.location.hash).toBe('');
  });

  it('a call that stopped ringing while the app confirmed is not answered (security review round 1)', async () => {
    let release: (v: { ok: boolean }) => void = () => {};
    installApp({ confirmAnswer: vi.fn(() => new Promise<{ ok: boolean }>((r) => { release = r; })) });
    setHash(`#answer=${CALL_X}`);
    const { accept, view, base } = setup();
    view.rerender({ ...base, incomingCallId: CALL_X });
    view.rerender({ ...base, incomingCallId: null });
    await act(async () => { release({ ok: true }); await Promise.resolve(); });
    expect(accept).not.toHaveBeenCalled();
  });

  it('a marker the app did not hand over (a link in a chat) never answers (security review)', async () => {
    const shell = installApp({ confirmAnswer: vi.fn(async () => ({ ok: false })) });
    setHash(`#answer=${CALL_X}`);
    const { accept, view, base } = setup();
    view.rerender({ ...base, incomingCallId: CALL_X });
    await act(async () => { await Promise.resolve(); });
    expect(shell.confirmAnswer).toHaveBeenCalledWith({ callId: CALL_X });
    expect(accept).not.toHaveBeenCalled();
  });

  it('a marker for another call never accepts and expires after 20 s', () => {
    vi.useFakeTimers();
    installApp();
    setHash(`#answer=${CALL_X}`);
    const { accept, view, base } = setup({ incomingCallId: CALL_Y });
    expect(accept).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(20_001); });
    // the marker is gone: X ringing later is not answered
    view.rerender({ ...base, incomingCallId: CALL_X });
    expect(accept).not.toHaveBeenCalled();
  });

  it('a marker still waits just before 20 s', async () => {
    vi.useFakeTimers();
    installApp();
    setHash(`#answer=${CALL_X}`);
    const { accept, view, base } = setup();
    act(() => { vi.advanceTimersByTime(19_000); });
    view.rerender({ ...base, incomingCallId: CALL_X });
    await act(async () => { await Promise.resolve(); });
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it('a later Accept (hashchange) is read too', async () => {
    installApp();
    const { accept, view, base } = setup({ incomingCallId: CALL_X });
    expect(accept).not.toHaveBeenCalled();
    act(() => {
      setHash(`#answer=${CALL_X}`);
      window.dispatchEvent(new HashChangeEvent('hashchange'));
    });
    view.rerender({ ...base, incomingCallId: CALL_X });
    await act(async () => { await Promise.resolve(); });
    expect(accept).toHaveBeenCalledTimes(1);
  });

  it('connected reports callState connected with the conversation; unmount reports ended', async () => {
    const shell = installApp();
    const { view } = setup({ connected: true, conversationId: CONV });
    await waitFor(() => expect(shell.callState).toHaveBeenCalledWith({ state: 'connected', conversationId: CONV }));
    expect(shell.callState).toHaveBeenCalledTimes(1);
    view.unmount();
    await waitFor(() => expect(shell.callState).toHaveBeenLastCalledWith({ state: 'ended', conversationId: CONV }));
  });

  it('a disconnect reports ended', async () => {
    const shell = installApp();
    const { view, base } = setup({ connected: true, conversationId: CONV });
    await waitFor(() => expect(shell.callState).toHaveBeenCalledTimes(1));
    view.rerender({ ...base, connected: false, conversationId: CONV });
    await waitFor(() => expect(shell.callState).toHaveBeenLastCalledWith({ state: 'ended', conversationId: CONV }));
  });

  it('Android ending the call from outside leaves the page call (review round 2)', async () => {
    let ended: () => void = () => {};
    installApp({ addListener: vi.fn(async (e: string, fn: () => void) => { if (e === 'callEndedBySystem') ended = fn; return { remove: vi.fn() }; }) });
    const leave = vi.fn();
    renderHook(() => useStoreAppCall({ incomingCallId: null, connected: true, conversationId: CONV, muted: false, accept: vi.fn(), toggleMute: vi.fn(), leave }));
    await act(async () => { await Promise.resolve(); });
    act(() => ended());
    expect(leave).toHaveBeenCalledTimes(1);
  });

  it('the page ring ending reports ringDone, so a held-back ring does not ring natively later', async () => {
    const shell = installApp();
    const { view, base } = setup();
    view.rerender({ ...base, incomingCallId: CALL_X });
    expect(shell.callState).not.toHaveBeenCalledWith({ state: 'ringDone' });
    view.rerender({ ...base, incomingCallId: null });
    await waitFor(() => expect(shell.callState).toHaveBeenCalledWith({ state: 'ringDone' }));
  });

  describe('hold', () => {
    function withHold() {
      let cb: (d: { held?: boolean }) => void = () => {};
      installApp({ addListener: vi.fn(async (e: string, fn: typeof cb) => { if (e === 'callHold') cb = fn; return { remove: vi.fn() }; }) });
      return (held: boolean) => act(() => { cb({ held }); });
    }

    it('mutes when unmuted, and on resume toggles back', async () => {
      const hold = withHold();
      const { toggleMute, view, base } = setup({ connected: true, conversationId: CONV, muted: false });
      await act(async () => { await Promise.resolve(); });
      hold(true);
      expect(toggleMute).toHaveBeenCalledTimes(1);
      view.rerender({ ...base, connected: true, conversationId: CONV, muted: true });
      hold(false);
      expect(toggleMute).toHaveBeenCalledTimes(2);
    });

    it('when already muted, hold does not toggle and resume does not either', async () => {
      const hold = withHold();
      const { toggleMute } = setup({ connected: true, conversationId: CONV, muted: true });
      await act(async () => { await Promise.resolve(); });
      hold(true);
      hold(false);
      expect(toggleMute).not.toHaveBeenCalled();
    });

    it('resume does not unmute a mute the person made during the hold', async () => {
      const hold = withHold();
      const { toggleMute, view, base } = setup({ connected: true, conversationId: CONV, muted: false });
      await act(async () => { await Promise.resolve(); });
      hold(true);
      expect(toggleMute).toHaveBeenCalledTimes(1);
      // the person unmuted by hand while held: nothing to bring back
      view.rerender({ ...base, connected: true, conversationId: CONV, muted: false });
      hold(false);
      expect(toggleMute).toHaveBeenCalledTimes(1);
    });

    it('audio added during the hold is muted too (review round 2)', async () => {
      const hold = withHold();
      setup({ connected: true, conversationId: CONV, muted: true });
      await act(async () => { await Promise.resolve(); });
      hold(true);
      const late = document.createElement('audio');
      await act(async () => { document.body.appendChild(late); await Promise.resolve(); });
      expect(late.muted).toBe(true);
      hold(false);
      expect(late.muted).toBe(false);
      late.remove();
    });

    it('hold mutes the page audio and resume brings it back', async () => {
      const hold = withHold();
      const audio = document.createElement('audio');
      document.body.appendChild(audio);
      setup({ connected: true, conversationId: CONV, muted: true });
      await act(async () => { await Promise.resolve(); });
      hold(true);
      expect(audio.muted).toBe(true);
      hold(false);
      expect(audio.muted).toBe(false);
      audio.remove();
    });
  });
});

describe('useRingSignals in the store app', () => {
  const incoming = { callId: CALL_X, callerName: 'Ann', conversationId: CONV } as never;

  it('starts the ring only while visible and stops it when hidden', () => {
    installApp();
    const stop = vi.fn();
    h.startTone.mockReturnValue(stop);
    setVisibility('hidden');
    const { unmount } = renderHook(() => useRingSignals(incoming, null));
    expect(h.startTone).not.toHaveBeenCalledWith('ring');
    setVisibility('visible');
    expect(h.startTone).toHaveBeenCalledWith('ring');
    expect(h.startTone).toHaveBeenCalledTimes(1);
    setVisibility('hidden');
    expect(stop).toHaveBeenCalledTimes(1);
    setVisibility('visible');
    expect(h.startTone).toHaveBeenCalledTimes(2);
    unmount();
    expect(stop).toHaveBeenCalledTimes(2);
  });

  it('after Accept on the phone, the page does not ring that call again (no second ringtone)', () => {
    installApp();
    h.startTone.mockReturnValue(vi.fn());
    setHash(`#answer=${CALL_X}`);
    expect(takeAnswerMarker()).toBe(CALL_X);
    setVisibility('visible');
    renderHook(() => useRingSignals(incoming, null));
    expect(h.startTone).not.toHaveBeenCalledWith('ring');
  });

  it('a different call still rings after the phone accepted another one', () => {
    installApp();
    h.startTone.mockReturnValue(vi.fn());
    setHash(`#answer=${CALL_X}`);
    takeAnswerMarker();
    setVisibility('visible');
    renderHook(() => useRingSignals({ callId: '22222222-2222-4222-8222-222222222222', callerName: 'Bo', conversationId: CONV } as never, null));
    expect(h.startTone).toHaveBeenCalledWith('ring');
  });

  it('the hand-over lapses: the same call rings again once it expires', () => {
    vi.useFakeTimers();
    installApp();
    h.startTone.mockReturnValue(vi.fn());
    setHash(`#answer=${CALL_X}`);
    takeAnswerMarker();
    vi.advanceTimersByTime(21_000);
    setVisibility('visible');
    renderHook(() => useRingSignals(incoming, null));
    expect(h.startTone).toHaveBeenCalledWith('ring');
  });

  it('never shows the web notice, even with the page hidden', () => {
    installApp();
    h.startTone.mockReturnValue(vi.fn());
    setVisibility('hidden');
    renderHook(() => useRingSignals(incoming, null));
    setVisibility('visible');
    setVisibility('hidden');
    expect(h.showCallNotice).not.toHaveBeenCalled();
  });

  it('outside the app the tone starts at once, hidden or not, and the notice shows when hidden', () => {
    h.startTone.mockReturnValue(vi.fn());
    __resetStoreAppForTests();
    setVisibility('hidden');
    renderHook(() => useRingSignals(incoming, null));
    expect(h.startTone).toHaveBeenCalledWith('ring');
    expect(h.showCallNotice).toHaveBeenCalledTimes(1);
  });
});

describe('push registration: canRing', () => {
  function appInfo(info: Record<string, unknown>) {
    installApp({ getInfo: vi.fn(async () => ({ version: '1.0', token: 'tok-1', ...info })) });
  }

  it('canRing false unregisters, even with notifications on', async () => {
    appInfo({ canRing: false, notificationsEnabled: true });
    expect(await registerThisPhone('user-1')).toBe('unregistered');
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.rpc).toHaveBeenCalledWith('unregister_push_token', { p_token: 'tok-1' });
  });

  it('canRing true registers, even with notifications reported off', async () => {
    appInfo({ canRing: true, notificationsEnabled: false });
    expect(await registerThisPhone('user-1')).toBe('registered');
    expect(h.rpc).toHaveBeenCalledWith('register_push_token', { p_token: 'tok-1', p_shell: 'capacitor', p_app_version: '1.0' });
  });

  it('canRing absent: notificationsEnabled decides', async () => {
    appInfo({ notificationsEnabled: true });
    expect(await registerThisPhone('user-1')).toBe('registered');
    expect(h.rpc).toHaveBeenLastCalledWith('register_push_token', expect.anything());
    __resetPushRegistrationForTests();
    h.rpc.mockClear();
    appInfo({ notificationsEnabled: false });
    expect(await registerThisPhone('user-1')).toBe('unregistered');
    expect(h.rpc).toHaveBeenLastCalledWith('unregister_push_token', { p_token: 'tok-1' });
  });

  it('a non-boolean canRing falls back to notificationsEnabled', async () => {
    appInfo({ canRing: 'yes', notificationsEnabled: false });
    expect(await registerThisPhone('user-1')).toBe('unregistered');
  });
});

describe('StoreAppCallsCard', () => {
  it('renders nothing outside the app', async () => {
    __resetStoreAppForTests();
    const { container } = render(<StoreAppCallsCard />);
    await act(async () => { await Promise.resolve(); });
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when the phone can ring', async () => {
    installApp({ getInfo: vi.fn(async () => settings({ receiveCalls: true, notificationsEnabled: true, fullScreenAllowed: true, canRing: true })) });
    const { container } = render(<StoreAppCallsCard />);
    await act(async () => { await Promise.resolve(); });
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when nobody is signed in', async () => {
    h.ctx.value = idleCtx(null);
    const shell = installApp({ getInfo: vi.fn(async () => settings({})) });
    const { container } = render(<StoreAppCallsCard />);
    await act(async () => { await Promise.resolve(); });
    expect(container).toBeEmptyDOMElement();
    expect(shell.getInfo).not.toHaveBeenCalled();
  });

  // P1849 (founder, 2026-12-14): the app asks by itself once; the offer is what is left for someone already asked.
  it('receive calls off, already asked: the offer, and "Receive calls" turns it on', async () => {
    noteCallsAsked('user-1');
    const shell = installApp({
      getInfo: vi.fn(async () => settings({ notificationsEnabled: true })),
      setReceiveCalls: vi.fn(async () => settings({ receiveCalls: true, notificationsEnabled: true, fullScreenAllowed: true, canRing: true })),
    });
    render(<StoreAppCallsCard />);
    expect(await screen.findByText(COPY.offer)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.turnOn }));
    await waitFor(() => expect(shell.setReceiveCalls).toHaveBeenCalledWith({ on: true }));
    await waitFor(() => expect(screen.queryByText(COPY.offer)).toBeNull());
  });

  it('"Not now" hides the offer and persists across a remount', async () => {
    noteCallsAsked('user-1');
    installApp({ getInfo: vi.fn(async () => settings({ notificationsEnabled: true })) });
    const first = render(<StoreAppCallsCard />);
    await screen.findByText(COPY.offer);
    fireEvent.click(screen.getByRole('button', { name: COPY.notNow }));
    expect(screen.queryByText(COPY.offer)).toBeNull();
    expect(sessionStorage.getItem('cp_receive_calls_card_closed:user-1')).toBe('1');
    first.unmount();
    const { container } = render(<StoreAppCallsCard />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container).toBeEmptyDOMElement();
  });

  it('receive calls on but notifications off: cannot ring, Open settings opens notifications', async () => {
    const shell = installApp({ getInfo: vi.fn(async () => settings({ receiveCalls: true, notificationsEnabled: false, fullScreenAllowed: true })) });
    render(<StoreAppCallsCard />);
    expect(await screen.findByText(COPY.cannotRing)).toBeTruthy();
    expect(screen.getByText(COPY.needNotifications)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.openSetting }));
    await waitFor(() => expect(shell.openCallSetting).toHaveBeenCalledWith({ which: 'notifications' }));
  });

  it('hidden during a call or a ring (review round 3)', async () => {
    const shell = installApp({ getInfo: vi.fn(async () => settings({ receiveCalls: false, notificationsEnabled: true, fullScreenAllowed: true })) });
    h.ctx.value = idleCtx('user-1', 'in-call');
    const { container, rerender } = render(<StoreAppCallsCard />);
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(container).toBeEmptyDOMElement();
    h.ctx.value = idleCtx('user-1', 'idle', { callId: 'c' });
    rerender(<StoreAppCallsCard />);
    expect(container).toBeEmptyDOMElement();
    // P1849: nor is anything asked meanwhile.
    expect(shell.setReceiveCalls).not.toHaveBeenCalled();
    h.ctx.value = idleCtx('user-1');
    rerender(<StoreAppCallsCard />);
    expect(await screen.findByText(COPY.offer)).toBeTruthy();
  });

  it('the cannot-ring card can turn calls off', async () => {
    const shell = installApp({
      getInfo: vi.fn(async () => settings({ receiveCalls: true, notificationsEnabled: false, fullScreenAllowed: true })),
      setReceiveCalls: vi.fn(async () => settings({ receiveCalls: false, notificationsEnabled: false, fullScreenAllowed: true })),
    });
    render(<StoreAppCallsCard />);
    fireEvent.click(await screen.findByRole('button', { name: COPY.turnOff }));
    await waitFor(() => expect(shell.setReceiveCalls).toHaveBeenCalledWith({ on: false }));
  });

  it('notifications on but full-screen off: Open settings opens fullScreen', async () => {
    const shell = installApp({ getInfo: vi.fn(async () => settings({ receiveCalls: true, notificationsEnabled: true, fullScreenAllowed: false })) });
    render(<StoreAppCallsCard />);
    expect(await screen.findByText(COPY.cannotRing)).toBeTruthy();
    expect(screen.getByText(COPY.needFullScreen)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.openSetting }));
    await waitFor(() => expect(shell.openCallSetting).toHaveBeenCalledWith({ which: 'fullScreen' }));
  });

  it('the cannot-ring card is not hidden by an earlier "Not now"', async () => {
    sessionStorage.setItem('cp_receive_calls_card_closed:user-1', '1');
    installApp({ getInfo: vi.fn(async () => settings({ receiveCalls: true })) });
    render(<StoreAppCallsCard />);
    expect(await screen.findByText(COPY.cannotRing)).toBeTruthy();
  });
});
