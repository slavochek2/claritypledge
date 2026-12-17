/**
 * @file p1762-demo-login-page.test.tsx
 * @description P1762: the reviewers' sign-in page, and pressing and holding the sign-in heading to reach it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const invoke = vi.hoisted(() => vi.fn());
const setSession = vi.hoisted(() => vi.fn());
const navigate = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke }, auth: { setSession } } }));
vi.mock('react-router-dom', async (orig) => ({ ...(await orig<typeof import('react-router-dom')>()), useNavigate: () => navigate }));

import { DemoLoginPage } from '@/app/pages/demo-login-page';
import { HOLD_MS, useHoldToOpen } from '@/app/pages/hold-to-open';

function fill() {
  render(<MemoryRouter><DemoLoginPage /></MemoryRouter>);
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'reviewer1@demo.claritypledge.com' } });
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'secret' } });
  fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
}

describe('DemoLoginPage', () => {
  beforeEach(() => { invoke.mockReset(); setSession.mockReset(); navigate.mockReset(); });

  // Changed by P1857 R2 (founder, 2026-12-17): signed in, every way in lands on Chats. Was: "then opens the feed".
  it('signs in with the session the function returns, then opens Chats', async () => {
    invoke.mockResolvedValue({ data: { access_token: 'a', refresh_token: 'r' }, error: null });
    setSession.mockResolvedValue({ error: null });
    fill();
    await waitFor(() => expect(navigate).toHaveBeenCalledWith('/chats', { replace: true }));
    expect(invoke).toHaveBeenCalledWith('demo-login', { body: { email: 'reviewer1@demo.claritypledge.com', password: 'secret' } });
    expect(setSession).toHaveBeenCalledWith({ access_token: 'a', refresh_token: 'r' });
  });

  it.each([
    [401, 'Wrong email or password.'],
    [429, 'Too many tries. Try again later.'],
    [503, 'Sign-in is not available right now. Try again later.'],
  ])('a refusal with status %i says so and signs nothing in', async (status, message) => {
    invoke.mockResolvedValue({ data: null, error: { context: { status } } });
    fill();
    expect(await screen.findByRole('alert')).toHaveTextContent(message);
    expect(setSession).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('a request that fails outright (offline) shows the error and frees the button', async () => {
    invoke.mockRejectedValue(new TypeError('Failed to fetch'));
    fill();
    expect(await screen.findByRole('alert')).toHaveTextContent('Sign-in is not available right now. Try again later.');
    expect(screen.getByRole('button', { name: 'Sign in' })).not.toBeDisabled();
  });
});

describe('useHoldToOpen', () => {
  it('opens only after a full hold, and a lifted finger cancels it', () => {
    vi.useFakeTimers();
    const open = vi.fn();
    const { result, unmount } = renderHook(() => useHoldToOpen(open));
    const h = result.current;
    h.onPointerDown();
    vi.advanceTimersByTime(HOLD_MS - 1);
    h.onPointerUp();
    vi.advanceTimersByTime(HOLD_MS);
    expect(open).not.toHaveBeenCalled();
    h.onPointerDown();
    vi.advanceTimersByTime(HOLD_MS);
    expect(open).toHaveBeenCalledTimes(1);
    h.onPointerDown();
    unmount();
    vi.advanceTimersByTime(HOLD_MS);
    expect(open).toHaveBeenCalledTimes(1); // leaving the page mid-hold opens nothing
    vi.useRealTimers();
  });
});
