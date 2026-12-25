/**
 * P1768: a person with no saved version gets the existing blocking popup (real wording, real
 * version list), accepting saves it, declining saves nothing. A box ticked on the sign-up form in
 * this browser is saved instead of asking; nobody else's tick counts.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const needs = vi.fn();
const record = vi.fn();
const signOut = vi.fn();
vi.mock('@/app/data/terms-accepted', () => ({ getAcceptedTermsVersion: async () => null }));
vi.mock('@/app/data/api', () => ({
  needsTermsAcceptance: (id: string) => needs(id),
  recordTermsAcceptance: (id: string, mode?: string) => mode ? record(id, mode) : record(id),
}));
const EMAIL = 'reader@example.com';
const auth = { user: { id: 'u-1768' }, isLoading: false, signOut };
let session: { user: { id: string; email: string; email_confirmed_at: string }; access_token: string };
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession: async () => ({ data: { session } }) } } }));
/** A session token as the auth server makes it: how and when this person signed in. */
const signedIn = (method: string, at = Date.now() + 2000, id = 'u-1768', confirmed = at) => ({
  user: { id, email: EMAIL, email_confirmed_at: new Date(confirmed).toISOString() },
  access_token: `h.${btoa(JSON.stringify({ amr: [{ method, timestamp: Math.ceil(at / 1000) }] }))}.s`,
});
vi.mock('@/auth/AuthContext', () => ({ useAuth: () => auth }));
vi.mock('@sentry/react', () => ({ captureException: vi.fn() }));

import { TermsAcceptanceGate } from '@/app/components/auth/terms-acceptance-gate';
import { rememberGoogleSignup, rememberSignupTick, saveSignupTick } from '@/app/data/signup-tick';
import { authStorageKey } from '@/auth/stored-session';
import { announceTermsAccepted } from '@/app/data/terms-accepted-event';
import { CURRENT_TERMS_VERSION } from '@/lib/constants';

const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <TermsAcceptanceGate><div>page</div></TermsAcceptanceGate>
    </MemoryRouter>,
  );

