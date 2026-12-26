/**
 * @file p1930-app-messages.test.tsx
 * @description P1930, the page's side: a phone registers for what it can do (ring, show messages); a tapped notification moves
 * the page or leaves it where it must stay; a read chat and a sign-out reach the app; the names the page uses exist in the app.
 */
import { readFileSync } from 'node:fs';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  markRead: vi.fn(async () => undefined),
  auth: { value: { session: null as unknown, isLoading: false } },
}));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc } }));
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => h.auth.value }));
vi.mock('@/app/data/chat-service', () => ({ markRead: h.markRead }));

import { StoreAppPushRegistration } from '@/app/components/pwa/store-app-push-registration';
import { WebPushRegistration } from '@/app/components/pwa/web-push-registration';
import { onBeforeSignOut, runBeforeSignOut, whileSigningOut } from '@/app/data/before-sign-out';
import { markReadAndClear } from '@/app/pages/chat/mark-read';
import { __resetPushRegistrationForTests, registerThisPhone } from '@/lib/push-registration';
import { __resetStoreAppForTests } from '@/lib/store-app';

const CHAT = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
type W = { Capacitor?: unknown };
type Fn = (d: { conversationId?: string }) => void;

function app(info: Record<string, unknown> = {}) {
  const heard: { openChat?: Fn } = {};
  const shell = {
    getInfo: vi.fn(async () => ({ version: '1.0', notificationsEnabled: true, token: 'tok-1', ...info })),
    setAccount: vi.fn(async (_o: unknown) => ({})),
    clearChat: vi.fn(async () => undefined),
    setChatInView: vi.fn(async () => undefined),
    addListener: vi.fn(async (event: string, fn: Fn) => { Object.assign(heard, { [event]: fn }); return { remove: () => { Object.assign(heard, { [event]: undefined }); } }; }),
  };
  (window as unknown as W).Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: shell } };
  __resetStoreAppForTests();
  return { shell, heard };
}
const registered = () => h.rpc.mock.calls.filter((c) => c[0] === 'register_push_token').map((c) => c[1]);

beforeEach(() => {
  h.rpc.mockReset();
  h.rpc.mockResolvedValue({ error: null });
  h.markRead.mockClear();
  h.auth.value = { session: null, isLoading: false };
  __resetPushRegistrationForTests();
});
afterEach(() => {
  cleanup();
  delete (window as unknown as W).Capacitor;
  sessionStorage.clear();
  localStorage.clear();
  __resetStoreAppForTests();
  window.history.replaceState(null, '', '/');
});

describe('what a phone registers for', () => {
  it.each([
    ['both', true, true],
    ['messages only: calls turned off', false, true],
    ['calls only: the Messages channel turned off', true, false],
  ])('%s', async (_name, canRing, canMessage) => {
    app({ canRing, canMessage });
    expect(await registerThisPhone('user-1')).toBe('registered');
    expect(registered()).toEqual([{ p_token: 'tok-1', p_shell: 'capacitor', p_app_version: '1.0', p_rings: canRing, p_messages: canMessage }]);
  });

  it('neither: the phone is unregistered', async () => {
    app({ canRing: false, canMessage: false });
    expect(await registerThisPhone('user-1')).toBe('unregistered');
    expect(registered()).toEqual([]);
  });

  it('an app version that knows nothing of messages registers as before', async () => {
    app({ canRing: true });
    await registerThisPhone('user-1');
    expect(registered()).toEqual([{ p_token: 'tok-1', p_shell: 'capacitor', p_app_version: '1.0' }]);
  });

  it('a changed ability is sent at once, the same ones only once a day', async () => {
    app({ canRing: true, canMessage: true });
    await registerThisPhone('user-1', 1000);
    expect(await registerThisPhone('user-1', 2000)).toBe('already');
    app({ canRing: true, canMessage: false });
    expect(await registerThisPhone('user-1', 3000)).toBe('registered');
    expect(registered()).toHaveLength(2);
  });

  it('after an app update, the record the old version left does not hold the new ability back', async () => {
    localStorage.setItem('cp_push_registration', JSON.stringify({ sent: { userId: 'user-1', token: 'tok-1', registered: true, at: 1000 }, failedAt: null, failures: 0, waitMs: 0 }));
    app({ canRing: true }); // control: the old app is still "already registered"
    expect(await registerThisPhone('user-1', 2000)).toBe('already');
    app({ canRing: true, canMessage: true });
    expect(await registerThisPhone('user-1', 3000)).toBe('registered');
  });
});

