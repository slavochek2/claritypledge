/**
 * P1848: opening the app with working internet. The browser-level cases live in e2e/offline/p1848-app-open.spec.ts;
 * here are the pieces: the read's verdict, the refresh limit, the page's words and the two analytics events.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, renderHook, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { readThrough } from '@/lib/offline-read-cache';
import { _resetNetworkOutcomeForTesting, isSupabaseUnreachable, recordNetworkSuccess, recordNetworkTrouble, withNetworkOutcome } from '@/lib/network-outcome';
import { _resetProbeForTesting } from '@/lib/supabase-probe';
import { _resetAuthRefreshLimitForTesting, AUTH_REFRESH_LIMIT_MS, withAuthRefreshLimit } from '@/lib/auth-refresh-limit';
import { _resetSentAsNobodyForTesting, noteSignIn, withSentAsNobody } from '@/lib/sent-as-nobody';
import { useReconnectKey } from '@/app/hooks/use-reconnect-key';
import { useLetterOfflineDeadline } from '@/app/hooks/use-letter-offline-deadline';
import { createClient } from '@supabase/supabase-js';
import { createAppOpen, GIVE_UP_MS, readScreen, type AppOpenDeps, type OpenPhase, type OpenScreen } from '@/lib/app-open';
import { NeedsConnection } from '@/app/components/offline/needs-connection';
import { NEEDS_CONNECTION_DEFAULT_TITLE, NEEDS_CONNECTION_SLOW_TITLE } from '@/app/components/offline/needs-connection-copy';
import { OfflineStatusProvider } from '@/app/contexts/offline-status-context';
import { OfflineStrip } from '@/app/components/offline/offline-strip';

const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track } }));

const ok = () => Promise.resolve(new Response('{}'));
const never = () => new Promise<Response>(() => {});
const FAST = { deadlineMs: 40, uncachedDeadlineMs: 60, slowGiveUpMs: 150 };
let id = 0;
const nextId = () => `p1848-${++id}`;

beforeEach(() => {
  _resetNetworkOutcomeForTesting();
  _resetProbeForTesting();
  _resetAuthRefreshLimitForTesting();
  track.mockClear();
  vi.stubEnv('VITE_SUPABASE_URL', 'https://x.example');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

const after = <T,>(ms: number, value: T) => new Promise<T>((r) => setTimeout(() => r(value), ms));

describe('a read with nothing saved that gets no answer (P1848)', () => {
  it('server reachable: keeps the same read and returns its answer', async () => {
    vi.stubGlobal('fetch', vi.fn(ok));
    const fetcher = vi.fn(() => after(130, { v: 1 }));
    await expect(readThrough('story', nextId(), fetcher, FAST)).resolves.toEqual({ source: 'network', data: { v: 1 } });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(isSupabaseUnreachable()).toBe(false);
  });

  it('server reachable, this read never answers: ends, without calling the app unreachable', async () => {
    vi.stubGlobal('fetch', vi.fn(ok));
    await expect(readThrough('story', nextId(), () => new Promise<null>(() => {}), FAST)).resolves.toEqual({ source: 'offline' });
    expect(isSupabaseUnreachable()).toBe(false);
  });

  it('data answers that keep arriving extend the wait past the give-up time', async () => {
    const answer = withNetworkOutcome(ok as typeof fetch);
    vi.stubGlobal('fetch', vi.fn(ok));
    const fetcher = async () => {
      for (let i = 0; i < 4; i++) {
        await after(100, null);
        await answer('https://x.example/rest/v1/a');
      }
      return { v: 2 };
    };
    await expect(readThrough('story', nextId(), fetcher, FAST)).resolves.toMatchObject({ source: 'network', data: { v: 2 } });
  });

  it('the probe gets no answer either: offline, unreachable, and the late answer still reaches the page', async () => {
    vi.stubGlobal('fetch', vi.fn(never));
    const onLate = vi.fn();
    const read = readThrough('story', nextId(), () => after(2_500, { v: 3 }), { ...FAST, onLate });
    await expect(read).resolves.toEqual({ source: 'offline' });
    expect(isSupabaseUnreachable()).toBe(true);
    await vi.waitFor(() => expect(onLate).toHaveBeenCalledWith({ v: 3 }), { timeout: 4_000 });
    expect(isSupabaseUnreachable()).toBe(false);
  });

  it('the browser reports no network: offline without asking', async () => {
    const f = vi.fn(ok);
    vi.stubGlobal('fetch', f);
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    await expect(readThrough('story', nextId(), () => new Promise<null>(() => {}), FAST)).resolves.toEqual({ source: 'offline' });
    expect(f).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });
});

describe('the sign-in refresh limit (P1848)', () => {
  const REFRESH = 'https://x.example/auth/v1/token?grant_type=refresh_token';
  const hang = (_i: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));

  it('cuts off an unanswered refresh, as an abort that is not counted as a failed request', async () => {
    vi.useFakeTimers();
    const f = withNetworkOutcome(withAuthRefreshLimit(hang as typeof fetch));
    const result = expect(f(REFRESH, { method: 'POST' })).rejects.toMatchObject({ name: 'AbortError' });
    await vi.advanceTimersByTimeAsync(AUTH_REFRESH_LIMIT_MS);
    await result;
    expect(isSupabaseUnreachable()).toBe(false);
  });

  it('covers a body that never arrives', async () => {
    const stalled = (_i: RequestInfo | URL, init?: RequestInit) =>
      Promise.resolve(
        new Response(new ReadableStream({ start: (c) => init?.signal?.addEventListener('abort', () => c.error(init.signal?.reason)) })),
      );
    await expect(withAuthRefreshLimit(stalled as typeof fetch, 20)(REFRESH)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('gives each cut-off attempt in a row longer, and starts over after an answer', async () => {
    vi.useFakeTimers();
    const cutAfter = async () => {
      const t0 = Date.now();
      const done = withAuthRefreshLimit(hang as typeof fetch)(REFRESH).catch(() => Date.now() - t0);
      await vi.advanceTimersByTimeAsync(30_000);
      return done;
    };
    expect([await cutAfter(), await cutAfter(), await cutAfter(), await cutAfter()]).toEqual([8_000, 12_000, 20_000, 20_000]);
    await withAuthRefreshLimit(ok as typeof fetch)(REFRESH);
    expect(await cutAfter()).toBe(8_000);
  });

  it.each([409, 429])('a busy sign-in server (%i) is retryable, so nobody is signed out; other refusals pass through', async (status) => {
    const busy = () => Promise.resolve(new Response('{}', { status }));
    await expect(withAuthRefreshLimit(busy as typeof fetch, 1_000, 5)(REFRESH)).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('passes an answer through unchanged and leaves every other request alone', async () => {
    const base = vi.fn((_i: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(new Response('{"error":"x"}', { status: 400, headers: { 'x-a': 'b' } })));
    const res = await withAuthRefreshLimit(base as typeof fetch)(REFRESH);
    expect([res.status, res.headers.get('x-a'), await res.json()]).toEqual([400, 'b', { error: 'x' }]);
    const init = { method: 'POST' };
    await withAuthRefreshLimit(base as typeof fetch)('https://x.example/auth/v1/token?grant_type=pkce', init);
    expect(base.mock.calls[1]?.[1]).toBe(init);
  });
});

describe('a signed-in person whose request went out without their sign-in', () => {
  const key = 'sb-x-auth-token'; // authStorageKey() for the stubbed URL
  const send = withNetworkOutcome(withSentAsNobody(ok as typeof fetch, 'public'));
  const read = (bearer: string) => send('https://x.example/rest/v1/stories', { headers: { Authorization: `Bearer ${bearer}` } });
  const signedIn = () => localStorage.setItem(key, JSON.stringify({ user: { id: 'me' } }));
  afterEach(() => {
    localStorage.removeItem(key);
    _resetSentAsNobodyForTesting();
  });

  it('shows the saved copy as updating, not offline, keeps it, and takes the real answer when the sign-in is back', async () => {
    signedIn();
    const story = `nobody-${++id}`;
    await readThrough('story', story, async () => { await read('mine'); return { t: 'private' }; }, FAST);
    let bearer = 'public';
    const onLate = vi.fn();
    const fetcher = async () => { await read(bearer); return bearer === 'mine' ? { t: 'private 2' } : null; };
    for (let i = 0; i < 2; i++) {
      const r = await readThrough('story', story, fetcher, { ...FAST, onLate });
      expect(r).toMatchObject({ source: 'cache', data: { t: 'private' }, slow: true });
    }
    expect(isSupabaseUnreachable()).toBe(false);
    expect(onLate).not.toHaveBeenCalled();
    bearer = 'mine';
    noteSignIn(true);
    await vi.waitFor(() => expect(onLate).toHaveBeenCalledWith({ t: 'private 2' }));
    await after(20, null);
    expect(onLate).toHaveBeenCalledTimes(1); // opened twice meanwhile, read again once
  });

  it('nothing saved: "not found" is not believed; a public answer is shown and corrected later; sign-out drops the rest', async () => {
    signedIn();
    const gone = await readThrough('story', `nobody-${++id}`, async () => { await read('public'); return null; }, FAST);
    expect(gone).toEqual({ source: 'offline' });
    expect(isSupabaseUnreachable()).toBe(false);
    const onLate = vi.fn();
    const shown = await readThrough('event', `nobody-${++id}`, async () => { await read('public'); return { registered: false }; }, { ...FAST, onLate });
    expect(shown).toEqual({ source: 'network', data: { registered: false } });
    noteSignIn(false);
    noteSignIn(true);
    await after(20, null);
    expect(onLate).not.toHaveBeenCalled();
  });

  it('control: with their own sign-in, or with nobody signed in, the answer is the truth', async () => {
    const gone = async (bearer: string) => readThrough('story', `nobody-${++id}`, async () => { await read(bearer); return null; }, FAST);
    expect(await gone('public')).toEqual({ source: 'network', data: null });
    signedIn();
    expect(await gone('mine')).toEqual({ source: 'network', data: null });
  });
});

describe('the real auth library behind the limit: a busy sign-in server signs nobody out', () => {
  const storageKey = 'sb-x-auth-token';
  const refresh = async (status: number, expiresIn: number) => {
    localStorage.setItem(storageKey, JSON.stringify({
      access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer', expires_in: 3600,
      expires_at: Math.floor(Date.now() / 1000) + expiresIn, user: { id: 'me' },
    }));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    const server = vi.fn(() => Promise.resolve(new Response('{"code":"busy","message":"x"}', { status, headers: { 'content-type': 'application/json' } })));
    const auth = createClient('https://x.example', 'public', {
      auth: { storageKey, storage: localStorage, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: withAuthRefreshLimit(server as unknown as typeof fetch) },
    }).auth;
    const t0 = Date.now();
    const done = auth.getSession().then(() => Date.now() - t0);
    await vi.advanceTimersByTimeAsync(60_000);
    const took = await done;
    return { kept: !!localStorage.getItem(storageKey), calls: server.mock.calls.length, took };
  };
  afterEach(() => localStorage.removeItem(storageKey));

  it.each([409, 429])('%i with an expired token: the session is kept', async (status) => {
    const r = await refresh(status, -60);
    expect(r.kept).toBe(true);
    expect(r.calls).toBeLessThanOrEqual(9);
  });
  it('control: a refused refresh token (400) still ends the session', async () => {
    expect((await refresh(400, -60)).kept).toBe(false);
  });
  it('429 while the token still works: nobody waits for the pause', async () => {
    const r = await refresh(429, 60);
    expect(r).toMatchObject({ kept: true, calls: 1 });
    expect(r.took).toBeLessThan(1_000);
  });
});

describe('a page that gave up re-reads on a reconnect only', () => {
  it('giving up after an earlier reconnect does not change the key; the next reconnect does', () => {
    const { result, rerender } = renderHook(({ notLive }) => useReconnectKey(notLive), { initialProps: { notLive: false }, wrapper: OfflineStatusProvider });
    const reconnect = async () => {
      act(() => recordNetworkTrouble());
      await act(async () => { recordNetworkSuccess(); await after(5, null); });
    };
    return (async () => {
      vi.stubGlobal('fetch', vi.fn(ok));
      await reconnect();
      const before = result.current;
      rerender({ notLive: true });
      expect(result.current).toBe(before);
      vi.useFakeTimers();
      act(() => recordNetworkTrouble());
      await act(async () => { recordNetworkSuccess(); await vi.advanceTimersByTimeAsync(3_000); });
      expect(result.current).toBe(before + 1);
      rerender({ notLive: false });
      expect(result.current).toBe(before + 1);
    })();
  });
});

describe('what the page says when it has nothing to show', () => {
  const mount = () =>
    render(
      <MemoryRouter>
        <OfflineStatusProvider>
          <OfflineStrip />
          <NeedsConnection />
        </OfflineStatusProvider>
      </MemoryRouter>,
    );

  it('server known to answer: the wait is long, no "offline" anywhere', () => {
    recordNetworkSuccess();
    mount();
    expect(screen.getByRole('heading')).toHaveTextContent(NEEDS_CONNECTION_SLOW_TITLE);
    expect(screen.queryByTestId('offline-strip')).toBeNull();
  });

  it('turns to "You\'re offline" when a probe then fails, and the strip event says why', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))));
    recordNetworkSuccess();
    const view = mount();
    await act(async () => {
      recordNetworkTrouble();
      await after(10, null);
    });
    expect(screen.getByRole('heading')).toHaveTextContent(NEEDS_CONNECTION_DEFAULT_TITLE);
    expect(screen.getByTestId('offline-strip')).toHaveTextContent('Offline');
    view.unmount();
    expect(track).toHaveBeenCalledWith('offline_strip_episode', expect.objectContaining({ cause: 'probe_failed', navigator_online_start: true }));
  });
});

describe('the app-open event', () => {
  let now = 0;
  let shown: OpenScreen = 'loading';
  let waiting: OpenPhase = 'code';
  const send = vi.fn();
  const open = () =>
    createAppOpen({
      send, now: () => now, startedAt: 0, screen: () => shown, phase: () => waiting, splashSlow: () => false,
      surface: 'pwa', route: '/', onlineAtStart: true, mainFile: 'same', mainFileTiming: { transferBytes: 0, delivery: 'cache', ms: 3 },
    } satisfies AppOpenDeps);
  const run = (o: ReturnType<typeof open>, until: number) => {
    while (now < until) {
      now += 100;
      o.sample();
    }
  };
  beforeEach(() => {
    now = 0;
    shown = 'loading';
    waiting = 'code';
    send.mockClear();
  });

  it('splits the wait by phase and is sent once, at the first content', () => {
    const o = open();
    run(o, 1_000);
    waiting = 'sign_in';
    run(o, 5_000);
    waiting = 'data';
    run(o, 6_000);
    shown = 'content';
    run(o, 8_000);
    expect(send).toHaveBeenCalledTimes(1);
    const [name, props, beacon] = send.mock.calls[0] as [string, Record<string, unknown>, boolean];
    expect([name, beacon]).toEqual(['app_open', false]);
    expect(props).toMatchObject({ outcome: 'content', waited_for: 'sign_in', surface: 'pwa', duration_ms: 6_100, saw_offline: false });
    expect((props.code_ms as number) + (props.sign_in_ms as number) + (props.data_ms as number)).toBe(6_100);
  });

  it('a person who leaves while it loads is reported, by beacon, with what they saw', () => {
    const o = open();
    shown = 'offline';
    run(o, 500);
    shown = 'loading';
    o.left();
    o.left();
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('app_open', expect.objectContaining({ outcome: 'left', saw_offline: true }), true);
  });

  it('an open that never ends is reported once', () => {
    run(open(), GIVE_UP_MS + 5_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('app_open', expect.objectContaining({ outcome: 'gave_up' }), false);
  });

  it.each([
    ['', 'loading'],
    ['<div class="clarity-page-loader"></div>', 'loading'],
    ['<div data-page-skeleton></div>', 'loading'],
    ['<div data-testid="needs-connection" data-offline></div>', 'offline'],
    ['<div data-testid="needs-connection"></div>', 'slow'],
    ['<div role="alert" data-page-stuck></div>', 'slow'],
    ['<main>Hello</main>', 'content'],
  ])('reads the screen: %s is %s', (html, expected) => {
    document.body.innerHTML = `<div id="root">${html}</div>`;
    expect(readScreen()).toBe(expected);
    document.body.innerHTML = '';
  });
});

describe('P1848: a letter whose data never comes', () => {
  const open = async (health: () => Promise<Response>, ms: number) => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', vi.fn(health));
    const show = vi.fn(async (_slow?: boolean) => {});
    const state = { current: 'loading' };
    renderHook(() => useLetterOfflineDeadline('loading', state, show, 0));
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    return { show, state };
  };

  it('server answers: waits 15 s, then shows the saved letter as updating', async () => {
    const { show } = await open(ok, 11_000);
    expect(show).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(4_100); });
    expect(show.mock.calls).toEqual([[true]]);
  });

  it('server silent: shows the saved letter as offline after about 5 s', async () => {
    const { show } = await open(never, 5_200);
    expect(show.mock.calls).toEqual([[false]]);
  });

  it('the letter came meanwhile: the saved one is not shown', async () => {
    const { show, state } = await open(ok, 6_000);
    state.current = 'ready';
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(show).not.toHaveBeenCalled();
  });
});