describe('P1768: popup for a person with no saved version', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    session = signedIn('otp');
    needs.mockResolvedValue(true);
    record.mockResolvedValue(undefined);
    signOut.mockResolvedValue(undefined);
  });

  it.each(['/feed', '/live', '/events/hike-1', '/me'])('blocks on %s, and accepting saves it and closes', async (path) => {
    open(path);
    fireEvent.click(await screen.findByRole('button', { name: 'Agree and continue' }));
    // The popup's answer is explicit (P1926 passes the mode the default used to supply).
    await waitFor(() => expect(record).toHaveBeenCalledWith('u-1768', 'explicit'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('declining signs out and saves nothing', async () => {
    open('/feed');
    fireEvent.click(await screen.findByRole('button', { name: 'Decline and log out' }));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
    expect(record).not.toHaveBeenCalled();
  });

  it('asks on a letter confirm page too', async () => {
    open('/letter/abc/confirm');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
  });

  it('an answer given in another popup on the page closes this one', async () => {
    open('/letter/abc');
    await screen.findByRole('dialog');
    announceTermsAccepted('u-1768');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  // --- the box ticked on the sign-up form in this browser ---
  const KEY = 'cp-signup-terms-tick';

  it('a tick in this browser is saved, once, and no popup shows', async () => {
    rememberSignupTick(`  ${EMAIL.toUpperCase()} `);
    open('/feed');
    await waitFor(() => expect(record).toHaveBeenCalledWith('u-1768', 'notice'));
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
    expect(record).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('if saving the tick fails, the popup asks and the tick is used up', async () => {
    record.mockRejectedValue(new Error('offline'));
    rememberSignupTick(EMAIL);
    open('/feed');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('declining throws away a tick made meanwhile in another tab', async () => {
    open('/feed');
    await screen.findByRole('dialog');
    rememberSignupTick(EMAIL);
    fireEvent.click(screen.getByRole('button', { name: 'Decline and log out' }));
    await waitFor(() => expect(signOut).toHaveBeenCalled());
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it("a tick is not saved while the profile and the session are two different people's", async () => {
    session = signedIn('otp', undefined, 'someone-else');
    rememberSignupTick(EMAIL);
    open('/feed');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(record).not.toHaveBeenCalled();
  });

  it.each(['magiclink', 'email/signup'])('an emailed link of kind %s counts too', async (method) => {
    session = signedIn(method);
    rememberSignupTick(EMAIL);
    open('/feed');
    await waitFor(() => expect(record).toHaveBeenCalledWith('u-1768', 'notice'));
  });

  // On a shared computer, somebody else may have typed this person's address and ticked the box.
  it.each([
    ['with Google', () => signedIn('oauth')],
    ['with a password', () => signedIn('password')],
    ['ten minutes before the button was pressed', () => signedIn('otp', Date.now() - 10 * 60 * 1000)],
    ['in a way the token does not tell', () => ({ ...signedIn('otp'), access_token: 'h.e30.s' })],
    ['with an unreadable token', () => ({ ...signedIn('otp'), access_token: 'x' })],
  ])('signed in %s: the popup asks, nothing is saved', async (_name, make) => {
    session = make();
    rememberSignupTick(EMAIL);
    open('/feed');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(record).not.toHaveBeenCalled();
    expect(localStorage.getItem(KEY)).toBeNull(); // used up: no later sign-in can use it
  });

  it("another account's answer does not close this account's popup", async () => {
    open('/feed');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    act(() => announceTermsAccepted('someone-else'));
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    act(() => announceTermsAccepted('u-1768'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('a tick made while somebody is signed in here is not kept', () => {
    localStorage.setItem(authStorageKey()!, 'a session');
    rememberSignupTick(EMAIL);
    expect(localStorage.getItem(KEY)).toBeNull();
  });

  it('two checks at once save one tick once, and a newer tick survives', async () => {
    let finish!: () => void;
    record.mockReturnValue(new Promise<void>((resolve) => { finish = resolve; }));
    rememberSignupTick(EMAIL);
    const both = [saveSignupTick('u-1768'), saveSignupTick('u-1768')];
    await waitFor(() => expect(record).toHaveBeenCalled());
    localStorage.setItem(KEY, 'newer');
    finish();
    expect(await Promise.all(both)).toEqual([true, true]);
    expect(record).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(KEY)).toBe('newer');
  });

  it('a read still on its way does not reopen a popup that was answered elsewhere', async () => {
    let finish!: (needed: boolean) => void;
    needs.mockReturnValue(new Promise<boolean>((resolve) => { finish = resolve; }));
    open('/letter/abc');
    announceTermsAccepted('u-1768');
    await act(async () => finish(true));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // --- P1781: the Google button, pressed under the terms line ---
  it('a new Google account: saved as a notice, no popup', async () => {
    session = signedIn('oauth');
    rememberGoogleSignup();
    open('/feed');
    await waitFor(() => expect(record).toHaveBeenCalledWith('u-1768', 'notice'));
    await waitFor(() => expect(localStorage.getItem(KEY)).toBeNull());
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it.each([['ahead', 4], ['behind', -4]])('a device clock four minutes %s: a new Google account is still saved', async (_n, minutes) => {
    session = signedIn('oauth', Date.now() - minutes * 60 * 1000);
    rememberGoogleSignup();
    open('/feed');
    await waitFor(() => expect(record).toHaveBeenCalledWith('u-1768', 'notice'));
  });

  const HOUR = 3600 * 1000;
  it.each([
    ['Google, existing account', true, () => signedIn('oauth', undefined, undefined, Date.now() - HOUR)],
    ['Google button, but came in by email', true, () => signedIn('otp')],
    ['Google button, account date unreadable', true, () => ({ ...signedIn('oauth'), user: { id: 'u-1768', email: EMAIL, email_confirmed_at: '' } })],
    ['email form, existing account', false, () => signedIn('otp', undefined, undefined, Date.now() - 2 * HOUR)],
  ])('%s: the popup asks, nothing is saved', async (_name, viaGoogle, make) => {
    session = make();
    if (viaGoogle) rememberGoogleSignup(); else rememberSignupTick(EMAIL);
    open('/feed');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(record).not.toHaveBeenCalled();
  });

  const tick = (over: object) => JSON.stringify({ email: EMAIL, version: CURRENT_TERMS_VERSION, at: Date.now(), ...over });
  it.each([
    ['no tick', null],
    ["someone else's address", tick({ email: 'other@example.com' })],
    ['older terms', tick({ version: 'v1.9' })],
    ['more than an hour old', tick({ at: Date.now() - 61 * 60 * 1000 })],
    ['dated in the future', tick({ at: Date.now() + 3600 * 1000 })],
    ['unreadable', '{oops'],
  ])('%s: the popup asks, nothing is saved', async (_name, value) => {
    if (value) localStorage.setItem(KEY, value);
    open('/feed');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(record).not.toHaveBeenCalled();
  });
});
