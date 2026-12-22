/**
 * P1893: one acceptance counts on every device. An installed app may still run the previous build,
 * whose own version is OLDER than the one saved on the account. It must not ask, and must not save
 * its older version over the newer one.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';

const USER = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const [major = 0, minor = 0] = CURRENT_TERMS_VERSION.slice(1).split('.').map(Number);
/** What a newer build saved; this build has never heard of it. Two digits: "10" must beat "9". */
const NEWER = `v${major}.${minor + 10}`;

/** The account on the server, shared by all devices. */
let saved: string | null;
let reads = 0;
/** Runs once between a save's read and its write: another device getting in first. */
let meanwhile: (() => void) | null;
vi.mock('@/lib/supabase', () => {
  const row = async () => { reads += 1; return { data: { accepted_terms_version: saved }, error: null }; };
  return {
    supabase: {
      auth: { getSession: async () => ({ data: { session: null } }) },
      from: (table: string) => ({
        select: () => ({ eq: () => ({ single: row, maybeSingle: row }) }),
        insert: async () => ({ error: null }),
        update: (v: { accepted_terms_version: string }) => ({
          eq: () => {
            const onlyOver = async (_column: string, expected: string | null) => {
              meanwhile?.();
              if (table === 'profiles' && saved === expected) saved = v.accepted_terms_version;
              return { error: null };
            };
            return { is: onlyOver, eq: onlyOver };
          },
        }),
      }),
    },
  };
});
vi.mock('@/app/data/consent-helpers', async (original) => ({
  ...(await original<typeof import('@/app/data/consent-helpers')>()),
  hashIP: async () => null,
}));
const auth = { user: { id: USER }, session: null, isLoading: false, signOut: vi.fn() };
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@sentry/react', () => ({ captureException: vi.fn(), captureMessage: vi.fn(), addBreadcrumb: vi.fn() }));

import { TermsAcceptanceGate } from '@/app/components/auth/terms-acceptance-gate';
import { useLetterStaleTerms } from '@/app/components/letters/use-letter-stale-terms';
import { blockingTermsPrompt } from '@/app/data/terms-accepted';
import { recordTermsAcceptance } from '@/app/data/api';
import { isTermsBehind } from '@/lib/terms-version';
import { useTermsRefusalKind } from '@/app/pages/chat/use-terms-refusal-kind';

const openApp = () =>
  render(<MemoryRouter initialEntries={['/feed']}><TermsAcceptanceGate><p>page</p></TermsAcceptanceGate></MemoryRouter>);
const asked = () => screen.queryByRole('region', { name: 'Terms update' }) ?? screen.queryByRole('dialog');
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 100)); });

describe('P1893: accepted once, on any device', () => {
  beforeEach(() => { saved = null; reads = 0; meanwhile = null; localStorage.clear(); });

  it('an app on an older build does not ask someone who accepted newer terms', async () => {
    saved = NEWER;
    openApp();
    await waitFor(() => expect(reads).toBeGreaterThan(0));
    await settle();
    expect(asked()).toBeNull();
  });

  it('answering on an older build does not put the older version back', async () => {
    saved = NEWER;
    await recordTermsAcceptance(USER, 'notice');
    expect(saved).toBe(NEWER);
  });

  it.each([null, 'v1.0'])('a newer version saved while this one is on its way wins (was %s)', async (before) => {
    saved = before;
    meanwhile = () => { saved = NEWER; };
    await recordTermsAcceptance(USER);
    expect(saved).toBe(NEWER);
  });

  it('compares numbers, not text', () => {
    expect(isTermsBehind(`v${major + 1}.0`)).toBe(false);
    expect(isTermsBehind(`v${major - 1}.99`)).toBe(true);
    expect(isTermsBehind(CURRENT_TERMS_VERSION)).toBe(false);
  });

  it('a join and a letter do not ask either', async () => {
    saved = NEWER;
    expect(await blockingTermsPrompt(USER)).toBeNull();
    const letter = renderHook(() => useLetterStaleTerms(auth.user, true, 'cover'));
    await waitFor(() => expect(letter.result.current.staleTermsResolved).toBe(true));
    expect(letter.result.current.showStaleTerms).toBe(false);
  });

  it('a refused canvas draft does not offer a terms button that would do nothing', async () => {
    saved = NEWER;
    const { result } = renderHook(() => useTermsRefusalKind(true, USER, 'ABC123'));
    await waitFor(() => expect(result.current).toBe('server_mismatch'));
  });

  it.each([
    ['the app comes back', () => document.dispatchEvent(new Event('visibilitychange'))],
    ['its window is clicked', () => window.dispatchEvent(new Event('focus'))],
  ])('a notice answered elsewhere closes when %s', async (_name, comeBack) => {
    saved = 'v1.0';
    openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    saved = CURRENT_TERMS_VERSION; // answered in the browser
    act(() => { comeBack(); });
    await waitFor(() => expect(asked()).toBeNull());
  });

  it.each([null, 'v1.0', 'v0.9', 'nonsense'])('still asks when the saved version is %s, and saves the answer', async (version) => {
    saved = version;
    openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    await settle();
    expect(asked()).not.toBeNull(); // still behind: coming back does not close it
    fireEvent.click(screen.getByRole('button', { name: /agree and continue|^continue$/i }));
    await waitFor(() => expect(saved).toBe(CURRENT_TERMS_VERSION));
  });
});
