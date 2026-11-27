/**
 * P1739: the reachability check (P1540) must carry the public key, or the gateway answers 401 and the browser
 * logs a red resource error on every check. The key changes only what is sent: any answer still means reachable,
 * and a missing key still sends the check (a missing key must never read as "unreachable").
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { OfflineStatusProvider, useConnectivity, probeSupabase, _resetProbeForTesting } from '@/app/contexts/offline-status-context';
import { recordNetworkFailure, _resetNetworkOutcomeForTesting } from '@/lib/network-outcome';

const URL_BASE = 'https://x.supabase.test';
const KEY = 'test-anon-key-1234'; // gitleaks:allow — obviously fake fixture value, not a credential

function State() {
  const { offline } = useConnectivity();
  return <p data-testid="state">{offline ? 'offline' : 'online'}</p>;
}

const flush = () => act(async () => { await new Promise((r) => setTimeout(r, 0)); });

/** The headers of the single check that was sent, as a plain object. */
function sentHeaders(fetchMock: ReturnType<typeof vi.fn>): Record<string, string> {
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit | undefined];
  expect(url).toBe(`${URL_BASE}/auth/v1/health`);
  return Object.fromEntries(new Headers(init?.headers).entries());
}

beforeEach(() => {
  _resetNetworkOutcomeForTesting();
  _resetProbeForTesting();
  vi.stubEnv('VITE_SUPABASE_URL', `${URL_BASE}/`);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('P1739 reachability check carries the public key', () => {
  it('sends the key as an apikey header', async () => {
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', KEY);
    const fetchMock = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(probeSupabase()).resolves.toBe(true);
    expect(sentHeaders(fetchMock).apikey).toBe(KEY);
  });

  it('with no key configured, still sends the check, without the header', async () => {
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', '');
    const fetchMock = vi.fn(async () => new Response('{}'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(probeSupabase()).resolves.toBe(true);
    expect(sentHeaders(fetchMock)).not.toHaveProperty('apikey');
  });
});

describe('P1739 any answer still means reachable', () => {
  it.each([401, 503])('a %i answer counts as reachable', async (status) => {
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', KEY);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status })));
    await expect(probeSupabase()).resolves.toBe(true);
  });

  it('a failed request whose check gets a 503 never shows offline', async () => {
    vi.stubEnv('VITE_SUPABASE_ANON_KEY', KEY);
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 503 })));
    render(<OfflineStatusProvider><State /></OfflineStatusProvider>);
    act(() => recordNetworkFailure());
    await flush();
    expect(screen.getByTestId('state').textContent).toBe('online');
  });
});
