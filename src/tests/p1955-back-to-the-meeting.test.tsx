/**
 * @file p1955-back-to-the-meeting.test.tsx
 * @description P1955: registering from a meeting link never costs someone their meeting. A failed sign-in leads back to the meeting,
 * and an emailed link opened while a guest is in a meeting asks before it replaces the guest.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const sb = vi.hoisted(() => ({ verifyOtp: vi.fn(), getSession: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { auth: sb } }));
const inUse = vi.hoisted(() => vi.fn());
vi.mock('@/app/data/guest-session-in-use', () => ({ isGuestSessionInUse: inUse }));
const navigate = vi.hoisted(() => vi.fn());
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<object>()), useNavigate: () => navigate }));

import { AuthVerifyPage } from '@/auth/AuthVerifyPage';
import { recoveryHref } from '@/auth/recovery-href';

const MEETING = `/m/${'A'.repeat(22)}`;
const callback = `/auth/callback?source=signup&redirect=${encodeURIComponent(MEETING)}`;
const GUEST = { user: { id: 'held-1', is_anonymous: true } };

function open(type = 'email') {
  window.history.replaceState(null, '', `/auth/verify?token_hash=h1&type=${type}&redirect_to=${encodeURIComponent(window.location.origin + callback)}`);
  render(<MemoryRouter><AuthVerifyPage /></MemoryRouter>);
}

beforeEach(() => {
  navigate.mockReset();
  sb.verifyOtp.mockReset().mockResolvedValue({ data: { user: { id: 'new-1' } }, error: null });
  sb.getSession.mockReset().mockResolvedValue({ data: { session: GUEST } });
  inUse.mockReset().mockResolvedValue(true);
});

describe('P1955: an emailed link opened while a guest is in a meeting', () => {
  it('asks first and does not spend the link; the press then signs in as usual', async () => {
    open();
    expect(await screen.findByText("You're in a meeting as a guest")).toBeTruthy();
    expect(sb.verifyOtp).not.toHaveBeenCalled();
    expect(window.location.search).toContain('token_hash=h1'); // a reload, or opening it after the meeting, still works
    fireEvent.click(screen.getByRole('button', { name: 'Sign in and leave the meeting' }));
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(callback, { replace: true }));
    expect(sb.verifyOtp).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['nobody is signed in', () => sb.getSession.mockResolvedValue({ data: { session: null } }), 'email'],
    ['a registered person is signed in', () => sb.getSession.mockResolvedValue({ data: { session: { user: { id: 'u1' } } } }), 'email'],
    ['the guest session is a leftover no tab uses', () => inUse.mockResolvedValue(false), 'email'],
    ["the link adds an email to the guest's own account", () => undefined, 'email_change'],
    ['the session cannot be read', () => sb.getSession.mockRejectedValue(new Error('storage')), 'email'],
  ])('signs in at once when %s', async (_when, arrange, type) => {
    arrange();
    open(type);
    await waitFor(() => expect(navigate).toHaveBeenCalledWith(callback, { replace: true }));
    expect(sb.verifyOtp).toHaveBeenCalledWith({ token_hash: 'h1', type });
    expect(screen.queryByTestId('guest-in-meeting')).toBeNull();
  });
});

describe('P1955: a link that cannot be used any more', () => {
  it('says so to a guest, and does not open their meeting in this second tab', async () => {
    vi.spyOn(console, 'error').mockImplementationOnce(() => undefined);
    sb.verifyOtp.mockResolvedValue({ data: { user: null }, error: { name: 'AuthApiError', status: 403, message: 'Email link is invalid or has expired' } });
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Sign in and leave the meeting' }));
    expect(await screen.findByText("This link can't be used")).toBeTruthy();
    expect(navigate).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Send me a new link' }).getAttribute('href')).toBe(MEETING);
  });
});

describe('P1955: a sign-in that did not finish leads back to its meeting', () => {
  const q = (s: string) => recoveryHref(new URLSearchParams(s));
  it('for a meeting link, whatever the source', () => {
    expect(q(`source=signup&redirect=${encodeURIComponent(MEETING)}`)).toBe(MEETING);
    expect(q(`source=login&redirect=${encodeURIComponent(MEETING)}`)).toBe(MEETING);
  });
  it('and nothing else changes: a short event link, a longer path, another site', () => {
    expect(q('source=signup&redirect=%2Fm%2Fdeadbeef')).toBe('/signup?redirect=%2Fm%2Fdeadbeef');
    expect(q(`source=signup&redirect=${encodeURIComponent(`${MEETING}/x`)}`)).toBe(`/signup?redirect=${encodeURIComponent(`${MEETING}/x`)}`);
    expect(q(`source=signup&redirect=${encodeURIComponent(`https://evil.example${MEETING}`)}`)).toBe('/signup');
  });
});