describe('a tapped notification', () => {
  const Where = () => <div data-testid="where">{useLocation().pathname}</div>;
  const at = (path: string) => {
    window.history.replaceState(null, '', path);
    render(<MemoryRouter initialEntries={[path]}><WebPushRegistration /><Where /></MemoryRouter>);
  };

  it('moves the page to the chat; the notification stays until the chat is in view', async () => {
    const { shell, heard } = app();
    at('/feed');
    await waitFor(() => expect(heard.openChat).toBeTruthy());
    act(() => heard.openChat?.({ conversationId: CHAT }));
    expect(screen.getByTestId('where').textContent).toBe(`/chats/c/${CHAT}`);
    expect(shell.clearChat).not.toHaveBeenCalled();
    expect(shell.setChatInView).toHaveBeenCalledWith({ conversationId: null }); // a page that starts says that no chat is in view yet
  });

  it('leaves a live session where it is, and the notification too', async () => {
    const { shell, heard } = app();
    at('/live/abc');
    await waitFor(() => expect(heard.openChat).toBeTruthy());
    act(() => heard.openChat?.({ conversationId: CHAT }));
    expect(screen.getByTestId('where').textContent).toBe('/live/abc');
    expect(shell.clearChat).not.toHaveBeenCalled();
  });

  it('ignores anything that is not a chat id', async () => {
    const { heard } = app();
    at('/feed');
    await waitFor(() => expect(heard.openChat).toBeTruthy());
    for (const bad of [undefined, '', '../me', `${CHAT}/x`]) act(() => heard.openChat?.({ conversationId: bad }));
    expect(screen.getByTestId('where').textContent).toBe('/feed');
  });
});

describe('what the page tells the app', () => {
  it('a chat was read, only once the read succeeded', async () => {
    const { shell } = app();
    h.markRead.mockRejectedValueOnce(new Error('down'));
    await expect(markReadAndClear(CHAT)).rejects.toThrow('down');
    expect(shell.clearChat).not.toHaveBeenCalled();
    await markReadAndClear(CHAT);
    await waitFor(() => expect(shell.clearChat).toHaveBeenCalledWith({ conversationId: CHAT }));
  });

  it('a sign-out that hangs past its 10 s mark still names nobody; one that failed names the person again', async () => {
    const { shell } = app({ canRing: true, canMessage: true });
    h.auth.value = { session: { user: { id: 'user-1' } }, isLoading: false };
    render(<StoreAppPushRegistration />);
    let fail: () => void = () => undefined;
    const leaving = whileSigningOut(async () => {
      await runBeforeSignOut(1000);
      await new Promise((_r, reject) => { fail = () => reject(new Error('offline')); });
    }, 1).catch(() => undefined);
    await new Promise((r) => setTimeout(r, 30));
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(shell.setAccount).toHaveBeenLastCalledWith({ userId: null });
    fail();
    await leaving;
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(shell.setAccount).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'user-1' })));
  });

  it('nobody is signed in, before the sign-out leaves; and who is, when the app comes back', async () => {
    const { shell } = app({ canRing: true, canMessage: true });
    h.auth.value = { session: { user: { id: 'user-1' } }, isLoading: false };
    render(<StoreAppPushRegistration />);
    await waitFor(() => expect(shell.setAccount).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'user-1' })));
    const during = vi.fn();
    const off = onBeforeSignOut(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve(); during(shell.setAccount.mock.lastCall); });
    await whileSigningOut(() => runBeforeSignOut(1000));
    off();
    expect(during).toHaveBeenCalledWith([{ userId: null }]); // coming back to the app meanwhile names nobody
    expect(shell.setAccount).toHaveBeenLastCalledWith({ userId: null });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await waitFor(() => expect(shell.setAccount).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 'user-1' })));
  });
});

it('the app has the method, the event and the answer the page uses', () => {
  const java = readFileSync('android/app/android/app/src/main/java/com/claritypledge/app/StoreShellPlugin.java', 'utf8');
  expect(java).toMatch(/@PluginMethod\s+public void clearChat\(/);
  expect(java).toMatch(/@PluginMethod\s+public void setChatInView\(/);
  expect(java).toContain('notifyListeners("openChat"');
  expect(java).toContain('put("conversationId"');
  expect(java).toContain('put("canMessage"');
});
