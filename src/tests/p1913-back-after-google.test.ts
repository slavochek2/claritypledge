/**
 * @file p1913-back-after-google.test.ts
 * @description P1913: Back after a Google sign-in skips Google's pages. The walk through real history is in
 * e2e/p1913-back-after-google.spec.ts; here: when the departure is noted, when it is undone, and that the script in
 * index.html (the real one, read from the file) steps back, resumes, or stays out of the way.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ signInWithOAuth: vi.fn(), linkIdentity: vi.fn(), getSession: async () => ({ data: { session: null } }) }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth } }));

import { signInWithGoogle } from '@/app/data/api';
import { linkGoogleToHeld } from '@/app/data/guest-account';
import { GOOGLE_DEPARTURE_KEY, GOOGLE_ID_STATE, GOOGLE_PAD_STATE, GOOGLE_RETURN_KEY, installGoogleReturn } from '@/lib/google-return';
import { __resetStoreAppForTests } from '@/lib/store-app';

type W = { Capacitor?: unknown };
// A fragment address: jsdom can follow it, so the real location.assign runs.
const GOOGLE_URL = '#left-for-google';
beforeEach(() => {
  auth.signInWithOAuth.mockResolvedValue({ data: { url: GOOGLE_URL }, error: null });
  auth.linkIdentity.mockResolvedValue({ data: { url: GOOGLE_URL }, error: null });
  window.history.replaceState({ idx: 3, key: 'k' }, '', '/login');
});
afterEach(() => {
  delete (window as unknown as W).Capacitor;
  sessionStorage.clear();
  __resetStoreAppForTests();
  vi.restoreAllMocks();
});

describe('leaving for Google', () => {
  for (const [name, leave, call] of [
    ['sign-in', () => signInWithGoogle('login'), auth.signInWithOAuth],
    ['a guest adding Google', () => linkGoogleToHeld('/chats'), auth.linkIdentity],
  ] as const) {
    it(`${name}: the departure is noted, on a copied entry`, async () => {
      const pushed = vi.spyOn(window.history, 'pushState');
      const marked = vi.spyOn(window.history, 'replaceState');
      call.mockClear();
      await leave();
      const note = JSON.parse(sessionStorage.getItem(GOOGLE_DEPARTURE_KEY)!);
      expect(note).toMatchObject({ length: expect.any(Number), id: expect.stringMatching(/./) });
      expect(marked).toHaveBeenCalledWith({ idx: 3, key: 'k', [GOOGLE_ID_STATE]: note.id }, '');
      expect(pushed).toHaveBeenCalledWith({ idx: 4, key: 'k', [GOOGLE_PAD_STATE]: true }, '');
      expect(window.location.hash).toBe(GOOGLE_URL);
      expect(call.mock.calls[0]![0].options.skipBrowserRedirect).toBe(true);
    });

    it(`${name}: a failed request leaves the page and its history alone`, async () => {
      call.mockResolvedValue({ data: { url: null }, error: { message: 'down' } });
      await leave();
      expect(sessionStorage.getItem(GOOGLE_DEPARTURE_KEY)).toBeNull();
      expect(window.history.state).toEqual({ idx: 3, key: 'k' });
      expect(window.location.hash).toBe('');
    });
  }

  it('in the Android app nothing is noted: Google opens outside the page', async () => {
    (window as unknown as W).Capacitor = { isNativePlatform: () => true };
    __resetStoreAppForTests();
    const pushed = vi.spyOn(window.history, 'pushState');
    await signInWithGoogle('login');
    expect(sessionStorage.getItem(GOOGLE_DEPARTURE_KEY)).toBeNull();
    expect(pushed).not.toHaveBeenCalled();
    expect(window.location.hash).toBe(GOOGLE_URL);
  });
});

describe('the script in index.html', () => {
  const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
  const script = /P1913-BEGIN[\s\S]*?<script>([\s\S]*?)<\/script>\s*<!-- P1913-END/.exec(html)![1]!;

  function load(path: string, o: { length?: number; state?: unknown; store?: Record<string, unknown>; shared?: Record<string, unknown> }) {
    const map = (r?: Record<string, unknown>) => new Map(Object.entries(r ?? {}).map(([k, v]) => [k, JSON.stringify(v)]));
    const area = (m: Map<string, string>) => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => m.set(k, v), removeItem: (k: string) => m.delete(k) });
    const store = map(o.store); // this tab
    const shared = map(o.shared); // all tabs
    const u = new URL(path, 'https://claritypledge.com');
    const history = { length: o.length ?? 1, state: o.state ?? null, go: vi.fn(), back: vi.fn(), replaceState: vi.fn() };
    const location = { pathname: u.pathname, search: u.search, hash: u.hash, replace: vi.fn() };
    const stop = vi.fn();
    const timers: Array<() => void> = [];
    new Function('window', 'setTimeout', 'clearTimeout', script)(
      { history, location, sessionStorage: area(store), localStorage: area(shared), stop, addEventListener: vi.fn() }, (f: () => void) => timers.push(f), vi.fn());
    return { history, location, store, shared, stop, timers };
  }
  const left = (length: number, ago = 1000) => ({ [GOOGLE_DEPARTURE_KEY]: { length, at: Date.now() - ago, id: 'a1' } });

  const kept = (ago = 0) => ({ [GOOGLE_RETURN_KEY]: { url: '/auth/callback?code=x', at: Date.now() - ago, id: 'a1' } });

  it('runs before every other script', () => {
    expect(html.indexOf('P1913-BEGIN')).toBeLessThan(html.indexOf('mixpanel'));
    expect(html.indexOf('P1913-BEGIN')).toBeLessThan(html.indexOf('/src/main.tsx'));
  });

  it('on the callback: stops the page, hides the code, and steps back to the entry before the copy', () => {
    // [about, login, copy, chooser, confirm, callback]: noted at 3, now 6, login is 4 back.
    const r = load('/auth/callback?code=x&redirect=%2Fme#f', { length: 6, store: left(3) });
    expect(r.stop).toHaveBeenCalled();
    expect(r.history.replaceState).toHaveBeenCalledWith(null, '', '/');
    expect(r.history.go).toHaveBeenCalledWith(-4);
    // In the storage all processes share: on Android the entry behind it did not see what this page put in sessionStorage.
    expect(JSON.parse(r.shared.get(GOOGLE_RETURN_KEY)!)).toMatchObject({ url: '/auth/callback?code=x&redirect=%2Fme#f', id: 'a1' });
    r.timers[0]!(); // the step back never happened: run the callback here
    expect(r.location.replace).toHaveBeenCalledWith('/auth/callback?code=x&redirect=%2Fme#f');
    expect(r.store.size + r.shared.size).toBe(0);
  });

  it('the empty page it stops on is dark on the way into a meeting, and only then (P1955)', () => {
    const meeting = encodeURIComponent(`/m/${'Ab_-'.repeat(5)}Zz`);
    for (const [query, dark] of [[`redirect=${meeting}&code=x`, true], [`code=x&redirect=${meeting}`, true], ['redirect=%2Fme&code=x', false], [`redirect=${meeting}&error=access_denied`, false]] as const) {
      document.documentElement.style.background = '';
      load(`/auth/callback?${query}`, { length: 6, store: left(3) });
      expect(document.documentElement.style.background !== '', query).toBe(dark);
    }
    document.documentElement.style.background = '';
  });

  it('back on that entry: it becomes the callback and keeps its place in the app', () => {
    const r = load('/login', { state: { idx: 3, key: 'k', usr: 1, [GOOGLE_ID_STATE]: 'a1' }, shared: kept() });
    expect(r.history.replaceState).toHaveBeenCalledWith({ idx: 3, key: 'k' }, '', '/auth/callback?code=x');
    expect(r.shared.size).toBe(0);
    expect(r.history.go).not.toHaveBeenCalled();
  });

  it('another tab, or an earlier attempt, never uses the address and leaves it for its owner', () => {
    for (const state of [null, { idx: 0 }, { idx: 0, [GOOGLE_ID_STATE]: 'b2' }]) {
      const r = load('/login', { state, shared: kept() });
      expect(r.history.replaceState).not.toHaveBeenCalled();
      expect(r.shared.size).toBe(1);
    }
  });

  it('an address older than a minute is cleared and not used', () => {
    const r = load('/login', { state: { idx: 0, [GOOGLE_ID_STATE]: 'a1' }, shared: kept(61_000) });
    expect(r.history.replaceState).not.toHaveBeenCalled();
    expect(r.shared.size).toBe(0);
  });

  it.each([
    ['no note (an email link)', '/auth/callback?code=x', 6, {}],
    ['a full history list', '/auth/callback?code=x', 50, left(48)],
    ['an old note', '/auth/callback?code=x', 6, left(3, 3_600_000)],
    ['a shorter history than noted', '/auth/callback?code=x', 3, left(3)],
    ['another page', '/about', 6, left(3)],
  ])('stays out of the way: %s', (_n, path, length, store) => {
    const r = load(path, { length, store });
    expect(r.stop).not.toHaveBeenCalled();
    expect(r.history.go).not.toHaveBeenCalled();
    expect(r.store.size).toBe(0);
  });

  it('someone who backs out of Google skips the copied entry', () => {
    expect(load('/login', { state: { idx: 4, [GOOGLE_PAD_STATE]: true }, store: left(3) }).history.back).toHaveBeenCalledTimes(1);
  });
});

describe('a page that could not see the returned sign-in when it loaded', () => {
  // jsdom cannot reload, and its location cannot be spied on: this runs against a stand-in window.
  const mine = { idx: 3, [GOOGLE_ID_STATE]: 'a1' };
  const pad = { idx: 4, [GOOGLE_PAD_STATE]: true };
  function page(state: unknown, kept: 'before' | 'after' | 'never', then?: { type: 'pageshow'; persisted: boolean } | { type: 'storage'; key: string }) {
    const on = new Map<string, (e: unknown) => void>();
    const tab = new Map([[GOOGLE_DEPARTURE_KEY, '{}']]);
    const shared = new Map<string, string>();
    const area = (m: Map<string, string>) => ({ getItem: (k: string) => m.get(k) ?? null, removeItem: (k: string) => m.delete(k) });
    const arrive = () => shared.set(GOOGLE_RETURN_KEY, JSON.stringify({ url: '/auth/callback?code=x', at: Date.now(), id: 'a1' }));
    const w = {
      addEventListener: (type: string, h: (e: unknown) => void) => on.set(type, h),
      history: { state, back: vi.fn() }, location: { reload: vi.fn() }, sessionStorage: area(tab), localStorage: area(shared),
    };
    vi.stubGlobal('window', w);
    try {
      if (kept === 'before') arrive();
      installGoogleReturn();
      if (kept === 'after') arrive();
      if (then) on.get(then.type)!(then);
    } finally { vi.unstubAllGlobals(); }
    return { back: w.history.back.mock.calls.length, reload: w.location.reload.mock.calls.length, kept: shared.size, noted: tab.size };
  }
  const restored = { type: 'pageshow', persisted: true } as const;

  it('restored from memory: reloads, and leaves the address for the script', () => {
    expect(page(mine, 'after', restored)).toEqual({ back: 0, reload: 1, kept: 1, noted: 0 });
  });

  it('the address reached this process late: reloads, at start or when it arrives', () => {
    expect(page(mine, 'before')).toMatchObject({ reload: 1 });
    expect(page(mine, 'after', { type: 'storage', key: GOOGLE_RETURN_KEY })).toMatchObject({ reload: 1 });
  });

  it('a sign-in that came back to a copy (first attempt stopped, pressed again) is still picked up', () => {
    expect(page({ ...pad, ...mine }, 'after', restored)).toMatchObject({ back: 0, reload: 1 });
  });

  it('skips the copied entry when someone backs out of Google', () => {
    expect(page(pad, 'never', restored)).toMatchObject({ back: 1, reload: 0 });
  });

  it('does nothing on an ordinary load, when nothing came back, or in another tab', () => {
    expect(page(mine, 'never')).toMatchObject({ back: 0, reload: 0 });
    expect(page(mine, 'never', restored)).toMatchObject({ back: 0, reload: 0 });
    for (const other of [null, { idx: 0 }, { idx: 0, [GOOGLE_ID_STATE]: 'b2' }]) {
      expect(page(other, 'before', { type: 'storage', key: GOOGLE_RETURN_KEY })).toMatchObject({ back: 0, reload: 0 });
    }
  });
});
