/**
 * P1926: one tap on Continue (or Agree) is the whole answer, even when the app is closed straight after it.
 *
 * "Closing the app" = the page unmounts while a server call has not come back (it never will: the process is
 * gone). "Opening the app" = a fresh module graph (vi.resetModules), so nothing held in memory survives; only
 * what the device stored (localStorage) does, as on a phone. The server is the shared fake below.
 *
 * Two places the save can be cut off (founder's report, 2026-12-25; production cannot tell which happened):
 *   A. the record reached the server, the profile update did not;
 *   B. nothing reached the server.
 * And a third (C): the save "finished" without changing the profile (signed out mid-save: the update matches no row
 * and reports no error).
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';
import { TERMS_CHANGES } from '@/app/content/terms-changes';

const A = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const B = 'b2c3d4e5-f6a7-4b8c-9d0e-1f2a3b4c5d6e';
const versions = Object.keys(TERMS_CHANGES); // newest first
/** Accepted the version before the current one: the current change is a notice (Continue). */
const PREVIOUS = versions[1];
/** Never accepted anything: the blocking popup (Agree and continue). */
const NONE: string | null = null;

/** The server, shared by every opening of the app. */
const server = {
  saved: new Map<string, string | null>(),
  records: [] as { user_id: string; terms_version: string; acceptance_mode: string }[],
  /**
   * How the next save goes: works; cut off by the app closing before the record (B) or after it (A); the profile
   * update changes nothing yet reports no error (C); or the server refuses it (an error the person is shown).
   */
  cutOff: 'none' as 'none' | 'before-record' | 'after-record' | 'update-ignored' | 'fail' | 'fail-later',
  /** For 'fail-later': the insert waits for this, then is refused. */
  release: Promise.resolve(),
};
const never = () => new Promise<never>(() => {});

