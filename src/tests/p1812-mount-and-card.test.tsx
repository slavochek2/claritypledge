/**
 * @file p1812-mount-and-card.test.tsx
 * @description P1812: the mount registers on sign-in and each visible moment (loading is not a sign-out), starts the browser
 * clean-up before the network sign-out, and follows the worker's cp-open message to a same-site path; the call card's
 * press registers the browser; closeCallNotice leaves a "Missed call" the worker put under the tag.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';
import { installBrowser, removeBrowser, setHidden, VAPID_KEY, type FakeBrowser } from './helpers/p1812-web-push-fakes';

const h = vi.hoisted(() => ({
  auth: { value: { session: null as null | { user: { id: string } }, isLoading: true } },
  ctx: { value: null as unknown },
}));
const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => h.auth.value }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));

import { WebPushRegistration } from '@/app/components/pwa/web-push-registration';
import { runBeforeSignOut } from '@/app/data/before-sign-out';
import { __resetWebPushForTests } from '@/lib/web-push-registration';
import { CallNotifyCard } from '@/app/pages/chat/call/CallNotifyCard';
import { noteCallEnded, resetCardMemory } from '@/app/pages/chat/call/call-notify-card-state';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { closeCallNotice } from '@/lib/calls/call-notify';
import { fakeCtx } from './helpers/p1711-call-fakes';

let b: FakeBrowser;
const Where = () => <div data-testid="where">{useLocation().pathname}</div>;
const mount = () => render(<MemoryRouter initialEntries={['/feed']}><WebPushRegistration /><Where /></MemoryRouter>);
const registers = () => rpc.mock.calls.filter((c) => c[0] === 'register_web_push').length;

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ error: null });
  vi.stubEnv('VITE_VAPID_PUBLIC_KEY', VAPID_KEY);
  b = installBrowser();
  __resetWebPushForTests();
  setHidden(false);
  h.auth.value = { session: null, isLoading: true };
});
afterEach(() => {
  cleanup();
  removeBrowser();
  vi.unstubAllEnvs();
  localStorage.clear();
  setHidden(false);
});

describe('WebPushRegistration', () => {
  it('nothing while the sign-in is restoring; then registers for the restored account; then again when the page is shown', async () => {
    const r = mount();
    expect(b.reg.getNotifications).not.toHaveBeenCalled(); // not treated as a sign-out
    h.auth.value = { session: { user: { id: 'user-1' } }, isLoading: false };
    r.rerender(<MemoryRouter initialEntries={['/feed']}><WebPushRegistration /><Where /></MemoryRouter>);
    await waitFor(() => expect(registers()).toBe(1));
    setHidden(false);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(b.reg.pushManager.getSubscription.mock.calls.length).toBeGreaterThan(1));
    expect(registers()).toBe(1); // within the day: no second call
  });

  it('a sign-out after loading ends the subscription', async () => {
    h.auth.value = { session: { user: { id: 'user-1' } }, isLoading: false };
    const r = mount();
    await waitFor(() => expect(registers()).toBe(1));
    h.auth.value = { session: null, isLoading: false };
    r.rerender(<MemoryRouter initialEntries={['/feed']}><WebPushRegistration /><Where /></MemoryRouter>);
    await waitFor(() => expect(b.state.sub?.unsubscribe).toHaveBeenCalled());
  });

  it('the sign-out hook starts the clean-up while the session still exists, and unmounting removes it', async () => {
    h.auth.value = { session: { user: { id: 'user-1' } }, isLoading: false };
    const r = mount();
    await waitFor(() => expect(registers()).toBe(1));
    await runBeforeSignOut(1000);
    expect(rpc).toHaveBeenCalledWith('unregister_push_token', expect.anything());
    expect(b.state.sub?.unsubscribe).toHaveBeenCalled();
    rpc.mockClear();
    r.unmount();
    await runBeforeSignOut(1000);
    expect(rpc).not.toHaveBeenCalled();
  });

  it.each(['/live/abc', '/transcribe/x', '/story/s1', '/meet', '/events/hike/meet', '/events/hike/room', '/letter/d1/compose', '/letters/drafts/d1', '/create', '/agreements/new', '/events/hike/host', '/p/ann/canvas/x'])('a tab on %s stays and tells the worker so (control: /feed moves)', async (path) => {
    for (const [from, goes] of [[path, false], ['/feed', true]] as const) {
      window.history.replaceState(null, '', from);
      const r = render(<MemoryRouter initialEntries={[from]}><WebPushRegistration /><Where /></MemoryRouter>);
      const port = { postMessage: vi.fn() };
      const event = Object.assign(new Event('message'), { data: { type: 'cp-open', url: '/chats/c/c1' }, ports: [port] });
      act(() => { (navigator.serviceWorker as unknown as EventTarget).dispatchEvent(event); });
      expect(port.postMessage).toHaveBeenCalledWith(goes);
      expect(screen.getByTestId('where').textContent).toBe(goes ? '/chats/c/c1' : from);
      r.unmount();
    }
    window.history.replaceState(null, '', '/');
  });

  it('cp-open from the worker navigates to a same-site path; an off-site one does nothing', async () => {
    mount();
    const sw = navigator.serviceWorker as unknown as EventTarget;
    const send = (data: unknown) => act(() => { sw.dispatchEvent(new MessageEvent('message', { data })); });
    for (const bad of ['//evil.test/x', 'https://evil.test/x', '/\\evil.test', 42, undefined]) {
      send({ type: 'cp-open', url: bad });
      expect(screen.getByTestId('where').textContent).toBe('/feed');
    }
    send({ type: 'other', url: '/chats' });
    expect(screen.getByTestId('where').textContent).toBe('/feed');
    send({ type: 'cp-open', url: '/chats/c/c1' }); // control
    expect(screen.getByTestId('where').textContent).toBe('/chats/c/c1');
  });
});

describe('CallNotifyCard press', () => {
  it('registers the browser (and asks permission only from the press)', async () => {
    resetCardMemory();
    (Notification as unknown as { permission: string }).permission = 'default';
    b.requestPermission.mockImplementation(async () => {
      (Notification as unknown as { permission: string }).permission = 'granted';
      return 'granted';
    });
    h.ctx.value = fakeCtx();
    render(<CallNotifyCard />);
    act(() => noteCallEnded('u1'));
    expect(b.requestPermission).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: CALL_SCREEN_COPY.notifyTurnOn }));
    await waitFor(() => expect(rpc).toHaveBeenCalledWith('register_web_push', expect.objectContaining({ p_p256dh: 'p256dh-1' })));
    expect(b.requestPermission).toHaveBeenCalledTimes(1);
  });
});

describe('closeCallNotice and the worker ending', () => {
  it('leaves a notice whose data.kind is ended; control: closes the ringing one', async () => {
    const ended = { tag: 'call-k1', data: { kind: 'ended' }, close: vi.fn() };
    const ringing = { tag: 'call-k1', data: { kind: 'ring' }, close: vi.fn() };
    const plain = { tag: 'call-k1', data: { url: '/x' }, close: vi.fn() }; // a notice the page raised itself
    b.reg.getNotifications.mockResolvedValue([ended, ringing, plain]);
    await closeCallNotice('k1');
    expect(ended.close).not.toHaveBeenCalled();
    expect(ringing.close).toHaveBeenCalled();
    expect(plain.close).toHaveBeenCalled();
  });
});
