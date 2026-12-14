/**
 * @file p1812-web-push-registration.test.ts
 * @description P1812: the browser registers for push silently, once per change or day; every skip reason has a control
 * that registers; it never asks for permission itself; an account switch, a sign-out, a changed server key and a failure
 * each behave as the spec says.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSub, installBrowser, note, OTHER_KEY, removeBrowser, setHidden, VAPID_KEY, type FakeBrowser } from './helpers/p1812-web-push-fakes';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

import { __resetStoreAppForTests } from '@/lib/store-app';
import { REREGISTER_AFTER_MS, RETRY_AFTER_MS, RETRY_MAX_MS } from '@/lib/push-registration';
import { __resetWebPushForTests, closeChatNotices, leaveBeforeSignOut, notePushSession, registerThisBrowser, sessionIdOf, turnOnAlerts } from '@/lib/web-push-registration';

let b: FakeBrowser;
const T0 = 1_000_000_000_000;
const registerCall = ['register_web_push', { p_endpoint: 'https://fcm.googleapis.com/fcm/send/abc', p_p256dh: 'p256dh-1', p_auth: 'auth-1', p_platform: 'desktop' }];

beforeEach(() => {
  rpc.mockReset();
  rpc.mockResolvedValue({ error: null });
  vi.stubEnv('VITE_VAPID_PUBLIC_KEY', VAPID_KEY);
  b = installBrowser();
  __resetWebPushForTests();
  __resetStoreAppForTests();
  setHidden(false);
});
afterEach(() => {
  removeBrowser();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
  __resetStoreAppForTests();
  setHidden(false);
});

describe('registerThisBrowser: the control and the skips', () => {
  it('control: subscribes with the server key and registers, and never asks for permission', async () => {
    expect(await registerThisBrowser('user-1', T0)).toBe('registered');
    const arg = b.reg.pushManager.subscribe.mock.calls[0]![0] as { userVisibleOnly: boolean; applicationServerKey: Uint8Array };
    expect(arg.userVisibleOnly).toBe(true);
    expect([...arg.applicationServerKey]).toEqual([1, 2, 3, 4, 5]);
    expect(rpc).toHaveBeenCalledWith(...registerCall);
    expect(b.requestPermission).not.toHaveBeenCalled();
  });

  const skips: Array<[string, () => void]> = [
    ['the store app', () => sessionStorage.setItem('cp_store_app', JSON.stringify({ shell: 'twa', version: null }))],
    ['no service worker support', () => Reflect.deleteProperty(navigator, 'serviceWorker')],
    ['no PushManager', () => vi.stubGlobal('PushManager', undefined)],
    ['no Notification', () => vi.stubGlobal('Notification', undefined)],
    ['permission not asked yet', () => { (Notification as unknown as { permission: string }).permission = 'default'; }],
    ['permission refused', () => { (Notification as unknown as { permission: string }).permission = 'denied'; }],
    ['no server key in the build', () => vi.stubEnv('VITE_VAPID_PUBLIC_KEY', '')],
    ['a hidden page', () => setHidden(true)],
    ['no service worker registration (local development)', () => { b.reg.active = null; }],
  ];
  it.each(skips)('skips on %s: nothing subscribed, nothing sent, no permission question', async (_name, setup) => {
    setup();
    if (_name === 'the store app') __resetStoreAppForTests();
    expect(await registerThisBrowser('user-1', T0)).toBe('skipped');
    expect(b.reg.pushManager.subscribe).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(b.requestPermission).not.toHaveBeenCalled();
  });

  it('skips when the worker has no registration at all', async () => {
    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { getRegistration: async () => undefined } });
    expect(await registerThisBrowser('user-1', T0)).toBe('skipped');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('an existing subscription is reused, not replaced', async () => {
    b.state.sub = fakeSub('https://fcm.googleapis.com/fcm/send/abc');
    expect(await registerThisBrowser('user-1', T0)).toBe('registered');
    expect(b.reg.pushManager.subscribe).not.toHaveBeenCalled();
    expect(rpc).toHaveBeenCalledWith(...registerCall);
  });

  it('platform: ios from the device check, android from the user agent', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (Linux; Android 14; Pixel) Chrome/120');
    await registerThisBrowser('user-1', T0);
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_platform: 'android' });
    __resetWebPushForTests();
    rpc.mockClear();
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)');
    await registerThisBrowser('user-1', T0);
    expect(rpc.mock.calls[0]![1]).toMatchObject({ p_platform: 'ios' });
  });
});

describe('registerThisBrowser: when it sends again', () => {
  it('once a day; after a day, a new account, a new endpoint or a new server key it sends again', async () => {
    await registerThisBrowser('user-1', T0);
    expect(await registerThisBrowser('user-1', T0 + 1000)).toBe('already');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(await registerThisBrowser('user-1', T0 + REREGISTER_AFTER_MS)).toBe('registered');
    expect(await registerThisBrowser('user-2', T0 + REREGISTER_AFTER_MS + 1)).toBe('registered');
    b.state.sub = fakeSub('https://fcm.googleapis.com/fcm/send/new');
    expect(await registerThisBrowser('user-2', T0 + REREGISTER_AFTER_MS + 2)).toBe('registered');
    expect(rpc).toHaveBeenCalledTimes(4);
  });

  it('a subscription made with another server key is ended and made again', async () => {
    const old = fakeSub('https://fcm.googleapis.com/fcm/send/old', [9, 9, 9]);
    b.state.sub = old;
    expect(await registerThisBrowser('user-1', T0)).toBe('registered');
    expect(old.unsubscribe).toHaveBeenCalledTimes(1);
    expect(b.reg.pushManager.subscribe).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith(...registerCall);
  });

  it('control: the same server key keeps the subscription', async () => {
    const same = fakeSub('https://fcm.googleapis.com/fcm/send/abc');
    b.state.sub = same;
    await registerThisBrowser('user-1', T0);
    expect(same.unsubscribe).not.toHaveBeenCalled();
  });

  it('a changed server key in the build sends again even for the same endpoint', async () => {
    await registerThisBrowser('user-1', T0);
    vi.stubEnv('VITE_VAPID_PUBLIC_KEY', OTHER_KEY);
    expect(await registerThisBrowser('user-1', T0 + 10)).toBe('registered');
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('two calls at once make one registration', async () => {
    const [a, c] = await Promise.all([registerThisBrowser('user-1'), registerThisBrowser('user-1')]);
    expect([a, c].sort()).toEqual(['already', 'registered']);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});

describe('registerThisBrowser: sign-out', () => {
  it('control: while signed in, nothing is ended or closed', async () => {
    b.state.notes = [note('chat-c1'), note('call-k1')];
    await registerThisBrowser('user-1', T0);
    expect(b.state.sub?.unsubscribe).not.toHaveBeenCalled();
    b.state.notes.forEach((n) => expect(n.close).not.toHaveBeenCalled());
  });

  it('ends the subscription, closes chat and call notifications only, and forgets what was sent', async () => {
    await registerThisBrowser('user-1', T0);
    const sub = b.state.sub!;
    const other = note('other-1');
    b.state.notes = [note('chat-c1'), note('call-k1'), other];
    await registerThisBrowser(null);
    await vi.waitFor(() => expect(sub.unsubscribe).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(b.state.notes[1]!.close).toHaveBeenCalled());
    expect(b.state.notes[0]!.close).toHaveBeenCalled();
    expect(other.close).not.toHaveBeenCalled();
    b.state.sub = null;
    expect(await registerThisBrowser('user-1', T0 + 10)).toBe('registered'); // same account, signed in again: sends again
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it('a subscribe still running when the person signs out is ended, and nothing is sent', async () => {
    let release: () => void = () => {};
    const made = fakeSub();
    b.reg.pushManager.subscribe.mockImplementation(() => new Promise((r) => { release = () => { b.state.sub = made; r(made); }; }));
    const pending = registerThisBrowser('user-1', T0);
    await vi.waitFor(() => expect(b.reg.pushManager.subscribe).toHaveBeenCalled());
    await registerThisBrowser(null);
    release();
    expect(await pending).toBe('skipped');
    expect(rpc).not.toHaveBeenCalled();
    expect(made.unsubscribe).toHaveBeenCalled();
  });

  it('a server call still running when the person signs out leaves nothing registered', async () => {
    let done: (v: { error: null }) => void = () => {};
    rpc.mockImplementation(() => new Promise((r) => { done = r; }));
    const pending = registerThisBrowser('user-1', T0);
    await vi.waitFor(() => expect(rpc).toHaveBeenCalled());
    await registerThisBrowser(null);
    done({ error: null });
    await pending;
    expect(b.state.sub?.unsubscribe).toHaveBeenCalled();
    rpc.mockResolvedValue({ error: null });
    b.state.sub = null;
    expect(await registerThisBrowser('user-1', T0 + 5)).toBe('registered'); // nothing was recorded for the first run
  });

  it('work started for one account records nothing when another signs in meanwhile', async () => {
    let done: (v: { error: null }) => void = () => {};
    rpc.mockImplementationOnce(() => new Promise((r) => { done = r; }));
    const first = registerThisBrowser('user-1', T0);
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledTimes(1));
    const second = registerThisBrowser('user-2', T0 + 1);
    done({ error: null });
    await first;
    expect(await second).toBe('registered');
    expect(rpc).toHaveBeenCalledTimes(2); // the second account sent too: the first run's record did not stand in for it
  });
});

describe('leaveBeforeSignOut', () => {
  it('asks the server to drop the endpoint while the session exists, ends the subscription and closes notices', async () => {
    await registerThisBrowser('user-1', T0);
    b.state.notes = [note('chat-c1')];
    await leaveBeforeSignOut();
    expect(rpc).toHaveBeenCalledWith('unregister_push_token', { p_token: 'https://fcm.googleapis.com/fcm/send/abc' }); // gitleaks:allow (made-up address)
    expect(b.state.sub?.unsubscribe).toHaveBeenCalled();
    expect(b.state.notes[0]!.close).toHaveBeenCalled();
  });
  it('never fails the sign-out: an unreachable server and a throwing browser both resolve', async () => {
    await registerThisBrowser('user-1', T0);
    rpc.mockRejectedValue(new Error('offline'));
    b.reg.pushManager.getSubscription.mockRejectedValue(new Error('boom'));
    b.reg.getNotifications.mockRejectedValue(new Error('boom'));
    await expect(leaveBeforeSignOut()).resolves.toBeUndefined();
  });
  it('control: with no subscription nothing is sent to the server', async () => {
    await leaveBeforeSignOut();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('registerThisBrowser: after a failure', () => {
  it('waits five minutes (a little more with the random part), doubling with each further failure, never past six hours', async () => {
    rpc.mockResolvedValue({ error: { message: 'down' } });
    expect(await registerThisBrowser('user-1', T0)).toBe('failed');
    expect(await registerThisBrowser('user-1', T0 + RETRY_AFTER_MS - 1000)).toBe('skipped');
    expect(rpc).toHaveBeenCalledTimes(1);
    const t1 = T0 + RETRY_AFTER_MS * 1.2 + 10;
    expect(await registerThisBrowser('user-1', t1)).toBe('failed'); // tried again, failed again
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(await registerThisBrowser('user-1', t1 + RETRY_AFTER_MS * 1.2 + 10)).toBe('skipped'); // the second wait is at least 10 minutes
    const t2 = t1 + RETRY_AFTER_MS * 2 * 1.2 + 10;
    expect(await registerThisBrowser('user-1', t2)).toBe('failed');
    expect(rpc).toHaveBeenCalledTimes(3);
    // far on: a success clears the wait
    rpc.mockResolvedValue({ error: null });
    expect(await registerThisBrowser('user-1', t2 + RETRY_MAX_MS + 10)).toBe('registered');
    expect(await registerThisBrowser('user-1', t2 + RETRY_MAX_MS + 20)).toBe('already');
  });
  it('control: without a failure the next visit is not held up', async () => {
    expect(await registerThisBrowser('user-1', T0)).toBe('registered');
    expect(await registerThisBrowser('user-1', T0 + 1)).toBe('already');
  });
  it('a failed subscribe waits too', async () => {
    b.reg.pushManager.subscribe.mockRejectedValue(new Error('push service down'));
    expect(await registerThisBrowser('user-1', T0)).toBe('failed');
    expect(await registerThisBrowser('user-1', T0 + 1000)).toBe('skipped');
    expect(b.reg.pushManager.subscribe).toHaveBeenCalledTimes(1);
  });
  it('the wait is kept across a reload (it is in storage)', async () => {
    rpc.mockResolvedValue({ error: { message: 'down' } });
    await registerThisBrowser('user-1', T0);
    const stored = JSON.parse(localStorage.getItem('cp_web_push_registration') ?? 'null');
    expect(stored.failures).toBe(1);
    expect(stored.waitMs).toBeGreaterThanOrEqual(RETRY_AFTER_MS);
    expect(stored.waitMs).toBeLessThan(RETRY_AFTER_MS * 1.2 + 1);
  });
});

describe('turnOnAlerts', () => {
  it('asks permission synchronously inside the press, then registers; the answer does not wait for the registration', async () => {
    (Notification as unknown as { permission: string }).permission = 'default';
    b.requestPermission.mockImplementation(async () => {
      (Notification as unknown as { permission: string }).permission = 'granted';
      return 'granted';
    });
    rpc.mockImplementation(() => new Promise(() => {})); // the registration never finishes
    const answer = turnOnAlerts('user-1'); // not awaited yet: the ask must already have happened
    expect(b.requestPermission).toHaveBeenCalledTimes(1);
    expect(await answer).toBe('granted');
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith('register_web_push', expect.anything()));
  });
  it('control: a refusal registers nothing and returns the refusal', async () => {
    (Notification as unknown as { permission: string }).permission = 'default';
    b.requestPermission.mockImplementation(async () => {
      (Notification as unknown as { permission: string }).permission = 'denied';
      return 'denied';
    });
    expect(await turnOnAlerts('user-1')).toBe('denied');
    expect(rpc).not.toHaveBeenCalled();
    expect(b.reg.pushManager.subscribe).not.toHaveBeenCalled();
  });
  it('already allowed: no second question, it registers', async () => {
    expect(await turnOnAlerts('user-1')).toBe('granted');
    expect(b.requestPermission).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(rpc).toHaveBeenCalledWith('register_web_push', expect.anything()));
  });
});

describe('P1812 review round 1', () => {
  it("a direct switch to another account ends the first person's subscription and closes their notices, even when the new registration fails", async () => {
    expect(await registerThisBrowser('user-1', T0)).toBe('registered');
    const first = b.state.sub!;
    const anna = note('chat-c1');
    b.state.notes = [anna];
    b.reg.pushManager.subscribe.mockImplementation(async () => (b.state.sub = fakeSub('https://fcm.googleapis.com/fcm/send/second')));
    first.unsubscribe.mockImplementation(async () => { b.state.sub = null; return true; });
    rpc.mockResolvedValue({ error: { message: 'down' } });
    expect(await registerThisBrowser('user-2', T0 + 1000)).toBe('failed');
    expect(first.unsubscribe).toHaveBeenCalledTimes(1);
    expect(anna.close).toHaveBeenCalledTimes(1);
    expect((rpc.mock.calls.at(-1)![1] as { p_endpoint: string }).p_endpoint).toBe('https://fcm.googleapis.com/fcm/send/second');
  });
  it('the switch is cleaned up even on a hidden page and inside a failure wait (control: the same person keeps the subscription)', async () => {
    await registerThisBrowser('user-1', T0);
    const first = b.state.sub!;
    await registerThisBrowser('user-1', T0 + 1000);
    expect(first.unsubscribe).not.toHaveBeenCalled();
    setHidden(true);
    expect(await registerThisBrowser('user-2', T0 + 2000)).toBe('skipped');
    expect(first.unsubscribe).toHaveBeenCalledTimes(1);
  });
  it('a page hidden while the subscription is pending sends nothing (control: registers once shown again)', async () => {
    b.reg.pushManager.subscribe.mockImplementation(async () => { setHidden(true); return (b.state.sub = fakeSub()); });
    expect(await registerThisBrowser('user-1', T0)).toBe('skipped');
    expect(rpc).not.toHaveBeenCalled();
    setHidden(false);
    expect(await registerThisBrowser('user-1', T0 + 1)).toBe('registered');
  });
  it('a press before the worker is active registers as soon as it is', async () => {
    b.reg.active = null;
    let ready!: (r: unknown) => void;
    Object.assign(navigator.serviceWorker, { ready: new Promise((r) => { ready = r; }) });
    const done = registerThisBrowser('user-1', T0);
    await Promise.resolve();
    expect(rpc).not.toHaveBeenCalled();
    b.reg.active = {};
    ready(b.reg);
    expect(await done).toBe('registered');
  });
  it("closeChatNotices closes that chat's notice only", async () => {
    const mine = note('chat-c1');
    const other = note('chat-c2');
    b.reg.getNotifications.mockImplementation(async (f?: { tag?: string }) => [mine, other].filter((n) => !f?.tag || n.tag === f.tag));
    await closeChatNotices('c1');
    expect(mine.close).toHaveBeenCalledTimes(1);
    expect(other.close).not.toHaveBeenCalled();
  });
  it("notices are closed only after the subscription has ended, and one that would not end is tried again", async () => {
    await registerThisBrowser('user-1', T0);
    const order: string[] = [];
    const first = b.state.sub!;
    first.unsubscribe.mockImplementation(async () => { await Promise.resolve(); order.push('ended'); return false; });
    const anna = note('chat-c1');
    anna.close.mockImplementation(() => { order.push('closed'); });
    b.state.notes = [anna];
    rpc.mockResolvedValue({ error: { message: 'down' } });
    await registerThisBrowser('user-2', T0 + 1000);
    expect(order).toEqual(['ended', 'closed']);
    await registerThisBrowser('user-2', T0 + RETRY_MAX_MS * 2);
    expect(first.unsubscribe).toHaveBeenCalledTimes(2);
  });
  it('a new sign-in of the same person registers again at once (control: the same sign-in does not)', async () => {
    const token = (id: string) => `h.${btoa(JSON.stringify({ session_id: id })).replace(/=+$/, '')}.s`;
    expect(sessionIdOf(token('s-1'))).toBe('s-1');
    expect(sessionIdOf('junk')).toBe('');
    notePushSession(sessionIdOf(token('s-1')));
    expect(await registerThisBrowser('user-1', T0)).toBe('registered');
    expect(await registerThisBrowser('user-1', T0 + 1000)).toBe('already');
    notePushSession(sessionIdOf(token('s-2')));
    expect(await registerThisBrowser('user-1', T0 + 2000)).toBe('registered');
  });
});