vi.mock('@/lib/supabase', () => {
  const profileRow = (id: string) => async () => ({ data: { accepted_terms_version: server.saved.get(id) ?? null }, error: null });
  return {
    supabase: {
      auth: { getSession: async () => ({ data: { session: null } }) },
      from: (table: string) => ({
        select: () => ({ eq: (_c: string, id: string) => ({ single: profileRow(id), maybeSingle: profileRow(id) }) }),
        insert: async (row: { user_id: string; terms_version: string; acceptance_mode: string }) => {
          if (server.cutOff === 'before-record') return never();
          if (server.cutOff === 'fail') return { error: { code: '500', message: 'refused' } };
          if (server.cutOff === 'fail-later') { await server.release; return { error: { code: '500', message: 'refused' } }; }
          if (server.records.some((r) => r.user_id === row.user_id && r.terms_version === row.terms_version)) {
            return { error: { code: '23505', message: 'duplicate' } };
          }
          server.records.push(row);
          return { error: null };
        },
        update: (v: { accepted_terms_version: string }) => ({
          eq: (_c: string, id: string) => {
            const onlyOver = async (_column: string, expected: string | null) => {
              if (server.cutOff === 'after-record') return never();
              if (server.cutOff === 'update-ignored') return { error: null };
              if (table === 'profiles' && (server.saved.get(id) ?? null) === expected) server.saved.set(id, v.accepted_terms_version);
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
  hashIP: async () => 'browser_test',
}));
const auth = { user: { id: A } as { id: string } | null, session: null, isLoading: false, signOut: vi.fn() };
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@sentry/react', () => ({ captureException: vi.fn(), captureMessage: vi.fn(), addBreadcrumb: vi.fn() }));

/** A fresh opening of the app: new modules, same device storage, same server. */
async function openApp() {
  vi.resetModules();
  const { TermsAcceptanceGate } = await import('@/app/components/auth/terms-acceptance-gate');
  return render(<MemoryRouter initialEntries={['/chats']}><TermsAcceptanceGate><p>page</p></TermsAcceptanceGate></MemoryRouter>);
}
const asked = () => screen.queryByRole('region', { name: 'Terms update' }) ?? screen.queryByRole('dialog');
const answer = () => fireEvent.click(screen.getByRole('button', { name: /agree and continue|^continue$/i }));
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 150)); });
/** Watched for a while, never only at the end: a prompt that flashes up and goes away is still asking. */
async function neverAsked() {
  for (let i = 0; i < 15; i++) {
    expect(asked()).toBeNull();
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  }
  expect(asked()).toBeNull();
}
const KEY = 'cp-terms-answers-pending';
const remembered = () => JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, { version: string; mode: string }>;
const recordsOf = (id: string) => server.records.filter((r) => r.user_id === id);
/** The person answers, and the app is closed before the save comes back. */
async function answerAndClose(app: Awaited<ReturnType<typeof openApp>>, cutOff: typeof server.cutOff) {
  server.cutOff = cutOff;
  const id = auth.user?.id ?? '';
  const before = { records: recordsOf(id).length, saved: server.saved.get(id) };
  await act(async () => { answer(); });
  app.unmount();
  // The close landed where it says: the record first, and never the profile before it (P1768).
  if (cutOff === 'before-record') expect(recordsOf(id)).toHaveLength(before.records);
  if (cutOff === 'after-record') expect(recordsOf(id)).toHaveLength(before.records + 1);
  if (cutOff === 'before-record' || cutOff === 'after-record') expect(server.saved.get(id)).toBe(before.saved);
  server.cutOff = 'none'; // the next opening has a working connection
}

describe('P1926: one tap is enough, even if the app closes right away', () => {
  beforeEach(() => {
    server.saved = new Map([[A, PREVIOUS], [B, PREVIOUS]]);
    server.records = [];
    server.cutOff = 'none';
    server.release = Promise.resolve();
    auth.user = { id: A };
    localStorage.clear();
  });
  afterEach(() => cleanup());

  it.each([
    ['after the record (A)', 'after-record'],
    ['before the record (B)', 'before-record'],
  ] as const)('Continue on the notice, app closed %s: the next opening does not ask, and the answer is saved', async (_name, cutOff) => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, cutOff);

    await openApp();
    await settle();
    expect(asked()).toBeNull();
    await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
    expect(server.records.filter((r) => r.user_id === A)).toHaveLength(1);
    expect(recordsOf(A)[0]).toMatchObject({ terms_version: CURRENT_TERMS_VERSION, acceptance_mode: 'notice' });
    await waitFor(() => expect(remembered()[A]).toBeUndefined()); // done: nothing left to finish
    expect(asked()).toBeNull(); // and still not asked once the save is through
  });

  it.each([
    ['after the record (A)', 'after-record'],
    ['before the record (B)', 'before-record'],
  ] as const)('Agree on the blocking popup, app closed %s: never asked again, saved as an explicit answer', async (_name, cutOff) => {
    server.saved.set(A, NONE);
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, cutOff);

    await openApp();
    await neverAsked();
    await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
    expect(recordsOf(A)).toEqual([expect.objectContaining({ terms_version: CURRENT_TERMS_VERSION, acceptance_mode: 'explicit' })]);
  });

  it('Agree on the blocking popup, app closed after the record: the next opening does not ask', async () => {
    server.saved.set(A, NONE);
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'after-record');

    await openApp();
    await settle();
    expect(asked()).toBeNull();
    await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
  });

  it('no tap: closing with the notice open asks again next time, and saves nothing', async () => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    first.unmount();

    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    expect(server.records).toHaveLength(0);
    expect(server.saved.get(A)).toBe(PREVIOUS);
  });

  it("one account's tap never counts for another account on the same device", async () => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'before-record');

    auth.user = { id: B };
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await settle();
    expect(server.records.filter((r) => r.user_id === B)).toHaveLength(0);
    expect(server.saved.get(B)).toBe(PREVIOUS);
  });
  it('the notice never flashes up on the opening that finishes the answer', async () => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'after-record');
    await openApp();
    await neverAsked();
  });

  it('C: signed out mid-save (the profile update changes nothing): the next opening of that account finishes it', async () => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    server.cutOff = 'update-ignored';
    await act(async () => { answer(); });
    await settle();
    expect(server.saved.get(A)).toBe(PREVIOUS); // "finished", yet nothing changed
    expect(remembered()[A]).toMatchObject({ mode: 'notice' }); // so it is kept
    first.unmount();
    server.cutOff = 'none';

    await openApp();
    await neverAsked();
    await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
    expect(recordsOf(A)).toHaveLength(1);
  });

  it("another account answering on the same phone does not wipe the first account's answer", async () => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'before-record');

    auth.user = { id: B };
    const second = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull()); // B is asked: A's tap is not B's
    await answerAndClose(second, 'before-record'); // and B answers too, cut off the same way

    auth.user = { id: A };
    await openApp();
    await neverAsked();
    await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
    expect(recordsOf(B)).toHaveLength(0); // B's answer is B's: never saved while A is signed in
    expect(remembered()[B]).toMatchObject({ mode: 'notice' }); // still waiting for B
  });

  it('a save the person was told failed is not saved later behind their back: the next opening asks', async () => {
    server.saved.set(A, NONE);
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    server.cutOff = 'fail';
    await act(async () => { answer(); });
    await waitFor(() => expect(screen.getByText(/could not save your acceptance/i)).toBeTruthy());
    first.unmount();
    server.cutOff = 'none';

    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    expect(server.records).toHaveLength(0);
    expect(server.saved.get(A)).toBe(NONE);
  });

  it('"Decline and log out" outweighs an answer remembered on this device, for that account only', async () => {
    server.saved.set(A, NONE);
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    // Answered in another window of this browser, which was closed mid-save; and account B's own cut-off tap.
    localStorage.setItem(KEY, JSON.stringify({
      [A]: { version: CURRENT_TERMS_VERSION, mode: 'explicit', token: 'a1', at: Date.now() },
      [B]: { version: CURRENT_TERMS_VERSION, mode: 'notice', token: 'b1', at: Date.now() },
    }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /decline/i })); });
    expect(auth.signOut).toHaveBeenCalled();
    expect(remembered()[A]).toBeUndefined();
    expect(remembered()[B]).toMatchObject({ token: 'b1' });
  });

  it('an answer to older terms is never saved as an answer to the current ones', async () => {
    localStorage.setItem(KEY, JSON.stringify({ [A]: { version: 'v0.0', mode: 'notice', token: 'old', at: Date.now() } }));
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    expect(server.records).toHaveLength(0);
  });

  it('with storage switched off, the tap still saves as before', async () => {
    const setItem = vi.spyOn(localStorage, 'setItem') // setup.tsx swaps in a plain-object localStorage
      .mockImplementation(() => { throw new Error('QuotaExceededError'); });
    const getItem = vi.spyOn(localStorage, 'getItem').mockImplementation(() => { throw new Error('SecurityError'); });
    try {
      await openApp();
      await waitFor(() => expect(asked()).not.toBeNull());
      await act(async () => { answer(); });
      await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
      expect(recordsOf(A)).toHaveLength(1);
    } finally {
      setItem.mockRestore();
      getItem.mockRestore();
    }
  });

  it('the tap is on the device before anything awaits', async () => {
    vi.resetModules();
    const { answerTerms } = await import('@/app/data/terms-answer-given-here');
    server.cutOff = 'before-record';
    void answerTerms(A, 'notice'); // not awaited: no microtask has run yet
    expect(remembered()[A]).toMatchObject({ version: CURRENT_TERMS_VERSION, mode: 'notice' });
  });

  it('the sign-up line (P1781) keeps its own rules: saving it writes nothing to remember', async () => {
    vi.resetModules();
    const { recordTermsAcceptance } = await import('@/app/data/terms-records');
    server.cutOff = 'before-record';
    void recordTermsAcceptance(A, 'notice'); // how saveSignupTick saves
    expect(remembered()).toEqual({});
  });

  it.each([
    ['letter page', async () => (await import('@/app/data/terms-answer-given-here')).saveAnswerGivenHere(A), true],
    ['live join', async () => (await import('@/app/data/terms-accepted')).blockingTermsPrompt(A), null],
  ] as const)('the %s finishes a cut-off answer instead of asking', async (_name, check, notAsked) => {
    server.saved.set(A, NONE);
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'before-record');
    vi.resetModules();
    await expect(check()).resolves.toBe(notAsked);
    expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION);
    expect(recordsOf(A)).toEqual([expect.objectContaining({ acceptance_mode: 'explicit' })]);
  });
  it('a notice tap whose save fails (the banner hides, nothing is said) is kept and finished on the next opening', async () => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    server.cutOff = 'fail';
    await act(async () => { answer(); });
    await waitFor(() => expect(asked()).toBeNull());
    first.unmount();
    server.cutOff = 'none';

    await openApp();
    await neverAsked();
    await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
  });

  it('reopening offline does not lose the tap: asked meanwhile, finished on a later opening', async () => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'before-record');

    server.cutOff = 'fail'; // no network on this opening
    const second = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    expect(remembered()[A]).toMatchObject({ mode: 'notice' });
    second.unmount();
    server.cutOff = 'none';

    await openApp();
    await neverAsked();
    await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
  });

  it('a finishing save that leaves the profile behind does not count as saved: the person is asked, the tap is kept', async () => {
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'before-record');

    server.cutOff = 'update-ignored';
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    expect(server.saved.get(A)).toBe(PREVIOUS);
    expect(remembered()[A]).toMatchObject({ mode: 'notice' });
  });

  it("an earlier tap's failed save never removes a newer tap of the same account", async () => {
    vi.resetModules();
    const { answerTerms } = await import('@/app/data/terms-answer-given-here');
    let release = () => {};
    server.release = new Promise<void>((r) => { release = r; });
    server.cutOff = 'fail-later';
    const firstTap = answerTerms(A, 'explicit').catch(() => 'failed');
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); }); // its insert is on its way
    server.cutOff = 'before-record';
    void answerTerms(A, 'notice'); // the newer tap, cut off by a close
    release();
    await expect(firstTap).resolves.toBe('failed');
    expect(remembered()[A]).toMatchObject({ mode: 'notice' });
  });

  it("a tab on an older build keeps a newer build's answer, and older-terms entries are pruned", async () => {
    localStorage.setItem(KEY, JSON.stringify({
      [A]: { version: 'v99.0', mode: 'notice', token: 'newer-build', at: Date.now() },
      [B]: { version: 'v0.1', mode: 'notice', token: 'older-terms', at: Date.now() },
    }));
    vi.resetModules();
    const { rememberTermsAnswer } = await import('@/app/data/terms-answer-pending');
    rememberTermsAnswer('c3d4e5f6-a7b8-4c9d-8e0f-2a3b4c5d6e7f', 'notice');
    expect(remembered()[A]).toMatchObject({ token: 'newer-build' });
    expect(remembered()[B]).toBeUndefined();
  });

  it('with no tap to finish, the sign-up line (P1781) is still saved', async () => {
    vi.resetModules();
    const saveSignupTick = vi.fn(async () => true);
    vi.doMock('@/app/data/signup-tick', () => ({ saveSignupTick, forgetSignupTick: vi.fn() }));
    try {
      const { saveAnswerGivenHere } = await import('@/app/data/terms-answer-given-here');
      await expect(saveAnswerGivenHere(A)).resolves.toBe(true);
      expect(saveSignupTick).toHaveBeenCalledWith(A);
    } finally {
      vi.doUnmock('@/app/data/signup-tick');
    }
  });

  it("the letter page: its check finishes a cut-off answer, and its own Agree is remembered before it saves", async () => {
    server.saved.set(A, NONE);
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'before-record');

    vi.resetModules();
    const { useLetterStaleTerms } = await import('@/app/components/letters/use-letter-stale-terms');
    const letter = renderHook(() => useLetterStaleTerms({ id: A }, { id: 'letter-1' }, 'cover'));
    await waitFor(() => expect(letter.result.current.staleTermsResolved).toBe(true));
    expect(letter.result.current.showStaleTerms).toBe(false);
    expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION);
    letter.unmount();

    // A second account on the letter's own popup: its tap is on the device before the save is cut off.
    auth.user = { id: B };
    server.saved.set(B, NONE);
    vi.resetModules();
    const again = await import('@/app/components/letters/use-letter-stale-terms');
    const hook = renderHook(() => again.useLetterStaleTerms({ id: B }, { id: 'letter-1' }, 'cover'));
    await waitFor(() => expect(hook.result.current.showStaleTerms).toBe(true));
    server.cutOff = 'before-record';
    void hook.result.current.handleStaleTermsAccept();
    expect(remembered()[B]).toMatchObject({ mode: 'explicit' });
  });
  it('a tap older than a week is not saved late: the person is asked again', async () => {
    localStorage.setItem(KEY, JSON.stringify({
      [A]: { version: CURRENT_TERMS_VERSION, mode: 'notice', token: 'old-tap', at: Date.now() - 8 * 24 * 60 * 60 * 1000 },
    }));
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    expect(server.saved.get(A)).toBe(PREVIOUS);
    expect(recordsOf(A)).toHaveLength(0);
  });
  it('a blocking-popup answer finished with the profile left behind still asks: nothing closes the popup early', async () => {
    server.saved.set(A, NONE);
    const first = await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await answerAndClose(first, 'before-record');

    server.cutOff = 'update-ignored';
    await openApp();
    await waitFor(() => expect(recordsOf(A)).toHaveLength(1)); // the finishing save ran
    await waitFor(() => expect(asked()).not.toBeNull());
    expect(remembered()[A]).toMatchObject({ mode: 'explicit' });
  });

  it("an older build neither replaces nor removes a newer build's answer for the same account", async () => {
    const newer = { version: 'v99.0', mode: 'notice', token: 'newer-build', at: Date.now() };
    localStorage.setItem(KEY, JSON.stringify({ [A]: newer }));
    server.saved.set(A, CURRENT_TERMS_VERSION); // current for this (older) build
    await openApp();
    await settle();
    expect(remembered()[A]).toMatchObject({ token: 'newer-build' });
    cleanup();

    server.saved.set(A, PREVIOUS); // and when it asks, its own tap leaves the newer answer too
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    await act(async () => { answer(); });
    await waitFor(() => expect(server.saved.get(A)).toBe(CURRENT_TERMS_VERSION));
    await settle();
    expect(remembered()[A]).toMatchObject({ token: 'newer-build' });
  });

  it('"Decline and log out" also forgets a newer build\'s answer for that account', async () => {
    server.saved.set(A, NONE);
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    localStorage.setItem(KEY, JSON.stringify({ [A]: { version: 'v99.0', mode: 'notice', token: 'newer-build', at: Date.now() } }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /decline/i })); });
    expect(remembered()[A]).toBeUndefined();
  });

  it('"Decline and log out" also forgets a tap dated ahead of this device clock, so a later clock fix cannot bring it back', async () => {
    server.saved.set(A, NONE);
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    localStorage.setItem(KEY, JSON.stringify({
      [A]: { version: CURRENT_TERMS_VERSION, mode: 'notice', token: 'ahead', at: Date.now() + 60 * 60 * 1000 },
      [B]: { version: CURRENT_TERMS_VERSION, mode: 'notice', token: 'other', at: Date.now() },
    }));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /decline/i })); });
    expect(remembered()[A]).toBeUndefined();
    expect(remembered()[B]).toMatchObject({ token: 'other' });
  });

  it('a tap dated ahead of this device clock is not used: the person is asked', async () => {
    localStorage.setItem(KEY, JSON.stringify({
      [A]: { version: CURRENT_TERMS_VERSION, mode: 'notice', token: 'ahead', at: Date.now() + 30 * 24 * 60 * 60 * 1000 },
    }));
    await openApp();
    await waitFor(() => expect(asked()).not.toBeNull());
    expect(recordsOf(A)).toHaveLength(0);
  });

  it('the letter popup: a failed Agree ends that answer (the toast says so), and the popup stays open to try again', async () => {
    server.saved.set(A, NONE);
    vi.resetModules();
    const { useLetterStaleTerms } = await import('@/app/components/letters/use-letter-stale-terms');
    const hook = renderHook(() => useLetterStaleTerms({ id: A }, { id: 'letter-1' }, 'cover'));
    await waitFor(() => expect(hook.result.current.showStaleTerms).toBe(true));
    server.cutOff = 'fail';
    await act(async () => { await hook.result.current.handleStaleTermsAccept(); });
    expect(remembered()[A]).toBeUndefined();
    expect(hook.result.current.showStaleTerms).toBe(true); // still open, to try again
  });
});
